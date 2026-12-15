// v1 player: Lyria PCM from the relay into Web Audio.
// Scheduled buffers with a lead. A late chunk re-primes the lead and counts as a gap.
// A deck is one relay socket, one Lyria session and one gain bus. A tempo or rhythm change needs a context reset,
// which Lyria plays as a hard cut; cross() hides it with a second deck.
// scheduled buffers, an AudioWorklet ring buffer if they glitch.

import { mastering } from "./mastering.js";

const RATE = 48000;
// Tuning knob: gap safety against steer latency. 1.0 s gapped once in 10 live minutes and came within 0.07 s
// in another run (2026-10-12); chunks arrived up to 1 s late. Every second here is a second of fader lag.
const LEAD = 2.0;
// Tuning knob: the equal-power cross-fade between decks. The beats are not matched, so they clash for this long;
// much shorter and it sounds like the cut it hides.
export const FADE = 5.0;
// Local pages talk to a local relay; any other page (GitHub Pages, a phone on the LAN) to the Fly app, which is
// wss so an https page may open it.
const local = () => ["localhost", "127.0.0.1"].includes(location.hostname);
export const RELAY = local() ? `ws://${location.hostname}:8765` : "wss://vibepult-relay.fly.dev";

const frag = new URLSearchParams(location.hash.slice(1));
// The page shows to everyone: a visitor logs in with GitHub or Google, or plays without an account (v2.js). The
// body starts hidden in the html, so nothing flashes while the modules load and nothing shows with JavaScript off.
document.body.hidden = false;

// The first frame of a socket: the login, which v2.js keeps, else the browser's anonymous id, which only v2.js
// gives, on localhost too. A page with neither (v1) sends {} on localhost, which the dev relay takes; off
// localhost it has nothing to play on (null). No token is read or sent: one a browser holds from before stays
// in its storage, untouched.
let anonId = null;
export const anonymous = (id) => { anonId = id; };
export function hello() {
  if (localStorage.relayLogin) return { login: localStorage.relayLogin };
  if (anonId) return { anon: anonId };
  return local() ? {} : null;
}
// A login the relay refused (4401) is forgotten: the one in `first`, not another that the browser holds by now
// (another tab logged in meanwhile). Its mark of a deletion cut short goes with it (deleteAccount).
function forget(first) {
  if (first.login && localStorage.relayLogin === first.login) { delete localStorage.relayLogin; delete localStorage.relayName; delete localStorage.relayDeleteLeft; }
}
// The mastering chain (mastering.js) sits between the decks and the volume. Always, since 2026-11-06: heard better on
// three Party pairs offline and not worse live. `p=master:0` plays the plain path, one reload apart,
// for an A/B by ear. Read once at load. Its two live controls, Bass and the width half of Space, are
// bass() and space() below, moved by the v2 board; `p=bass:100,space:0` pins them, board values 0 to 100, and
// the pin wins over the strips.
const PINS = Object.fromEntries((frag.get("p") || "").split(",").map((kv) => kv.split(":")));
const MASTERED = PINS.master !== "0";

let ctx, master, input, url, onstatus, deck, fading; // input: the chain or the volume; deck: the one steered and heard; fading: the old one on its way out
let chain = null; // the mastering chain's live controls (mastering.js), null on the plain path
const live = {}; // bass and space as last set: a move before the first Play lands when the chain is made
let pending = null; // the connect in flight: a second Play waits on it instead of opening a second deck (2026-11-02)
let opening = null; // the cross in flight: a second cross() before the ack waits on it instead of opening a third deck
const stats = { gaps: 0, played: 0 };  // played: seconds of audio scheduled since PLAY
const last = { playing: false };  // board or prompts and config, playing: what a reconnect replays
let delay = 1000;  // reconnect backoff, 1 s doubling to 30 s

