// node --test web/v2.test.js — the v2 page's frames up and the relay's screen frames down, with the DOM,
// Web Audio, WebSocket and fetch stubbed. Each test loads a fresh copy of v2.js on a link and clicks what a listener clicks.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeState, decodeState, builtin, stopPosition } from './board.js';
const RAMP_MS = 10_000; // the relay's blend step (compose.js RAMP_MS)

// A forgiving element: any property reads as another element, a call returns one, listeners and set values stick.
const made = [];
function fake(props = {}) {
  const on = {};
  const f = new Proxy(function () {}, {
    get(t, k) {
      if (k in props) return props[k];
      if (k === 'then') return undefined; // not a promise
      if (k === Symbol.iterator) return function* () {};
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'length') return 0;
      if (k === 'addEventListener') return (type, fn) => { (on[type] ??= []).push(fn); };
      if (k === 'click') return () => (on.click ?? []).forEach(fn => fn({ preventDefault() {} }));
      return props[k] = fake();
    },
    set(t, k, v) { props[k] = v; return true; },
    apply: () => fake(),
  });
  made.push(f);
  return f;
}
const byId = {};
globalThis.document = fake({
  getElementById: id => byId[id] ??= fake({ id }),
  createElement: () => fake(),
  body: fake({ hidden: true }),
});
globalThis.matchMedia = () => fake({ matches: true });
globalThis.addEventListener = () => {};
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
globalThis.requestAnimationFrame = fn => setTimeout(fn, 0);
globalThis.localStorage = {};
globalThis.history = { replaceState: (a, b, url) => { location.hash = url.slice(url.indexOf('#')); } };
globalThis.location = { hostname: 'localhost', protocol: 'http:', pathname: '/v2.html', search: '', hash: '', reload() {} };

const sockets = [];
class WS {
  static OPEN = 1;
  constructor() { this.sent = []; this.readyState = 1; sockets.push(this); queueMicrotask(() => { this.onopen?.(); queueMicrotask(() => this.text({ deck: 0, status: 'connecting' })); }); }
  send(s) { this.sent.push(JSON.parse(s)); }
  close(code = 1000) { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code }); }
  text(m) { this.onmessage({ data: JSON.stringify(m) }); }
}
globalThis.WebSocket = WS;
const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1, setTargetAtTime() {}, setValueCurveAtTime() {} } });
globalThis.AudioContext = class {
  currentTime = 0; destination = {};
  resume() {}
  createGain = node; createChannelSplitter = node; createChannelMerger = node; createWaveShaper = node;
  createBiquadFilter = () => ({ ...node(), frequency: {}, Q: {}, gain: { setTargetAtTime() {} } });
  createDynamicsCompressor = () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} });
};
let days = {}; // GET /days/<id>
globalThis.fetch = async url => {
  const id = decodeURIComponent(url.split('/days/')[1] ?? '');
  if (url.endsWith('bands.json')) return { ok: true, status: 200, json: async () => ({ bands: [] }) };
  return days[id] ? { ok: true, json: async () => days[id] } : { ok: false, status: 404 };
};
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });

let copy = 0;
// Load the page on `hash`, press Play, and return the sockets it opened. The player module is shared between the
// copies, so the page before is stopped and its sockets closed first: it sends nothing more.
async function page(hash, press = true) {
  if (byId.stop) { byId.stop.click(); sockets.forEach(ws => ws.close()); await settle(); }
  location.hash = hash;
  for (const k of Object.keys(byId)) delete byId[k];
  made.length = 0;
  const from = sockets.length;
  await import(`./v2.js?${++copy}`);
  await settle();
  if (!press) return [];
  byId.play.click();
  await settle();
  return sockets.slice(from);
}
async function settle() {
  for (let i = 0; i < 5; i++) { mock.timers.tick(1); await new Promise(r => setImmediate(r)); }
}
const up = ws => ws.sent.slice(1).filter(f => !f.stats); // after the token, without the 30 s audio health
const stopButton = label => made.find(e => e.className === 'stop' && e.textContent === label);

