//! Music controls and synced lyrics above your account, for the source picked in the settings:
//! Spotify (through the account connected to Discord), Jellyfin or Cider.

mod cider;
mod jellyfin;
mod lyrics;
mod player;
mod spotify;

use std::cell::RefCell;

use sunbird::plugin::{
   host::{
      defer,
      now,
      running_on,
      sleep,
   },
   log::{
      Level,
      write,
   },
   settings::{
      self,
      Choice,
      Kind,
      Select,
      Spec,
      SwitchSpec,
      Value,
   },
   types::{
      Icon,
      Place,
      Platform,
   },
   ui::{
      Panel,
      PanelButton,
      PanelProgress,
      UserPanel,
      add_user_panel,
      toast,
   },
};

use unicode_segmentation::UnicodeSegmentation;

use crate::{
   exports::sunbird::plugin::ui_handler::Event,
   player::{
      Failure,
      Player,
      Previous,
      Repeat,
      Track,
   },
};

const POLL_MS: u64 = 5_000;
const TICK_MS: u32 = 1_000;
const CIDER_TICK_MS: u32 = 250;
const CIDER_POSITION_MS: u64 = 1_000;
/// How long to wait before asking again when the source isn't set up or refuses.
const BACKOFF_MS: u64 = 5 * 60_000;
/// Source settings change with every key typed, so wait until typing stops.
const TYPING_MS: u64 = 2_000;
/// How long a source takes to report the new state after it acts.
const SETTLE_MS: u32 = 400;
/// About what fits across the panel at the sidebar's usual width.
const WRAP_CHARS: usize = 30;
/// The player's title and artist line scroll sideways when they don't fit, a step every
/// `MARQUEE_MS`, resting at the start for `MARQUEE_HOLD` steps each time round. The panel only
/// takes text, so a step is a whole character; short, evenly spaced steps read smoothest.
const MARQUEE_MS: u64 = 150;
const MARQUEE_HOLD: usize = 13;
const MARQUEE_GAP: &str = "     ";

#[derive(Clone, Copy, sunbird_sdk::Tag)]
enum Hook {
   Watch,
   Scroll,
   Lyrics,
   Shuffle,
   Previous,
   Toggle,
   Next,
   Repeat,
}

// Settings. The keys still say Spotify from before there were other sources, and match the JS
// version's, so saved choices carry over.

fn switch(key: &str, default: bool) -> Spec {
   setting(key, Kind::Switch(SwitchSpec {
      default,
      holds: None,
   }))
}

fn select(key: &str, options: &[(&str, &str)], default: &str) -> Spec {
   setting(key, Kind::Select(Select {
      options: options
         .iter()
         .map(|(value, label)| {
            Choice {
               value: (*value).to_owned(),
               label: (*label).to_owned(),
            }
         })
         .collect(),
      default: default.to_owned(),
   }))
}

fn setting(key: &str, kind: Kind) -> Spec {
   let (title, description) = match key {
      "provider" => ("Music source", None),
      "jellyfinServer" => (
         "Jellyfin server",
         Some("Its address, like https://jellyfin.example.com"),
      ),
      "jellyfinApiKey" => (
         "Jellyfin API key",
         Some("Made on the server under Dashboard > API Keys"),
      ),
      "jellyfinUser" => (
         "Jellyfin user",
         Some("Follow only this user's music, best on a server you share"),
      ),
      "ciderPort" => (
         "Cider port",
         Some("The port set in Cider's Connectivity settings"),
      ),
      "ciderApiToken" => (
         "Cider API token",
         Some("Made in Cider under Settings > Connectivity > API Tokens with Playback access"),
      ),
      "showSpotifyControls" => (
         "Show music controls",
         Some("The player above your account (desktop only)"),
      ),
      "showSpotifyLyrics" => (
         "Show lyrics",
         Some("The current line of the song's lyrics, next to the player"),
      ),
      "scrollTitles" => (
         "Scroll long titles",
         Some(
            "Scroll a song title or artist that doesn't fit. Each step redraws Discord's window, so \
             turn it off if Discord lags while one scrolls; long ones are cut short then.",
         ),
      ),
      "lyricsPosition" => ("Position of the lyrics", None),
      "showMusicNoteOnNoLyrics" => (
         "Music note without lyrics",
         Some("Show a music note when no lyrics are found"),
      ),
      "lyricDelay" => (
         "Lyric delay",
         Some("Milliseconds to delay the lyrics by (negative shows them earlier)"),
      ),
      "previousButtonRestartsTrack" => (
         "Previous restarts the song",
         Some("Pressing previous after 3 seconds starts the song over"),
      ),
      "idleTimeout" => (
         "Hide when idle",
         Some("Hide the panels once the music has been paused or stopped this long"),
      ),
      _ => ("Purge the lyrics cache", None),
   };
   Spec {
      key: key.to_owned(),
      title: title.to_owned(),
      description: description.map(str::to_owned),
      kind,
   }
}

