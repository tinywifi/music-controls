// What every music source reports and does, in the plugin's own terms, so the panels and
// lyrics don't care where the music comes from.

export type Repeat = "off" | "context" | "track";

export interface Line {
  time: number;
  text: string;
}

export interface Track {
  id: string | null;
  name: string;
  duration_ms: number;
  artists: { name: string }[];
  album?: { name: string };
}

export interface Player {
  is_playing: boolean;
  progress_ms: number | null;
  // Null when the source can't change it, which hides its button.
  shuffle_state: boolean | null;
  repeat_state: Repeat | null;
  // What previous does: skip back, start the song over where the player can't skip back, or
  // nothing, which hides its button.
  previous: "skip" | "restart" | null;
  // False when the source shows what plays but can't be controlled, which hides the buttons.
  controllable: boolean;
  item: Track | null;
}

export interface Provider {
  name: string;
  // Null when nothing is playing.
  fetchPlayer(): Promise<Player | null>;
  fetchLyrics?(track: Track): Promise<Line[] | null>;
  play(): Promise<void>;
  pause(): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  // Starts the current song over.
  restart(): Promise<void>;
  setShuffle(on: boolean): Promise<void>;
  setRepeat(mode: Repeat): Promise<void>;
}

// A problem the user can act on; its message is shown as is.
export class ProviderError extends Error { }
// The source may be starting or restarting, so try again on the normal poll.
export class Unavailable extends ProviderError { }
// The source answered 429; every request waits out the pause, which ends at `until`.
export class RateLimited extends ProviderError {
  constructor(
    message: string,
    readonly until: number,
  ) {
    super(message);
  }
}

// Guards for what the sources, Discord and LRCLIB send, read as unknown.

export type Fields = Record<string, unknown>;

export const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
export const isName = (value: unknown): value is { name: string } =>
  isObject(value) && typeof value.name === "string";
