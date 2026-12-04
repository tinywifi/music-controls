//! Spotify's player API, reached with the access token of the Spotify account connected to
//! Discord, the way Discord's own Spotify integration reaches it. Controls need Premium.

use std::cell::RefCell;

use crate::{
   player::{
      Failure,
      Player,
      Previous,
      Repeat,
      Track,
      boolean,
      encode,
      field,
      is_object,
      items,
      number,
      object,
      parse,
      text,
   },
   sunbird::plugin::{
      discord,
      host::{
         current_user,
         now,
      },
      http::{
         self,
         Method,
         Request,
         Response,
      },
      json::{
         Kind,
         Value,
      },
      log::{
         Level,
         write,
      },
   },
};

const API: &str = "https://api.spotify.com/v1/me/player";
/// How long every request waits after Spotify answers 429. The host doesn't hand plugins
/// Retry-After, so this is a conservative guess.
const PAUSE_MS: u64 = 30_000;
const RATE_LIMITED: &str = "Spotify is rate limiting, try again in a moment.";
/// The cover art drawn is 38 pixels, so this is sharp at twice that.
const ART_PX: f64 = 76.0;

#[derive(Default)]
struct State {
   token:        Option<String>,
   /// The Discord account `token` came from, so a switch to another account fetches its own.
   token_for:    Option<u64>,
   paused_until: u64,
}

thread_local! {
   static STATE: RefCell<State> = RefCell::default();
}

fn rate_limited() -> Failure {
   Failure::RateLimited {
      message: RATE_LIMITED.to_owned(),
      until:   STATE.with_borrow(|state| state.paused_until),
   }
}

/// `None` for no item or one that isn't a track (an episode); a track that doesn't read fails.
fn read_track(item: Option<Value>) -> Result<Option<Track>, Failure> {
   let Some(item) = item else {
      return Ok(None);
   };
   if !is_object(&item) {
      return Err(Failure::other("Spotify sent an item that isn't an object"));
   }
   if text(&item, "type").as_deref() != Some("track") {
      return Ok(None);
   }
   let unreadable = || Failure::other("Spotify sent a track this plugin can't read");
   let id = match field(&item, "id") {
      None => None,
      Some(id) => Some(id.text().ok_or_else(unreadable)?),
   };
   let name = text(&item, "name").ok_or_else(unreadable)?;
   let duration_ms = number(&item, "duration_ms").ok_or_else(unreadable)?;
   let artists = items(&item, "artists")
      .ok_or_else(unreadable)?
      .iter()
      .map(|artist| text(artist, "name"))
      .collect::<Option<Vec<_>>>()
      .ok_or_else(unreadable)?;
   let album = field(&item, "album");
   let album_name = match &album {
      None => None,
      Some(album) => Some(text(album, "name").ok_or_else(unreadable)?),
   };
   Ok(Some(Track {
      id,
      name,
      duration_ms,
      artists,
      album: album_name,
      art: album.as_ref().and_then(cover),
   }))
}

/// The smallest of the album's images that is still sharp, else its largest.
fn cover(album: &Value) -> Option<String> {
   let mut images = items(album, "images")?
      .iter()
      .filter_map(|image| Some((number(image, "width").unwrap_or(0.0), text(image, "url")?)))
      .collect::<Vec<_>>();
   images.sort_by(|a, b| a.0.total_cmp(&b.0));
   let sharp = images.iter().position(|(width, _)| *width >= ART_PX);
   let at = sharp.unwrap_or(images.len().checked_sub(1)?);
   images.into_iter().nth(at).map(|(_, url)| url)
}