fn define_settings() {
   settings::define(&[
      select(
         "provider",
         &[
            ("spotify", "Spotify (connected to Discord)"),
            ("jellyfin", "Jellyfin"),
            ("cider", "Cider"),
         ],
         "spotify",
      ),
      setting("jellyfinServer", Kind::Text(String::new())),
      setting("jellyfinApiKey", Kind::Secret(String::new())),
      setting("jellyfinUser", Kind::Text(String::new())),
      setting("ciderPort", Kind::Number(10767.0)),
      setting("ciderApiToken", Kind::Secret(String::new())),
      switch("showSpotifyControls", true),
      switch("showSpotifyLyrics", false),
      switch("scrollTitles", true),
      select(
         "lyricsPosition",
         &[
            ("below", "Below the player"),
            ("above", "Above the player"),
         ],
         "below",
      ),
      switch("showMusicNoteOnNoLyrics", true),
      setting("lyricDelay", Kind::Number(0.0)),
      switch("previousButtonRestartsTrack", true),
      select(
         "idleTimeout",
         &[
            ("0", "Never"),
            ("1", "After 1 minute"),
            ("5", "After 5 minutes"),
            ("15", "After 15 minutes"),
            ("30", "After 30 minutes"),
         ],
         "5",
      ),
      setting("purgeLyricsCache", Kind::Button(None)),
   ]);
}

fn on(key: &str) -> bool {
   matches!(settings::get(key), Value::Switch(true))
}

fn text(key: &str) -> String {
   match settings::get(key) {
      Value::Text(text) => text,
      _ => String::new(),
   }
}

fn number(key: &str) -> f64 {
   match settings::get(key) {
      Value::Number(number) => number,
      Value::Text(text) => text.trim().parse().unwrap_or(0.0),
      _ => 0.0,
   }
}

fn controls_on() -> bool {
   on("showSpotifyControls")
}

fn lyrics_on() -> bool {
   on("showSpotifyLyrics")
}

// The source picked in the settings.

#[derive(Clone, Copy)]
enum Source {
   Spotify,
   Jellyfin,
   Cider,
}

fn source() -> Source {
   match text("provider").as_str() {
      "jellyfin" => Source::Jellyfin,
      "cider" => Source::Cider,
      _ => Source::Spotify,
   }
}

fn jellyfin_config() -> jellyfin::Config {
   jellyfin::Config {
      server:  text("jellyfinServer"),
      api_key: text("jellyfinApiKey"),
      user:    text("jellyfinUser"),
   }
}

fn cider_config() -> cider::Config {
   cider::Config {
      port:      number("ciderPort"),
      api_token: text("ciderApiToken"),
   }
}