// Must run from a user gesture (PLAY): browsers block audio before one. The Fly relay cold-starts on the first Play,
// so a second click 5 to 25 s later is normal; it must not open a second socket (heard 2026-10-22: two decks for 17
// minutes, only one steered).
export function connect(relay, status) {
  if (pending) return pending;
  if (!ctx) {
    ctx = new AudioContext({ sampleRate: RATE });
    master = ctx.createGain();
    master.connect(ctx.destination);
    input = MASTERED ? (chain = mastering(ctx, master)).input : master; // the volume last: the knob must not drive the limiter
    for (const [k, v] of Object.entries(live)) chain?.[k](v);
  }
  ctx.resume();
  url = relay; onstatus = status;
  return pending = open().then((d) => { deck = d; }).finally(() => { pending = null; });
}

// Resolves on the relay's first frame (its ack to our hello), rejects with the close code (e.code) before that:
// 4401 unauthorized, 4403 time used up (e.reason: when it is back), 4429 busy, 1006 no relay. `e.via` and `d.via`
// say what the socket played on: "login", "anon" or "dev" ({} on localhost).
// Two 4401s are the page's own, as the relay would say them: nothing to play on, which opens no socket (`via`
// null); and a login that this browser forgot before the relay's ack (Log out, here or in another tab), which closes
// that socket.
// `was`: what the deck this one replaces played on (a reconnect, a second deck). A deck on a login that the browser no
// longer holds is not replaced by an anonymous one: nothing to play on, as before #169.
// The line: a socket whose pool is full gets `{wait: place}` before its ack, again at each new place, and then
// `left` when the relay takes it. A wait is no ack: the open stays pending, the page sends nothing and hears the place
// as a "wait" status. A waiting socket that drops with no refusal is dialled again with the same first frame, 1 s
// doubling to 30, until it is taken or leave() (Stop) ends the wait, which rejects with code "stopped". A second deck
// (`second`) does not wait: it closes and rejects with code "wait", so cross() lands its move as a reset.
let waiting = null; // the deck whose socket waits in line
const dials = new Set(); // the decks whose socket the relay has not acked yet, in line or not
export const waits = () => waiting !== null;
export const place = () => waiting?.place ?? null; // null while the waiting socket redials: no place is known then
export function leave() {
  if (!waiting) return false;
  last.playing = false; // a reconnect that waited: nothing replays
  waiting.leave();
  return true;
}

function open(was = null, second = false) {
  const first = hello();
  if (!first || (first.anon && was && was !== "anon")) return Promise.reject(Object.assign(new Error("no login, no id"), { code: 4401, via: null }));
  const d = { ws: null, bus: null, nextStart: 0, live: false, prime: true, onfirst: null, via: first.login ? "login" : first.anon ? "anon" : "dev", place: null, left: false };
  return new Promise((ok, fail) => {
    let acked = false, pause = 1000, retry = null;
    const refuse = (code, reason) => { dials.delete(d); if (waiting === d) waiting = null; fail(Object.assign(new Error("relay closed"), { code, reason, via: d.via })); };
    d.leave = (code = "stopped") => { d.left = true; clearTimeout(retry); refuse(code); if (d.ws.readyState !== WebSocket.CLOSED) d.ws.close(); };
    const dial = () => {
      d.ws = new WebSocket(url);
      d.ws.binaryType = "arraybuffer";
      d.ws.onopen = () => d.ws.send(JSON.stringify(first));
      d.ws.onmessage = (ev) => {
        if (acked && d !== deck && d !== fading) return close(d);  // orphaned by two opens in flight: nobody steers it, nobody hears it
        if (typeof ev.data !== "string") return d.live && enqueue(d, ev.data);
        const m = JSON.parse(ev.data);
        if (!acked && first.login && localStorage.relayLogin !== first.login) { d.left = true; refuse(4401); return close(d); }
        if (!acked && "wait" in m) {
          if (second) { d.left = true; refuse("wait"); return close(d); }  // a second deck gives up: the move lands as a reset
          if (d.left) return;
          d.place = m.wait; waiting = d;
          return onstatus({ status: "wait", place: m.wait });
        }
        if (!acked) { acked = true; dials.delete(d); if (waiting === d) waiting = null; ok(d); }
        if (m.status === "reconnecting") d.prime = true;  // the gap that follows is expected, not counted
        if (d === deck || "left" in m) onstatus(m);  // a fading deck's status is nobody's business; the time left is the listener's, whichever deck says it
      };
      // onerror needs no handler: a close always follows it
      d.ws.onclose = (ev) => onclose(ev);
    };
    const onclose = (ev) => {
      if (ev.code === 4401 && !deleting && localStorage.relayDeleteLeft !== first.login) forget(first); // while a deletion runs, or after one was cut short, its answer decides (deleteAccount)
      if (!acked && d.left) return refuse("stopped");
      if (!acked && waiting === d && ![4401, 4403, 4429].includes(ev.code)) {
        d.place = null;
        onstatus({ status: "reconnecting", reason: "relay closed" });
        retry = setTimeout(dial, pause);
        pause = Math.min(pause * 2, 30000);
        return;
      }
      if (!acked) return refuse(ev.code, ev.reason);
      if (d !== deck) return;
      if (ev.code === 4403) return timeUp(ev.reason);
      if (ev.code === 4401 || ev.code === 4429) return onstatus(ev.code === 4401 ? { status: "unauthorized", via: d.via } : { status: "busy" });
      if (!last.playing) return onstatus({ status: "closed" });
      onstatus({ status: "reconnecting", reason: "relay closed" });
      reconnect();
    };
    dials.add(d);
    dial();
  });
}

