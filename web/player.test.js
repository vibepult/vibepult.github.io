// node --test web/player.test.js — the two-deck cross-fade, with Web Audio and WebSocket stubbed.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const sockets = [], curves = [], starts = [];
class WS {
  static OPEN = 1;
  static greet = [{ deck: 0, status: 'connecting' }]; // the relay's frames once the first frame is in: its ack, a login's `left` before it
  constructor() { this.sent = []; this.readyState = 1; this.closed = false; sockets.push(this); queueMicrotask(() => { this.onopen?.(); if (!WS.refuse) queueMicrotask(() => this.say(WS.greet)); else this.close(WS.refuse, WS.reason); }); }
  say([m, ...more]) { if (m) { this.text(m); queueMicrotask(() => this.say(more)); } } // one frame a turn, as a browser hands them over
  send(s) { this.sent.push(JSON.parse(s)); }
  close(code = 1000, reason = '') { this.closed = true; this.readyState = 3; this.onclose?.({ code, reason }); }
  text(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
  pcm(seconds) { this.onmessage({ data: new ArrayBuffer(seconds * 48000 * 4) }); }
}
const node = (extra = {}) => ({ ...extra, to: [], connect(n, o = 0, i = 0) { this.to.push([n, o, i]); }, disconnect() {} });
const target = { setTargetAtTime(v) { this.target = v; } }; // a ramped move lands here
const gain = () => node({ gain: { value: 1, ...target, setValueCurveAtTime: (c, at, dur) => curves.push({ edge: c[0], at, dur }) } });
const param = (...keys) => Object.fromEntries(keys.map(k => [k, { ...target }]));
globalThis.WebSocket = WS;
globalThis.location = { hostname: 'pages.test', hash: '#a=1&token=sekret', pathname: '/v2.html', search: '' };
globalThis.localStorage = {};
globalThis.document = { body: { hidden: true } }; // <body hidden> in the html
let replaced;
globalThis.history = { replaceState: (...a) => { replaced = a[2]; } };
const ctxs = [];
globalThis.AudioContext = class {
  currentTime = 10; destination = { kind: 'destination' }; created = [];
  constructor() { ctxs.push(this); const made = f => (...a) => { const n = f(...a); this.created.push(n); return n; }; for (const k of ['createGain', 'createChannelSplitter', 'createChannelMerger', 'createBiquadFilter', 'createDynamicsCompressor', 'createWaveShaper']) this[k] = made(this[k]); }
  resume() {}
  createGain = gain;
  createChannelSplitter = () => node({ kind: 'splitter' });
  createChannelMerger = () => node({ kind: 'merger' });
  createBiquadFilter = () => node({ kind: 'biquad', ...param('frequency', 'Q', 'gain') });
  createDynamicsCompressor = () => node({ kind: 'limiter', ...param('threshold', 'knee', 'ratio', 'attack', 'release') });
  createWaveShaper = () => node({ kind: 'shaper' });
  createBuffer(ch, frames) { return { duration: frames / 48000, getChannelData: () => new Float32Array(frames) }; }
  createBufferSource() { return { connect() {}, start: t => starts.push(t) }; }
};
mock.timers.enable({ apis: ['setTimeout'] });
const player = await import('./player.js');
const MAIN = 'm'.repeat(32); // the anonymous id the copies below play on, as v2.js gives one
player.anonymous(MAIN);
const { MASTERING, makeup } = await import('./mastering.js');

test('cross: the new deck fades in when its first chunk is scheduled, then the old deck closes', async () => {
  const seen = [];
  await player.connect('ws://x', m => seen.push(m.status));
  player.send({ prompts: [{ text: 'a', weight: 1 }], control: 'play' });
  sockets[0].text({ status: 'playing' });
  sockets[0].pcm(2);
  assert.deepEqual(starts, [12]); // LEAD
  assert.equal(player.status().buffered, 4);

  await player.cross({ prompts: [{ text: 'b', weight: 1 }], config: { bpm: 130 }, control: 'play' });
  assert.equal(sockets.length, 2);
  assert.equal(sockets[1].sent[1].control, 'play');
  player.send({ config: { bpm: 130, density: 0.5 } }); // steers go to the new deck
  assert.equal(sockets[1].sent.length, 3);
  sockets[0].text({ status: 'reconnecting' }); // the old deck's news is dropped
  sockets[0].pcm(2);
  assert.deepEqual(seen, ['playing']);

  sockets[1].pcm(2);
  assert.deepEqual(curves.map(c => [c.edge, c.at, c.dur]), [[1, 12, 5], [0, 12, 5]]); // out and in, equal power
  mock.timers.tick(2000);
  assert.deepEqual(seen, ['playing', 'crossfading']);
  assert.equal(sockets[0].closed, false);
  mock.timers.tick(5000);
  assert.equal(sockets[0].closed, true);
  assert.deepEqual(seen, ['playing', 'crossfading', 'playing']);
  assert.ok(player.isOpen());
});

test('cross during a fade: no third deck, the current deck takes the reset', async () => {
  await player.cross({ prompts: [{ text: 'c', weight: 1 }], config: { bpm: 135 }, control: 'play' });
  assert.equal(sockets.length, 3);
  sockets[2].pcm(2); // the fade starts, the old deck is still open
  assert.equal(sockets[1].closed, false);
  await player.cross({ prompts: [{ text: 'd', weight: 1 }], config: { bpm: 140 }, control: 'play' });
  assert.equal(sockets.length, 3); // no new socket
  assert.equal(sockets[2].sent.at(-1).control, 'reset');
  assert.equal(curves.length, 4); // no curve on a bus that is still fading
  mock.timers.tick(7000); // LEAD + FADE
  assert.equal(sockets[1].closed, true);
  await player.cross({ prompts: [{ text: 'e', weight: 1 }], config: { bpm: 145 }, control: 'play' }); // after the fade, a new deck again
  assert.equal(sockets.length, 4);
});

test('a token in the fragment or in storage is not taken and not sent; close codes on the rejection, the page stays in view', async () => {
  assert.equal(replaced, undefined); // the module leaves the address alone: v2.js takes token= out with the login keys
  assert.equal(localStorage.relayToken, undefined); // and storage gains nothing
  assert.equal(document.body.hidden, false); // the module shows the page
  assert.deepEqual(sockets.at(-1).sent[0], { anon: MAIN });
  localStorage.relayToken = 'sekret'; // one a browser holds from before
  assert.deepEqual(player.hello(), { anon: MAIN });
  WS.refuse = 4429;
  await assert.rejects(player.connect('ws://x', () => {}), { code: 4429 });
  WS.refuse = 4401;
  assert.equal(document.body.hidden, false); // busy does not blank the page
  await assert.rejects(player.connect('ws://x', () => {}), { code: 4401, via: 'anon' });
  assert.equal(localStorage.relayToken, 'sekret'); // untouched
  assert.equal(document.body.hidden, false); // a refusal leaves the page in view
  delete localStorage.relayToken;
});

test('reconnect: a lost relay mid-play comes back with backoff and the last prompts; not after STOP', async () => {
  assert.equal(player.RELAY, 'wss://vibepult-relay.fly.dev'); // not a local page
  WS.refuse = undefined;
  const seen = [];
  await player.connect('ws://x', m => seen.push(m.status));
  player.send({ prompts: [{ text: 'f', weight: 1 }], config: { bpm: 150 }, control: 'play' });
  const n = sockets.length;
  sockets.at(-1).close(1006);
  assert.deepEqual(seen, ['reconnecting']);
  WS.refuse = 1006; // the machine is still booting
  mock.timers.tick(1000);
  await new Promise(r => setImmediate(r));
  assert.equal(sockets.length, n + 1);
  WS.refuse = undefined;
  mock.timers.tick(1000); // 2 s: nothing yet
  await new Promise(r => setImmediate(r));
  assert.equal(sockets.length, n + 1);
  mock.timers.tick(1000);
  await new Promise(r => setImmediate(r));
  assert.equal(sockets.length, n + 2);
  assert.deepEqual(sockets.at(-1).sent, [{ anon: MAIN }, { deck: 0, prompts: [{ text: 'f', weight: 1 }], config: { bpm: 150 }, control: 'play' }]);
  assert.ok(player.isOpen());
  player.send({ control: 'stop' });
  sockets.at(-1).close(1006);
  mock.timers.tick(30000);
  await new Promise(r => setImmediate(r));
  assert.equal(sockets.length, n + 2);
  assert.equal(seen.at(-1), 'closed');
});

test('double Play: two connects before the ack share one socket and one deck', async () => {
  const n = sockets.length;
  player.connect('ws://x', () => {}); // the relay cold-starts
  const a = player.connect('ws://x', () => {}); // the person clicks again: the same open
  assert.ok(player.isConnecting());
  assert.equal(sockets.length, n + 1);
  await a;
  assert.ok(!player.isConnecting() && player.isOpen());
  player.send({ prompts: [{ text: 'g', weight: 1 }], control: 'play' });
  player.send({ prompts: [{ text: 'g', weight: 1 }], control: 'play' }); // the second click's play: the same deck, no second bus
  sockets.at(-1).pcm(2);
  assert.deepEqual(player.status(), { gaps: 0, played: 2, buffered: 4, decks: 1 });
});

test('double Reseed: two crosses before the ack share one open; the second lands as a reset on the new deck', async () => {
  const n = sockets.length, old = sockets.at(-1), frame = { prompts: [{ text: 'r', weight: 1 }], config: { bpm: 120 }, control: 'play' };
  const a = player.cross(frame);
  const b = player.cross(frame); // the person clicks again before the relay's ack
  assert.equal(sockets.length, n + 1);
  await Promise.all([a, b]);
  assert.equal(sockets.length, n + 1); // one new socket, not two
  assert.deepEqual(sockets.at(-1).sent.slice(1).map(f => f.control), ['play', 'reset']);
  assert.equal(player.status().decks, 2);
  sockets.at(-1).pcm(2); // the first chunk: one fade
  assert.equal(curves.length, 6);
  mock.timers.tick(7000); // LEAD + FADE
  assert.equal(old.closed, true);
  assert.equal(player.status().decks, 1);
  assert.ok(player.isOpen());
});

test('Play while a reconnect is pending: two opens, one deck; the orphan closes on its first frame', async () => {
  const n = sockets.length;
  sockets.at(-1).close(1006); // the relay drops mid-play: a reconnect in 1 s
  const p = player.connect('ws://x', () => {}); // Play meanwhile: the socket is closed, so the page connects
  mock.timers.tick(1000);
  await p;
  await new Promise(r => setImmediate(r));
  assert.equal(sockets.length, n + 2);
  player.send({ prompts: [{ text: 'h', weight: 1 }], control: 'play' }); // what play() does after its connect
  for (const s of sockets.slice(n)) s.text({ status: 'playing' }); // the relay's next frame reaches both
  assert.equal(sockets.slice(n).filter(s => !s.closed).length, 1);
  assert.ok(player.isOpen());
  assert.equal(player.status().decks, 1);
});

test('the deck bus feeds the chain, which ends in the ceiling, then the volume; p=master:0 puts the bus on the volume', async () => {
  const main = ctxs[0]; // the module above, loaded without a pin: the chain
  player.send({ prompts: [{ text: 'i', weight: 1 }], control: 'play' });
  const seen = new Set(), walk = n => { if (seen.has(n)) return; seen.add(n); for (const [m] of n.to ?? []) walk(m); };
  const entry = main.created.find(n => n.kind === 'splitter');
  walk(entry);
  assert.deepEqual([...seen].map(n => n.kind).filter(Boolean).sort(), ['biquad', 'biquad', 'biquad', 'destination', 'limiter', 'merger', 'shaper', 'splitter']); // the side high-pass, the presence peak, the low shelf, the limiter, the ceiling, out
  const limiter = main.created.find(n => n.kind === 'limiter');
  assert.deepEqual([limiter.threshold.value, limiter.knee.value, limiter.ratio.value], [-3, 0, 20]);
  const shaper = main.created.find(n => n.kind === 'shaper');
  assert.equal(shaper.to[0][0].to[0][0].kind, 'destination'); // ceiling -> volume -> destination
  assert.ok(shaper.curve.every(v => Math.abs(v) < 1) && Math.abs(shaper.curve[1536] + 0.5) < 0.01); // under full scale everywhere, identity at -6 dBFS (x = -0.5 is at 3/8 of the table)
  assert.ok(main.created.filter(n => n.gain && n.to[0]?.[0] === entry).length >= 1); // the deck buses
  // Bass and Space: the shelf's gain and its makeup, the side gain, ramped to the travel's ends; nothing sent
  const shelf = main.created.find(n => n.kind === 'biquad' && n.type === 'lowshelf'), hold = shelf.to[0][0], side = main.created.find(n => n.gain && n.to[0]?.[0]?.type === 'highpass');
  const sent = sockets.map(s => s.sent.length);
  const [lo, hi] = MASTERING.travel.bass, [near, far] = MASTERING.travel.side, rest = (near + far) / 2, dB = p => 20 * Math.log10(p.target);
  player.bass(100); player.space(100);
  assert.equal(shelf.gain.target, hi);
  assert.ok(Math.abs(dB(hold.gain) - makeup(hi, MASTERING.bass.share)) < 1e-9); // the makeup holds the level
  assert.ok(makeup(hi, MASTERING.bass.share) < 0 && makeup(hi, MASTERING.bass.share) > -hi / 2); // some of the boost, by ear less than half
  assert.ok(Math.abs(dB(side.gain) + 20 * Math.log10(2) - far) < 1e-9);
  player.bass(0); player.space(0);
  assert.equal(shelf.gain.target, lo);
  assert.ok(Math.abs(dB(side.gain) + 20 * Math.log10(2) - near) < 1e-9);
  player.bass(50); player.space(50);
  assert.equal(shelf.gain.target, 0);
  assert.equal(hold.gain.target, 1);
  assert.ok(Math.abs(dB(side.gain) + 20 * Math.log10(2) - rest) < 1e-9 && rest === 6); // today's chain at the middle
  assert.deepEqual(sockets.map(s => s.sent.length), sent);
  location.hash = '#p=master:0,bpm:130';
  const plain = await import('./player.js?plain');
  plain.anonymous(MAIN);
  await plain.connect('ws://x', () => {});
  plain.send({ prompts: [{ text: 'j', weight: 1 }], control: 'play' });
  assert.equal(ctxs.at(-1).created.find(n => n.kind === 'splitter'), undefined); // no chain
  assert.ok(ctxs.at(-1).created.some(n => n.gain && n.to[0]?.[0]?.to?.[0]?.[0]?.kind === 'destination')); // a bus on the volume
  plain.bass(100); plain.space(100); // silent on the plain path
});

test('p=bass:N,space:N pins the two controls at load, like master:0', async () => {
  location.hash = '#p=bass:100,space:0,bpm:130';
  const pinned = await import('./player.js?pinned');
  pinned.anonymous(MAIN);
  await pinned.connect('ws://x', () => {});
  const shelf = ctxs.at(-1).created.find(n => n.kind === 'biquad' && n.type === 'lowshelf'), side = ctxs.at(-1).created.find(n => n.gain && n.to[0]?.[0]?.type === 'highpass');
  assert.equal(shelf.gain.target, MASTERING.travel.bass[1]);
  assert.ok(Math.abs(20 * Math.log10(side.gain.target / 0.5) - MASTERING.travel.side[0]) < 1e-9);
  assert.ok(ctxs.at(-1).created.some(n => n.kind === 'splitter')); // the chain is on: master was not pinned
});

test('a Bass or Space move before the first Play lands when the chain is made', async () => {
  location.hash = '#bpm:130';
  const early = await import('./player.js?early');
  early.anonymous(MAIN);
  early.bass(75); early.space(50);
  await early.connect('ws://x', () => {});
  const shelf = ctxs.at(-1).created.find(n => n.kind === 'biquad' && n.type === 'lowshelf'), side = ctxs.at(-1).created.find(n => n.gain && n.to[0]?.[0]?.type === 'highpass');
  assert.equal(shelf.gain.target, MASTERING.travel.bass[1] / 2);
  assert.ok(Math.abs(20 * Math.log10(side.gain.target / 0.5) - 6) < 1e-9); // the middle of the side's travel is today's +6
});

test('a page off localhost with no login and no id shows; a token counts for nothing', async () => {
  location.hash = ''; localStorage.relayToken = 'sekret'; delete localStorage.relayLogin;
  document.body.hidden = true; // <body hidden> in the html
  const fresh = await import('./player.js?fresh'); // a second copy of the module, given no id
  assert.equal(document.body.hidden, false);
  assert.equal(fresh.hello(), null); // nothing to play on: the page asks for a login (v2.js)
  delete localStorage.relayToken;
});

test('reconnect: a page that sent a board gets the last board replayed with play, and no prompts', async () => {
  location.hash = ''; WS.refuse = undefined;
  const fresh = await import('./player.js?board'), seen = [];
  fresh.anonymous(MAIN);
  await fresh.connect('ws://x', m => seen.push(m.status));
  fresh.send({ s: 'a', board: { s: 'a', position: 40, track: 0 }, control: 'play' });
  const board = { s: 'b', position: 41, track: 1, p: 'seed:7' };
  fresh.send({ s: 'b', board }); // a steer: the last board
  const n = sockets.length;
  sockets.at(-1).close(1006);
  assert.deepEqual(seen, ['reconnecting']);
  mock.timers.tick(1000);
  await new Promise(r => setImmediate(r));
  assert.equal(sockets.length, n + 1);
  assert.deepEqual(sockets.at(-1).sent, [{ anon: MAIN }, { deck: 0, board, control: 'play' }]);
});

// A login plays. The relay names its time left (`left`) and closes 4403 when it
// is used up, with the moment it is back as the reason. Each test loads its own copy of the module.
const BACK = '2026-12-10T15:04:05+00:00';
const tick = async ms => { mock.timers.tick(ms); for (let i = 0; i < 3; i++) await new Promise(r => setImmediate(r)); };
const loggedIn = () => { location.hash = ''; localStorage.relayLogin = 'L1'; localStorage.relayName = 'ann'; WS.refuse = undefined; WS.reason = ''; };
const board = { s: 'a', position: 40, track: 0 };

test('the first frame: the login, with a token from before too; a reconnect sends the same first frame and the frames as before', async () => {
  loggedIn();
  const p = await import('./player.js?hello');
  await p.connect('ws://x', () => {});
  assert.deepEqual(sockets.at(-1).sent[0], { login: 'L1' });
  p.send({ s: 'a', board, control: 'play' });
  assert.deepEqual(sockets.at(-1).sent[1], { deck: 0, s: 'a', board, control: 'play' });
  const n = sockets.length;
  sockets.at(-1).close(1006);
  await tick(1000);
  assert.equal(sockets.length, n + 1);
  assert.deepEqual(sockets.at(-1).sent, [{ login: 'L1' }, { deck: 0, board, control: 'play' }]);
  p.send({ control: 'stop' });
  localStorage.relayToken = 'sekret';
  await p.connect('ws://x', () => {});
  assert.deepEqual(sockets.at(-1).sent[0], { login: 'L1' }); // a token is not sent
  delete localStorage.relayLogin;
  assert.equal(p.hello(), null); // off localhost with no login and no id: a token counts for nothing
  delete localStorage.relayToken;
});

test('the time left reaches the page from a deck before its ack', async () => {
  loggedIn();
  const p = await import('./player.js?left'), seen = [];
  WS.greet = [{ deck: 0, left: 3000 }, { deck: 0, status: 'connecting' }];
  try { await p.connect('ws://x', m => seen.push(m)); await tick(1); } finally { WS.greet = [{ deck: 0, status: 'connecting' }]; }
  assert.deepEqual(seen, [{ deck: 0, left: 3000 }, { deck: 0, status: 'connecting' }]);
  assert.ok(p.isOpen());
});

test('4403 at the first Play: refused with the moment, on the login', async () => {
  loggedIn();
  const p = await import('./player.js?t403play');
  WS.refuse = 4403; WS.reason = BACK;
  await assert.rejects(p.connect('ws://x', () => {}), { code: 4403, reason: BACK, via: 'login' });
  assert.equal(localStorage.relayLogin, 'L1'); // time up is not a bad login
});

test('4403 mid-play, on both decks of a cross-fade: every deck stops at once, the page hears the moment, nothing reconnects', async () => {
  loggedIn();
  const p = await import('./player.js?t403mid'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  sockets.at(-1).pcm(2);
  await p.cross({ s: 'b', board, control: 'play' });
  assert.equal(p.status().decks, 2);
  const n = sockets.length;
  sockets.at(-2).close(4403, BACK); sockets.at(-1).close(4403, BACK); // the relay closes every socket of the login
  assert.deepEqual(seen.at(-1), { status: 'timeup', back: BACK });
  assert.equal(p.status().decks, 0);
  assert.ok(!p.isOpen());
  await tick(60_000);
  assert.equal(sockets.length, n);
  assert.deepEqual(seen.filter(m => m.status === 'timeup').length, 1);
});

test('4403 in a reconnect: the old deck goes silent, the page hears the moment, no further try', async () => {
  loggedIn();
  const p = await import('./player.js?t403re'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  sockets.at(-1).pcm(2);
  sockets.at(-1).close(1006);
  WS.refuse = 4403; WS.reason = BACK;
  await tick(1000);
  const n = sockets.length;
  assert.deepEqual(seen.at(-1), { status: 'timeup', back: BACK });
  assert.equal(p.status().decks, 0);
  await tick(60_000);
  assert.equal(sockets.length, n);
});

test('4403 at a second deck: no reset on the playing deck, which closes, and the page hears the moment', async () => {
  loggedIn();
  const p = await import('./player.js?t403cross'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const playing = sockets.at(-1);
  playing.pcm(2);
  WS.refuse = 4403; WS.reason = BACK;
  await p.cross({ s: 'b', board, control: 'play' });
  assert.ok(!playing.sent.some(f => f.control === 'reset'));
  assert.equal(playing.closed, true);
  assert.deepEqual(seen.at(-1), { status: 'timeup', back: BACK });
  assert.equal(p.status().decks, 0);
  const n = sockets.length;
  await tick(60_000);
  assert.equal(sockets.length, n);
});

test('4401 on a login forgets the login and the name; a token from before stays in storage, untouched', async () => {
  loggedIn(); localStorage.relayToken = 'sekret';
  const p = await import('./player.js?t401');
  WS.refuse = 4401;
  await assert.rejects(p.connect('ws://x', () => {}), { code: 4401, via: 'login' });
  assert.equal(localStorage.relayLogin, undefined);
  assert.equal(localStorage.relayName, undefined);
  assert.equal(localStorage.relayToken, 'sekret');
  delete localStorage.relayToken;
  WS.refuse = undefined;
});

test('logout: forgets the login at once, closes the decks on it, and sends {logout} as the first frame of a new socket', async () => {
  loggedIn();
  const p = await import('./player.js?logout'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const playing = sockets.at(-1), n = sockets.length;
  p.logout();
  assert.equal(localStorage.relayLogin, undefined);
  assert.equal(localStorage.relayName, undefined);
  assert.equal(playing.closed, true);
  assert.ok(!p.isOpen());
  await tick(1);
  assert.equal(sockets.length, n + 1);
  assert.deepEqual(sockets.at(-1).sent, [{ logout: 'L1' }]);
  await tick(60_000);
  assert.equal(sockets.length, n + 1); // the closed deck does not reconnect
  assert.ok(!seen.some(m => m.status === 'reconnecting'));
});

test('Log out while a socket opens on the login: Play, a second deck and a reconnect each end refused, with no deck on the login', async () => {
  loggedIn();
  const p = await import('./player.js?logoutopening'), seen = [];
  const play = p.connect('ws://x', m => seen.push(m)); // the relay cold-starts
  p.logout();
  await assert.rejects(play, { code: 4401, via: 'login' });
  assert.equal(sockets.at(-2).closed, true); // the Play socket, closed at its ack
  assert.ok(!p.isOpen());

  loggedIn();
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const playing = sockets.at(-1);
  const crossing = p.cross({ s: 'b', board, control: 'play' }); // a second deck opens
  const next = sockets.at(-1);
  p.logout();
  await crossing;
  assert.equal(playing.closed, true);
  assert.equal(next.closed, true);
  assert.ok(!playing.sent.some(f => f.control === 'reset'));
  assert.equal(p.status().decks, 0);

  loggedIn();
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const n = sockets.length;
  sockets.at(-1).close(1006); // the relay drops: a reconnect in 1 s
  delete localStorage.relayLogin; delete localStorage.relayName; // another tab logs out meanwhile
  await tick(1000);
  assert.equal(sockets.length, n); // nothing to play on: no socket
  assert.deepEqual(seen.at(-1), { status: 'unauthorized', via: null });
  await tick(60_000);
  assert.equal(sockets.length, n);
});

test('a second deck refused 4401 on its login: the decks on the login close and the page hears it', async () => {
  loggedIn();
  const p = await import('./player.js?t401cross'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const playing = sockets.at(-1);
  WS.refuse = 4401;
  await p.cross({ s: 'b', board, control: 'play' });
  WS.refuse = undefined;
  assert.ok(!playing.sent.some(f => f.control === 'reset'));
  assert.equal(playing.closed, true);
  assert.deepEqual(seen.at(-1), { status: 'unauthorized', via: 'login' });
  assert.equal(localStorage.relayLogin, undefined);
  assert.equal(p.status().decks, 0);
});

test('a 4401 forgets the login it refused, not one another tab saved while the socket waited', async () => {
  loggedIn();
  const p = await import('./player.js?t401other');
  WS.refuse = 4401;
  const play = p.connect('ws://x', () => {}); // the relay cold-starts on L1
  localStorage.relayLogin = 'L2'; localStorage.relayName = 'bob'; // another tab logs in as someone else
  await assert.rejects(play, { code: 4401, via: 'login' });
  WS.refuse = undefined;
  assert.equal(localStorage.relayLogin, 'L2');
  assert.equal(localStorage.relayName, 'bob');
});

test('a send after a 4403 hung up the deck goes nowhere and does not throw', async () => {
  loggedIn();
  const p = await import('./player.js?sendafter'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const n = sockets.at(-1).sent.length;
  sockets.at(-1).close(4403, BACK);
  assert.deepEqual(seen.at(-1), { status: 'timeup', back: BACK });
  p.send({ s: 'b', board: { ...board, s: 'b' } }); // the page's steer, armed before the close
  assert.equal(sockets.at(-1).sent.length, n);
});

// An anonymous listener: only a page that gives an id (v2.js) sends one, when the browser holds no login, on
// localhost too. Each test loads its own copy of the module.
const anonymous = () => { location.hash = ''; for (const k of ['relayToken', 'relayLogin', 'relayName', 'relayAnon']) delete localStorage[k]; WS.refuse = undefined; WS.reason = ''; };
const ID = 'a'.repeat(32);

test('the first frame with no login is the id, a reconnect and a second deck send the same, a login still wins, a token not; a page that gives no id (v1) has nothing to play on and makes none', async () => {
  anonymous();
  const p = await import('./player.js?anon');
  assert.equal(p.hello(), null); // v1 gives no id
  assert.deepEqual(Object.keys(localStorage), []);
  p.anonymous(ID);
  await p.connect('ws://x', () => {});
  assert.deepEqual(sockets.at(-1).sent[0], { anon: ID });
  p.send({ s: 'a', board, control: 'play' });
  await p.cross({ s: 'b', board, control: 'play' });
  assert.deepEqual(sockets.at(-1).sent[0], { anon: ID });
  const n = sockets.length;
  sockets.at(-1).close(1006);
  await tick(1000);
  assert.equal(sockets.length, n + 1);
  assert.deepEqual(sockets.at(-1).sent, [{ anon: ID }, { deck: 0, board, control: 'play' }]);
  assert.ok(!JSON.stringify(sockets.slice(-3).flatMap(ws => ws.sent.slice(1))).includes(ID)); // in no other frame
  localStorage.relayLogin = 'L1';
  assert.deepEqual(p.hello(), { login: 'L1' });
  localStorage.relayToken = 'sekret';
  assert.deepEqual(p.hello(), { login: 'L1' });
  delete localStorage.relayLogin;
  assert.deepEqual(p.hello(), { anon: ID });
  delete localStorage.relayToken;
});

test('on localhost: the id with an id and no login, {} with neither (v1), which the dev relay takes; the login with one; a token counts for nothing', async () => {
  anonymous(); localStorage.relayToken = 'sekret';
  location.hostname = 'localhost';
  try {
    const p = await import('./player.js?local');
    assert.deepEqual(p.hello(), {});
    await p.connect('ws://x', () => {});
    assert.deepEqual(sockets.at(-1).sent[0], {});
    WS.refuse = 4401;
    await assert.rejects(p.connect('ws://x', () => {}), { code: 4401, via: 'dev' });
    assert.equal(localStorage.relayToken, 'sekret');
    WS.refuse = undefined;
    p.anonymous(ID);
    await p.connect('ws://x', () => {});
    assert.deepEqual(sockets.at(-1).sent[0], { anon: ID });
    localStorage.relayLogin = 'L1';
    assert.deepEqual(p.hello(), { login: 'L1' });
  } finally { location.hostname = 'pages.test'; anonymous(); }
});

test('4401 on the id: refused on "anon", the id kept, no reconnect; at a second deck the anonymous decks close', async () => {
  anonymous();
  const p = await import('./player.js?anon401'), seen = [];
  p.anonymous(ID);
  WS.refuse = 4401;
  await assert.rejects(p.connect('ws://x', () => {}), { code: 4401, via: 'anon' });
  WS.refuse = undefined;
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const playing = sockets.at(-1), n = sockets.length;
  WS.refuse = 4401;
  await p.cross({ s: 'b', board, control: 'play' });
  WS.refuse = undefined;
  assert.equal(playing.closed, true);
  assert.ok(!playing.sent.some(f => f.control === 'reset'));
  assert.deepEqual(seen.at(-1), { status: 'unauthorized', via: 'anon' });
  await tick(60_000);
  assert.equal(sockets.length, n + 1);
});

test('a deck on a login whose login is gone reconnects on nothing, not on the id', async () => {
  loggedIn();
  const p = await import('./player.js?loginGone'), seen = [];
  p.anonymous(ID);
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const n = sockets.length;
  delete localStorage.relayLogin; // another tab logged out
  sockets.at(-1).close(1006);
  await tick(1000);
  assert.equal(sockets.length, n);
  assert.deepEqual(seen.at(-1), { status: 'unauthorized', via: null });
});

// The line: a socket whose pool is full gets `{wait: place}` before its ack, then `left` when it is taken.
const WAIT = [{ deck: 0, wait: 3 }];
const TAKEN = [{ deck: 0, left: 600 }, { deck: 0, status: 'connecting' }];

test('a wait before the ack: the place goes to the page, nothing is sent, a later wait the new place, a second Play no second socket; taken, the Play resolves', async () => {
  loggedIn();
  const p = await import('./player.js?wait'), seen = [];
  WS.greet = WAIT;
  let done = false;
  const a = p.connect('ws://x', m => seen.push(m)).then(() => { done = true; });
  await tick(0);
  WS.greet = [{ deck: 0, status: 'connecting' }];
  const ws = sockets.at(-1), n = sockets.length;
  assert.deepEqual(seen, [{ status: 'wait', place: 3 }]);
  assert.equal(p.place(), 3);
  assert.ok(!done && !p.isOpen());
  p.send({ s: 'a', board, control: 'play' }); // no deck yet: goes nowhere
  ws.text({ deck: 0, wait: 2 });
  assert.deepEqual(seen.at(-1), { status: 'wait', place: 2 });
  assert.equal(p.place(), 2);
  p.connect('ws://x', () => {});
  await tick(0);
  assert.equal(sockets.length, n);
  assert.deepEqual(ws.sent, [{ login: 'L1' }]);
  ws.say(TAKEN);
  await a;
  assert.ok(p.isOpen());
  assert.equal(p.place(), null);
  assert.deepEqual(seen.slice(-2), [{ deck: 0, left: 600 }, { deck: 0, status: 'connecting' }]);
});

test('Stop while in line: the socket closes, the Play rejects "stopped", nothing reconnects', async () => {
  anonymous();
  const p = await import('./player.js?waitStop');
  p.anonymous(ID);
  WS.greet = WAIT;
  const a = p.connect('ws://x', () => {});
  await tick(0);
  WS.greet = [{ deck: 0, status: 'connecting' }];
  const ws = sockets.at(-1), n = sockets.length;
  assert.equal(p.leave(), true);
  assert.equal(ws.closed, true);
  await assert.rejects(a, { code: 'stopped' });
  assert.equal(p.place(), null);
  assert.equal(p.leave(), false);
  await tick(60_000);
  assert.equal(sockets.length, n);
  assert.ok(!p.isConnecting());
});

test('a waiting socket that drops is dialled again with the same first frame, 1 s then 2 s, and shows the place; a 4429 ends the wait', async () => {
  anonymous();
  const p = await import('./player.js?waitDrop'), seen = [];
  p.anonymous(ID);
  WS.greet = WAIT;
  const a = p.connect('ws://x', m => seen.push(m));
  await tick(0);
  const n = sockets.length;
  sockets.at(-1).close(1006);
  assert.deepEqual(seen.at(-1), { status: 'reconnecting', reason: 'relay closed' });
  assert.ok(p.waits());
  assert.equal(p.place(), null); // no place is known while it redials
  WS.refuse = 1006; // no relay at the first try
  await tick(1000);
  assert.equal(sockets.length, n + 1);
  WS.refuse = undefined;
  await tick(1000); // 2 s: nothing yet
  assert.equal(sockets.length, n + 1);
  await tick(1000);
  assert.equal(sockets.length, n + 2);
  assert.deepEqual(sockets.at(-1).sent, [{ anon: ID }]);
  assert.deepEqual(seen.at(-1), { status: 'wait', place: 3 });
  assert.equal(p.place(), 3);
  sockets.at(-1).close(4429); // a newer socket of the same listener took the place
  await assert.rejects(a, { code: 4429 });
  WS.greet = [{ deck: 0, status: 'connecting' }];
  assert.equal(p.place(), null);
  await tick(60_000);
  assert.equal(sockets.length, n + 2);
});

test('a reconnect mid-play put in line shows the place, and replays the last board with play when taken; Stop in line ends it', async () => {
  loggedIn();
  const p = await import('./player.js?waitReconnect'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  WS.greet = WAIT;
  sockets.at(-1).close(1006);
  await tick(1000);
  WS.greet = [{ deck: 0, status: 'connecting' }];
  const ws = sockets.at(-1);
  assert.deepEqual(seen.at(-1), { status: 'wait', place: 3 });
  assert.deepEqual(ws.sent, [{ login: 'L1' }]);
  ws.say(TAKEN);
  await tick(0);
  assert.deepEqual(ws.sent, [{ login: 'L1' }, { deck: 0, board, control: 'play' }]);
  assert.ok(p.isOpen());
  WS.greet = WAIT; // again, and Stop while it waits
  ws.close(1006);
  await tick(1000);
  WS.greet = [{ deck: 0, status: 'connecting' }];
  const n = sockets.length;
  assert.equal(p.leave(), true);
  assert.equal(sockets.at(-1).closed, true);
  await tick(60_000);
  assert.equal(sockets.length, n);
  assert.deepEqual(sockets.at(-1).sent, [{ login: 'L1' }]);
});

test('a second deck put in line is closed, and its move lands as a reset on the playing deck', async () => {
  loggedIn();
  const p = await import('./player.js?waitSecond'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  const playing = sockets.at(-1);
  WS.greet = WAIT;
  await p.cross({ s: 'b', board, control: 'play' });
  WS.greet = [{ deck: 0, status: 'connecting' }];
  const second = sockets.at(-1);
  assert.notEqual(second, playing);
  assert.equal(second.closed, true);
  assert.deepEqual(second.sent, [{ login: 'L1' }]);
  assert.equal(playing.sent.at(-1).control, 'reset');
  assert.equal(p.place(), null);
  assert.ok(!seen.some(m => m.status === 'wait'));
  assert.ok(p.isOpen());
  const n = sockets.length;
  await tick(60_000);
  assert.equal(sockets.length, n);
});

test('Log out while in line on the login: the wait ends refused 4401 on "login", the socket closes, nothing dials again; also when another tab logs out', async () => {
  loggedIn();
  const p = await import('./player.js?waitLogout');
  WS.greet = WAIT;
  const a = p.connect('ws://x', () => {});
  await tick(0);
  const ws = sockets.at(-1);
  p.logout();
  await assert.rejects(a, { code: 4401, via: 'login' });
  assert.equal(ws.closed, true);
  assert.equal(p.place(), null);
  let n = sockets.length; // the logout's own socket included
  await tick(60_000);
  assert.equal(sockets.length, n);

  loggedIn();
  const b = p.connect('ws://x', () => {});
  await tick(0);
  WS.greet = [{ deck: 0, status: 'connecting' }];
  const other = sockets.at(-1);
  delete localStorage.relayLogin; // another tab logs out
  other.text({ deck: 0, wait: 2 });
  await assert.rejects(b, { code: 4401, via: 'login' });
  assert.equal(other.closed, true);
  assert.equal(p.place(), null);
  n = sockets.length;
  await tick(60_000);
  assert.equal(sockets.length, n);
});

test('Play while a mid-play reconnect opens: the newer socket waits in line, the older one closed 4429 says nothing, the newer plays when taken', async () => {
  loggedIn();
  const p = await import('./player.js?waitRace'), seen = [];
  await p.connect('ws://x', m => seen.push(m));
  p.send({ s: 'a', board, control: 'play' });
  WS.greet = []; // the reconnect's socket opens and hears nothing yet
  sockets.at(-1).close(1006);
  await tick(1000);
  const older = sockets.at(-1);
  WS.greet = WAIT;
  const a = p.connect('ws://x', m => seen.push(m)); // Play meanwhile
  await tick(0);
  WS.greet = [{ deck: 0, status: 'connecting' }];
  const newer = sockets.at(-1);
  assert.notEqual(newer, older);
  older.close(4429); // the relay gives the place to the newer socket
  await tick(0);
  assert.ok(!seen.some(m => m.status === 'busy'));
  assert.deepEqual(seen.at(-1), { status: 'wait', place: 3 });
  assert.equal(p.place(), 3);
  newer.say(TAKEN);
  await a;
  assert.ok(p.isOpen());
});

test('Play while a reconnect dials with no relay: both fail, and the reconnect still dials again', async () => {
  loggedIn();
  const p = await import('./player.js?raceDown');
  await p.connect('ws://x', () => {});
  p.send({ s: 'a', board, control: 'play' });
  WS.refuse = 1006; // the relay is down
  sockets.at(-1).close(1006);
  mock.timers.tick(999);
  const n = sockets.length;
  WS.refuse = undefined; WS.greet = []; // the Play's socket opens and hangs
  const a = p.connect('ws://x', () => {}).catch(e => e); // Play just before the reconnect dials
  await tick(0);
  WS.refuse = 1006;
  await tick(1); // the reconnect dials and is refused while the Play's connect is in flight
  assert.equal(sockets.length, n + 2);
  sockets[n].close(1006); // then the Play's socket drops too
  assert.equal((await a).code, 1006);
  WS.refuse = undefined; WS.greet = [{ deck: 0, status: 'connecting' }];
  await tick(2000); // the reconnect dials again: the relay is back
  assert.equal(sockets.length, n + 3);
  assert.deepEqual(sockets.at(-1).sent, [{ login: 'L1' }, { deck: 0, board, control: 'play' }]);
  assert.ok(p.isOpen());
});
