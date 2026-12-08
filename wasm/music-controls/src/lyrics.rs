//! Synced lyrics from the player or LRCLIB. LRCLIB results are kept for the last few songs.

use std::cell::RefCell;

use crate::{
   Source,
   player::{
      Track,
      field,
      is_object,
      number,
      parse,
      query,
   },
   sunbird::plugin::{
      host::now,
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

const LYRICS: &str = "https://lrclib.net/api";
const KEPT: usize = 20;
/// How long to wait before asking LRCLIB again for a song it failed to answer for.
const RETRY_MS: u64 = 60_000;
/// How long every request to LRCLIB waits after it answers 429. The host doesn't hand plugins
/// Retry-After, so this is a conservative guess.
const PAUSE_MS: u64 = 60_000;

#[derive(Clone)]
pub struct Line {
   pub time: f64,
   pub text: String,
}

struct Record {
   duration: Option<f64>,
   synced:   String,
}

#[derive(Default)]
struct State {
   /// Each song's lines, `None` for a song without synced lyrics, oldest first.
   cache:        Vec<(String, Option<Vec<Line>>)>,
   /// The lyrics last loaded and the song they belong to, shown only while that song plays.
   shown:        Option<(String, Option<Vec<Line>>)>,
   loaded_for:   Option<String>,
   /// The song whose lyrics last failed to load, and when to try it again.
   failed_for:   Option<String>,
   retry_at:     u64,
   /// Each load takes a number, and only the newest one may publish (a slower load for an
   /// earlier song, or one from before a purge, is dropped).
   loads:        u64,
   paused_until: u64,
}

impl State {
   fn needs_load(&self, key: &str) -> bool {
      self.loaded_for.as_deref() != Some(key)
         && (self.failed_for.as_deref() != Some(key) || now() >= self.retry_at)
   }

   fn reset_loaded(&mut self) {
      self.loads += 1;
      self.shown = None;
      self.loaded_for = None;
   }
}

thread_local! {
   static STATE: RefCell<State> = RefCell::default();
}

/// The lines shown for `track`, if they were loaded for it.
pub fn shown(track: &Track) -> Option<Vec<Line>> {
   let key = track.key();
   STATE.with_borrow(|state| {
      state
         .shown
         .as_ref()
         .filter(|(shown, _)| *shown == key)
         .and_then(|(_, lines)| lines.clone())
   })
}

/// Drops results still on their way for an earlier song and says whether this one needs a lookup.
pub fn follow(track: Option<&Track>) -> bool {
   let key = track.map(Track::key);
   STATE.with_borrow_mut(|state| {
      if state.loaded_for.is_some() && state.loaded_for != key {
         state.reset_loaded();
      }
      key.as_deref().is_some_and(|key| state.needs_load(key))
   })
}

pub fn reset_loaded() {
   STATE.with_borrow_mut(|state| {
      state.reset_loaded();
      state.failed_for = None;
   });
}

pub fn purge() {
   STATE.with_borrow_mut(|state| state.cache.clear());
   reset_loaded();
}

/// A record with synced lyrics, or `None` for one without them (instrumentals, plain lyrics
/// only); a body that isn't a record fails, so it is retried rather than kept as no lyrics.
fn read_record(value: &Value) -> Result<Option<Record>, String> {
   if !is_object(value) {
      return Err("LRCLIB sent a record that isn't an object".to_owned());
   }
   let Some(synced) = field(value, "syncedLyrics") else {
      return Ok(None);
   };
   let synced = synced
      .text()
      .ok_or_else(|| "LRCLIB sent synced lyrics that aren't text".to_owned())?;
   if synced.is_empty() {
      return Ok(None);
   }
   Ok(Some(Record {
      duration: number(value, "duration"),
      synced,
   }))
}

/// The `[mm:ss.xx]` stamps in `raw`, in milliseconds.
fn stamps(raw: &str) -> Vec<f64> {
   let mut found = Vec::new();
   let mut rest = raw;
   while let Some(open) = rest.find('[') {
      rest = &rest[open + 1..];
      let Some(close) = rest.find(']') else {
         break;
      };
      let inside = &rest[..close];
      if let Some((minutes, seconds)) = inside.split_once(':') {
         let digits = |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
         let seconds_ok = match seconds.split_once('.') {
            Some((whole, fraction)) => digits(whole) && digits(fraction),
            None => digits(seconds),
         };
         if digits(minutes)
            && seconds_ok
            && let (Ok(minutes), Ok(seconds)) = (minutes.parse::<f64>(), seconds.parse::<f64>())
         {
            found.push(((minutes * 60.0 + seconds) * 1000.0).round());
         }
      }
   }
   found
}

/// `raw` without anything in square brackets.
fn without_tags(raw: &str) -> String {
   let mut out = String::with_capacity(raw.len());
   let mut rest = raw;
   while let Some(open) = rest.find('[') {
      match rest[open + 1..].find(']') {
         Some(close) => {
            out.push_str(&rest[..open]);
            rest = &rest[open + 1 + close + 1..];
         },
         None => break,
      }
   }
   out.push_str(rest);
   out
}

/// "[01:02.34] text" lines, with the time in milliseconds. A line can carry several stamps.
pub fn parse_lrc(lrc: &str) -> Vec<Line> {
   let mut lines = Vec::new();
   for raw in lrc.split('\n') {
      let times = stamps(raw);
      if times.is_empty() {
         continue;
      }
      let text = without_tags(raw).trim().to_owned();
      for time in times {
         lines.push(Line {
            time,
            text: text.clone(),
         });
      }
   }
   lines.sort_by(|a, b| a.time.total_cmp(&b.time));
   lines
}

async fn lrclib(route: &str) -> Result<Response, String> {
   if now() < STATE.with_borrow(|state| state.paused_until) {
      return Err("LRCLIB is rate limiting".to_owned());
   }
   let res = http::fetch(Request {
      method:  Method::Get,
      url:     format!("{LYRICS}{route}"),
      // LRCLIB asks clients to name themselves.
      headers: vec![(
         "user-agent".to_owned(),
         "Sunbird music-controls (https://github.com/verstummter/music-controls)".to_owned(),
      )],
      body:    None,
   })
   .await
   .map_err(String::from)?;
   if res.status == 429 {
      STATE.with_borrow_mut(|state| state.paused_until = now() + PAUSE_MS);
   }
   Ok(res)
}

async fn fetch(track: &Track, load: u64) -> Result<Option<Vec<Line>>, String> {
   let key = track.key();
   if let Some(lines) = STATE.with_borrow(|state| {
      state
         .cache
         .iter()
         .find(|(kept, _)| *kept == key)
         .map(|(_, lines)| lines.clone())
   }) {
      return Ok(lines);
   }
   let artist = track.artists.first().cloned().unwrap_or_default();
   let seconds = track.duration_ms / 1000.0;
   // An exact match on title, artist, album and length first, then a search, which finds songs
   // whose album or length differ a little from the source's.
   let duration = format!("{}", seconds.round());
   let exact = lrclib(&format!(
      "/get?{}",
      query(&[
         ("artist_name", &artist),
         ("track_name", &track.name),
         ("album_name", track.album.as_deref().unwrap_or("")),
         ("duration", &duration),
      ])
   ))
   .await?;
   // 404 is LRCLIB's answer for no such song; anything else failing is LRCLIB's trouble, which
   // fails rather than being kept as the song having no lyrics.
   let mut record = if (200..300).contains(&exact.status) {
      let body = parse(&exact.body).ok_or_else(|| "LRCLIB sent a record that isn't JSON".to_owned())?;
      read_record(&body)?
   } else if exact.status == 404 {
      None
   } else {
      return Err(format!("LRCLIB said {}", exact.status));
   };
   if record.is_none() && STATE.with_borrow(|state| load == state.loads) {
      let found = lrclib(&format!(
         "/search?{}",
         query(&[("artist_name", &artist), ("track_name", &track.name)])
      ))
      .await?;
      if !(200..300).contains(&found.status) {
         return Err(format!("LRCLIB said {}", found.status));
      }
      let hits = parse(&found.body)
         .filter(|hits| hits.kind() == Kind::Array)
         .ok_or_else(|| "LRCLIB sent search results that aren't a list".to_owned())?
         .items();
      let mut synced = Vec::new();
      for hit in &hits {
         if let Some(hit) = read_record(hit)? {
            synced.push(hit);
         }
      }
      let distance = |hit: &Record| (hit.duration.unwrap_or(0.0) - seconds).abs();
      synced.sort_by(|a, b| distance(a).total_cmp(&distance(b)));
      record = synced.into_iter().next();
   }
   let parsed = record.map_or_default(|record| parse_lrc(&record.synced));
   let lines = (!parsed.is_empty()).then_some(parsed);
   STATE.with_borrow_mut(|state| {
      if load != state.loads {
         return;
      }
      state.cache.push((key, lines.clone()));
      if state.cache.len() > KEPT {
         state.cache.remove(0);
      }
   });
   Ok(lines)
}

/// Loads `track`'s lyrics unless they are loaded already or failed a moment ago. True when it
/// put new lines up to show.
pub async fn load(track: &Track, source: Source) -> bool {
   let key = track.key();
   let mine = STATE.with_borrow_mut(|state| {
      if !state.needs_load(&key) {
         return None;
      }
      state.loads += 1;
      state.loaded_for = Some(key.clone());
      Some(state.loads)
   });
   let Some(mine) = mine else {
      return false;
   };
   let native = source.fetch_lyrics(track).await;
   if STATE.with_borrow(|state| mine != state.loads) {
      return false;
   }
   let found = match native {
      Some(lines) => Ok(Some(lines)),
      None => fetch(track, mine).await,
   };
   if STATE.with_borrow(|state| mine != state.loads) {
      return false;
   }
   match found {
      Ok(found) => {
         STATE.with_borrow_mut(|state| state.shown = Some((key, found)));
         true
      },
      Err(err) => {
         write(Level::Warn, &format!("lyrics: {err}"));
         STATE.with_borrow_mut(|state| {
            state.loaded_for = None;
            state.failed_for = Some(key);
            state.retry_at = (now() + RETRY_MS).max(state.paused_until);
         });
         false
      },
   }
}