impl Source {
   const fn name(self) -> &'static str {
      match self {
         Self::Spotify => "Spotify",
         Self::Jellyfin => "Jellyfin",
         Self::Cider => "Cider",
      }
   }

   async fn fetch_player(self) -> Result<Option<Player>, Failure> {
      match self {
         Self::Spotify => spotify::fetch_player().await,
         Self::Jellyfin => jellyfin::fetch_player(&jellyfin_config()).await,
         Self::Cider => cider_config().fetch_player().await,
      }
   }

   async fn fetch_lyrics(self, track: &Track) -> Option<Vec<lyrics::Line>> {
      match self {
         Self::Cider => cider_config().fetch_lyrics(track).await,
         _ => None,
      }
   }

   async fn act(self, hook: Hook) -> Result<(), Failure> {
      let (playing, shuffle, repeat, previous) = STATE.with_borrow(|state| {
         let player = state.player.as_ref();
         (
            player.is_some_and(|player| player.is_playing),
            player.and_then(|player| player.shuffle).unwrap_or(false),
            player.and_then(|player| player.repeat).unwrap_or(Repeat::Off),
            player.and_then(|player| player.previous),
         )
      });
      let restart = previous == Some(Previous::Restart)
         || (on("previousButtonRestartsTrack") && position() > 3000.0);
      match (self, hook) {
         (Self::Spotify, Hook::Toggle) if playing => spotify::pause().await,
         (Self::Spotify, Hook::Toggle) => spotify::play().await,
         (Self::Spotify, Hook::Next) => spotify::next().await,
         (Self::Spotify, Hook::Previous) if restart => spotify::restart().await,
         (Self::Spotify, Hook::Previous) => spotify::previous().await,
         (Self::Spotify, Hook::Shuffle) => spotify::set_shuffle(!shuffle).await,
         (Self::Spotify, Hook::Repeat) => spotify::set_repeat(repeat.next()).await,
         (Self::Jellyfin, Hook::Toggle) if playing => jellyfin::pause(&jellyfin_config()).await,
         (Self::Jellyfin, Hook::Toggle) => jellyfin::play(&jellyfin_config()).await,
         (Self::Jellyfin, Hook::Next) => jellyfin::next(&jellyfin_config()).await,
         (Self::Jellyfin, Hook::Previous) if restart => jellyfin::restart(&jellyfin_config()).await,
         (Self::Jellyfin, Hook::Previous) => jellyfin::previous(&jellyfin_config()).await,
         (Self::Jellyfin, Hook::Shuffle) => jellyfin::set_shuffle(&jellyfin_config(), !shuffle).await,
         (Self::Jellyfin, Hook::Repeat) => jellyfin::set_repeat(&jellyfin_config(), repeat.next()).await,
         (Self::Cider, Hook::Toggle) if playing => cider_config().pause().await,
         (Self::Cider, Hook::Toggle) => cider_config().play().await,
         (Self::Cider, Hook::Next) => cider_config().next().await,
         (Self::Cider, Hook::Previous) if restart => cider_config().restart().await,
         (Self::Cider, Hook::Previous) => cider_config().previous().await,
         (Self::Cider, Hook::Shuffle) => cider_config().set_shuffle(!shuffle).await,
         (Self::Cider, Hook::Repeat) => cider_config().set_repeat(repeat.next()).await,
         (_, Hook::Watch | Hook::Scroll | Hook::Lyrics) => Ok(()),
      }
   }
}

fn message(failure: &Failure) -> String {
   match failure {
      Failure::User(message) | Failure::Unavailable(message) | Failure::RateLimited { message, .. } => {
         message.clone()
      },
      Failure::Other(detail) => {
         write(Level::Error, detail);
         format!(
            "Something went wrong talking to {}, see the log.",
            source().name()
         )
      },
   }
}

// What the source last said, and when, so the position can run on between checks.

#[derive(Default)]
struct State {
   player:      Option<Player>,
   fetched_at:  u64,
   /// When playback last stopped, or `None` while something plays.
   idle_since:  Option<u64>,
   /// Refreshes overlap (a poll and the one after a button press), so only the newest one
   /// started publishes its answer or its failure.
   refreshes:   u64,
   next_check:  u64,
   /// What the last backoff was for, so a lasting problem is reported once.
   reported:    Option<String>,
   marquee:     usize,
   /// The song the marquee belongs to, so a new song starts from its beginning.
   marquee_for: Option<String>,
}

/// The panels above the account row. Panels draw in the order they were added, so the lyrics
/// panel is added before or after the player to follow the position setting.
#[derive(Default)]
struct Panels {
   player: Option<UserPanel>,
   lyrics: Option<UserPanel>,
}

thread_local! {
   static STATE: RefCell<State> = RefCell::default();
   static PANELS: RefCell<Panels> = RefCell::default();
}

/// The panels draw on desktop only; on phones nothing is polled or looked up.
fn draws() -> bool {
   matches!(
      running_on(),
      Platform::Windows | Platform::Linux | Platform::Macos
   )
}

fn idle() -> bool {
   let minutes = text("idleTimeout").parse::<u64>().unwrap_or(0);
   let since = STATE.with_borrow(|state| state.idle_since);
   minutes > 0 && since.is_some_and(|since| now().saturating_sub(since) >= minutes * 60_000)
}