// The relay's answer to a board, as the relay writes it, with the board it answers: by
// default the last one the page sent on that socket.
const SCREEN = {
  style: 'deep house', day: { energy: 40, mood: 50, presence: 30, warmth: 50, space: 60, tempo: 45, bass: 50, change: 50, voice: 20 },
  heard: { energy: 40, mood: 50, presence: 30, warmth: 50, space: 60, tempo: 45, bass: 50, change: 50, voice: 20 },
  bpm: 120, ticks: [105, 110, 115, 120, 125, 130, 135],
  feelings: { energy: 'low', mood: 'day', presence: 'held', warmth: 'rest', space: 'high' }, rest: { warmth: 'low', space: 'low' }, voice: [], cross: false,
};
const lastBoard = ws => { const b = ws.sent.filter(f => f.board).at(-1).board; return { p: '', ...b }; };
const screen = (ws, over = {}) => ws.text({ deck: 0, screen: { ...SCREEN, board: lastBoard(ws), ...over } });

const house = builtin('house'), more = Math.round(stopPosition(house, 3)); // More focus
const s = encodeState({ theme: 'house', position: more, board: decodeState(null).board, tweaks: {} });

test('Play sends the link\'s board: its share string, the position shown, the track that plays, its pins; no prompts, no config', async () => {
  const [ws] = await page(`#s=${s}&p=mode:QUALITY,seed:7`);
  const [frame] = up(ws);
  assert.equal(frame.control, 'play');
  assert.deepEqual(frame.board, { s, position: more, track: 0, p: 'mode:QUALITY,seed:7' });
  assert.equal(String(frame.board.position), byId.meta.textContent.split(' · ').at(-1)); // the position the page shows
  assert.equal(frame.s, s);
  assert.ok(!('word' in frame) && !('prompts' in frame) && !('config' in frame));
  assert.equal(up(ws).length, 1);
});

test('NEXT under a pinned seed: a second deck plays the next track with a fresh seed in the board\'s pins', async () => {
  const socks = await page(`#s=${s}&p=seed:7`);
  made.find(e => e.textContent === 'NEXT').click();
  await settle();
  assert.equal(sockets.at(-1) !== socks[0], true);
  const [frame] = up(sockets.at(-1));
  assert.equal(frame.control, 'play');
  assert.equal(frame.board.track, 1);
  assert.match(frame.board.p, /^seed:\d+$/);
  assert.notEqual(frame.board.p, 'seed:7');
  assert.ok(!('prompts' in frame) && !('config' in frame));
});

test('a word change sends one board, and no blend of its own', async () => {
  const afro = builtin('afro'), lunch = Math.round(stopPosition(afro, 2)); // afro house to deep afro house: 120 bpm, four on the floor both
  const [ws] = await page(`#s=${encodeState({ theme: 'afro', position: lunch, board: decodeState(null).board, tweaks: {} })}`);
  const n = sockets.length, before = up(ws).length;
  stopButton('More focus').click();
  await settle();
  mock.timers.tick(RAMP_MS * 5); // a page blend would send its steps by now
  await settle();
  const frames = up(ws).slice(before);
  assert.equal(sockets.length, n); // no second deck
  assert.equal(frames.length, 1);
  assert.ok(frames[0].board && !('prompts' in frames[0]) && !('config' in frames[0]) && !frames[0].control);
  assert.equal(frames[0].board.position, Math.round(stopPosition(afro, 3)));
});

test('a release sends one board; its screen with cross opens a second deck with that board and play', async () => {
  const [ws] = await page(`#s=${s}`); // house More focus, 125 bpm
  screen(ws); // the play's screen
  await settle();
  const before = up(ws).length, n = sockets.length;
  stopButton('Lunch').click(); // nu disco, 115 bpm
  await settle();
  const [release, ...more] = up(ws).slice(before);
  assert.equal(more.length, 0);
  assert.equal(sockets.length, n); // the page does not decide: the relay does
  assert.ok(release.board && !release.control);
  assert.equal(release.board.position, Math.round(stopPosition(house, 2)));
  screen(ws, { cross: true });
  await settle();
  const next = sockets.at(-1);
  assert.notEqual(next, ws);
  const [frame, ...rest] = up(next);
  assert.equal(frame.control, 'play');
  assert.deepEqual(frame.board, release.board);
  assert.ok(!('prompts' in frame) && !('config' in frame));
  assert.equal(rest.length, 0);
});

test('a screen with cross that answers a drag opens no deck', async () => {
  const [ws] = await page(`#s=${s}`);
  screen(ws);
  await settle();
  const before = up(ws).length, n = sockets.length;
  const { ui, render } = await import('./desk.js');
  ui.faders.tempo.ctl.value = 100; // drag Tempo up, no release
  render();
  await settle();
  mock.timers.tick(300);
  await settle();
  const [drag] = up(ws).slice(before);
  assert.ok(drag?.board && !drag.control);
  screen(ws, { cross: true, bpm: 135 });
  await settle();
  assert.equal(sockets.length, n);
  assert.equal(up(ws).length, before + 1);
});

