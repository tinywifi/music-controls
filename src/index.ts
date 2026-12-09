// Music controls and synced lyrics above your account, for the source picked in the settings:
// Spotify (through the account connected to Discord), Jellyfin or Cider.

import { countGraphemes, splitGraphemes } from "unicode-segmenter/grapheme";

import { cider } from "./cider";
import { jellyfin } from "./jellyfin";
import { isObject, ProviderError, RateLimited, Unavailable, type Line, type Player, type Provider, type Repeat, type Track } from "./player";
import { spotify } from "./spotify";

const LYRICS = "https://lrclib.net/api";
const POLL_MS = 5_000;
const TICK_MS = 1_000;
const CIDER_TICK_MS = 250;
const CIDER_POSITION_MS = 1_000;
// How long to wait before asking again when the source isn't set up or refuses.
const BACKOFF_MS = 5 * 60_000;
const LYRICS_KEPT = 20;
// How long to wait before asking LRCLIB again for a song it failed to answer for.
const LYRICS_RETRY_MS = 60_000;
// How long every request to LRCLIB waits after it answers 429. Phoenix's fetch doesn't expose
// Retry-After, so this is a conservative guess.
const LRCLIB_PAUSE_MS = 60_000;
// The panels draw on desktop only; on phones nothing is polled or looked up.
const DRAWS = phoenix.platform === "windows" || phoenix.platform === "linux" || phoenix.platform === "macos";

// The keys still say Spotify from before there were other sources, so saved choices carry over.
const settings = phoenix.settings.define({
  provider: {
    type: "select",
    title: "Music source",
    options: [
      { value: "spotify", label: "Spotify (connected to Discord)" },
      { value: "jellyfin", label: "Jellyfin" },
      { value: "cider", label: "Cider" },
    ],
    default: "spotify",
    onChange: () => switchSource(),
  },
  jellyfinServer: {
    type: "text",
    title: "Jellyfin server",
    description: "Its address, like https://jellyfin.example.com",
    default: "",
    onChange: () => jellyfinChanged(),
  },
  jellyfinApiKey: {
    type: "secret",
    title: "Jellyfin API key",
    description: "Made on the server under Dashboard > API Keys",
    default: "",
    onChange: () => jellyfinChanged(),
  },
  jellyfinUser: {
    type: "text",
    title: "Jellyfin user",
    description: "Follow only this user's music, best on a server you share",
    default: "",
    onChange: () => jellyfinChanged(),
  },
  ciderPort: {
    type: "number",
    title: "Cider port",
    description: "The port set in Cider's Connectivity settings",
    default: 10767,
    onChange: () => ciderChanged(),
  },
  ciderApiToken: {
    type: "secret",
    title: "Cider API token",
    description: "Made in Cider under Settings > Connectivity > API Tokens with Playback access",
    default: "",
    onChange: () => ciderChanged(),
  },
  showSpotifyControls: {
    type: "switch",
    title: "Show music controls",
    description: "The player above your account (desktop only)",
    default: true,
    onChange: () => rebuild(),
  },
  showSpotifyLyrics: {
    type: "switch",
    title: "Show lyrics",
    description: "The current line of the song's lyrics, next to the player",
    default: false,
    onChange: () => rebuild(),
  },
  scrollTitles: {
    type: "switch",
    title: "Scroll long titles",
    description:
      "Scroll a song title or artist that doesn't fit. Each step redraws Discord's window, so turn it off if Discord lags while one scrolls; long ones are cut short then.",
    default: true,
    onChange: () => draw(),
  },
  lyricsPosition: {
    type: "select",
    title: "Position of the lyrics",
    options: [
      { value: "below", label: "Below the player" },
      { value: "above", label: "Above the player" },
    ],
    default: "below",
    onChange: () => rebuild(),
  },
  showMusicNoteOnNoLyrics: {
    type: "switch",
    title: "Music note without lyrics",
    description: "Show a music note when no lyrics are found",
    default: true,
    onChange: () => draw(),
  },
  lyricDelay: {
    type: "number",
    title: "Lyric delay",
    description: "Milliseconds to delay the lyrics by (negative shows them earlier)",
    default: 0,
    onChange: () => draw(),
  },
  previousButtonRestartsTrack: {
    type: "switch",
    title: "Previous restarts the song",
    description: "Pressing previous after 3 seconds starts the song over",
    default: true,
  },
  idleTimeout: {
    type: "select",
    title: "Hide when idle",
    description: "Hide the panels once the music has been paused or stopped this long",
    options: [
      { value: "0", label: "Never" },
      { value: "1", label: "After 1 minute" },
      { value: "5", label: "After 5 minutes" },
      { value: "15", label: "After 15 minutes" },
      { value: "30", label: "After 30 minutes" },
    ],
    default: "5",
    onChange: () => draw(),
  },
  purgeLyricsCache: {
    type: "button",
    title: "Purge the lyrics cache",
    onPress() {
      lyricsCache.clear();
      cacheGeneration++;
      resetLyrics();
      phoenix.ui.toast("Lyrics cache purged");
      draw();
      void loadLyrics();
    },
  },
});