// A deck nobody hears again: silent now, closed, and no longer the deck, so its close reports nothing and nothing
// reconnects.
function hangUp(d) {
  if (d === deck) { deck = null; last.playing = false; }
  if (d === fading) fading = null;
  close(d);
}

// The listener's time is used up, said by a 4403 at any socket: every deck stops at once, nothing
// reconnects, and the page learns when the time is back (`back`, UTC ISO 8601).
function timeUp(back) {
  for (const d of [deck, fading]) if (d) hangUp(d);
  onstatus({ status: "timeup", back });
}

const hangUpVia = (via) => { for (const d of [deck, fading]) if (d?.via === via) hangUp(d); };

// Log out: the browser forgets the login and the name at once, the decks that play on it close, and a new
// socket's first frame ends the login on the relay, which then closes it. With no relay to answer, the rest holds.
export function logout() {
  const login = localStorage.relayLogin;
  forget({ login });
  hangUpVia("login");
  if (waiting?.via === "login") waiting.leave(4401); // in line on the login: refused as a logout before the ack is
  if (!login) return;
  const ws = new WebSocket(RELAY);
  ws.onopen = () => ws.send(JSON.stringify({ logout: login }));
}

// Delete account: what plays on the login stops as at Log out, an open or a wait on it ends, and a new socket's
// only frame asks the relay to delete the account. The login stays until the relay answers: 1000 "deleted", or 4401
// (it is gone already), forgets it; any other close, a socket that never opens included, keeps it. Resolves with
// "deleted", "gone" or "failed". One at a time: a call while one runs opens nothing and gets the same answer.
// A failed one may have deleted part of it (the account doc, not yet its logins), so its login is marked: a
// 4401 on it then keeps it, and the page sends the delete again (deleteLeft(), v2.js), which the relay finishes.
let deleting = null;
export const isDeleting = () => deleting !== null;
export const deleteLeft = () => !!localStorage.relayLogin && localStorage.relayDeleteLeft === localStorage.relayLogin;
export function deleteAccount() {
  const login = localStorage.relayLogin;
  if (deleting || !login) return deleting;
  hangUpVia("login");
  for (const d of dials) if (d.via === "login") d.leave();
  return deleting = new Promise((done) => {
    const ws = new WebSocket(RELAY);
    ws.onopen = () => ws.send(JSON.stringify({ delete: login }));
    ws.onclose = ({ code, reason }) => {
      deleting = null;
      const said = code === 1000 && reason === "deleted" ? "deleted" : code === 4401 ? "gone" : "failed";
      if (said !== "failed") forget({ login });
      else if (localStorage.relayLogin === login) localStorage.relayDeleteLeft = login;
      done(said);
    };
  });
}