test('a drag\'s late screen after a release opens no deck and keeps the lamp on steering; the release\'s own screen does', async () => {
  const [ws] = await page(`#s=${s}`);
  screen(ws);
  ws.text({ deck: 0, chunk: {} });
  await settle();
  assert.equal(byId.lamp.textContent, 'playing');
  const before = up(ws).length, n = sockets.length;
  const { ui, render } = await import('./desk.js');
  ui.faders.tempo.ctl.value = 100; // a drag: its live board goes up, its screen not back yet
  render();
  await settle();
  mock.timers.tick(300);
  await settle();
  stopButton('Lunch').click(); // the release, while the drag's board is being written
  await settle();
  const [drag, release] = up(ws).slice(before);
  assert.ok(drag.board && release.board && !drag.control && !release.control);
  screen(ws, { cross: true, board: { p: '', ...drag.board } }); // the drag's screen
  ws.text({ deck: 0, chunk: {} });
  await settle();
  assert.equal(sockets.length, n);
  assert.equal(byId.lamp.textContent, 'steering');
  screen(ws, { cross: true }); // the release's
  await settle();
  assert.equal(sockets.length, n + 1);
  const [frame] = up(sockets.at(-1));
  assert.deepEqual(frame.board, release.board);
  assert.equal(frame.control, 'play');
});

test('a drag and a release the relay writes as one board: the one screen, the release\'s, opens the second deck', async () => {
  const [ws] = await page(`#s=${s}`);
  screen(ws);
  await settle();
  const before = up(ws).length, n = sockets.length;
  const { ui, render } = await import('./desk.js');
  ui.faders.tempo.ctl.value = 100;
  render();
  await settle();
  mock.timers.tick(300);
  await settle();
  stopButton('Lunch').click();
  await settle();
  const [, release] = up(ws).slice(before);
  screen(ws, { cross: true }); // the drag's board was replaced: only the release's screen comes
  ws.text({ deck: 0, chunk: {} });
  await settle();
  assert.equal(sockets.length, n + 1);
  assert.deepEqual(up(sockets.at(-1))[0].board, release.board);
});

test('a drag\'s screen that comes after the hand moved on leaves the cap with the hand', async () => {
  const [ws] = await page(`#s=${s}`);
  screen(ws);
  await settle();
  const { ui, render } = await import('./desk.js');
  ui.faders.energy.ctl.value = 80; // board A goes up
  render();
  await settle();
  mock.timers.tick(300);
  await settle();
  ui.faders.energy.ctl.value = 90; // the hand moves on before A's screen
  render();
  await settle();
  screen(ws, { heard: { ...SCREEN.heard, energy: 80 }, feelings: { ...SCREEN.feelings, energy: 'high' } }); // A's screen
  await settle();
  assert.equal(ui.faders.energy.ctl.value, 90);
  mock.timers.tick(300); // board B goes up
  await settle();
  screen(ws, { heard: { ...SCREEN.heard, energy: 90 }, feelings: { ...SCREEN.feelings, energy: 'high' } }); // B's screen
  await settle();
  assert.equal(ui.faders.energy.ctl.value, 90);
  assert.equal(ui.faders.energy.text(), 'Energy 90, lively: a busier beat');
});

test('a live steer and the clock\'s tick send boards, no prompts', async () => {
  const [ws] = await page(`#s=${s}`);
  const before = up(ws).length;
  const { ui, render } = await import('./desk.js');
  ui.faders[Object.keys(ui.faders)[0]].ctl.value = 100; // drag the first feeling to its end
  render();
  await settle();
  mock.timers.tick(300); // the steer's debounce
  await settle();
  const [steer] = up(ws).slice(before);
  assert.ok(steer?.board && !('prompts' in steer) && !('config' in steer) && !steer.control);
  assert.equal(steer.board.position, more);
  made.find(e => e.textContent === 'DEMO').click(); // an hour of the day a minute
  await settle();
  const n = up(ws).length;
  mock.timers.tick(60_000);
  await settle();
  const ticked = [...up(ws).slice(n), ...sockets.slice(sockets.indexOf(ws) + 1).flatMap(up)].filter(f => f.board || f.prompts);
  assert.ok(ticked.length >= 1);
  for (const f of ticked) assert.ok(f.board && !('prompts' in f) && !('config' in f));
  assert.ok(ticked.at(-1).board.position > more);
});