fn note_activity(state: &mut State) {
   if state.player.as_ref().is_some_and(|player| player.is_playing) {
      state.idle_since = None;
   } else {
      state.idle_since.get_or_insert_with(now);
   }
}

fn current_track() -> Option<Track> {
   STATE.with_borrow(|state| state.player.as_ref().and_then(|player| player.item.clone()))
}

fn position() -> f64 {
   STATE.with_borrow(|state| {
      let Some(player) = &state.player else {
         return 0.0;
      };
      let Some(track) = &player.item else {
         return 0.0;
      };
      // Clamped, so a clock set back doesn't run the position backwards.
      let elapsed = if player.is_playing {
         now().saturating_sub(state.fetched_at)
      } else {
         0
      };
      // Cider reports the same position between its roughly one-second clock updates.
      let since_sample = if cider_lyrics_on() {
         elapsed.min(CIDER_POSITION_MS)
      } else {
         elapsed
      };
      #[expect(clippy::cast_precision_loss, reason = "milliseconds since the last check")]
      let since_sample = since_sample as f64;
      track
         .duration_ms
         .min(player.progress_ms.unwrap_or(0.0) + since_sample)
   })
}

fn repeated_position(last: Option<&Player>, next: Option<&Player>) -> bool {
   let (Some(last), Some(next)) = (last, next) else {
      return false;
   };
   last.is_playing
      && next.is_playing
      && last.progress_ms.is_some()
      && last.progress_ms == next.progress_ms
      && last
         .item
         .as_ref()
         .zip(next.item.as_ref())
         .is_some_and(|(last, next)| last.key() == next.key())
}

/// Lets each song's lookup run on its own, so a slow request from an earlier song can finish
/// without holding up the controls or the next song's lyrics.
fn queue_lyrics() {
   let track = current_track();
   if lyrics::follow(track.as_ref()) && lyrics_on() {
      defer(Hook::Lyrics.into(), 0);
   }
}

async fn fetch_lyrics() {
   if lyrics_on()
      && let Some(track) = current_track()
      && lyrics::load(&track, source()).await
   {
      draw();
   }
}

/// Asks the source what plays now. `Ok(false)` when a newer refresh started meanwhile and this
/// one's answer was dropped.
async fn refresh() -> Result<bool, Failure> {
   let checked_at = now();
   let mine = STATE.with_borrow_mut(|state| {
      state.refreshes += 1;
      state.refreshes
   });
   let next = source().fetch_player().await;
   if STATE.with_borrow(|state| state.refreshes) != mine {
      return Ok(false);
   }
   let next = next?;
   let cider_lyrics = cider_lyrics_on();
   STATE.with_borrow_mut(|state| {
      if !cider_lyrics || !repeated_position(state.player.as_ref(), next.as_ref()) {
         state.fetched_at = now();
      }
      if cider_lyrics {
         let poll = if next.as_ref().is_some_and(|player| player.is_playing) {
            u64::from(CIDER_TICK_MS)
         } else {
            POLL_MS
         };
         state.next_check = checked_at + poll;
      }
      state.player = next;
      note_activity(state);
   });
   queue_lyrics();
   draw();
   Ok(true)
}

async fn press(hook: Hook) {
   let acted = source().act(hook).await;
   if let Err(failure) = &acted {
      toast(&message(failure));
   }
   // Sources report the new state a moment after they act, and one that refused can have acted
   // anyway, so the panel catches up either way.
   sleep(SETTLE_MS).await;
   if let Err(failure) = refresh().await
      && acted.is_ok()
   {
      toast(&message(&failure));
   }
}

// Drawing.

fn clock(ms: f64) -> String {
   #[expect(
      clippy::cast_possible_truncation,
      clippy::cast_sign_loss,
      reason = "a song's length in seconds"
   )]
   let total = (ms / 1000.0).floor().max(0.0) as u64;
   format!("{}:{:02}", total / 60, total % 60)
}

fn grapheme_count(text: &str) -> usize {
   text.graphemes(true).count()
}