fn read_player(value: &Value) -> Result<Player, Failure> {
   if !is_object(value) {
      return Err(Failure::other("Spotify sent a player state that isn't an object"));
   }
   let unreadable = || Failure::other("Spotify sent a player state this plugin can't read");
   let is_playing = boolean(value, "is_playing").ok_or_else(unreadable)?;
   let progress_ms = match field(value, "progress_ms") {
      None => None,
      Some(progress) => Some(progress.number().ok_or_else(unreadable)?),
   };
   let shuffle = boolean(value, "shuffle_state").ok_or_else(unreadable)?;
   let repeat = match text(value, "repeat_state").as_deref() {
      Some("off") => Repeat::Off,
      Some("context") => Repeat::Context,
      Some("track") => Repeat::Track,
      _ => return Err(unreadable()),
   };
   // What the playing device won't take, like Spotifast's, which can't skip back, shuffle or
   // repeat. Spotify refuses those with "Restriction violated", so their buttons go.
   let disallows = object(value, "actions").and_then(|actions| object(&actions, "disallows"));
   let disallowed = |action: &str| {
      disallows
         .as_ref()
         .and_then(|disallows| boolean(disallows, action))
         == Some(true)
   };
   let previous = if !disallowed("skipping_prev") {
      Some(Previous::Skip)
   } else if !disallowed("seeking") {
      Some(Previous::Restart)
   } else {
      None
   };
   // Episodes and ads come without a track, and show as nothing playing.
   Ok(Player {
      is_playing,
      progress_ms,
      shuffle: (!disallowed("toggling_shuffle")).then_some(shuffle),
      repeat: (!(disallowed("toggling_repeat_context") && disallowed("toggling_repeat_track")))
         .then_some(repeat),
      previous,
      controllable: true,
      item: read_track(field(value, "item"))?,
   })
}

/// Discord's answer to `path`, or a failure saying what Discord didn't do.
async fn discord_get(path: &str) -> Result<discord::Response, Failure> {
   discord::get(path.to_owned()).await.map_err(|err| {
      match err {
         discord::RequestError::NoSessionYet => Failure::other("Discord has no session yet"),
         discord::RequestError::BadPath => Failure::other(format!("bad Discord path {path}")),
         discord::RequestError::Network => Failure::other("Discord couldn't be reached"),
      }
   })
}

async fn fresh_token(account: Option<u64>) -> Result<String, Failure> {
   let connections = discord_get("/users/@me/connections").await?;
   if !(200..300).contains(&connections.status) {
      return Err(Failure::user(format!(
         "Discord didn't list your connections (HTTP {}).",
         connections.status
      )));
   }
   let listed = Value::parse(&connections.body)
      .filter(|listed| listed.kind() == Kind::Array)
      .map_or_default(|listed| listed.items());
   let spotify = listed
      .iter()
      .filter(|connection| text(connection, "type").as_deref() == Some("spotify"))
      .find_map(|connection| text(connection, "id"))
      .ok_or_else(|| Failure::user("Connect Spotify in User Settings > Connections first."))?;
   let path = format!(
      "/users/@me/connections/spotify/{}/access-token",
      encode(&spotify)
   );
   let res = discord_get(&path).await?;
   let fresh = (200..300)
      .contains(&res.status)
      .then(|| Value::parse(&res.body))
      .flatten()
      .and_then(|body| text(&body, "access_token"))
      .ok_or_else(|| {
         Failure::user(format!(
            "Discord didn't hand out a Spotify token (HTTP {}).",
            res.status
         ))
      })?;
   STATE.with_borrow_mut(|state| {
      state.token = Some(fresh.clone());
      state.token_for = account;
   });
   Ok(fresh)
}

