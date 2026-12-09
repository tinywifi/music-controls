// Cider's local playback API, reached with a Playback token made in the app.

import { isObject, ProviderError, Unavailable, type Line, type Player, type Provider, type Repeat } from "./player";

const REPEAT_TO: Record<Repeat, string> = { off: "none", context: "all", track: "one" };
const REPEAT_FROM = new Map<string, Repeat>([["none", "off"], ["all", "context"], ["one", "track"]]);

export function cider(config: () => { port: number; apiToken: string }): Provider {
  async function request(method: string, route: string, body?: object): Promise<Phoenix.FetchResponse> {
    const { port, apiToken } = config();
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ProviderError("Set the Cider port to a number from 1 to 65535.");
    }
    const token = apiToken.trim();
    if (!token) throw new ProviderError("Set your Cider API token in the plugin's settings.");
    let res: Phoenix.FetchResponse;
    try {
      res = await phoenix.fetch(`http://127.0.0.1:${port}/api/v2${route}`, {
        method,
        headers: { apptoken: token },
        body,
      });
    } catch {
      throw new Unavailable(`Couldn't reach Cider on port ${port}.`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new ProviderError("Cider didn't accept the API token. Check that it has Playback access.");
    }
    return res;
  }

  async function command(method: string, route: string, body?: object) {
    const res = await request(method, `/playback${route}`, body);
    if (!res.ok) throw new ProviderError(`Cider said ${res.status}.`);
  }

  return {
    name: "Cider",
    async fetchPlayer(): Promise<Player | null> {
      const res = await request("GET", "/playback");
      if (!res.ok) throw new Error(`Cider said ${res.status}`);
      const body = res.json<unknown>();
      if (!isObject(body) || !isObject(body.data)) throw new Error("Cider sent an unreadable player state");
      const { state, nowPlaying, time, shuffleMode, repeatMode } = body.data;
      if (state === "stopped" || nowPlaying == null) return null;
      if (!isObject(nowPlaying) || typeof nowPlaying.name !== "string") {
        throw new Error("Cider sent a song this plugin can't read");
      }
      const { name, artistName, albumName, durationInMillis, playParams } = nowPlaying;
      const { catalogId, id } = isObject(playParams) ? playParams : {};
      const { currentTime, duration } = isObject(time) ? time : {};
      const repeat = typeof repeatMode === "string" ? REPEAT_FROM.get(repeatMode) : undefined;
      const durationMs = typeof duration === "number" ? duration * 1000 : 0;
      return {
        is_playing: state === "playing",
        progress_ms: typeof currentTime === "number" ? currentTime * 1000 : null,
        shuffle_state: typeof shuffleMode === "boolean" ? shuffleMode : null,
        repeat_state: repeat ?? null,
        previous: "skip",
        controllable: true,
        item: {
          id: typeof catalogId === "string" && catalogId ? catalogId : typeof id === "string" && id ? id : null,
          name,
          duration_ms: typeof durationInMillis === "number" ? durationInMillis : durationMs,
          artists: typeof artistName === "string" && artistName ? [{ name: artistName }] : [],
          album: typeof albumName === "string" && albumName ? { name: albumName } : undefined,
        },
      };
    },
    async fetchLyrics(track): Promise<Line[] | null> {
      const id = track.id;
      if (!id || id === "." || id === "..") return null;
      // Look up the song by ID so a skip can't give it the next song's lyrics.
      try {
        const res = await request("GET", `/lyrics/${encodeURIComponent(id)}`);
        if (!res.ok) return null;
        const body = res.json<unknown>();
        if (!isObject(body) || !isObject(body.data) || !Array.isArray(body.data.lines)) return null;
        if (isObject(body.data.source) && body.data.source.timingType === "None") return null;
        const lines = body.data.lines.flatMap((line: unknown) => {
          if (!isObject(line) || typeof line.start !== "number" || typeof line.text !== "string") return [];
          const time = Math.round(line.start * 1000);
          return Number.isFinite(time) && line.start >= 0 ? [{ time, text: line.text.trim() }] : [];
        });
        return lines.some((line) => line.text) ? lines.sort((a, b) => a.time - b.time) : null;
      } catch {
        return null;
      }
    },
    play: () => command("POST", "/play"),
    pause: () => command("POST", "/pause"),
    next: () => command("POST", "/next"),
    previous: () => command("POST", "/previous", { force: true }),
    restart: () => command("POST", "/seek", { position: 0 }),
    setShuffle: (enabled) => command("PUT", "/shuffle", { enabled }),
    setRepeat: (mode) => command("PUT", "/repeat", { mode: REPEAT_TO[mode] }),
  };
}