/// Breaks `text` between words into lines of at most `WRAP_CHARS`, and a longer word on its own.
fn wrap(text: &str) -> String {
   let mut lines = Vec::new();
   let mut line = String::new();
   for word in text.split_whitespace() {
      if !line.is_empty() && grapheme_count(&line) + 1 + grapheme_count(word) > WRAP_CHARS {
         lines.push(std::mem::take(&mut line));
         line.push_str(word);
      } else {
         if !line.is_empty() {
            line.push(' ');
         }
         line.push_str(word);
      }
      while let Some((cut, _)) = line.grapheme_indices(true).nth(WRAP_CHARS) {
         let rest = line.split_off(cut);
         lines.push(std::mem::replace(&mut line, rest));
      }
   }
   if !line.is_empty() {
      lines.push(line);
   }
   lines.join("\n")
}

/// A `WRAP_CHARS` window onto `text` looping round, or `text` itself when it fits. With scrolling
/// off, `text` cut short.
fn marquee(text: &str, step: usize) -> String {
   if grapheme_count(text) <= WRAP_CHARS {
      return text.to_owned();
   }
   if !on("scrollTitles") {
      return text.graphemes(true).take(WRAP_CHARS - 1).chain(["\u{2026}"]).collect();
   }
   let round = text
      .graphemes(true)
      .chain(MARQUEE_GAP.graphemes(true))
      .collect::<Vec<_>>();
   let offset = (step % (round.len() + MARQUEE_HOLD)).saturating_sub(MARQUEE_HOLD);
   round
      .iter()
      .chain(round.iter())
      .skip(offset)
      .take(WRAP_CHARS)
      .copied()
      .collect()
}

fn player_text(track: &Track) -> (String, String) {
   let album = track
      .album
      .as_ref()
      .map_or_default(|album| format!(" · on {album}"));
   (
      track.name.clone(),
      format!("by {}{album}", track.artists()),
   )
}

fn svg(path: &str) -> Icon {
   Icon::Svg(format!(
      r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="{path}"/></svg>"#
   ))
}

const SHUFFLE: &str = "M10.59 9.17 5.41 4 4 5.41l5.17 5.17zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04z";
const PREVIOUS: &str = "M6 6h2v12H6zm3.5 6 8.5 6V6z";
const PLAY: &str = "M8 5v14l11-7z";
const PAUSE: &str = "M6 19h4V5H6zm8-14v14h4V5z";
const NEXT: &str = "M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z";
const REPEAT: &str = "M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z";
const REPEAT_ONE: &str = "M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2zm-4-2V9h-1l-2 1v1h1.5v4z";

fn button(hook: Hook, label: &str, icon: &str, active: bool) -> PanelButton {
   PanelButton {
      tag: hook.into(),
      label: label.to_owned(),
      icon: Some(svg(icon)),
      active,
   }
}

/// Only what the source can do: none for a player it can't control, and no shuffle, repeat or
/// previous where it can't do them.
fn buttons(player: &Player) -> Vec<PanelButton> {
   if !player.controllable {
      return Vec::new();
   }
   let mut shown = Vec::new();
   if let Some(shuffle) = player.shuffle {
      shown.push(button(Hook::Shuffle, "Shuffle", SHUFFLE, shuffle));
   }
   if player.previous.is_some() {
      shown.push(button(Hook::Previous, "Previous", PREVIOUS, false));
   }
   shown.push(if player.is_playing {
      button(Hook::Toggle, "Pause", PAUSE, false)
   } else {
      button(Hook::Toggle, "Play", PLAY, false)
   });
   shown.push(button(Hook::Next, "Next", NEXT, false));
   if let Some(repeat) = player.repeat {
      let icon = if repeat == Repeat::Track {
         REPEAT_ONE
      } else {
         REPEAT
      };
      shown.push(button(Hook::Repeat, "Repeat", icon, repeat != Repeat::Off));
   }
   shown
}

fn player_content() -> Option<Panel> {
   let player = STATE.with_borrow(|state| state.player.clone())?;
   let track = player.item.clone()?;
   let at = position();
   let key = track.key();
   let step = STATE.with_borrow_mut(|state| {
      if state.marquee_for.as_ref() != Some(&key) {
         state.marquee_for = Some(key);
         state.marquee = 0;
      }
      state.marquee
   });
   let (title, subtitle) = player_text(&track);
   #[expect(clippy::cast_possible_truncation, reason = "a fraction from 0 to 1")]
   let value = if track.duration_ms > 0.0 {
      (at / track.duration_ms) as f32
   } else {
      0.0
   };
   Some(Panel {
      image: track.art.clone(),
      title: marquee(&title, step),
      subtitle: marquee(&subtitle, step),
      progress: Some(PanelProgress {
         value,
         start: clock(at),
         end: clock(track.duration_ms),
      }),
      buttons: buttons(&player),
   })
}

