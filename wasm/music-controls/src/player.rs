//! What every music source reports and does, in the plugin's own terms, so the panels and
//! lyrics don't care where the music comes from.

use std::fmt::Write;

use crate::sunbird::plugin::json::{
   Kind,
   Value,
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Repeat {
   Off,
   Context,
   Track,
}

impl Repeat {
   /// The mode the repeat button moves on to.
   pub const fn next(self) -> Self {
      match self {
         Self::Off => Self::Context,
         Self::Context => Self::Track,
         Self::Track => Self::Off,
      }
   }
}

#[derive(Clone)]
pub struct Track {
   pub id:          Option<String>,
   pub name:        String,
   pub duration_ms: f64,
   pub artists:     Vec<String>,
   pub album:       Option<String>,
   /// The cover art's URL.
   pub art:         Option<String>,
}

impl Track {
   pub fn artists(&self) -> String {
      self.artists.join(", ")
   }

   /// What the lyrics are kept under.
   pub fn key(&self) -> String {
      self
         .id
         .clone()
         .unwrap_or_else(|| format!("{} {}", self.artists(), self.name))
   }
}

/// What previous does.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Previous {
   Skip,
   /// Starts the song over, where the player can't skip back.
   Restart,
}

#[derive(Clone)]
pub struct Player {
   pub is_playing:   bool,
   pub progress_ms:  Option<f64>,
   /// `None` when the source can't change it, which hides its button.
   pub shuffle:      Option<bool>,
   pub repeat:       Option<Repeat>,
   /// `None` when the player can do neither, which hides its button.
   pub previous:     Option<Previous>,
   /// False when the source shows what plays but can't be controlled, which hides the buttons.
   pub controllable: bool,
   pub item:         Option<Track>,
}

pub enum Failure {
   /// A problem the user can act on; its message is shown as is.
   User(String),
   /// The source may be starting or restarting, so try again on the normal poll.
   Unavailable(String),
   /// The source answered 429; every request waits out the pause, which ends at `until`.
   RateLimited { message: String, until: u64 },
   /// Anything else, like Discord having no session yet right after start, retried soon.
   Other(String),
}

impl Failure {
   pub fn user(message: impl Into<String>) -> Self {
      Self::User(message.into())
   }

   pub fn other(message: impl Into<String>) -> Self {
      Self::Other(message.into())
   }
}

// Readers for what the sources, Discord and LRCLIB send. A key that is missing and one that
// holds `null` both read as `None`.

pub fn field(value: &Value, key: &str) -> Option<Value> {
   value.get(key).filter(|found| found.kind() != Kind::Null)
}

pub fn is_object(value: &Value) -> bool {
   value.kind() == Kind::Object
}

pub fn object(value: &Value, key: &str) -> Option<Value> {
   field(value, key).filter(is_object)
}

pub fn text(value: &Value, key: &str) -> Option<String> {
   field(value, key).and_then(|found| found.text())
}

pub fn number(value: &Value, key: &str) -> Option<f64> {
   field(value, key).and_then(|found| found.number())
}

pub fn boolean(value: &Value, key: &str) -> Option<bool> {
   field(value, key).and_then(|found| found.boolean())
}

/// An array's items, or `None` for anything else.
pub fn items(value: &Value, key: &str) -> Option<Vec<Value>> {
   field(value, key)
      .filter(|found| found.kind() == Kind::Array)
      .map(|found| found.items())
}

/// The strings in an array, skipping anything else.
pub fn strings(value: &Value, key: &str) -> Vec<String> {
   items(value, key)
      .unwrap_or_default()
      .iter()
      .filter_map(Value::text)
      .collect()
}

pub fn parse(body: &[u8]) -> Option<Value> {
   Value::parse(&String::from_utf8_lossy(body))
}

/// `value` escaped like JavaScript's `encodeURIComponent`, for a query value or a path part.
pub fn encode(value: &str) -> String {
   let mut out = String::with_capacity(value.len());
   for byte in value.bytes() {
      if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
         out.push(char::from(byte));
      } else {
         let _ = write!(out, "%{byte:02X}");
      }
   }
   out
}

/// `name=value` pairs joined with `&`, each value escaped.
pub fn query(fields: &[(&str, &str)]) -> String {
   fields
      .iter()
      .map(|(name, value)| format!("{name}={}", encode(value)))
      .collect::<Vec<_>>()
      .join("&")
}