// The listener's saved days: a new socket's only frame asks the relay for them, with a save or a remove beside
// it (`more`: { save: { id?, name, segments } } or { remove: id }); the relay answers one frame and closes. No deck,
// no audio, no listening time. A local page asks without a login: the dev relay keeps the days of "dev".
// Resolves with the relay's answer, { days, saved? }; rejects with the close code in `e.code`: 4401 no login or one the
// relay does not know, 4400 a day the relay refuses, 4404 a day that is not this account's, 1006 no relay.
export const keepsDays = () => Boolean(localStorage.relayLogin) || local();
export function days(more = {}) {
  if (!keepsDays()) return Promise.reject(Object.assign(new Error("no login"), { code: 4401 }));
  return new Promise((ok, fail) => {
    const ws = new WebSocket(RELAY);
    let got = null;
    ws.onopen = () => ws.send(JSON.stringify({ days: localStorage.relayLogin ?? "", ...more }));
    ws.onmessage = (ev) => { if (typeof ev.data === "string") got = JSON.parse(ev.data); };
    ws.onclose = ({ code, reason }) => (Array.isArray(got?.days) ? ok(got) : fail(Object.assign(new Error(reason || "relay closed"), { code })));
  });
}

// The relay went away mid-play (the Fly machine restarted, the network blinked): open a new deck after the backoff
// and replay the last board (v2, #133), or prompts and config, with play. Audio already scheduled on the old deck
// plays out meanwhile. Stops on STOP, on a 4401 or cap refusal, on time used up, or when cross() opened a deck in
// the meantime.
async function reconnect() {
  const was = deck;
  await new Promise((r) => setTimeout(r, delay));
  delay = Math.min(delay * 2, 30000);
  if (deck !== was || !last.playing) return;
  try { deck = await open(was.via); }
  catch (e) {
    if (e.code === "stopped") return; // Stop while it waited in line
    if (e.code === 4429 && (waiting || pending)) return; // a Play's newer socket waits or opens: the relay closed this one for it, and that one reports
    if (e.code === 4403) return timeUp(e.reason);
    if (e.code === 4401 || e.code === 4429) return onstatus(e.code === 4401 ? { status: "unauthorized", via: e.via } : { status: "busy" });
    return reconnect();
  }
  delay = 1000;
  send(last.board ? { board: last.board, control: "play" } : { prompts: last.prompts, config: last.config, control: "play" });
}

export function send(frame) {
  if (!deck) return; // hung up (time up, logged out): a steer armed before still fires
  if (frame.board) last.board = frame.board;
  if (frame.prompts) last.prompts = frame.prompts;
  if (frame.config) last.config = frame.config;
  if (["play", "pause", "stop"].includes(frame.control)) last.playing = frame.control === "play";
  if (frame.control === "play" && !deck.live) {
    deck.live = true; deck.prime = true;
    deck.bus = ctx.createGain();
    deck.bus.connect(input);
    if (!fading) { stats.gaps = 0; stats.played = 0; }
  }
  if (frame.control === "stop" || frame.control === "pause") { cut(deck); if (fading) close(fading); fading = null; }
  deck.ws.send(JSON.stringify({ deck: 0, ...frame }));
}