const jellyfinSource = jellyfin(() => ({
  server: settings.jellyfinServer,
  apiKey: settings.jellyfinApiKey,
  user: settings.jellyfinUser,
}));

const ciderSource = cider(() => ({
  port: settings.ciderPort,
  apiToken: settings.ciderApiToken,
}));

function provider(): Provider {
  if (settings.provider === "cider") return ciderSource;
  return settings.provider === "jellyfin" ? jellyfinSource : spotify;
}

function message(err: unknown): string {
  if (err instanceof ProviderError) return err.message;
  phoenix.log.error("music-controls:", err);
  return `Something went wrong talking to ${provider().name}, see the log.`;
}

// What the source last said, and when, so the position can run on between checks.

let state: Player | null = null;
let fetchedAt = 0;
// When playback last stopped, or null while something plays.
let idleSince: number | null = null;

function idle(): boolean {
  const minutes = Number(settings.idleTimeout) || 0;
  return minutes > 0 && idleSince !== null && Date.now() - idleSince >= minutes * 60_000;
}

function noteActivity() {
  if (state?.is_playing) idleSince = null;
  else idleSince ??= Date.now();
}

function position(): number {
  if (!state?.item) return 0;
  // Clamped, so a clock set back doesn't run the position backwards.
  const elapsed = state.is_playing ? Math.max(0, Date.now() - fetchedAt) : 0;
  // Cider reports the same position between its roughly one-second clock updates.
  const sinceSample = ciderLyricsOn() ? Math.min(elapsed, CIDER_POSITION_MS) : elapsed;
  return Math.min(state.item.duration_ms, (state.progress_ms ?? 0) + sinceSample);
}

function repeatedPosition(last: Player | null, next: Player | null): boolean {
  if (!last?.is_playing || !next?.is_playing || !last.item || !next.item) return false;
  return last.progress_ms !== null && last.progress_ms === next.progress_ms &&
    trackKey(last.item) === trackKey(next.item);
}

// Refreshes overlap (a poll and the one after a button press), so only the newest one started
// publishes its answer or its failure.
let refreshes = 0;

// Resolves to false when a newer refresh started meanwhile and this one's answer was dropped.
async function refresh(): Promise<boolean> {
  const mine = ++refreshes;
  const checkedAt = Date.now();
  let next: Player | null;
  try {
    next = await provider().fetchPlayer();
  } catch (err) {
    if (mine !== refreshes) return false;
    throw err;
  }
  if (mine !== refreshes) return false;
  const ciderLyrics = ciderLyricsOn();
  if (!ciderLyrics || !repeatedPosition(state, next)) fetchedAt = Date.now();
  state = next;
  if (ciderLyrics) nextCheck = checkedAt + (state?.is_playing ? CIDER_TICK_MS : POLL_MS);
  noteActivity();
  draw();
  // Lyrics draw when they arrive, so a slow lookup never holds up the controls.
  void loadLyrics();
  return true;
}

const actions = {
  toggle: () => (state?.is_playing ? provider().pause() : provider().play()),
  next: () => provider().next(),
  previous: () =>
    state?.previous === "restart" || (settings.previousButtonRestartsTrack && position() > 3000)
      ? provider().restart()
      : provider().previous(),
  shuffle: () => provider().setShuffle(!state?.shuffle_state),
  repeat: () => {
    const order: Repeat[] = ["off", "context", "track"];
    const now = order.indexOf(state?.repeat_state ?? "off");
    return provider().setRepeat(order[(now + 1) % order.length]!);
  },
};

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function artists(track: Track): string {
  return track.artists.map((artist) => artist.name).join(", ");
}