test('the page draws from its labels before any screen, and from the screen once one comes', async () => {
  const [ws] = await page(`#s=${s}`);
  const { ui } = await import('./desk.js');
  assert.equal(byId.style.textContent, ''); // before any screen: no genre word
  assert.equal(ui.faders.tempo.text(), 'Tempo: in 5 bpm steps');
  assert.equal(ui.faders.energy.text(), 'Energy 50');
  assert.equal(byId.meta.textContent, `House · More focus · ${more}`); // the labels
  screen(ws);
  await settle();
  assert.equal(byId.style.textContent, 'deep house');
  assert.equal(ui.faders.tempo.text(), 'Tempo 120 bpm: in 5 bpm steps, the day plays deep house at 120');
  assert.equal(ui.faders.energy.text(), 'Energy 40, calm: a sparser, calmer beat');
  assert.equal(ui.faders.mood.text(), 'Mood 50: as the day has it');
  assert.equal(ui.faders.presence.text(), 'Presence 30: a bigger move holds the keys');
  assert.equal(ui.faders.warmth.text(), 'Warmth 50: machines, where House\'s tracks sit');
  assert.equal(ui.faders.space.text(), 'Space 60, dreamy: washed in reverb and wider');
  screen(ws, { bpm: 130, heard: { ...SCREEN.heard, tempo: 75 } });
  await settle();
  assert.equal(ui.faders.tempo.text(), 'Tempo 130 bpm, faster: in 5 bpm steps, the day plays deep house at 120');
});

test('a move while stopped sends a board; the lamp says steering after a move and playing on the chunk after its screen', async () => {
  const [ws] = await page(`#s=${s}`);
  assert.equal(byId.lamp.textContent, 'steering');
  ws.text({ deck: 0, chunk: {} }); // audio before the play's screen: still steering
  await settle();
  assert.equal(byId.lamp.textContent, 'steering');
  screen(ws);
  ws.text({ deck: 0, chunk: {} });
  await settle();
  assert.equal(byId.lamp.textContent, 'playing');
  byId.stop.click();
  await settle();
  const before = up(ws).length;
  stopButton('Lunch').click();
  await settle();
  const [frame] = up(ws).slice(before);
  assert.ok(frame.board && !frame.control);
  screen(ws, { cross: true });
  await settle();
  assert.equal(sockets.at(-1), ws); // stopped: no second deck
});

test('the page loads neither compose.js nor steer.js, through every import', () => {
  const seen = new Set(), todo = ['v2.js'];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const [, dep] of readFileSync(new URL(f, import.meta.url), 'utf8').matchAll(/(?:import|from)\s*\(?\s*['"]\.\/([^'"?]+)/g)) todo.push(dep);
  }
  assert.ok(seen.has('board.js') && seen.has('skins2.js') && seen.has('skins.js'), [...seen].join(' '));
  assert.ok(!seen.has('compose.js') && !seen.has('steer.js'), [...seen].join(' '));
});

test('a typed day (d= in the link) is off: the page sends a board for the built-in day and the lamp says so', async () => {
  days.mine = { status: 'ready', spec: {} };
  await page(`#d=mine&s=${s}`, false);
  assert.equal(byId.lamp.textContent, 'typed days are off: the built-in day plays');
  byId.play.click();
  await settle();
  const [frame] = up(sockets.at(-1));
  assert.equal(frame.control, 'play');
  assert.deepEqual(frame.board, { s, position: more, track: 0 });
  assert.ok(!('prompts' in frame) && !('config' in frame));
});

test('a filtered frame without text (a production relay, #151) reads "filtered" at once and "playing, filtered" on the next chunk', async () => {
  const [ws] = await page(`#s=${s}`);
  screen(ws);
  ws.text({ deck: 0, filtered: true });
  await settle();
  assert.equal(byId.lamp.textContent, 'filtered');
  ws.text({ deck: 0, chunk: {} });
  await settle();
  assert.equal(byId.lamp.textContent, 'playing, filtered');
});

test('a filtered frame with text (dev mode) still shows the text and the reason', async () => {
  const [ws] = await page(`#s=${s}`);
  screen(ws);
  ws.text({ deck: 0, filtered: 'my words', reason: 'safety' });
  await settle();
  assert.equal(byId.lamp.textContent, 'filtered: my words (safety)');
  ws.text({ deck: 0, chunk: {} });
  await settle();
  assert.equal(byId.lamp.textContent, 'playing, filtered: my words');
});