// A new deck plays `frame` (prompts, config and play) while this one plays on. When the new deck's first chunk is
// scheduled, the two cross-fade over FADE seconds and the old one closes. If no second deck opens, or a fade is
// still running, the reset goes to this deck: the hard cut, but the tempo lands. A third deck mid-fade would put
// a second gain curve on a bus that is still fading, which Web Audio refuses (heard 2026-10-15: every chunk after
// that threw, and the deck's chunks piled up on one start time). A second cross() before the relay's ack waits for
// that open, then takes the fade branch: its frame lands as a reset on the new deck, never as a third socket.
// A new deck refused for time used up (4403) stops the music instead: no reset, no deck at all. So does one refused
// for its login or its anonymous id (4401): the decks on it close, and the page hears it.
// A new deck that the relay puts in line (`wait`, #171) is given up: closed, and the move lands as the reset.
export async function cross(frame) {
  if (opening) return opening.then(() => cross(frame));
  if (!deck) return; // hung up (time up, logged out) while this cross waited
  if (fading) return send({ ...frame, control: "reset" });
  const next = await (opening = open(deck.via, true).catch((e) => e));
  opening = null;
  if (next.code === 4403) return timeUp(next.reason);
  if (next.code === 4401 && (next.via === "login" || next.via === "anon")) { hangUpVia(next.via); return onstatus({ status: "unauthorized", via: next.via }); }
  if (!deck) { if (!(next instanceof Error)) close(next); return; } // hung up while it opened
  if (next instanceof Error) return send({ ...frame, control: "reset" });
  fading = deck; deck = next;
  send(frame);
  deck.bus.gain.value = 0;
  deck.onfirst = fade;
}

function fade(at) {
  const old = fading, cur = deck, n = 64, out = new Float32Array(n), inn = new Float32Array(n);
  for (let i = 0; i < n; i++) { out[i] = Math.cos(Math.PI / 2 * i / (n - 1)); inn[i] = Math.sin(Math.PI / 2 * i / (n - 1)); }
  old.bus.gain.setValueCurveAtTime(out, at, FADE);
  cur.bus.gain.setValueCurveAtTime(inn, at, FADE);
  setTimeout(() => cur === deck && onstatus({ status: "crossfading" }), (at - ctx.currentTime) * 1000);
  setTimeout(() => {
    if (fading === old) { close(old); fading = null; }
    if (cur === deck) onstatus({ status: "playing" });
  }, (at + FADE - ctx.currentTime) * 1000);
}

export const isOpen = () => deck?.ws.readyState === WebSocket.OPEN;
export const isConnecting = () => pending !== null;
export const volume = (v) => { if (master) master.gain.value = v; };
// Bass and Space's width: the chain's two exact controls, a board value 0 to 100 each. A move ramps the chain
// and nothing else: no deck, nothing to the relay. Silent on the plain path.
export const bass = (v) => { live.bass = v; chain?.bass(v); };
export const space = (v) => { live.space = v; chain?.space(v); };
for (const [k, f] of [["bass", bass], ["space", space]]) if (PINS[k] && Number.isFinite(+PINS[k])) f(+PINS[k]);
// The page shows this and sends it to the relay every 30 s as a stats frame: a replay then shows gaps and double decks.
export const status = () => ({ ...stats, buffered: deck?.live ? Math.max(0, deck.nextStart - ctx.currentTime) : 0,
  decks: [deck, fading].filter((d) => d?.live).length });

// Silence now: audio already scheduled plays into a disconnected bus.
function cut(d) {
  d.live = false; d.nextStart = 0;
  d.bus?.disconnect();
}

function close(d) {
  cut(d);
  d.ws.close();  // the relay closes its Lyria session with the socket
}

function enqueue(d, data) {
  const i16 = new Int16Array(data), frames = i16.length / 2;
  const buf = ctx.createBuffer(2, frames, RATE);
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  for (let i = 0; i < frames; i++) { L[i] = i16[2 * i] / 32768; R[i] = i16[2 * i + 1] / 32768; }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(d.bus);
  if (d.nextStart < ctx.currentTime) {
    if (!d.prime && d === deck) { stats.gaps++; console.warn(`gap at ${stats.played.toFixed(0)} s of audio`); }
    d.nextStart = ctx.currentTime + LEAD;
  }
  d.prime = false;
  const at = d.nextStart;
  src.start(at);
  d.nextStart += buf.duration;
  if (d === deck) stats.played += buf.duration;
  if (d.onfirst) { const first = d.onfirst; d.onfirst = null; first(at); }  // after the bookkeeping: a throw here must not repeat
}
