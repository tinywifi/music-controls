//! A Jellyfin server's sessions API, reached with an API key made under Dashboard > API Keys.
//! It follows the music session playing on the server (a user's, when a user name is set) and
//! controls it remotely.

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
      strings,
      text,
   },
   sunbird::plugin::{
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

pub struct Config {
   pub server:  String,
   pub api_key: String,
   /// Only this user's sessions are followed, when set.
   pub user:    String,
}

/// Jellyfin counts time in ticks of 100 nanoseconds.
const TICKS_PER_MS: f64 = 10_000.0;
/// Sessions quiet for longer than this are left out, like a player closed while paused.
const ACTIVE_WITHIN_S: u32 = 60 * 60;

thread_local! {
   /// The session last shown, which the buttons control.
   static SESSION: RefCell<Option<String>> = const { RefCell::new(None) };
}

fn ok(res: &Response) -> bool {
   (200..300).contains(&res.status)
}

/// When a timestamp Jellyfin sent sorts, as its ISO text: the same format throughout, so text
/// order is time order.
fn checked_in(session: &Value) -> String {
   text(session, "LastPlaybackCheckIn").unwrap_or_default()
}

/// The cover art drawn is 38 pixels, so this is sharp at twice that.
const ART_PX: u32 = 76;

/// The album's cover from the server, else the song's own, when it has one.
fn cover(base: &str, item: &Value) -> Option<String> {
   let album = text(item, "AlbumId").zip(text(item, "AlbumPrimaryImageTag"));
   let own = || {
      let tag = object(item, "ImageTags").and_then(|tags| text(&tags, "Primary"))?;
      Some((text(item, "Id")?, tag))
   };
   let (id, tag) = album.or_else(own)?;
   Some(format!(
      "{base}/Items/{}/Images/Primary?fillWidth={ART_PX}&fillHeight={ART_PX}&tag={}",
      encode(&id),
      encode(&tag)
   ))
}

fn read_track(base: &str, item: &Value) -> Result<Track, Failure> {
   let unreadable = || Failure::other("Jellyfin sent a song this plugin can't read");
   let id = text(item, "Id").ok_or_else(unreadable)?;
   let name = text(item, "Name").ok_or_else(unreadable)?;
   let mut artists = strings(item, "Artists");
   if artists.is_empty()
      && let Some(album_artist) = text(item, "AlbumArtist").filter(|artist| !artist.is_empty())
   {
      artists.push(album_artist);
   }
   Ok(Track {
      id: Some(id),
      name,
      duration_ms: number(item, "RunTimeTicks").map_or(0.0, |ticks| ticks / TICKS_PER_MS),
      artists,
      album: text(item, "Album").filter(|album| !album.is_empty()),
      art: cover(base, item),
   })
}

fn read_player(base: &str, session: &Value, item: &Value) -> Result<Player, Failure> {
   let play = object(session, "PlayState");
   let state = |key: &str| play.as_ref().and_then(|play| field(play, key));
   let supported = strings(session, "SupportedCommands");
   let repeat = match state("RepeatMode").and_then(|mode| mode.text()).as_deref() {
      Some("RepeatAll") => Repeat::Context,
      Some("RepeatOne") => Repeat::Track,
      _ => Repeat::Off,
   };
   Ok(Player {
      is_playing:   state("IsPaused").and_then(|paused| paused.boolean()) != Some(true),
      progress_ms:  state("PositionTicks")
         .and_then(|ticks| ticks.number())
         .map(|ticks| ticks / TICKS_PER_MS),
      shuffle:      supported
         .iter()
         .any(|command| command == "SetShuffleQueue")
         .then(|| state("PlaybackOrder").and_then(|order| order.text()).as_deref() == Some("Shuffle")),
      repeat:       supported
         .iter()
         .any(|command| command == "SetRepeatMode")
         .then_some(repeat),
      previous:     Some(Previous::Skip),
      controllable: boolean(session, "SupportsRemoteControl") == Some(true),
      item:         Some(read_track(base, item)?),
   })
}

/// On the last song of its queue with repeat off. False when the queue isn't known, so the skip
/// is still sent.
fn at_queue_end(session: &Value) -> bool {
   let repeat = object(session, "PlayState").and_then(|play| text(&play, "RepeatMode"));
   if repeat.is_some_and(|mode| mode != "RepeatNone") {
      return false;
   }
   let last = items(session, "NowPlayingQueue")
      .and_then(|queue| queue.into_iter().last())
      .and_then(|last| text(&last, "Id"));
   let playing = object(session, "NowPlayingItem").and_then(|item| text(&item, "Id"));
   last.is_some() && last == playing
}

/// The server's address without a trailing slash.
fn base(config: &Config) -> &str {
   config.server.trim().trim_end_matches('/')
}

async fn request(
   config: &Config,
   method: Method,
   route: &str,
   body: Option<String>,
) -> Result<Response, Failure> {
   let base = base(config);
   let key = config.api_key.trim();
   if base.is_empty() || key.is_empty() {
      return Err(Failure::user(
         "Set your Jellyfin server and API key in the plugin's settings.",
      ));
   }
   let lower = base.to_ascii_lowercase();
   if !lower.starts_with("http://") && !lower.starts_with("https://") {
      return Err(Failure::user(
         "The Jellyfin server address should start with http:// or https://.",
      ));
   }
   let mut headers = vec![(
      "authorization".to_owned(),
      format!("MediaBrowser Token=\"{key}\""),
   )];
   if body.is_some() {
      headers.push(("content-type".to_owned(), "application/json".to_owned()));
   }
   let res = http::fetch(Request {
      method,
      url: format!("{base}{route}"),
      headers,
      body: body.map(String::into_bytes),
   })
   .await
   .map_err(|err| {
      write(Level::Warn, &format!("jellyfin: {}", String::from(err)));
      Failure::user(format!("Couldn't reach Jellyfin at {base}."))
   })?;
   if res.status == 401 || res.status == 403 {
      return Err(Failure::user("Jellyfin didn't accept the API key."));
   }
   Ok(res)
}

/// The music session to follow, or `None` when nothing plays; also what the buttons control.
async fn find_session(config: &Config) -> Result<Option<Value>, Failure> {
   let res = request(
      config,
      Method::Get,
      &format!("/Sessions?activeWithinSeconds={ACTIVE_WITHIN_S}"),
      None,
   )
   .await?;
   // Server trouble, retried soon rather than reported.
   if !ok(&res) {
      return Err(Failure::other(format!("Jellyfin said {}", res.status)));
   }
   let listed = parse(&res.body)
      .filter(|listed| listed.kind() == Kind::Array)
      .ok_or_else(|| Failure::other("Jellyfin sent sessions that aren't a list"))?
      .items();
   let user = config.user.trim().to_lowercase();
   // Music sessions, the one playing before paused ones, then the one heard from last.
   let mut music = listed
      .into_iter()
      .filter(|session| {
         is_object(session)
            && text(session, "Id").is_some()
            && object(session, "NowPlayingItem")
               .is_some_and(|item| text(&item, "Type").as_deref() == Some("Audio"))
            && (user.is_empty()
               || text(session, "UserName").is_some_and(|name| name.to_lowercase() == user))
      })
      .map(|session| {
         let paused = object(&session, "PlayState")
            .and_then(|play| boolean(&play, "IsPaused"))
            == Some(true);
         (paused, checked_in(&session), session)
      })
      .collect::<Vec<_>>();
   music.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
   let session = music.into_iter().next().map(|(_, _, session)| session);
   SESSION.set(session.as_ref().and_then(|session| text(session, "Id")));
   Ok(session)
}

async fn command(config: &Config, route: &str, body: Option<String>) -> Result<(), Failure> {
   let id = SESSION
      .with_borrow(Clone::clone)
      .ok_or_else(|| Failure::user("Nothing is playing on Jellyfin."))?;
   let res = request(
      config,
      Method::Post,
      &format!("/Sessions/{}{route}", encode(&id)),
      body,
   )
   .await?;
   if res.status == 404 {
      return Err(Failure::user("That Jellyfin player has gone away."));
   }
   if !ok(&res) {
      return Err(Failure::user(format!("Jellyfin said {}.", res.status)));
   }
   Ok(())
}

async fn playstate(config: &Config, name: &str) -> Result<(), Failure> {
   command(config, &format!("/Playing/{name}"), None).await
}

/// A general command with string arguments, as JSON.
async fn general(config: &Config, name: &str, argument: &str, value: &str) -> Result<(), Failure> {
   let body = format!(r#"{{"Name":"{name}","Arguments":{{"{argument}":"{value}"}}}}"#);
   command(config, "/Command", Some(body)).await
}

pub async fn fetch_player(config: &Config) -> Result<Option<Player>, Failure> {
   let Some(session) = find_session(config).await? else {
      return Ok(None);
   };
   let item = object(&session, "NowPlayingItem")
      .ok_or_else(|| Failure::other("Jellyfin sent a session without its song"))?;
   read_player(base(config), &session, &item).map(Some)
}

pub async fn play(config: &Config) -> Result<(), Failure> {
   playstate(config, "Unpause").await
}

pub async fn pause(config: &Config) -> Result<(), Failure> {
   playstate(config, "Pause").await
}

pub async fn next(config: &Config) -> Result<(), Failure> {
   // Jellyfin's players ignore next on the last song unless repeat is on, so say so rather than
   // send a skip that silently does nothing. Asked fresh, as the poll can be seconds old.
   if find_session(config).await?.is_some_and(|session| at_queue_end(&session)) {
      return Err(Failure::user("That's the last song in the queue."));
   }
   playstate(config, "NextTrack").await
}

pub async fn previous(config: &Config) -> Result<(), Failure> {
   playstate(config, "PreviousTrack").await
}

pub async fn restart(config: &Config) -> Result<(), Failure> {
   command(config, "/Playing/Seek?seekPositionTicks=0", None).await
}

pub async fn set_shuffle(config: &Config, on: bool) -> Result<(), Failure> {
   let mode = if on { "Shuffle" } else { "Sorted" };
   general(config, "SetShuffleQueue", "ShuffleMode", mode).await
}

pub async fn set_repeat(config: &Config, mode: Repeat) -> Result<(), Failure> {
   let mode = match mode {
      Repeat::Off => "RepeatNone",
      Repeat::Context => "RepeatAll",
      Repeat::Track => "RepeatOne",
   };
   general(config, "SetRepeatMode", "RepeatMode", mode).await
}
