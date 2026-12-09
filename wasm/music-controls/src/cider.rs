//! Cider's local playback API, reached with a Playback token made in the app.

use crate::{
   lyrics::Line,
   player::{
      Failure,
      Player,
      Previous,
      Repeat,
      Track,
      boolean,
      encode,
      field,
      items,
      number,
      object,
      parse,
      text,
   },
   sunbird::plugin::http::{
      self,
      Method,
      Request,
      Response,
   },
};

pub struct Config {
   pub port:      f64,
   pub api_token: String,
}

/// The cover art drawn is 38 pixels, so this is sharp at twice that.
const ART_PX: &str = "76";

impl Config {
   async fn request(
      &self,
      method: Method,
      route: &str,
      body: Option<String>,
   ) -> Result<Response, Failure> {
      let port = self.port;
      if !(1.0..=65_535.0).contains(&port) || port.fract() != 0.0 {
         return Err(Failure::user(
            "Set the Cider port to a number from 1 to 65535.",
         ));
      }
      let token = self.api_token.trim();
      if token.is_empty() {
         return Err(Failure::user(
            "Set your Cider API token in the plugin's settings.",
         ));
      }
      let mut headers = vec![("apptoken".to_owned(), token.to_owned())];
      if body.is_some() {
         headers.push(("content-type".to_owned(), "application/json".to_owned()));
      }
      let res = http::fetch(Request {
         method,
         url: format!("http://127.0.0.1:{port}/api/v2{route}"),
         headers,
         body: body.map(String::into_bytes),
      })
      .await
      .map_err(|_| Failure::Unavailable(format!("Couldn't reach Cider on port {port}.")))?;
      if res.status == 401 || res.status == 403 {
         return Err(Failure::user(
            "Cider didn't accept the API token. Check that it has Playback access.",
         ));
      }
      Ok(res)
   }

   pub async fn fetch_player(&self) -> Result<Option<Player>, Failure> {
      let res = self.request(Method::Get, "/playback", None).await?;
      if !(200..300).contains(&res.status) {
         return Err(Failure::other(format!("Cider said {}", res.status)));
      }
      let data = parse(&res.body)
         .and_then(|body| object(&body, "data"))
         .ok_or_else(|| Failure::other("Cider sent an unreadable player state"))?;
      let state = text(&data, "state");
      let Some(item) = field(&data, "nowPlaying").filter(|_| state.as_deref() != Some("stopped"))
      else {
         return Ok(None);
      };
      let name = text(&item, "name")
         .ok_or_else(|| Failure::other("Cider sent a song this plugin can't read"))?;
      let id = object(&item, "playParams").and_then(|params| {
         text(&params, "catalogId")
            .filter(|id| !id.is_empty())
            .or_else(|| text(&params, "id").filter(|id| !id.is_empty()))
      });
      let time = object(&data, "time");
      let seconds = |key| {
         time
            .as_ref()
            .and_then(|time| number(time, key))
            .map(|s| s * 1000.0)
      };
      let repeat = match text(&data, "repeatMode").as_deref() {
         Some("none") => Some(Repeat::Off),
         Some("all") => Some(Repeat::Context),
         Some("one") => Some(Repeat::Track),
         _ => None,
      };
      let art = object(&item, "artwork")
         .and_then(|art| text(&art, "url"))
         .map(|url| {
            url.replace("{w}", ART_PX)
               .replace("{h}", ART_PX)
               .replace("{c}", "cc")
               .replace("{f}", "webp")
         });
      Ok(Some(Player {
         is_playing: state.as_deref() == Some("playing"),
         progress_ms: seconds("currentTime"),
         shuffle: boolean(&data, "shuffleMode"),
         repeat,
         previous: Some(Previous::Skip),
         controllable: true,
         item: Some(Track {
            id,
            name,
            duration_ms: number(&item, "durationInMillis")
               .or_else(|| seconds("duration"))
               .unwrap_or_default(),
            artists: text(&item, "artistName")
               .filter(|name| !name.is_empty())
               .into_iter()
               .collect(),
            album: text(&item, "albumName").filter(|name| !name.is_empty()),
            art,
         }),
      }))
   }

   pub async fn fetch_lyrics(&self, track: &Track) -> Option<Vec<Line>> {
      let id = track
         .id
         .as_deref()
         .filter(|id| !matches!(*id, "" | "." | ".."))?;
      // Look up the song by ID so a skip can't give it the next song's lyrics.
      let res = self
         .request(Method::Get, &format!("/lyrics/{}", encode(id)), None)
         .await
         .ok()?;
      if !(200..300).contains(&res.status) {
         return None;
      }
      let data = object(&parse(&res.body)?, "data")?;
      let timing = object(&data, "source").and_then(|source| text(&source, "timingType"));
      if timing.as_deref() == Some("None") {
         return None;
      }
      let mut lines = items(&data, "lines")?
         .iter()
         .filter_map(|line| {
            let start = number(line, "start")?;
            let time = (start * 1000.0).round();
            if !time.is_finite() || start < 0.0 {
               return None;
            }
            Some(Line {
               time,
               text: text(line, "text")?.trim().to_owned(),
            })
         })
         .collect::<Vec<_>>();
      if !lines.iter().any(|line| !line.text.is_empty()) {
         return None;
      }
      lines.sort_by(|a, b| a.time.total_cmp(&b.time));
      Some(lines)
   }

   async fn command(
      &self,
      method: Method,
      route: &str,
      body: Option<String>,
   ) -> Result<(), Failure> {
      let res = self
         .request(method, &format!("/playback{route}"), body)
         .await?;
      if !(200..300).contains(&res.status) {
         return Err(Failure::user(format!("Cider said {}.", res.status)));
      }
      Ok(())
   }

   pub async fn play(&self) -> Result<(), Failure> {
      self.command(Method::Post, "/play", None).await
   }

   pub async fn pause(&self) -> Result<(), Failure> {
      self.command(Method::Post, "/pause", None).await
   }

   pub async fn next(&self) -> Result<(), Failure> {
      self.command(Method::Post, "/next", None).await
   }

   pub async fn previous(&self) -> Result<(), Failure> {
      self
         .command(
            Method::Post,
            "/previous",
            Some(r#"{"force":true}"#.to_owned()),
         )
         .await
   }

   pub async fn restart(&self) -> Result<(), Failure> {
      self
         .command(Method::Post, "/seek", Some(r#"{"position":0}"#.to_owned()))
         .await
   }

   pub async fn set_shuffle(&self, enabled: bool) -> Result<(), Failure> {
      self
         .command(
            Method::Put,
            "/shuffle",
            Some(format!(r#"{{"enabled":{enabled}}}"#)),
         )
         .await
   }

   pub async fn set_repeat(&self, repeat: Repeat) -> Result<(), Failure> {
      let mode = match repeat {
         Repeat::Off => "none",
         Repeat::Context => "all",
         Repeat::Track => "one",
      };
      self
         .command(
            Method::Put,
            "/repeat",
            Some(format!(r#"{{"mode":"{mode}"}}"#)),
         )
         .await
   }
}
