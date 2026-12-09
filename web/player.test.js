// node --test web/player.test.js — the two-deck cross-fade, with Web Audio and WebSocket stubbed.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const sockets = [], curves = [], starts = [];
class WS {
  static OPEN = 1;
  constructor() { this.sent = []; this.readyState = 1; this.closed = false; sockets.push(this); queueMicrotask(() => { this.onopen?.(); if (!WS.refuse) queueMicrotask(() => this.text({ deck: 0, status: 'connecting' })); else this.close(WS.refuse); }); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close(code = 1000) { this.closed = true; this.readyState = 3; this.onclose?.({ code }); }
  text(m) { this.onmessage({ data: JSON.stringify(m) }); }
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

test('token: from the fragment into storage, sent first, forgotten on 4401, close code on the rejection, the page goes blank', async () => {
  assert.equal(replaced, '/v2.html#a=1'); // only the token leaves the URL
  assert.equal(localStorage.relayToken, 'sekret');
  assert.equal(document.body.hidden, false); // a token from the fragment: the module shows the page
  assert.deepEqual(sockets.at(-1).sent[0], { token: 'sekret' });
  WS.refuse = 4429;
  await assert.rejects(player.connect('ws://x', () => {}), { code: 4429 });
  assert.equal(localStorage.relayToken, 'sekret'); // busy is not a bad token
  WS.refuse = 4401;
  assert.equal(document.body.hidden, false); // busy does not blank the page
  await assert.rejects(player.connect('ws://x', () => {}), { code: 4401 });
  assert.equal(localStorage.relayToken, undefined);
  assert.equal(document.body.hidden, true);
  document.body.hidden = false;
});

test('reconnect: a lost relay mid-play comes back with backoff and the last prompts; not after STOP', async () => {
  assert.equal(player.RELAY, 'wss://vibepult-relay.fly.dev'); // not a local page
  WS.refuse = undefined;
  localStorage.relayToken = 'sekret';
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
  assert.deepEqual(sockets.at(-1).sent, [{ token: 'sekret' }, { deck: 0, prompts: [{ text: 'f', weight: 1 }], config: { bpm: 150 }, control: 'play' }]);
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
  location.hash = '#p=master:0,bpm:130'; localStorage.relayToken = 'sekret';
  const plain = await import('./player.js?plain');
  await plain.connect('ws://x', () => {});
  plain.send({ prompts: [{ text: 'j', weight: 1 }], control: 'play' });
  assert.equal(ctxs.at(-1).created.find(n => n.kind === 'splitter'), undefined); // no chain
  assert.ok(ctxs.at(-1).created.some(n => n.gain && n.to[0]?.[0]?.to?.[0]?.[0]?.kind === 'destination')); // a bus on the volume
  plain.bass(100); plain.space(100); // silent on the plain path
});

test('p=bass:N,space:N pins the two controls at load, like master:0', async () => {
  location.hash = '#p=bass:100,space:0,bpm:130'; localStorage.relayToken = 'sekret';
  const pinned = await import('./player.js?pinned');
  await pinned.connect('ws://x', () => {});
  const shelf = ctxs.at(-1).created.find(n => n.kind === 'biquad' && n.type === 'lowshelf'), side = ctxs.at(-1).created.find(n => n.gain && n.to[0]?.[0]?.type === 'highpass');
  assert.equal(shelf.gain.target, MASTERING.travel.bass[1]);
  assert.ok(Math.abs(20 * Math.log10(side.gain.target / 0.5) - MASTERING.travel.side[0]) < 1e-9);
  assert.ok(ctxs.at(-1).created.some(n => n.kind === 'splitter')); // the chain is on: master was not pinned
});

test('a Bass or Space move before the first Play lands when the chain is made', async () => {
  location.hash = '#bpm:130'; localStorage.relayToken = 'sekret';
  const early = await import('./player.js?early');
  early.bass(75); early.space(50);
  await early.connect('ws://x', () => {});
  const shelf = ctxs.at(-1).created.find(n => n.kind === 'biquad' && n.type === 'lowshelf'), side = ctxs.at(-1).created.find(n => n.gain && n.to[0]?.[0]?.type === 'highpass');
  assert.equal(shelf.gain.target, MASTERING.travel.bass[1] / 2);
  assert.ok(Math.abs(20 * Math.log10(side.gain.target / 0.5) - 6) < 1e-9); // the middle of the side's travel is today's +6
});

test('blank: a page off localhost with no token shows nothing', async () => {
  location.hash = ''; delete localStorage.relayToken;
  await import('./player.js?fresh'); // a second copy of the module, loaded without a token
  assert.equal(document.body.hidden, true);
});

test('reconnect: a page that sent a board gets the last board replayed with play, and no prompts', async () => {
  location.hash = ''; localStorage.relayToken = 'sekret'; WS.refuse = undefined;
  const fresh = await import('./player.js?board'), seen = [];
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
  assert.deepEqual(sockets.at(-1).sent, [{ token: 'sekret' }, { deck: 0, board, control: 'play' }]);
});
