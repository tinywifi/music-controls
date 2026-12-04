// A Jellyfin server's sessions API, reached with an API key made under Dashboard > API Keys.
// It follows the music session playing on the server (a user's, when a user name is set) and
// controls it remotely.

import { isObject, ProviderError, type Fields, type Player, type Provider, type Repeat, type Track } from "./player";

export interface JellyfinConfig {
  server: string;
  apiKey: string;
  // Only this user's sessions are followed, when set.
  user: string;
}

// Jellyfin counts time in ticks of 100 nanoseconds.
const TICKS_PER_MS = 10_000;
// Sessions quiet for longer than this are left out, like a player closed while paused.
const ACTIVE_WITHIN_S = 60 * 60;

const REPEAT_TO: Record<Repeat, string> = { off: "RepeatNone", context: "RepeatAll", track: "RepeatOne" };
const REPEAT_FROM: Record<string, Repeat> = { RepeatNone: "off", RepeatAll: "context", RepeatOne: "track" };

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
const time = (value: unknown): number => (typeof value === "string" ? Date.parse(value) || 0 : 0);

function readTrack(item: Fields): Track {
  const { Id, Name, RunTimeTicks, Artists, AlbumArtist, Album } = item;
  if (typeof Id !== "string" || typeof Name !== "string") {
    throw new Error("Jellyfin sent a song this plugin can't read");
  }
  const names = strings(Artists);
  if (!names.length && typeof AlbumArtist === "string" && AlbumArtist) names.push(AlbumArtist);
  return {
    id: Id,
    name: Name,
    duration_ms: typeof RunTimeTicks === "number" ? RunTimeTicks / TICKS_PER_MS : 0,
    artists: names.map((name) => ({ name })),
    album: typeof Album === "string" && Album ? { name: Album } : undefined,
  };
}

function readPlayer(session: Fields, item: Fields): Player {
  const play = isObject(session.PlayState) ? session.PlayState : {};
  const supported = strings(session.SupportedCommands);
  const repeat = typeof play.RepeatMode === "string" ? REPEAT_FROM[play.RepeatMode] : undefined;
  return {
    is_playing: play.IsPaused !== true,
    progress_ms: typeof play.PositionTicks === "number" ? play.PositionTicks / TICKS_PER_MS : null,
    shuffle_state: supported.includes("SetShuffleQueue") ? play.PlaybackOrder === "Shuffle" : null,
    repeat_state: supported.includes("SetRepeatMode") ? (repeat ?? "off") : null,
    previous: "skip",
    controllable: session.SupportsRemoteControl === true,
    item: readTrack(item),
  };
}

// On the last song of its queue with repeat off. False when the queue isn't known, so the skip
// is still sent.
function atQueueEnd(session: Fields): boolean {
  const play = isObject(session.PlayState) ? session.PlayState : {};
  if (play.RepeatMode !== undefined && play.RepeatMode !== "RepeatNone") return false;
  const queue = Array.isArray(session.NowPlayingQueue) ? session.NowPlayingQueue : [];
  const last = queue.at(-1);
  const playing = isObject(session.NowPlayingItem) ? session.NowPlayingItem.Id : undefined;
  return isObject(last) && typeof playing === "string" && last.Id === playing;
}

export function jellyfin(config: () => JellyfinConfig): Provider {
  // The session last shown, which the buttons control.
  let sessionId: string | undefined;

  async function request(method: string, route: string, body?: object): Promise<Phoenix.FetchResponse> {
    const { server, apiKey } = config();
    const base = server.trim().replace(/\/+$/, "");
    if (!base || !apiKey.trim()) {
      throw new ProviderError("Set your Jellyfin server and API key in the plugin's settings.");
    }
    if (!/^https?:\/\//i.test(base)) {
      throw new ProviderError("The Jellyfin server address should start with http:// or https://.");
    }
    let res: Phoenix.FetchResponse;
    try {
      res = await phoenix.fetch(base + route, {
        method,
        headers: { authorization: `MediaBrowser Token="${apiKey.trim()}"` },
        body,
      });
    } catch (err) {
      phoenix.log.warn("music-controls: jellyfin:", err);
      throw new ProviderError(`Couldn't reach Jellyfin at ${base}.`);
    }
    if (res.status === 401 || res.status === 403) throw new ProviderError("Jellyfin didn't accept the API key.");
    return res;
  }

  async function command(route: string, body?: object) {
    if (!sessionId) throw new ProviderError("Nothing is playing on Jellyfin.");
    const res = await request("POST", `/Sessions/${encodeURIComponent(sessionId)}${route}`, body);
    if (res.status === 404) throw new ProviderError("That Jellyfin player has gone away.");
    if (!res.ok) throw new ProviderError(`Jellyfin said ${res.status}.`);
  }

  const playstate = (name: string, query = "") => command(`/Playing/${name}${query}`);
  const general = (Name: string, Arguments: Record<string, string>) => command("/Command", { Name, Arguments });

  // The music session to follow, or undefined when nothing plays; also what the buttons control.
  async function findSession(): Promise<Fields | undefined> {
    const res = await request("GET", `/Sessions?activeWithinSeconds=${ACTIVE_WITHIN_S}`);
    // Server trouble, retried soon rather than reported.
    if (!res.ok) throw new Error(`Jellyfin said ${res.status}`);
    const listed = res.json<unknown>();
    if (!Array.isArray(listed)) throw new Error("Jellyfin sent sessions that aren't a list");
    const user = config().user.trim().toLowerCase();
    // Music sessions, the one playing before paused ones, then the one heard from last.
    const music = listed
      .filter(isObject)
      .filter(
        (s) =>
          typeof s.Id === "string" &&
          isObject(s.NowPlayingItem) &&
          s.NowPlayingItem.Type === "Audio" &&
          (!user || (typeof s.UserName === "string" && s.UserName.toLowerCase() === user)),
      )
      .map((s) => ({ s, paused: isObject(s.PlayState) && s.PlayState.IsPaused === true }))
      .sort(
        (a, b) =>
          Number(a.paused) - Number(b.paused) ||
          time(b.s.LastPlaybackCheckIn) - time(a.s.LastPlaybackCheckIn),
      );
    const session = music[0]?.s;
    sessionId = session ? (session.Id as string) : undefined;
    return session;
  }

  return {
    name: "Jellyfin",
    async fetchPlayer() {
      const session = await findSession();
      return session ? readPlayer(session, session.NowPlayingItem as Fields) : null;
    },
    play: () => playstate("Unpause"),
    pause: () => playstate("Pause"),
    async next() {
      // Jellyfin's players ignore next on the last song unless repeat is on, so say so rather
      // than send a skip that silently does nothing. Asked fresh, as the poll can be seconds old.
      const session = await findSession();
      if (session && atQueueEnd(session)) throw new ProviderError("That's the last song in the queue.");
      await playstate("NextTrack");
    },
    previous: () => playstate("PreviousTrack"),
    restart: () => playstate("Seek", "?seekPositionTicks=0"),
    setShuffle: (on) => general("SetShuffleQueue", { ShuffleMode: on ? "Shuffle" : "Sorted" }),
    setRepeat: (mode) => general("SetRepeatMode", { RepeatMode: REPEAT_TO[mode] }),
  };
}