/// The line playing now and the one after it.
fn current_line() -> (String, String) {
   let note = if on("showMusicNoteOnNoLyrics") {
      "♪"
   } else {
      ""
   };
   let Some(lines) = current_track().and_then(|track| lyrics::shown(&track)) else {
      return (note.to_owned(), String::new());
   };
   let at = position() - number("lyricDelay");
   let index = lines.iter().rposition(|line| line.time <= at);
   let text = |at: usize| {
      lines.get(at).map_or_else(String::new, |line| {
         if line.text.is_empty() || line.text == "♪" {
            "♪".to_owned()
         } else {
            line.text.clone()
         }
      })
   };
   match index {
      None => (note.to_owned(), text(0)),
      Some(index) => (text(index), text(index + 1)),
   }
}

fn lyrics_content() -> Option<Panel> {
   current_track()?;
   let (now, next) = current_line();
   let title = wrap(&now);
   Some(Panel {
      image: None,
      title: if title.is_empty() { " ".to_owned() } else { title },
      subtitle: wrap(&next),
      progress: None,
      buttons: Vec::new(),
   })
}

fn draw() {
   let (player, lyrics) = if idle() {
      (None, None)
   } else {
      (
         controls_on().then(player_content).flatten(),
         lyrics_on().then(lyrics_content).flatten(),
      )
   };
   PANELS.with_borrow(|panels| {
      if let Some(panel) = &panels.player {
         panel.update(player.as_ref());
      }
      if let Some(panel) = &panels.lyrics {
         panel.update(lyrics.as_ref());
      }
   });
}

fn add_panel(shown: bool) -> Option<UserPanel> {
   if !shown {
      return None;
   }
   add_user_panel(None)
      .inspect_err(|err| write(Level::Warn, &format!("no user panel: {}", err.name())))
      .ok()
}

/// Takes the panels down and puts them up again in the order the settings ask for. Each stays
/// hidden until there is something to show.
fn rebuild() {
   PANELS.with_borrow_mut(|panels| {
      *panels = Panels::default();
      if text("lyricsPosition") == "above" {
         panels.lyrics = add_panel(lyrics_on());
         panels.player = add_panel(controls_on());
      } else {
         panels.player = add_panel(controls_on());
         panels.lyrics = add_panel(lyrics_on());
      }
   });
   queue_lyrics();
   draw();
}

/// After the source or its settings change: drops what the old one said, and any answer still
/// on its way from it, and asks the new one after `wait` instead of after a backoff.
fn switch_source(wait: u64) {
   STATE.with_borrow_mut(|state| {
      state.refreshes += 1;
      state.player = None;
      state.idle_since = None;
      state.next_check = now() + wait;
      state.reported = None;
   });
   lyrics::reset_loaded();
   draw();
}

fn cider_lyrics_on() -> bool {
   lyrics_on() && matches!(source(), Source::Cider)
}

async fn watch() {
   loop {
      if controls_on() || lyrics_on() {
         if now() >= STATE.with_borrow(|state| state.next_check) {
            STATE.with_borrow_mut(|state| state.next_check = now() + POLL_MS);
            match refresh().await {
               Ok(true) => STATE.with_borrow_mut(|state| state.reported = None),
               Ok(false) => {},
               Err(failure) => {
                  STATE.with_borrow_mut(|state| {
                     state.player = None;
                     note_activity(state);
                  });
                  lyrics::follow(None);
                  draw();
                  report(failure);
               },
            }
         } else if STATE.with_borrow(|state| {
            state.player.as_ref().is_some_and(|player| player.is_playing)
               || (!cider_lyrics_on() && state.idle_since.is_some())
         }) {
            draw();
         }
      }
      let playing = STATE.with_borrow(|state| state.player.as_ref().is_some_and(|player| player.is_playing));
      sleep(if playing && cider_lyrics_on() { CIDER_TICK_MS } else { TICK_MS }).await;
   }
}

