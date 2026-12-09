// @description Spotify, Jellyfin or Cider controls and lyrics above your account, like MusicControls
// @version 0.2.3
// @author verstummter
// @min-sunbird 2026.11.29.2238
// @permissions discord http
"use strict";
(() => {
  // node_modules/unicode-segmenter/core.js
  function decodeUnicodeData(data, cats, emit) {
    let len = data.length, i = 0, j = 0, p = -1;
    let read = () => {
      let n = 0, shift = 0, d;
      do {
        d = parseInt(data[i++], 36);
        n += (d & 15) << shift;
        shift += 4;
      } while (d & 16);
      return n;
    };
    while (i < len) {
      let from = p + 1 + read();
      emit(from, p = from + read(), cats ? parseInt(cats[j++], 36) : 0);
    }
  }
  function findUnicodeRangeCategory(cp, starts, ends) {
    let lo = 0, hi = starts.length - 1;
    while (lo <= hi) {
      let mid = lo + hi >>> 1, end = ends[mid];
      if (cp < starts[mid]) hi = mid - 1;
      else if (cp > end >>> 5) lo = mid + 1;
      else return end & 31;
    }
    return 0;
  }

  // node_modules/unicode-segmenter/_grapheme_data.js
  var grapheme_data = (
    /** @type {UnicodeDataEncoding} */
    "090001000h1v5g2903000hl2v6jh16ng1s210111110o35aa10u2k1g10l6600152113h2010u1q1r5aq3890o13181214r22k3158q2n1000v100h1k20000001207030001160721k171001h1j11610332010010321210090411021c1c02100o301201412230u1130b100h1j116111420120411001100k11l10051001h1j11611142011000321210072411021d0g10r3000000132120090o200200g1j11f2012031213711271t1001o301001000001121371b1f0c101h1l2011001031212000080a1t1001m40400102101600i11t301006c7i601008b6p41r10101041h3d0004115a1j290p3q223000511010100g1501010302003172030c0010016000e0i6v50n40n5tl12ir33s12t11u11cj30100060700010a90t220000l71i20m7203010241000502rd101004k300000006101027050920g3t22bk1300616g209030207u18c1000t10003010501b2o20000102000004g37070101o921c000640602001mcv3rg20000001o16d0c0m1fg6g2h30m10q55f1vm11c0ma0p1a42nc0ne1a090q3314902021204020112030318250105bb1201110i1021i15101131502141b15120511011k1155132040202510201010603060a1f02040104210b1g3290e0e0kn11vs12j11j3040pp12t80g6v1qi2500c0r51ktl7319g21g51gh103040n11010040j51i3f01q1h1d0m27p1a0000cs13200523j200010301010100v140018a4q2501010101c08000i1f12601011g3012215110u1a0001015000pcq181000100011000iji5fvc0u91g5bhg20ie0l94lo6002115303121s12240la1tj23h44tj11t45m4ah33q700000l3ep2021a200t220301012040a0i320j2040007f00100r20c100g3208000011531000s520201036020t900207l1101n311000000321210090a12634b910201l22001051020120011020000e1i520701020000n10h5001050000010000010001re0010323010001r11i520701000001q6000000107l600000230004gg12080001lc62027111n1000411230000000000t820321030030r10090n205001380800501020n2050c0001mc00002000000nc006150000i5l1100600010001q753011160000i441111000000rl11019100000c1h201043102n10ltk1f006eoss2b0202gs94r36si2033ku101m373h50b1rqs4113sli1t22m1uh2435070726u13k92rr7m34h380e0m141egl561g1261114k60ga6nn10t33sv13uf1jf0207150qt16t66pr60n23k6bf1f0e1l29g71c1e029j1n30p11ea0k1028139m16rb2v621122i52213040tf1u3b51n17127c0232041d120819052c28220104060306l5g3l4572g130152cqdl2c3o37a5o27u11c32d9m2cu2191obo57eh9gg1tv3"
  );
  var grapheme_cats = "262122424333333393233393339333333333393393bf3b3b3b3b3f3f3bffff33b3bb33ff3f33b3b3333333bffff3b33bb33f33bffff33b3bb33ff3f33b3bbb333b3ff33b333f33b3b3b3b3333b3bf33b3bb39333b33b33b3b3b333b333333b3b33333f3b33b3ffb3f3fff3f3b33f35dc33333f3b3b3b33323333b3bb3b33b3fb3b3333b33333bff3b3f33bfb3b3ff3b3b3b3b3b333b333b3323e224423444444444444444444444444444444444444444444444444444444444444444444444444444444433334433333333b3b3bb33333b353bff3b3b3b3f3ff3b3b333bfff3f33333fb3bb3fb3b3bb33232333f333fff333333333b3b3333bb3b39393f3b3fbf33bb3b393b3b3b3333b33b33b3bbb33b33ffff3b3333bb3933b3b3b333b3b3b3b3b33b3b3b33b3b3b33b3b33b33b3b3b3fffff3bb39b9b3b33b3bf3f3b33f3b3f93b33b3b3bb33b33b3b3b3333393b3b3b33b39bffb3b332333b333dd3b3333233332333333333333333333333333333444444444444a4444444444444344444444444444444444444444444444444444444444";
  var grapheme_pairs = "0001000000010010000000100000000000000000000000000001000000010018000100000001001000010101100101100000000000000000000100000001111000010000000110101001110111111111000100000021001000010000000100100001000000011010000100000001111000014000000100180001000000010010";

  // node_modules/unicode-segmenter/grapheme.js
  var T0 = new Uint8Array(12448);
  var T1 = new Uint8Array(1440);
  var T2 = new Uint8Array(2816);
  var TAIL_S;
  var TAIL_E;
  {
    let fill = (t, lo, from, to, cat2) => {
      let end = to - lo + 1, len = t.length;
      if (end > 0 && from - lo < len) {
        t.fill(cat2, from > lo ? from - lo : 0, end > len ? len : end);
      }
    };
    let starts = new Uint32Array(320), ends = new Uint32Array(320), n = 0;
    decodeUnicodeData(grapheme_data, grapheme_cats, (from, to, cat2) => {
      fill(T0, 0, from, to, cat2);
      fill(T1, 42592, from, to, cat2);
      fill(T2, 126976, from, to, cat2);
      if (to >= 65040 && !(from >= 126976 && to <= 129791)) {
        starts[n] = from;
        ends[n++] = to << 5 | cat2;
      }
    });
    TAIL_S = starts.slice(0, n);
    TAIL_E = ends.slice(0, n);
  }
  function cat(cp) {
    if (cp < 12448) return T0[cp];
    if (cp < 42592) return cp === 12951 || cp === 12953 ? 4 : 0;
    if (cp < 44032) return T1[cp - 42592];
    if (cp < 55204) return (cp - 44032) % 28 ? 8 : 7;
    if (cp >= 126976 && cp < 129792) return T2[cp - 126976];
    if (cp >>> 4 === 4064) return 3;
    return catRare(cp);
  }
  function catRare(cp) {
    if (cp < 57344) {
      if (cp <= 55238) return cp >= 55216 ? 13 : 0;
      return cp >= 55243 && cp <= 55291 ? 12 : 0;
    }
    if (cp < 65024) return cp === 64286 ? 3 : 0;
    if (cp >= 917504) {
      if (cp > 921599) return 0;
      return cp >= 917536 && cp < 917632 || cp >= 917760 && cp < 918e3 ? 3 : 2;
    }
    return findUnicodeRangeCategory(cp, TAIL_S, TAIL_E);
  }
  var PAIR = Uint8Array.from(grapheme_pairs);
  function isLinker(cp) {
    return cp === 2381 || cp === 2509 || cp === 2765 || cp === 2893 || cp === 3149 || cp === 3405 || cp === 4153 || cp === 6098 || cp === 6752 || cp === 6980 || cp === 7083 || cp === 43456 || cp === 43766 || cp === 68159 || cp === 69939 || cp === 70608 || cp === 71998 || cp === 72263 || cp === 72345 || cp === 73538;
  }
  function nextExtend(st, cp) {
    if (cp === 8204) return st & 21;
    if (st & 8 || isLinker(cp)) return st & 21 | 40;
    return st & 21 | 32;
  }
  function nextState(st, c, cp) {
    if (c === 3) return st & 32 ? nextExtend(st, cp) : st & 21;
    if (c === 4) return 17;
    if (c === 10) return st & 2 ^ 3;
    if (c === 14) return (st & 16) >> 2 | st & 41;
    if (c === 15) return 33;
    return 1;
  }
  function countGraphemes(input) {
    let len = input.length;
    if (len === 0) return 0;
    let cp = (
      /** @type {number} */
      input.codePointAt(0)
    );
    let cursor = cp > 65535 ? 2 : 1;
    let catBefore = cat(cp);
    let st = nextState(1, catBefore, cp);
    let count = 1;
    while (cursor < len) {
      cp = /** @type {number} */
      input.codePointAt(cursor);
      let catAfter = cat(cp);
      let boundary = !(st & PAIR[catBefore << 4 | catAfter]);
      st = nextState(st, catAfter, cp);
      if (boundary) count += 1;
      cursor += cp > 65535 ? 2 : 1;
      catBefore = catAfter;
    }
    return count;
  }
  function* splitGraphemes(input) {
    let len = input.length;
    if (len === 0) return;
    let cp = (
      /** @type {number} */
      input.codePointAt(0)
    );
    let cursor = cp > 65535 ? 2 : 1;
    let catBefore = cat(cp);
    let st = nextState(1, catBefore, cp);
    let index = 0;
    while (cursor < len) {
      cp = /** @type {number} */
      input.codePointAt(cursor);
      let catAfter = cat(cp);
      let boundary = !(st & PAIR[catBefore << 4 | catAfter]);
      st = nextState(st, catAfter, cp);
      if (boundary) {
        yield input.slice(index, cursor);
        index = cursor;
      }
      cursor += cp > 65535 ? 2 : 1;
      catBefore = catAfter;
    }
    yield input.slice(index);
  }

  // src/player.ts
  var ProviderError = class extends Error {
  };
  var Unavailable = class extends ProviderError {
  };
  var RateLimited = class extends ProviderError {
    constructor(message2, until) {
      super(message2);
      this.until = until;
    }
  };
  var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
  var isName = (value) => isObject(value) && typeof value.name === "string";

  // src/cider.ts
  var REPEAT_TO = { off: "none", context: "all", track: "one" };
  var REPEAT_FROM = /* @__PURE__ */ new Map([["none", "off"], ["all", "context"], ["one", "track"]]);
  function cider(config) {
    async function request2(method, route, body) {
      const { port, apiToken } = config();
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new ProviderError("Set the Cider port to a number from 1 to 65535.");
      }
      const token2 = apiToken.trim();
      if (!token2) throw new ProviderError("Set your Cider API token in the plugin's settings.");
      let res;
      try {
        res = await phoenix.fetch(`http://127.0.0.1:${port}/api/v2${route}`, {
          method,
          headers: { apptoken: token2 },
          body
        });
      } catch {
        throw new Unavailable(`Couldn't reach Cider on port ${port}.`);
      }
      if (res.status === 401 || res.status === 403) {
        throw new ProviderError("Cider didn't accept the API token. Check that it has Playback access.");
      }
      return res;
    }
    async function command(method, route, body) {
      const res = await request2(method, `/playback${route}`, body);
      if (!res.ok) throw new ProviderError(`Cider said ${res.status}.`);
    }
    return {
      name: "Cider",
      async fetchPlayer() {
        const res = await request2("GET", "/playback");
        if (!res.ok) throw new Error(`Cider said ${res.status}`);
        const body = res.json();
        if (!isObject(body) || !isObject(body.data)) throw new Error("Cider sent an unreadable player state");
        const { state: state2, nowPlaying, time: time2, shuffleMode, repeatMode } = body.data;
        if (state2 === "stopped" || nowPlaying == null) return null;
        if (!isObject(nowPlaying) || typeof nowPlaying.name !== "string") {
          throw new Error("Cider sent a song this plugin can't read");
        }
        const { name, artistName, albumName, durationInMillis, playParams } = nowPlaying;
        const { catalogId, id } = isObject(playParams) ? playParams : {};
        const { currentTime, duration } = isObject(time2) ? time2 : {};
        const repeat = typeof repeatMode === "string" ? REPEAT_FROM.get(repeatMode) : void 0;
        const durationMs = typeof duration === "number" ? duration * 1e3 : 0;
        return {
          is_playing: state2 === "playing",
          progress_ms: typeof currentTime === "number" ? currentTime * 1e3 : null,
          shuffle_state: typeof shuffleMode === "boolean" ? shuffleMode : null,
          repeat_state: repeat ?? null,
          previous: "skip",
          controllable: true,
          item: {
            id: typeof catalogId === "string" && catalogId ? catalogId : typeof id === "string" && id ? id : null,
            name,
            duration_ms: typeof durationInMillis === "number" ? durationInMillis : durationMs,
            artists: typeof artistName === "string" && artistName ? [{ name: artistName }] : [],
            album: typeof albumName === "string" && albumName ? { name: albumName } : void 0
          }
        };
      },
      async fetchLyrics(track) {
        const id = track.id;
        if (!id || id === "." || id === "..") return null;
        try {
          const res = await request2("GET", `/lyrics/${encodeURIComponent(id)}`);
          if (!res.ok) return null;
          const body = res.json();
          if (!isObject(body) || !isObject(body.data) || !Array.isArray(body.data.lines)) return null;
          if (isObject(body.data.source) && body.data.source.timingType === "None") return null;
          const lines = body.data.lines.flatMap((line) => {
            if (!isObject(line) || typeof line.start !== "number" || typeof line.text !== "string") return [];
            const time2 = Math.round(line.start * 1e3);
            return Number.isFinite(time2) && line.start >= 0 ? [{ time: time2, text: line.text.trim() }] : [];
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
      setRepeat: (mode) => command("PUT", "/repeat", { mode: REPEAT_TO[mode] })
    };
  }

  // src/jellyfin.ts
  var TICKS_PER_MS = 1e4;
  var ACTIVE_WITHIN_S = 60 * 60;
  var REPEAT_TO2 = { off: "RepeatNone", context: "RepeatAll", track: "RepeatOne" };
  var REPEAT_FROM2 = { RepeatNone: "off", RepeatAll: "context", RepeatOne: "track" };
  var strings = (value) => Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
  var time = (value) => typeof value === "string" ? Date.parse(value) || 0 : 0;
  function readTrack(item) {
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
      album: typeof Album === "string" && Album ? { name: Album } : void 0
    };
  }
  function readPlayer(session, item) {
    const play = isObject(session.PlayState) ? session.PlayState : {};
    const supported = strings(session.SupportedCommands);
    const repeat = typeof play.RepeatMode === "string" ? REPEAT_FROM2[play.RepeatMode] : void 0;
    return {
      is_playing: play.IsPaused !== true,
      progress_ms: typeof play.PositionTicks === "number" ? play.PositionTicks / TICKS_PER_MS : null,
      shuffle_state: supported.includes("SetShuffleQueue") ? play.PlaybackOrder === "Shuffle" : null,
      repeat_state: supported.includes("SetRepeatMode") ? repeat ?? "off" : null,
      previous: "skip",
      controllable: session.SupportsRemoteControl === true,
      item: readTrack(item)
    };
  }
  function atQueueEnd(session) {
    const play = isObject(session.PlayState) ? session.PlayState : {};
    if (play.RepeatMode !== void 0 && play.RepeatMode !== "RepeatNone") return false;
    const queue = Array.isArray(session.NowPlayingQueue) ? session.NowPlayingQueue : [];
    const last = queue.at(-1);
    const playing = isObject(session.NowPlayingItem) ? session.NowPlayingItem.Id : void 0;
    return isObject(last) && typeof playing === "string" && last.Id === playing;
  }
  function jellyfin(config) {
    let sessionId;
    async function request2(method, route, body) {
      const { server, apiKey } = config();
      const base = server.trim().replace(/\/+$/, "");
      if (!base || !apiKey.trim()) {
        throw new ProviderError("Set your Jellyfin server and API key in the plugin's settings.");
      }
      if (!/^https?:\/\//i.test(base)) {
        throw new ProviderError("The Jellyfin server address should start with http:// or https://.");
      }
      let res;
      try {
        res = await phoenix.fetch(base + route, {
          method,
          headers: { authorization: `MediaBrowser Token="${apiKey.trim()}"` },
          body
        });
      } catch (err) {
        phoenix.log.warn("music-controls: jellyfin:", err);
        throw new ProviderError(`Couldn't reach Jellyfin at ${base}.`);
      }
      if (res.status === 401 || res.status === 403) throw new ProviderError("Jellyfin didn't accept the API key.");
      return res;
    }
    async function command(route, body) {
      if (!sessionId) throw new ProviderError("Nothing is playing on Jellyfin.");
      const res = await request2("POST", `/Sessions/${encodeURIComponent(sessionId)}${route}`, body);
      if (res.status === 404) throw new ProviderError("That Jellyfin player has gone away.");
      if (!res.ok) throw new ProviderError(`Jellyfin said ${res.status}.`);
    }
    const playstate = (name, query2 = "") => command(`/Playing/${name}${query2}`);
    const general = (Name, Arguments) => command("/Command", { Name, Arguments });
    async function findSession() {
      const res = await request2("GET", `/Sessions?activeWithinSeconds=${ACTIVE_WITHIN_S}`);
      if (!res.ok) throw new Error(`Jellyfin said ${res.status}`);
      const listed = res.json();
      if (!Array.isArray(listed)) throw new Error("Jellyfin sent sessions that aren't a list");
      const user = config().user.trim().toLowerCase();
      const music = listed.filter(isObject).filter(
        (s) => typeof s.Id === "string" && isObject(s.NowPlayingItem) && s.NowPlayingItem.Type === "Audio" && (!user || typeof s.UserName === "string" && s.UserName.toLowerCase() === user)
      ).map((s) => ({ s, paused: isObject(s.PlayState) && s.PlayState.IsPaused === true })).sort(
        (a, b) => Number(a.paused) - Number(b.paused) || time(b.s.LastPlaybackCheckIn) - time(a.s.LastPlaybackCheckIn)
      );
      const session = music[0]?.s;
      sessionId = session ? session.Id : void 0;
      return session;
    }
    return {
      name: "Jellyfin",
      async fetchPlayer() {
        const session = await findSession();
        return session ? readPlayer(session, session.NowPlayingItem) : null;
      },
      play: () => playstate("Unpause"),
      pause: () => playstate("Pause"),
      async next() {
        const session = await findSession();
        if (session && atQueueEnd(session)) throw new ProviderError("That's the last song in the queue.");
        await playstate("NextTrack");
      },
      previous: () => playstate("PreviousTrack"),
      restart: () => playstate("Seek", "?seekPositionTicks=0"),
      setShuffle: (on) => general("SetShuffleQueue", { ShuffleMode: on ? "Shuffle" : "Sorted" }),
      setRepeat: (mode) => general("SetRepeatMode", { RepeatMode: REPEAT_TO2[mode] })
    };
  }

  // src/spotify.ts
  var API = "https://api.spotify.com/v1/me/player";
  var PAUSE_MS = 3e4;
  var REPEATS = ["off", "context", "track"];
  function readTrack2(value) {
    if (value === null || value === void 0) return null;
    if (!isObject(value)) throw new Error("Spotify sent an item that isn't an object");
    if (value.type !== "track") return null;
    const { id, name, duration_ms, artists: artists2, album } = value;
    if (id !== null && typeof id !== "string" || typeof name !== "string" || typeof duration_ms !== "number" || !Array.isArray(artists2) || !artists2.every(isName) || album !== void 0 && !isName(album)) {
      throw new Error("Spotify sent a track this plugin can't read");
    }
    return { id, name, duration_ms, artists: artists2, album: album === void 0 ? void 0 : { name: album.name } };
  }
  function readPlayer2(value) {
    if (!isObject(value)) throw new Error("Spotify sent a player state that isn't an object");
    const { is_playing, progress_ms, shuffle_state, repeat_state, item } = value;
    if (typeof is_playing !== "boolean" || progress_ms !== null && typeof progress_ms !== "number" || typeof shuffle_state !== "boolean" || !REPEATS.includes(repeat_state)) {
      throw new Error("Spotify sent a player state this plugin can't read");
    }
    const actions2 = isObject(value.actions) ? value.actions : {};
    const disallows = isObject(actions2.disallows) ? actions2.disallows : {};
    const disallowed = (action) => disallows[action] === true;
    return {
      is_playing,
      progress_ms,
      shuffle_state: disallowed("toggling_shuffle") ? null : shuffle_state,
      repeat_state: disallowed("toggling_repeat_context") && disallowed("toggling_repeat_track") ? null : repeat_state,
      previous: !disallowed("skipping_prev") ? "skip" : disallowed("seeking") ? null : "restart",
      controllable: true,
      item: readTrack2(item)
    };
  }
  var token;
  var tokenFor;
  var pausedUntil = 0;
  async function freshToken(account) {
    const connections = await phoenix.discord.get("/users/@me/connections");
    if (!connections.ok) {
      throw new ProviderError(`Discord didn't list your connections (HTTP ${connections.status}).`);
    }
    const listed = connections.json();
    const spotify2 = (Array.isArray(listed) ? listed : []).find(
      (c) => isObject(c) && c.type === "spotify" && typeof c.id === "string"
    );
    if (!spotify2) throw new ProviderError("Connect Spotify in User Settings > Connections first.");
    const path = `/users/@me/connections/spotify/${encodeURIComponent(spotify2.id)}/access-token`;
    const res = await phoenix.discord.get(path);
    const body = res.ok ? res.json() : void 0;
    const fresh = isObject(body) && typeof body.access_token === "string" ? body.access_token : void 0;
    if (!fresh) throw new ProviderError(`Discord didn't hand out a Spotify token (HTTP ${res.status}).`);
    token = fresh;
    tokenFor = account;
    return fresh;
  }
  async function request(method, route, retry = true) {
    if (Date.now() < pausedUntil) {
      throw new RateLimited("Spotify is rate limiting, try again in a moment.", pausedUntil);
    }
    const account = (await phoenix.discord.me())?.id;
    if (tokenFor !== account) token = void 0;
    const bearer = token ?? await freshToken(account);
    const res = await phoenix.fetch(API + route, {
      method,
      headers: { authorization: `Bearer ${bearer}` },
      // Spotify answers 411 to a PUT or POST without a body.
      body: method === "GET" ? void 0 : {}
    });
    if (res.status === 429) pausedUntil = Date.now() + PAUSE_MS;
    if (res.status === 401 && retry) {
      token = void 0;
      return request(method, route, false);
    }
    return res;
  }
  function failure(res) {
    if (res.status === 404) return new ProviderError("Nothing is playing. Start Spotify on a device first.");
    if (res.status === 429) return new RateLimited("Spotify is rate limiting, try again in a moment.", pausedUntil);
    let detail = "";
    let reason = "";
    try {
      const body = res.json();
      const error = isObject(body) ? body.error : void 0;
      if (isObject(error) && typeof error.message === "string") detail = error.message;
      if (isObject(error) && typeof error.reason === "string") reason = error.reason;
    } catch {
    }
    if (res.status === 403) {
      phoenix.log.warn(`music-controls: Spotify refused (403): ${detail || "no message"}${reason ? ` [${reason}]` : ""}`);
      if (/premium/i.test(`${detail} ${reason}`)) return new ProviderError("Spotify only allows this with Premium.");
      return new ProviderError(detail ? `Spotify refused that: ${detail}.` : "Spotify refused that.");
    }
    return new ProviderError(`Spotify said ${res.status}${detail ? `: ${detail}` : ""}.`);
  }
  async function control(method, route) {
    const res = await request(method, route);
    if (!res.ok) throw failure(res);
  }
  var spotify = {
    name: "Spotify",
    async fetchPlayer() {
      const res = await request("GET", "");
      if (res.status === 204) return null;
      if (!res.ok) throw failure(res);
      return readPlayer2(res.json());
    },
    play: () => control("PUT", "/play"),
    pause: () => control("PUT", "/pause"),
    next: () => control("POST", "/next"),
    previous: () => control("POST", "/previous"),
    restart: () => control("PUT", "/seek?position_ms=0"),
    setShuffle: (on) => control("PUT", `/shuffle?state=${on}`),
    setRepeat: (mode) => control("PUT", `/repeat?state=${mode}`)
  };

  // src/index.ts
  var LYRICS = "https://lrclib.net/api";
  var POLL_MS = 5e3;
  var TICK_MS = 1e3;
  var CIDER_TICK_MS = 250;
  var CIDER_POSITION_MS = 1e3;
  var BACKOFF_MS = 5 * 6e4;
  var LYRICS_KEPT = 20;
  var LYRICS_RETRY_MS = 6e4;
  var LRCLIB_PAUSE_MS = 6e4;
  var DRAWS = phoenix.platform === "windows" || phoenix.platform === "linux" || phoenix.platform === "macos";
  var settings = phoenix.settings.define({
    provider: {
      type: "select",
      title: "Music source",
      options: [
        { value: "spotify", label: "Spotify (connected to Discord)" },
        { value: "jellyfin", label: "Jellyfin" },
        { value: "cider", label: "Cider" }
      ],
      default: "spotify",
      onChange: () => switchSource()
    },
    jellyfinServer: {
      type: "text",
      title: "Jellyfin server",
      description: "Its address, like https://jellyfin.example.com",
      default: "",
      onChange: () => jellyfinChanged()
    },
    jellyfinApiKey: {
      type: "secret",
      title: "Jellyfin API key",
      description: "Made on the server under Dashboard > API Keys",
      default: "",
      onChange: () => jellyfinChanged()
    },
    jellyfinUser: {
      type: "text",
      title: "Jellyfin user",
      description: "Follow only this user's music, best on a server you share",
      default: "",
      onChange: () => jellyfinChanged()
    },
    ciderPort: {
      type: "number",
      title: "Cider port",
      description: "The port set in Cider's Connectivity settings",
      default: 10767,
      onChange: () => ciderChanged()
    },
    ciderApiToken: {
      type: "secret",
      title: "Cider API token",
      description: "Made in Cider under Settings > Connectivity > API Tokens with Playback access",
      default: "",
      onChange: () => ciderChanged()
    },
    showSpotifyControls: {
      type: "switch",
      title: "Show music controls",
      description: "The player above your account (desktop only)",
      default: true,
      onChange: () => rebuild()
    },
    showSpotifyLyrics: {
      type: "switch",
      title: "Show lyrics",
      description: "The current line of the song's lyrics, next to the player",
      default: false,
      onChange: () => rebuild()
    },
    scrollTitles: {
      type: "switch",
      title: "Scroll long titles",
      description: "Scroll a song title or artist that doesn't fit. Each step redraws Discord's window, so turn it off if Discord lags while one scrolls; long ones are cut short then.",
      default: true,
      onChange: () => draw()
    },
    lyricsPosition: {
      type: "select",
      title: "Position of the lyrics",
      options: [
        { value: "below", label: "Below the player" },
        { value: "above", label: "Above the player" }
      ],
      default: "below",
      onChange: () => rebuild()
    },
    showMusicNoteOnNoLyrics: {
      type: "switch",
      title: "Music note without lyrics",
      description: "Show a music note when no lyrics are found",
      default: true,
      onChange: () => draw()
    },
    lyricDelay: {
      type: "number",
      title: "Lyric delay",
      description: "Milliseconds to delay the lyrics by (negative shows them earlier)",
      default: 0,
      onChange: () => draw()
    },
    previousButtonRestartsTrack: {
      type: "switch",
      title: "Previous restarts the song",
      description: "Pressing previous after 3 seconds starts the song over",
      default: true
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
        { value: "30", label: "After 30 minutes" }
      ],
      default: "5",
      onChange: () => draw()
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
      }
    }
  });
  var jellyfinSource = jellyfin(() => ({
    server: settings.jellyfinServer,
    apiKey: settings.jellyfinApiKey,
    user: settings.jellyfinUser
  }));
  var ciderSource = cider(() => ({
    port: settings.ciderPort,
    apiToken: settings.ciderApiToken
  }));
  function provider() {
    if (settings.provider === "cider") return ciderSource;
    return settings.provider === "jellyfin" ? jellyfinSource : spotify;
  }
  function message(err) {
    if (err instanceof ProviderError) return err.message;
    phoenix.log.error("music-controls:", err);
    return `Something went wrong talking to ${provider().name}, see the log.`;
  }
  var state = null;
  var fetchedAt = 0;
  var idleSince = null;
  function idle() {
    const minutes = Number(settings.idleTimeout) || 0;
    return minutes > 0 && idleSince !== null && Date.now() - idleSince >= minutes * 6e4;
  }
  function noteActivity() {
    if (state?.is_playing) idleSince = null;
    else idleSince ??= Date.now();
  }
  function position() {
    if (!state?.item) return 0;
    const elapsed = state.is_playing ? Math.max(0, Date.now() - fetchedAt) : 0;
    const sinceSample = ciderLyricsOn() ? Math.min(elapsed, CIDER_POSITION_MS) : elapsed;
    return Math.min(state.item.duration_ms, (state.progress_ms ?? 0) + sinceSample);
  }
  function repeatedPosition(last, next) {
    if (!last?.is_playing || !next?.is_playing || !last.item || !next.item) return false;
    return last.progress_ms !== null && last.progress_ms === next.progress_ms && trackKey(last.item) === trackKey(next.item);
  }
  var refreshes = 0;
  async function refresh() {
    const mine = ++refreshes;
    const checkedAt = Date.now();
    let next;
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
    void loadLyrics();
    return true;
  }
  var actions = {
    toggle: () => state?.is_playing ? provider().pause() : provider().play(),
    next: () => provider().next(),
    previous: () => state?.previous === "restart" || settings.previousButtonRestartsTrack && position() > 3e3 ? provider().restart() : provider().previous(),
    shuffle: () => provider().setShuffle(!state?.shuffle_state),
    repeat: () => {
      const order = ["off", "context", "track"];
      const now = order.indexOf(state?.repeat_state ?? "off");
      return provider().setRepeat(order[(now + 1) % order.length]);
    }
  };
  function clock(ms) {
    const total = Math.max(0, Math.floor(ms / 1e3));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }
  function artists(track) {
    return track.artists.map((artist) => artist.name).join(", ");
  }
  var lyricsCache = /* @__PURE__ */ new Map();
  var cacheGeneration = 0;
  var shown;
  var lyricsFor;
  var lrclibPausedUntil = 0;
  function trackKey(track) {
    return track.id ?? `${artists(track)} ${track.name}`;
  }
  function readRecord(value) {
    if (!isObject(value)) throw new Error("LRCLIB sent a record that isn't an object");
    const { syncedLyrics } = value;
    if (syncedLyrics === null || syncedLyrics === void 0 || syncedLyrics === "") return null;
    if (typeof syncedLyrics !== "string") throw new Error("LRCLIB sent synced lyrics that aren't text");
    return {
      duration: typeof value.duration === "number" ? value.duration : void 0,
      syncedLyrics
    };
  }
  function parseLrc(lrc) {
    const lines = [];
    for (const raw of lrc.split("\n")) {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!stamps.length) continue;
      const text = raw.replace(/\[[^\]]*\]/g, "").trim();
      for (const stamp of stamps) {
        lines.push({ time: Math.round((Number(stamp[1]) * 60 + Number(stamp[2])) * 1e3), text });
      }
    }
    return lines.sort((a, b) => a.time - b.time);
  }
  function query(fields) {
    return Object.entries(fields).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&");
  }
  async function lrclib(route) {
    if (Date.now() < lrclibPausedUntil) throw new Error("LRCLIB is rate limiting");
    const res = await phoenix.fetch(`${LYRICS}${route}`, {
      // LRCLIB asks clients to name themselves.
      headers: { "user-agent": "Sunbird music-controls (https://github.com/sunbird-tools/sunbird)" }
    });
    if (res.status === 429) lrclibPausedUntil = Date.now() + LRCLIB_PAUSE_MS;
    return res;
  }
  async function fetchLyrics(track) {
    const key = trackKey(track);
    if (lyricsCache.has(key)) return lyricsCache.get(key) ?? null;
    const generation = cacheGeneration;
    const artist = track.artists[0]?.name ?? "";
    const seconds = track.duration_ms / 1e3;
    let record = null;
    const exact = await lrclib(
      `/get?${query({
        artist_name: artist,
        track_name: track.name,
        album_name: track.album?.name ?? "",
        duration: String(Math.round(seconds))
      })}`
    );
    if (exact.ok) record = readRecord(exact.json());
    else if (exact.status !== 404) throw new Error(`LRCLIB said ${exact.status}`);
    if (!record) {
      const found = await lrclib(`/search?${query({ artist_name: artist, track_name: track.name })}`);
      if (!found.ok) throw new Error(`LRCLIB said ${found.status}`);
      const hits = found.json();
      if (!Array.isArray(hits)) throw new Error("LRCLIB sent search results that aren't a list");
      const distance = (hit) => Math.abs((hit.duration ?? 0) - seconds);
      record = hits.map(readRecord).filter((hit) => hit !== null).sort((a, b) => distance(a) - distance(b))[0] ?? null;
    }
    const parsed = record ? parseLrc(record.syncedLyrics) : [];
    const lines = parsed.length ? parsed : null;
    if (generation !== cacheGeneration) return lines;
    lyricsCache.set(key, lines);
    if (lyricsCache.size > LYRICS_KEPT) {
      const oldest = lyricsCache.keys().next().value;
      if (oldest !== void 0) lyricsCache.delete(oldest);
    }
    return lines;
  }
  var failedFor;
  var retryAt = 0;
  var loads = 0;
  function resetLyrics() {
    loads++;
    lyricsFor = void 0;
    failedFor = void 0;
    shown = void 0;
  }
  async function loadLyrics() {
    const track = state?.item;
    if (!DRAWS || !track || !settings.showSpotifyLyrics) return;
    const key = trackKey(track);
    if (key === lyricsFor || key === failedFor && Date.now() < retryAt) return;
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
        lyricsFor = void 0;
        failedFor = key;
        retryAt = Math.max(Date.now() + LYRICS_RETRY_MS, lrclibPausedUntil);
      }
    }
  }
  function currentLine() {
    const note = settings.showMusicNoteOnNoLyrics ? "\u266A" : "";
    const track = state?.item;
    const lyrics = track && shown?.key === trackKey(track) ? shown.lines : null;
    if (!lyrics) return { now: note, next: "" };
    const at = position() - (Number(settings.lyricDelay) || 0);
    let index = -1;
    lyrics.forEach((line, i) => {
      if (line.time <= at) index = i;
    });
    const text = (i) => {
      const line = lyrics[i]?.text;
      return line === void 0 ? "" : line === "" || line === "\u266A" ? "\u266A" : line;
    };
    return { now: index < 0 ? note : text(index), next: text(index + 1) };
  }
  var svg = (path) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${path}"/></svg>`;
  var ICONS = {
    shuffle: svg(
      "M10.59 9.17 5.41 4 4 5.41l5.17 5.17zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04z"
    ),
    previous: svg("M6 6h2v12H6zm3.5 6 8.5 6V6z"),
    play: svg("M8 5v14l11-7z"),
    pause: svg("M6 19h4V5H6zm8-14v14h4V5z"),
    next: svg("M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"),
    repeat: svg("M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"),
    repeatOne: svg("M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2zm-4-2V9h-1l-2 1v1h1.5v4z")
  };
  var player;
  var lyricsPanel;
  function press(run) {
    return () => {
      void (async () => {
        let failed = false;
        try {
          await run();
        } catch (err) {
          failed = true;
          phoenix.ui.toast(message(err));
        }
        await phoenix.sleep(400);
        try {
          await refresh();
        } catch (err) {
          if (!failed) phoenix.ui.toast(message(err));
        }
      })();
    };
  }
  var MARQUEE_MS = 150;
  var MARQUEE_HOLD = Math.round(2e3 / MARQUEE_MS);
  var MARQUEE_GAP = "     ";
  var marqueeStep = 0;
  var marqueeFor;
  function overflows(text) {
    return countGraphemes(text) > WRAP_CHARS;
  }
  function marquee(text) {
    if (!overflows(text)) return text;
    if (!settings.scrollTitles) return [...splitGraphemes(text)].slice(0, WRAP_CHARS - 1).join("") + "\u2026";
    const loop = [...splitGraphemes(text), ...MARQUEE_GAP];
    const offset = Math.max(0, marqueeStep % (loop.length + MARQUEE_HOLD) - MARQUEE_HOLD);
    return [...loop, ...loop].slice(offset, offset + WRAP_CHARS).join("");
  }
  function playerText(track) {
    const album = track.album?.name;
    return { title: track.name, subtitle: `by ${artists(track)}${album ? ` \xB7 on ${album}` : ""}` };
  }
  function playerContent() {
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
        end: clock(track.duration_ms)
      },
      buttons: buttons(state)
    };
  }
  function buttons(now) {
    if (!now.controllable) return [];
    const shown2 = [];
    if (now.shuffle_state !== null) {
      shown2.push({ label: "Shuffle", icon: ICONS.shuffle, active: now.shuffle_state, onPress: press(actions.shuffle) });
    }
    if (now.previous !== null) {
      shown2.push({ label: "Previous", icon: ICONS.previous, onPress: press(actions.previous) });
    }
    shown2.push(
      {
        label: now.is_playing ? "Pause" : "Play",
        icon: now.is_playing ? ICONS.pause : ICONS.play,
        onPress: press(actions.toggle)
      },
      { label: "Next", icon: ICONS.next, onPress: press(actions.next) }
    );
    if (now.repeat_state !== null) {
      shown2.push({
        label: "Repeat",
        icon: now.repeat_state === "track" ? ICONS.repeatOne : ICONS.repeat,
        active: now.repeat_state !== "off",
        onPress: press(actions.repeat)
      });
    }
    return shown2;
  }
  var WRAP_CHARS = 30;
  function wrap(text) {
    const lines = [];
    let line = [];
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
  function lyricsContent() {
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
    const blank = { title: "" };
    const add = (on) => on ? phoenix.ui.addUserPanel(blank) : void 0;
    if (settings.lyricsPosition === "above") {
      lyricsPanel = add(settings.showSpotifyLyrics);
      player = add(settings.showSpotifyControls);
    } else {
      player = add(settings.showSpotifyControls);
      lyricsPanel = add(settings.showSpotifyLyrics);
    }
    player?.update(null);
    lyricsPanel?.update(null);
    lyricsFor = void 0;
    draw();
    void loadLyrics();
  }
  var running = true;
  phoenix.onUnload(() => {
    running = false;
  });
  var nextCheck = 0;
  var reported;
  function switchSource(wait = 0) {
    refreshes++;
    state = null;
    idleSince = null;
    nextCheck = Date.now() + wait;
    reported = void 0;
    resetLyrics();
    draw();
  }
  var TYPING_MS = 2e3;
  function jellyfinChanged() {
    if (settings.provider === "jellyfin") switchSource(TYPING_MS);
  }
  function ciderChanged() {
    if (settings.provider === "cider") switchSource(TYPING_MS);
  }
  function ciderLyricsOn() {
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
            if (await refresh()) reported = void 0;
          } catch (err) {
            state = null;
            noteActivity();
            draw();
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
        } else if (state?.is_playing || !ciderLyricsOn() && idleSince !== null) {
          draw();
        }
      }
      await phoenix.sleep(state?.is_playing && ciderLyricsOn() ? CIDER_TICK_MS : TICK_MS);
    }
  }
  async function scroll() {
    if (!DRAWS) return;
    let due = Date.now();
    while (running) {
      due += MARQUEE_MS;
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
  var WASM_URL = "https://raw.githubusercontent.com/verstummter/music-controls/main/music-controls.wasm";
  var WASM_ASKED = "wasmPromptAnswered";
  async function suggestWasm() {
    if (!DRAWS || phoenix.storage.get(WASM_ASKED)) return;
    await phoenix.sleep(8e3);
    if (!running) return;
    const picked = await phoenix.ui.choose({
      title: "music-controls has a WASM build",
      message: "It shows the song's cover art in the panel and needs Sunbird 0.6.8 or newer. Copy the link and paste it under Settings \u2192 Sunbird \u2192 install a plugin from a URL; it replaces this one.",
      options: ["Copy link", "Later", "Don't ask again"]
    });
    if (picked === 0) {
      phoenix.ui.copy(WASM_URL);
      phoenix.ui.toast("Link copied, paste it under Settings \u2192 Sunbird \u2192 install a plugin from a URL");
    }
    if (picked === 0 || picked === 2) phoenix.storage.set(WASM_ASKED, true);
  }
  rebuild();
  void watch();
  void scroll();
  void suggestWasm();
})();