// Lyrics, kept for the last few songs.

const lyricsCache = new Map<string, Line[] | null>();
// Bumped by a purge, so a lookup started before it doesn't refill the cache.
let cacheGeneration = 0;
// The lyrics last loaded and the song they belong to, shown only while that song plays.
let shown: { key: string; lines: Line[] | null } | undefined;
let lyricsFor: string | undefined;
let lrclibPausedUntil = 0;

function trackKey(track: Track): string {
  return track.id ?? `${artists(track)} ${track.name}`;
}

interface LrcRecord {
  duration: number | undefined;
  syncedLyrics: string;
}

// A record with synced lyrics, or null for one without them (instrumentals, plain lyrics
// only); a body that isn't a record throws, so it is retried rather than kept as no lyrics.
function readRecord(value: unknown): LrcRecord | null {
  if (!isObject(value)) throw new Error("LRCLIB sent a record that isn't an object");
  const { syncedLyrics } = value;
  if (syncedLyrics === null || syncedLyrics === undefined || syncedLyrics === "") return null;
  if (typeof syncedLyrics !== "string") throw new Error("LRCLIB sent synced lyrics that aren't text");
  return {
    duration: typeof value.duration === "number" ? value.duration : undefined,
    syncedLyrics,
  };
}

// "[01:02.34] text" lines, with the time in milliseconds. A line can carry several stamps.
function parseLrc(lrc: string): Line[] {
  const lines: Line[] = [];
  for (const raw of lrc.split("\n")) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, "").trim();
    for (const stamp of stamps) {
      lines.push({ time: Math.round((Number(stamp[1]) * 60 + Number(stamp[2])) * 1000), text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

function query(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join("&");
}

async function lrclib(route: string): Promise<Phoenix.FetchResponse> {
  if (Date.now() < lrclibPausedUntil) throw new Error("LRCLIB is rate limiting");
  const res = await phoenix.fetch(`${LYRICS}${route}`, {
    // LRCLIB asks clients to name themselves.
    headers: { "user-agent": "Sunbird music-controls (https://github.com/sunbird-tools/sunbird)" },
  });
  if (res.status === 429) lrclibPausedUntil = Date.now() + LRCLIB_PAUSE_MS;
  return res;
}

async function fetchLyrics(track: Track): Promise<Line[] | null> {
  const key = trackKey(track);
  if (lyricsCache.has(key)) return lyricsCache.get(key) ?? null;
  const generation = cacheGeneration;
  const artist = track.artists[0]?.name ?? "";
  const seconds = track.duration_ms / 1000;
  let record: LrcRecord | null = null;
  // An exact match on title, artist, album and length first, then a search, which finds
  // songs whose album or length differ a little from the source's.
  const exact = await lrclib(
    `/get?${query({
      artist_name: artist,
      track_name: track.name,
      album_name: track.album?.name ?? "",
      duration: String(Math.round(seconds)),
    })}`,
  );
  // 404 is LRCLIB's answer for no such song; anything else failing is LRCLIB's trouble, which
  // is thrown rather than kept as the song having no lyrics.
  if (exact.ok) record = readRecord(exact.json<unknown>());
  else if (exact.status !== 404) throw new Error(`LRCLIB said ${exact.status}`);
  if (!record) {
    const found = await lrclib(`/search?${query({ artist_name: artist, track_name: track.name })}`);
    if (!found.ok) throw new Error(`LRCLIB said ${found.status}`);
    const hits = found.json<unknown>();
    if (!Array.isArray(hits)) throw new Error("LRCLIB sent search results that aren't a list");
    const distance = (hit: LrcRecord) => Math.abs((hit.duration ?? 0) - seconds);
    record =
      hits
        .map(readRecord)
        .filter((hit): hit is LrcRecord => hit !== null)
        .sort((a, b) => distance(a) - distance(b))[0] ?? null;
  }
  const parsed = record ? parseLrc(record.syncedLyrics) : [];
  const lines = parsed.length ? parsed : null;
  if (generation !== cacheGeneration) return lines;
  lyricsCache.set(key, lines);
  if (lyricsCache.size > LYRICS_KEPT) {
    const oldest = lyricsCache.keys().next().value;
    if (oldest !== undefined) lyricsCache.delete(oldest);
  }
  return lines;
}

// The song whose lyrics last failed to load, and when to try it again.
let failedFor: string | undefined;
let retryAt = 0;
// Each load takes a number, and only the newest one may publish (a slower load for an earlier
// song, or one from before a purge, is dropped).
let loads = 0;

function resetLyrics() {
  loads++;
  lyricsFor = undefined;
  failedFor = undefined;
  shown = undefined;
}

async function loadLyrics() {
  const track = state?.item;
  if (!DRAWS || !track || !settings.showSpotifyLyrics) return;
  const key = trackKey(track);
  if (key === lyricsFor || (key === failedFor && Date.now() < retryAt)) return;
  const mine = ++loads;
  lyricsFor = key;
  try {
    const native = await provider().fetchLyrics?.(track);
    if (mine !== loads) return;
    const found = native ?? await fetchLyrics(track);
    if (mine === loads) {
      shown = { key, lines: found };
      draw();
    }
  } catch (err) {
    phoenix.log.warn("music-controls: lyrics:", err);
    if (mine === loads) {
      lyricsFor = undefined;
      failedFor = key;
      retryAt = Math.max(Date.now() + LYRICS_RETRY_MS, lrclibPausedUntil);
    }
  }
}

function currentLine(): { now: string; next: string } {
  const note = settings.showMusicNoteOnNoLyrics ? "♪" : "";
  const track = state?.item;
  const lyrics = track && shown?.key === trackKey(track) ? shown.lines : null;
  if (!lyrics) return { now: note, next: "" };
  const at = position() - (Number(settings.lyricDelay) || 0);
  let index = -1;
  lyrics.forEach((line, i) => {
    if (line.time <= at) index = i;
  });
  const text = (i: number) => {
    const line = lyrics[i]?.text;
    return line === undefined ? "" : line === "" || line === "♪" ? "♪" : line;
  };
  return { now: index < 0 ? note : text(index), next: text(index + 1) };
}

// The panels above the account row. Panels draw in the order they were added, so the
// lyrics panel is added before or after the player to follow the position setting.

const svg = (path: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
const ICONS = {
  shuffle: svg(
    "M10.59 9.17 5.41 4 4 5.41l5.17 5.17zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04z",
  ),
  previous: svg("M6 6h2v12H6zm3.5 6 8.5 6V6z"),
  play: svg("M8 5v14l11-7z"),
  pause: svg("M6 19h4V5H6zm8-14v14h4V5z"),
  next: svg("M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"),
  repeat: svg("M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"),
  repeatOne: svg("M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2zm-4-2V9h-1l-2 1v1h1.5v4z"),
};

let player: Phoenix.UserPanelHandle | undefined;
let lyricsPanel: Phoenix.UserPanelHandle | undefined;

function press(run: () => Promise<void>) {
  return () => {
    void (async () => {
      let failed = false;
      try {
        await run();
      } catch (err) {
        failed = true;
        phoenix.ui.toast(message(err));
      }
      // Sources report the new state a moment after they act, and one that refused can have
      // acted anyway, so the panel catches up either way.
      await phoenix.sleep(400);
      try {
        await refresh();
      } catch (err) {
        if (!failed) phoenix.ui.toast(message(err));
      }
    })();
  };
}

// The player's title and artist line scroll sideways when they don't fit, a step every
// MARQUEE_MS, resting at the start for MARQUEE_HOLD steps each time round. The panel only
// takes text, so a step is a whole character; short, evenly spaced steps read smoothest.
const MARQUEE_MS = 150;
const MARQUEE_HOLD = Math.round(2_000 / MARQUEE_MS);
const MARQUEE_GAP = "     ";
let marqueeStep = 0;
// The song the scroll belongs to, so a new song starts from its beginning.
let marqueeFor: string | undefined;

function overflows(text: string): boolean {
  return countGraphemes(text) > WRAP_CHARS;
}

// A WRAP_CHARS window onto `text` looping round, or `text` itself when it fits. With scrolling
// off, `text` cut short.
function marquee(text: string): string {
  if (!overflows(text)) return text;
  if (!settings.scrollTitles) return [...splitGraphemes(text)].slice(0, WRAP_CHARS - 1).join("") + "\u2026";
  const loop = [...splitGraphemes(text), ...MARQUEE_GAP];
  const offset = Math.max(0, (marqueeStep % (loop.length + MARQUEE_HOLD)) - MARQUEE_HOLD);
  return [...loop, ...loop].slice(offset, offset + WRAP_CHARS).join("");
}

function playerText(track: Track): { title: string; subtitle: string } {
  const album = track.album?.name;
  return { title: track.name, subtitle: `by ${artists(track)}${album ? ` · on ${album}` : ""}` };
}

function playerContent(): Phoenix.UserPanel | null {
  const track = state?.item;
  if (!state || !track) return null;
  const at = position();
  const key = trackKey(track);
  if (key !== marqueeFor) {
    marqueeFor = key;
    marqueeStep = 0;
  }
  const { title, subtitle } = playerText(track);
  return {
    title: marquee(title),
    subtitle: marquee(subtitle),
    progress: {
      value: track.duration_ms > 0 ? at / track.duration_ms : 0,
      start: clock(at),
      end: clock(track.duration_ms),
    },
    buttons: buttons(state),
  };
}

// Only what the source can do: none for a player it can't control, and no shuffle, repeat or
// previous where it can't do them.
function buttons(now: Player): Phoenix.UserPanelButton[] {
  if (!now.controllable) return [];
  const shown: Phoenix.UserPanelButton[] = [];
  if (now.shuffle_state !== null) {
    shown.push({ label: "Shuffle", icon: ICONS.shuffle, active: now.shuffle_state, onPress: press(actions.shuffle) });
  }
  if (now.previous !== null) {
    shown.push({ label: "Previous", icon: ICONS.previous, onPress: press(actions.previous) });
  }
  shown.push(
    {
      label: now.is_playing ? "Pause" : "Play",
      icon: now.is_playing ? ICONS.pause : ICONS.play,
      onPress: press(actions.toggle),
    },
    { label: "Next", icon: ICONS.next, onPress: press(actions.next) },
  );
  if (now.repeat_state !== null) {
    shown.push({
      label: "Repeat",
      icon: now.repeat_state === "track" ? ICONS.repeatOne : ICONS.repeat,
      active: now.repeat_state !== "off",
      onPress: press(actions.repeat),
    });
  }
  return shown;
}

// About what fits across the panel at the sidebar's usual width.
const WRAP_CHARS = 30;

// Breaks `text` between words into lines of at most WRAP_CHARS, and a longer word on its own.
function wrap(text: string): string {
  const lines: string[] = [];
  let line: string[] = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const letters = [...splitGraphemes(word)];
    if (line.length && line.length + 1 + letters.length > WRAP_CHARS) {
      lines.push(line.join(""));
      line = [];
    }
    if (line.length) line.push(" ");
    line = line.concat(letters);
    while (line.length > WRAP_CHARS) {
      lines.push(line.splice(0, WRAP_CHARS).join(""));
    }
  }
  if (line.length) lines.push(line.join(""));
  return lines.join("\n");
}

function lyricsContent(): Phoenix.UserPanel | null {
  if (!state?.item) return null;
  const { now, next } = currentLine();
  return { title: wrap(now) || " ", subtitle: wrap(next) };
}

function draw() {
  if (idle()) {
    player?.update(null);
    lyricsPanel?.update(null);
    return;
  }
  player?.update(settings.showSpotifyControls ? playerContent() : null);
  lyricsPanel?.update(settings.showSpotifyLyrics ? lyricsContent() : null);
}

function rebuild() {
  player?.();
  lyricsPanel?.();
  const blank: Phoenix.UserPanel = { title: "" };
  const add = (on: boolean) => (on ? phoenix.ui.addUserPanel(blank) : undefined);
  if (settings.lyricsPosition === "above") {
    lyricsPanel = add(settings.showSpotifyLyrics);
    player = add(settings.showSpotifyControls);
  } else {
    player = add(settings.showSpotifyControls);
    lyricsPanel = add(settings.showSpotifyLyrics);
  }
  // Each stays hidden until there is something to show.
  player?.update(null);
  lyricsPanel?.update(null);
  lyricsFor = undefined;
  draw();
  void loadLyrics();
}

// One loop: asks the source every few seconds, and moves the progress and the lyric line on
// every second in between.

let running = true;
phoenix.onUnload(() => {
  running = false;
});

let nextCheck = 0;
// What the last backoff was for, so a lasting problem is reported once.
let reported: string | undefined;

// After the source or its settings change: drops what the old one said, and any answer still
// on its way from it, and asks the new one on the next tick instead of after a backoff.
function switchSource(wait = 0) {
  refreshes++;
  state = null;
  idleSince = null;
  nextCheck = Date.now() + wait;
  reported = undefined;
  resetLyrics();
  draw();
}

// Source settings change with every key typed, so wait until typing stops.
const TYPING_MS = 2_000;

function jellyfinChanged() {
  if (settings.provider === "jellyfin") switchSource(TYPING_MS);
}

function ciderChanged() {
  if (settings.provider === "cider") switchSource(TYPING_MS);
}

function ciderLyricsOn(): boolean {
  return settings.provider === "cider" && settings.showSpotifyLyrics;
}

async function watch() {
  if (!DRAWS) {
    phoenix.log.info("music-controls: the player only draws on desktop");
    return;
  }
  while (running) {
    if (settings.showSpotifyControls || settings.showSpotifyLyrics) {
      if (Date.now() >= nextCheck) {
        nextCheck = Date.now() + POLL_MS;
        try {
          if (await refresh()) reported = undefined;
        } catch (err) {
          state = null;
          noteActivity();
          draw();
          // Wait out rate limits quietly. Connection failures use the normal poll delay.
          // Problems the user can fix are shown once and retried much later.
          if (err instanceof RateLimited) {
            nextCheck = Math.max(nextCheck, err.until);
          } else if (err instanceof ProviderError) {
            nextCheck = Date.now() + (err instanceof Unavailable ? POLL_MS : BACKOFF_MS);
            if (err.message !== reported) {
              reported = err.message;
              phoenix.log.warn("music-controls:", err.message);
              phoenix.ui.toast(err.message);
            }
          }
        }
      } else if (state?.is_playing || (!ciderLyricsOn() && idleSince !== null)) {
        draw();
      }
    }
    await phoenix.sleep(state?.is_playing && ciderLyricsOn() ? CIDER_TICK_MS : TICK_MS);
  }
}

// Moves the player's marquee on between the loop's ticks, redrawing only the player and only
// while its text overflows.
async function scroll() {
  if (!DRAWS) return;
  // Steps keep to a fixed beat, so a late wake-up or a slow update doesn't push the rest back.
  let due = Date.now();
  while (running) {
    due += MARQUEE_MS;
    // After a long stall (a suspended machine), start the beat over rather than catch up.
    if (due < Date.now()) due = Date.now() + MARQUEE_MS;
    await phoenix.sleep(due - Date.now());
    const track = state?.item;
    if (!player || !settings.showSpotifyControls || !settings.scrollTitles || !track || idle()) continue;
    const { title, subtitle } = playerText(track);
    if (!overflows(title) && !overflows(subtitle)) continue;
    marqueeStep++;
    player.update(playerContent());
  }
}

// The WASM build adds cover art and needs Sunbird 0.6.8, which plugins can't detect, so this asks
// once whether to switch and says what it needs. Installed, it replaces this build.
const WASM_URL = "https://raw.githubusercontent.com/verstummter/music-controls/main/music-controls.wasm";
const WASM_ASKED = "wasmPromptAnswered";

async function suggestWasm() {
  if (!DRAWS || phoenix.storage.get<boolean>(WASM_ASKED)) return;
  // Leaves Discord time to finish starting before the dialog.
  await phoenix.sleep(8_000);
  if (!running) return;
  const picked = await phoenix.ui.choose({
    title: "music-controls has a WASM build",
    message:
      "It shows the song's cover art in the panel and needs Sunbird 0.6.8 or newer. " +
      "Copy the link and paste it under Settings → Sunbird → install a plugin from a URL; it replaces this one.",
    options: ["Copy link", "Later", "Don't ask again"],
  });
  if (picked === 0) {
    phoenix.ui.copy(WASM_URL);
    phoenix.ui.toast("Link copied, paste it under Settings → Sunbird → install a plugin from a URL");
  }
  if (picked === 0 || picked === 2) phoenix.storage.set(WASM_ASKED, true);
}

rebuild();
void watch();
void scroll();
void suggestWasm();