/// Waits out rate limits quietly. Connection failures use the normal poll delay. Problems
/// the user can fix are shown once and retried much later.
fn report(failure: Failure) {
   let backoff = if matches!(failure, Failure::Unavailable(_)) {
      POLL_MS
   } else {
      BACKOFF_MS
   };
   match failure {
      Failure::RateLimited { until, .. } => {
         STATE.with_borrow_mut(|state| state.next_check = state.next_check.max(until));
      },
      Failure::User(message) | Failure::Unavailable(message) => {
         let fresh = STATE.with_borrow_mut(|state| {
            state.next_check = now() + backoff;
            let fresh = state.reported.as_ref() != Some(&message);
            state.reported = Some(message.clone());
            fresh
         });
         if fresh {
            write(Level::Warn, &message);
            toast(&message);
         }
      },
      Failure::Other(detail) => write(Level::Debug, &detail),
   }
}

/// Moves the player's marquee on between the loop's ticks, redrawing only the player and only
/// while its text overflows. Steps keep to a fixed beat, so a late wake-up or a slow update
/// doesn't push the rest back.
async fn scroll() {
   let mut due = now();
   loop {
      due += MARQUEE_MS;
      // After a long stall (a suspended machine), start the beat over rather than catch up.
      if due < now() {
         due = now() + MARQUEE_MS;
      }
      #[expect(clippy::cast_possible_truncation, reason = "at most one step")]
      sleep(due.saturating_sub(now()) as u32).await;
      let Some(track) = current_track() else {
         continue;
      };
      if !controls_on() || idle() || !on("scrollTitles") {
         continue;
      }
      let (title, subtitle) = player_text(&track);
      if grapheme_count(&title) <= WRAP_CHARS && grapheme_count(&subtitle) <= WRAP_CHARS {
         continue;
      }
      STATE.with_borrow_mut(|state| state.marquee += 1);
      let panel = player_content();
      PANELS.with_borrow(|panels| {
         if let Some(player) = &panels.player {
            player.update(panel.as_ref());
         }
      });
   }
}

struct MusicControls;

#[sunbird_sdk::plugin(
   tags: Hook,
   grants: [discord_read, http],
   description: "Spotify, Jellyfin or Cider controls and lyrics above your account, like MusicControls",
   version: "0.3.2",
   author: "verstummter",
   // 0.6.8, the first Sunbird whose panels draw cover art without crashing on Discord 2383+.
   min_sunbird: "2026.12.04.0009",
)]
impl Plugin for MusicControls {
   async fn init() -> Result<(), String> {
      define_settings();
      if !draws() {
         write(Level::Info, "the player only draws on desktop");
         return Ok(());
      }
      rebuild();
      defer(Hook::Watch.into(), 0);
      defer(Hook::Scroll.into(), 0);
      Ok(())
   }

   async fn deferred(tag: Hook, _id: u64) {
      match tag {
         Hook::Watch => watch().await,
         Hook::Scroll => scroll().await,
         Hook::Lyrics => fetch_lyrics().await,
         _ => {},
      }
   }

   async fn ui_event(tag: Hook, event: Event, _place: Place) {
      if matches!(event, Event::Press) {
         press(tag).await;
      }
   }

   async fn setting_changed(key: String, _value: Value) {
      if !draws() {
         return;
      }
      match key.as_str() {
         "provider" => switch_source(0),
         "jellyfinServer" | "jellyfinApiKey" | "jellyfinUser" => {
            if matches!(source(), Source::Jellyfin) {
               switch_source(TYPING_MS);
            }
         },
         "ciderPort" | "ciderApiToken" => {
            if matches!(source(), Source::Cider) {
               switch_source(TYPING_MS);
            }
         },
         "showSpotifyControls" | "showSpotifyLyrics" | "lyricsPosition" => rebuild(),
         "showMusicNoteOnNoLyrics" | "lyricDelay" | "idleTimeout" | "scrollTitles" => draw(),
         _ => {},
      }
   }

   async fn setting_pressed(key: String) {
      if key == "purgeLyricsCache" {
         lyrics::purge();
         queue_lyrics();
         draw();
         toast("Lyrics cache purged");
      }
   }
}
