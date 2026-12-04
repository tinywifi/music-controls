// Spotify's player API, reached with the access token of the Spotify account connected to
// Discord, the way Discord's own Spotify integration reaches it. Controls need Premium.

import { isName, isObject, ProviderError, RateLimited, type Player, type Provider, type Repeat, type Track } from "./player";

const API = "https://api.spotify.com/v1/me/player";
// How long every request waits after Spotify answers 429. Phoenix's fetch doesn't expose
// Retry-After, so this is a conservative guess.
const PAUSE_MS = 30_000;
const REPEATS: readonly unknown[] = ["off", "context", "track"] satisfies Repeat[];

// Null for no item or one that isn't a track (an episode); a track that doesn't read throws.
function readTrack(value: unknown): Track | null {
  if (value === null || value === undefined) return null;
  if (!isObject(value)) throw new Error("Spotify sent an item that isn't an object");
  if (value.type !== "track") return null;
  const { id, name, duration_ms, artists, album } = value;
  if (
    (id !== null && typeof id !== "string") ||
    typeof name !== "string" ||
    typeof duration_ms !== "number" ||
    !Array.isArray(artists) ||
    !artists.every(isName) ||
    (album !== undefined && !isName(album))
  ) {
    throw new Error("Spotify sent a track this plugin can't read");
  }
  return { id, name, duration_ms, artists, album: album === undefined ? undefined : { name: album.name } };
}

function readPlayer(value: unknown): Player {
  if (!isObject(value)) throw new Error("Spotify sent a player state that isn't an object");
  const { is_playing, progress_ms, shuffle_state, repeat_state, item } = value;
  if (
    typeof is_playing !== "boolean" ||
    (progress_ms !== null && typeof progress_ms !== "number") ||
    typeof shuffle_state !== "boolean" ||
    !REPEATS.includes(repeat_state)
  ) {
    throw new Error("Spotify sent a player state this plugin can't read");
  }
  // What the playing device won't take, like Spotifast's, which can't skip back, shuffle or
  // repeat. Spotify refuses those with "Restriction violated", so their buttons go.
  const actions = isObject(value.actions) ? value.actions : {};
  const disallows = isObject(actions.disallows) ? actions.disallows : {};
  const disallowed = (action: string) => disallows[action] === true;
  // Episodes and ads come without a track, and show as nothing playing.
  return {
    is_playing,
    progress_ms,
    shuffle_state: disallowed("toggling_shuffle") ? null : shuffle_state,
    repeat_state:
      disallowed("toggling_repeat_context") && disallowed("toggling_repeat_track") ? null : (repeat_state as Repeat),
    previous: !disallowed("skipping_prev") ? "skip" : disallowed("seeking") ? null : "restart",
    controllable: true,
    item: readTrack(item),
  };
}

let token: string | undefined;
// The Discord account `token` came from, so a switch to another account fetches its own.
let tokenFor: string | undefined;
let pausedUntil = 0;

async function freshToken(account: string | undefined): Promise<string> {
  const connections = await phoenix.discord.get("/users/@me/connections");
  if (!connections.ok) {
    throw new ProviderError(`Discord didn't list your connections (HTTP ${connections.status}).`);
  }
  const listed = connections.json<unknown>();
  const spotify = (Array.isArray(listed) ? listed : []).find(
    (c): c is { type: string; id: string } => isObject(c) && c.type === "spotify" && typeof c.id === "string",
  );
  if (!spotify) throw new ProviderError("Connect Spotify in User Settings > Connections first.");
  const path = `/users/@me/connections/spotify/${encodeURIComponent(spotify.id)}/access-token`;
  const res = await phoenix.discord.get(path);
  const body = res.ok ? res.json<unknown>() : undefined;
  const fresh = isObject(body) && typeof body.access_token === "string" ? body.access_token : undefined;
  if (!fresh) throw new ProviderError(`Discord didn't hand out a Spotify token (HTTP ${res.status}).`);
  token = fresh;
  tokenFor = account;
  return fresh;
}

async function request(method: string, route: string, retry = true): Promise<Phoenix.FetchResponse> {
  if (Date.now() < pausedUntil) {
    throw new RateLimited("Spotify is rate limiting, try again in a moment.", pausedUntil);
  }
  const account = (await phoenix.discord.me())?.id;
  if (tokenFor !== account) token = undefined;
  const bearer = token ?? (await freshToken(account));
  const res = await phoenix.fetch(API + route, {
    method,
    headers: { authorization: `Bearer ${bearer}` },
    // Spotify answers 411 to a PUT or POST without a body.
    body: method === "GET" ? undefined : {},
  });
  if (res.status === 429) pausedUntil = Date.now() + PAUSE_MS;
  if (res.status === 401 && retry) {
    token = undefined;
    return request(method, route, false);
  }
  return res;
}

function failure(res: Phoenix.FetchResponse): ProviderError {
  if (res.status === 404) return new ProviderError("Nothing is playing. Start Spotify on a device first.");
  if (res.status === 429) return new RateLimited("Spotify is rate limiting, try again in a moment.", pausedUntil);
  let detail = "";
  let reason = "";
  try {
    const body = res.json<unknown>();
    const error = isObject(body) ? body.error : undefined;
    if (isObject(error) && typeof error.message === "string") detail = error.message;
    if (isObject(error) && typeof error.reason === "string") reason = error.reason;
  } catch {
    // Not JSON, the status says enough.
  }
  if (res.status === 403) {
    // Spotify answers 403 for a command the player refuses too, not only without Premium, and
    // says which in the error.
    phoenix.log.warn(`music-controls: Spotify refused (403): ${detail || "no message"}${reason ? ` [${reason}]` : ""}`);
    if (/premium/i.test(`${detail} ${reason}`)) return new ProviderError("Spotify only allows this with Premium.");
    return new ProviderError(detail ? `Spotify refused that: ${detail}.` : "Spotify refused that.");
  }
  return new ProviderError(`Spotify said ${res.status}${detail ? `: ${detail}` : ""}.`);
}

async function control(method: "PUT" | "POST", route: string) {
  const res = await request(method, route);
  if (!res.ok) throw failure(res);
}

export const spotify: Provider = {
  name: "Spotify",
  async fetchPlayer() {
    const res = await request("GET", "");
    if (res.status === 204) return null;
    if (!res.ok) throw failure(res);
    return readPlayer(res.json<unknown>());
  },
  play: () => control("PUT", "/play"),
  pause: () => control("PUT", "/pause"),
  next: () => control("POST", "/next"),
  previous: () => control("POST", "/previous"),
  restart: () => control("PUT", "/seek?position_ms=0"),
  setShuffle: (on) => control("PUT", `/shuffle?state=${on}`),
  setRepeat: (mode) => control("PUT", `/repeat?state=${mode}`),
};