/// Spotify's answer to `method` on `route`, fetching a token first when there is none and once
/// more when Spotify refuses the one kept.
async fn request(method: Method, route: &str) -> Result<Response, Failure> {
   for attempt in 0..2 {
      if now() < STATE.with_borrow(|state| state.paused_until) {
         return Err(rate_limited());
      }
      let account = current_user();
      let kept = STATE.with_borrow_mut(|state| {
         if state.token_for != account {
            state.token = None;
         }
         state.token.clone()
      });
      let bearer = match kept {
         Some(token) => token,
         None => fresh_token(account).await?,
      };
      let get = matches!(method, Method::Get);
      let mut headers = vec![("authorization".to_owned(), format!("Bearer {bearer}"))];
      if !get {
         headers.push(("content-type".to_owned(), "application/json".to_owned()));
      }
      let res = http::fetch(Request {
         method,
         url: format!("{API}{route}"),
         headers,
         // Spotify answers 411 to a PUT or POST without a body.
         body: (!get).then(|| b"{}".to_vec()),
      })
      .await
      .map_err(|err| Failure::other(format!("Spotify couldn't be reached: {}", String::from(err))))?;
      if res.status == 429 {
         STATE.with_borrow_mut(|state| state.paused_until = now() + PAUSE_MS);
      }
      if res.status == 401 && attempt == 0 {
         STATE.with_borrow_mut(|state| state.token = None);
         continue;
      }
      return Ok(res);
   }
   unreachable!("the second attempt always returns")
}

fn failure(res: &Response) -> Failure {
   let error = parse(&res.body).and_then(|body| object(&body, "error"));
   let detail = error
      .as_ref()
      .and_then(|error| text(error, "message"))
      .unwrap_or_default();
   let reason = error
      .as_ref()
      .and_then(|error| text(error, "reason"))
      .unwrap_or_default();
   match res.status {
      // Spotify answers 403 for a command the player refuses too, not only without Premium,
      // and says which in the error.
      403 => {
         write(Level::Warn, &format!(
            "Spotify refused (403): {}{}",
            if detail.is_empty() { "no message" } else { &detail },
            if reason.is_empty() { String::new() } else { format!(" [{reason}]") },
         ));
         if format!("{detail} {reason}").to_lowercase().contains("premium") {
            Failure::user("Spotify only allows this with Premium.")
         } else if detail.is_empty() {
            Failure::user("Spotify refused that.")
         } else {
            Failure::user(format!("Spotify refused that: {detail}."))
         }
      },
      404 => Failure::user("Nothing is playing. Start Spotify on a device first."),
      429 => rate_limited(),
      status if detail.is_empty() => Failure::user(format!("Spotify said {status}.")),
      status => Failure::user(format!("Spotify said {status}: {detail}.")),
   }
}

async fn control(method: Method, route: &str) -> Result<(), Failure> {
   let res = request(method, route).await?;
   if (200..300).contains(&res.status) {
      Ok(())
   } else {
      Err(failure(&res))
   }
}

pub async fn fetch_player() -> Result<Option<Player>, Failure> {
   let res = request(Method::Get, "").await?;
   if res.status == 204 {
      return Ok(None);
   }
   if !(200..300).contains(&res.status) {
      return Err(failure(&res));
   }
   let body = parse(&res.body).ok_or_else(|| Failure::other("Spotify sent a player state that isn't JSON"))?;
   read_player(&body).map(Some)
}

pub async fn play() -> Result<(), Failure> {
   control(Method::Put, "/play").await
}

pub async fn pause() -> Result<(), Failure> {
   control(Method::Put, "/pause").await
}

pub async fn next() -> Result<(), Failure> {
   control(Method::Post, "/next").await
}

pub async fn previous() -> Result<(), Failure> {
   control(Method::Post, "/previous").await
}

pub async fn restart() -> Result<(), Failure> {
   control(Method::Put, "/seek?position_ms=0").await
}

pub async fn set_shuffle(on: bool) -> Result<(), Failure> {
   control(Method::Put, &format!("/shuffle?state={on}")).await
}

pub async fn set_repeat(mode: Repeat) -> Result<(), Failure> {
   let state = match mode {
      Repeat::Off => "off",
      Repeat::Context => "context",
      Repeat::Track => "track",
   };
   control(Method::Put, &format!("/repeat?state={state}")).await
}
