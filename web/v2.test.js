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
      if (k === 'fire') return (type, e = {}) => (on[type] ?? []).forEach(fn => fn({ preventDefault() {}, ...e })); // any other event, as the browser sends it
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
globalThis.sessionStorage = {}; // per tab
globalThis.history = { replaceState: (a, b, url) => { location.hash = url.slice(url.indexOf('#')); } };
let navigated = null; // where the page sent the browser
globalThis.location = { hostname: 'localhost', protocol: 'http:', pathname: '/v2.html', search: '', hash: '', reload() {},
  get href() { return `http://${this.hostname}:8000${this.pathname}${this.search}${this.hash}`; }, set href(url) { navigated = url; } };

const sockets = [];
let book = [], crates = null; const dayAsks = []; // the relay's saved days of this listener (null: it knows no such login), its GET /crates answer, and each days frame
const ACK = [{ deck: 0, status: 'connecting' }];
class WS {
  static OPEN = 1;
  static greet = ACK; // the relay's frames once the first frame is in: its ack, a login's `left` before it
  static refuse = null; static reason = ''; // a close instead, with its reason
  static down = false; // no relay: the socket never opens
  constructor() {
    this.sent = []; this.readyState = 1; sockets.push(this);
    queueMicrotask(() => {
      if (WS.down) return this.close(1006);
      this.onopen?.();
      queueMicrotask(() => WS.refuse ? this.close(WS.refuse, WS.reason) : 'days' in (this.sent[0] ?? {}) ? this.days(this.sent[0]) : this.say(WS.greet));
    });
  }
  // A socket whose first frame asks for the saved days: the relay's one answer from `book`, then its close.
  days(m) {
    dayAsks.push(m);
    if (book === null) return this.close(4401, 'bad login');
    let saved;
    if (m.save) { saved = m.save.id ?? `day-${book.length + 1}`; book = [...book.filter(d => d.id !== saved), { ...m.save, id: saved }]; }
    if (m.remove) book = book.filter(d => d.id !== m.remove);
    this.text({ days: book, ...(saved && { saved }) });
    this.close(1000, 'days');
  }
  say([m, ...more]) { if (m) { this.text(m); queueMicrotask(() => this.say(more)); } } // one frame a turn, as a browser hands them over
  send(s) { this.sent.push(JSON.parse(s)); }
  close(code = 1000, reason = '') { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code, reason }); }
  text(m) { this.onmessage?.({ data: JSON.stringify(m) }); }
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
let rules = null; const asked = []; // GET /rules: the relay's answer (null: none), and each request with its options
globalThis.fetch = async (url, opts) => {
  if (url.endsWith('/rules')) { asked.push([url, opts]); return rules ? { ok: true, json: async () => rules } : { ok: false, status: 503 }; }
  if (url.endsWith('/crates')) { asked.push([url, opts]); return crates ? { ok: true, json: async () => ({ crates }) } : { ok: false, status: 503 }; }
  if (url.endsWith('bands.json')) return { ok: true, status: 200, json: async () => ({ bands: [] }) };
  return { ok: false, status: 404 };
};
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });

let copy = 0;
// Load the page on `hash`, press Play, and return the sockets it opened. The player module is shared between the
// copies, so the page before is stopped and its sockets closed first: it sends nothing more.
async function page(hash, press = true) {
  if (byId.stop) { byId.stop.click(); sockets.forEach(ws => ws.close()); await settle(); }
  const now = Date.now(); // the page before keeps its timers (its clock, a DEMO) and would send through the shared player: drop them, keep the time
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now });
  location.hash = hash;
  for (const k of Object.keys(byId)) delete byId[k];
  made.length = 0;
  const from = sockets.length;
  await import(`./v2.js?${++copy}`);
  await settle();
  sockets.splice(from); // the load's own socket asked for the saved days: no deck
  if (!press) return [];
  byId.play.click();
  await settle();
  return sockets.slice(from);
}
async function settle() {
  for (let i = 0; i < 5; i++) { mock.timers.tick(1); await new Promise(r => setImmediate(r)); }
}
const up = ws => ws.sent.slice(1).filter(f => !f.stats); // after the first frame, without the 30 s audio health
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

test('the typed days are gone: a d= in the link is not read, the page sends a board for the built-in day', async () => {
  await page(`#s=${s}`, false);
  const plain = String(byId.lamp.textContent);
  await page(`#d=mine&s=${s}`, false);
  assert.equal(String(byId.lamp.textContent), plain); // the lamp of the same link without d=: it says nothing of it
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

// Logins: the login control, the first frame, the time left and its end. Each test starts with no login and a
// relay that answers.
const BACK = '2026-12-10T15:04:05+00:00';
const hhmm = iso => { const t = new Date(iso); return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; };
const loginButton = () => made.find(e => e.className === 'switch');
const googleButton = () => made.find(e => e.className === 'switch' && e.textContent === 'Log in with Google');
const removeButton = () => made.find(e => e.className === 'switch' && e.textContent === 'Delete account');
const loginText = cls => made.find(e => e.className === cls).textContent;
const fragment = () => [...new URLSearchParams(location.hash.slice(1))];
function fresh(login = null) {
  for (const k of ['relayToken', 'relayLogin', 'relayName', 'relayAnon', 'relayDeleteLeft']) delete localStorage[k];
  delete sessionStorage.loginMark;
  if (login) Object.assign(localStorage, { relayLogin: login, relayName: 'ann' });
  Object.assign(WS, { greet: ACK, refuse: null, reason: '', down: false });
  navigated = null;
}

// An anonymous listener: off localhost with no login.
async function offLocal(fn) {
  location.hostname = 'pages.test';
  try { await fn(); } finally { location.hostname = 'localhost'; }
}

test('off localhost with no login: Play sends the browser\'s own id first, a reconnect, a second deck and a reload the same, in no other frame and no address', async () => {
  fresh();
  await offLocal(async () => {
    const [ws] = await page(`#s=${s}`);
    const id = localStorage.relayAnon;
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.deepEqual(ws.sent[0], { anon: id });
    assert.equal(up(ws)[0].control, 'play');
    assert.equal(document.body.hidden, false);
    assert.equal(loginButton().textContent, 'Log in with GitHub');
    screen(ws); ws.text({ deck: 0, chunk: {} });
    await settle();
    made.find(e => e.textContent === 'NEXT').click(); // a second deck
    await settle();
    const second = sockets.at(-1);
    assert.notEqual(second, ws);
    assert.deepEqual(second.sent[0], { anon: id });
    const n = sockets.length;
    second.close(1006); // the relay drops: a reconnect in 1 s
    mock.timers.tick(1000); await settle();
    assert.equal(sockets.length, n + 1);
    assert.deepEqual(sockets.at(-1).sent[0], { anon: id });
    assert.ok(!JSON.stringify([ws, second, sockets.at(-1)].flatMap(w => w.sent.slice(1))).includes(id));
    assert.ok(!location.hash.includes(id));
    assert.ok(!navigated);
    let [again] = await page(`#s=${s}`); // a reload: the id is kept, not made again
    assert.equal(localStorage.relayAnon, id);
    assert.deepEqual(again.sent[0], { anon: id });
    localStorage.relayLogin = 'L1'; // a login is sent as before, not the id
    [again] = await page(`#s=${s}`);
    assert.deepEqual(again.sent[0], { login: 'L1' });
  });
});

test('off localhost a page with a token in storage and no login sends its id first and shows the rules line; #token=x leaves the address and storage gains nothing', async () => {
  fresh();
  rules = { anon: { seconds: 600, back: 3600 }, login: null };
  await offLocal(async () => {
    localStorage.relayToken = 'tok'; // one a browser holds from before
    await page(`#s=${s}`, false);
    await settle();
    assert.equal(byId.rules.hidden, false);
    assert.equal(byId.rules.textContent, 'Without a login you get 10 minutes, then a break of 60. When every stream is taken, you wait in line.');
    byId.play.click(); await settle();
    assert.deepEqual(sockets.at(-1).sent[0], { anon: localStorage.relayAnon });
    assert.equal(localStorage.relayToken, 'tok'); // untouched
    delete localStorage.relayToken;
    const [ws] = await page(`#s=${s}&token=x&p=seed:7`);
    assert.deepEqual(fragment(), [['s', s], ['p', 'seed:7']]); // it leaves as the login keys do, the rest stays
    assert.equal(localStorage.relayToken, undefined);
    assert.ok(!JSON.stringify([localStorage, sessionStorage]).includes('"x"'));
    assert.deepEqual(ws.sent[0], { anon: localStorage.relayAnon });
  });
  rules = null;
});

test('a 4401 on the id says "log in to play", keeps the page in view and the id, and starts no reconnect', async () => {
  fresh();
  await offLocal(async () => {
    WS.refuse = 4401;
    await page(`#s=${s}`);
    const id = localStorage.relayAnon;
    assert.equal(byId.lamp.textContent, 'log in to play');
    assert.equal(document.body.hidden, false);
    assert.match(id, /^[0-9a-f]{32}$/);
    const n = sockets.length;
    mock.timers.tick(60_000); await settle();
    assert.equal(sockets.length, n);
    WS.refuse = null;
    const [ws] = await page(`#s=${s}`); // mid-play, the relay stops taking visitors
    screen(ws); ws.text({ deck: 0, chunk: {} });
    await settle();
    ws.close(4401);
    await settle();
    assert.equal(byId.lamp.textContent, 'log in to play');
    assert.equal(localStorage.relayAnon, id);
    mock.timers.tick(60_000); await settle();
    assert.equal(sockets.length, n + 1);
  });
});

test('a left frame shows a visitor the minutes left, counted down by the page\'s clock', async () => {
  fresh();
  await offLocal(async () => {
    WS.greet = [{ deck: 0, left: 600 }, ...ACK];
    const [ws] = await page(`#s=${s}`);
    WS.greet = ACK;
    mock.timers.tick(500); await settle();
    assert.equal(loginText('login__left'), '10 min left');
    mock.timers.tick(120_000); await settle();
    assert.equal(loginText('login__left'), '8 min left');
    byId.stop.click(); ws.close();
    mock.timers.tick(500); await settle();
    assert.equal(loginText('login__left'), '');
  });
});

test('a close with 4403 on the id at Play, mid-play and at a second deck stops the music, starts no reconnect, and the lamp names the moment', async () => {
  const said = `time is up, back at ${hhmm(BACK)}`;
  fresh();
  await offLocal(async () => {
    WS.refuse = 4403; WS.reason = BACK;
    await page(`#s=${s}`);
    assert.equal(byId.lamp.textContent, said);
    WS.refuse = null;
    let n = sockets.length;
    mock.timers.tick(60_000); await settle();
    assert.equal(sockets.length, n);

    const [ws] = await page(`#s=${s}`);
    screen(ws); ws.text({ deck: 0, chunk: {} });
    await settle();
    n = sockets.length;
    ws.close(4403, BACK);
    await settle();
    assert.equal(byId.lamp.textContent, said);
    mock.timers.tick(60_000); await settle();
    assert.equal(sockets.length, n);
    assert.equal(byId.stats.textContent, '');

    const [ws2] = await page(`#s=${s}`);
    screen(ws2); ws2.text({ deck: 0, chunk: {} });
    await settle();
    WS.refuse = 4403;
    made.find(e => e.textContent === 'NEXT').click();
    await settle();
    WS.refuse = null;
    assert.equal(byId.lamp.textContent, said);
    assert.equal(ws2.readyState, 3);
    n = sockets.length;
    mock.timers.tick(60_000); await settle();
    assert.equal(sockets.length, n);
  });
});

test('a close with 4429 on the id says "relay busy, try later"', async () => {
  fresh();
  await offLocal(async () => {
    WS.refuse = 4429;
    await page(`#s=${s}`);
    WS.refuse = null;
    assert.equal(byId.lamp.textContent, 'relay busy, try later');
  });
});

test('the rules line: both times in order, one, none, each ending with the wait; "Listening time is limited." until and without an answer; the same with a token; the request carries nothing of the listener', async () => {
  const WAIT = ' When every stream is taken, you wait in line.';
  const line = async () => { await settle(); return byId.rules.hidden ? null : byId.rules.textContent; };
  fresh('L1');
  rules = { anon: { seconds: 600, back: 3600 }, login: { seconds: 3600, back: 3600 } };
  asked.length = 0;
  await page(`#s=${s}`, false);
  assert.equal(await line(), 'Without a login you get 10 minutes, then a break of 60. With a login you get 60 minutes.' + WAIT);
  assert.deepEqual(asked, [['http://localhost:8765/rules', { credentials: 'omit' }]]); // the socket address with http for ws
  rules = { anon: null, login: { seconds: 3599, back: 60 } };
  await page(`#s=${s}`, false);
  assert.equal(await line(), 'With a login you get 59 minutes.' + WAIT);
  rules = { anon: { seconds: 300, back: 1800 }, login: null };
  await page(`#s=${s}`, false);
  assert.equal(await line(), 'Without a login you get 5 minutes, then a break of 30.' + WAIT);
  rules = { anon: null, login: null };
  await page(`#s=${s}`, false);
  assert.equal(await line(), null);
  rules = null; // the relay does not answer
  await page(`#s=${s}`, false);
  assert.equal(await line(), 'Listening time is limited.' + WAIT);
  rules = { anon: { seconds: 'x' } }; // an answer that is not the rules
  await page(`#s=${s}`, false);
  assert.equal(await line(), 'Listening time is limited.' + WAIT);
  let answer;
  rules = { anon: { seconds: 600, back: 3600 }, login: null };
  const slow = globalThis.fetch;
  globalThis.fetch = (url, opts) => url.endsWith('/rules') ? new Promise(r => { answer = () => r(slow(url, opts)); }) : slow(url, opts);
  try {
    await page(`#s=${s}`, false); // the relay wakes up: no answer yet
    assert.equal(await line(), 'Listening time is limited.' + WAIT);
    answer();
    assert.equal(await line(), 'Without a login you get 10 minutes, then a break of 60.' + WAIT);
  } finally { globalThis.fetch = slow; }
  localStorage.relayToken = 'tok';
  await page(`#s=${s}`, false);
  assert.equal(await line(), 'Without a login you get 10 minutes, then a break of 60.' + WAIT);
  delete localStorage.relayToken;
  rules = null;
});

test('on localhost with no login, Play sends the browser\'s id, a token from before or not', async () => {
  fresh();
  let [ws] = await page(`#s=${s}`);
  assert.match(localStorage.relayAnon, /^[0-9a-f]{32}$/);
  assert.deepEqual(ws.sent[0], { anon: localStorage.relayAnon });
  localStorage.relayToken = 'tok';
  [ws] = await page(`#s=${s}`);
  assert.deepEqual(ws.sent[0], { anon: localStorage.relayAnon });
  delete localStorage.relayToken;
});

test('a load with login, name and the page\'s own mark keeps them, the rest of the fragment stays, the control shows the name; a login without the mark is not kept', async () => {
  fresh();
  sessionStorage.loginMark = 'm1';
  await page(`#s=${s}&p=seed:7&mark=m1&login=L1&name=ann`, false);
  assert.equal(localStorage.relayLogin, 'L1');
  assert.equal(localStorage.relayName, 'ann');
  assert.equal(sessionStorage.loginMark, undefined); // one use
  assert.deepEqual(fragment(), [['s', s], ['p', 'seed:7']]);
  assert.equal(loginText('login__name'), 'ann');
  assert.equal(loginButton().textContent, 'Log out');
  for (const link of [`#s=${s}&login=L2&name=bob`, `#s=${s}&mark=m3&login=L2&name=bob`]) { // a link from elsewhere: no mark, or another
    fresh();
    sessionStorage.loginMark = 'm2';
    await page(link, false);
    assert.equal(localStorage.relayLogin, undefined, link);
    assert.equal(localStorage.relayName, undefined, link);
    assert.deepEqual(fragment(), [['s', s]], link);
    assert.equal(loginText('login__name'), '', link);
    assert.equal(loginButton().textContent, 'Log in with GitHub', link);
  }
});

test('the first frame is the login, with a token from before too; the login leaves in no other frame and in no address', async () => {
  fresh('L1');
  let [ws] = await page(`#s=${s}`);
  assert.deepEqual(ws.sent[0], { login: 'L1' });
  assert.equal(up(ws)[0].control, 'play');
  screen(ws); ws.text({ deck: 0, chunk: {} });
  stopButton('Lunch').click();
  await settle();
  assert.ok(!JSON.stringify(ws.sent.slice(1)).includes('L1'));
  assert.ok(!location.hash.includes('L1'));
  localStorage.relayToken = 'tok';
  [ws] = await page(`#s=${s}`);
  assert.deepEqual(ws.sent[0], { login: 'L1' });
  delete localStorage.relayToken;
});

test('Log in with GitHub keeps a mark for this tab and sends the browser to the relay\'s login with this address, fragment and mark included', async () => {
  fresh();
  await page(`#s=${s}&p=seed:7`, false);
  loginButton().click();
  const url = new URL(navigated);
  assert.equal(url.origin + url.pathname, 'http://localhost:8765/login/github'); // ws://localhost:8765 with http for ws
  const back = new URL(url.searchParams.get('back'));
  assert.equal(back.origin + back.pathname, 'http://localhost:8000/v2.html');
  assert.match(sessionStorage.loginMark, /^[0-9a-f]{32}$/);
  assert.equal(localStorage.loginMark, undefined); // not shared with the other tabs: each keeps its own
  assert.deepEqual([...new URLSearchParams(back.hash.slice(1))], [['s', s], ['p', 'seed:7'], ['mark', sessionStorage.loginMark]]);
});

test('with no login the control shows Log in with GitHub and Log in with Google; with a login it shows the name, Log out and Delete account, and both log-ins again after it', async () => {
  fresh();
  await page(`#s=${s}`, false);
  assert.equal(loginButton().textContent, 'Log in with GitHub');
  assert.equal(googleButton().hidden, false);
  assert.equal(removeButton().hidden, true);
  assert.equal(made.filter(e => e.className === 'switch').length, 3);
  fresh('L1');
  await page(`#s=${s}`, false);
  assert.equal(loginText('login__name'), 'ann');
  assert.equal(loginButton().textContent, 'Log out');
  assert.equal(removeButton().hidden, false);
  assert.equal(googleButton().hidden, true);
  loginButton().click();
  await settle();
  assert.equal(loginButton().textContent, 'Log in with GitHub');
  assert.equal(removeButton().hidden, true);
  assert.equal(googleButton().hidden, false);
});

test('Log in with Google keeps a mark for this tab and sends the browser to the relay\'s /login/google with this address, fragment and mark; the login it brings back is kept as GitHub\'s is', async () => {
  fresh();
  await page(`#s=${s}&p=seed:7`, false);
  googleButton().click();
  const url = new URL(navigated);
  assert.equal(url.origin + url.pathname, 'http://localhost:8765/login/google');
  const back = new URL(url.searchParams.get('back'));
  assert.equal(back.origin + back.pathname, 'http://localhost:8000/v2.html');
  assert.match(sessionStorage.loginMark, /^[0-9a-f]{32}$/);
  assert.deepEqual([...new URLSearchParams(back.hash.slice(1))], [['s', s], ['p', 'seed:7'], ['mark', sessionStorage.loginMark]]);
  await page(`${back.hash}&login=G1&name=Ann+Example`, false); // the relay's return
  assert.equal(localStorage.relayLogin, 'G1');
  assert.equal(loginText('login__name'), 'Ann Example');
  assert.equal(loginButton().textContent, 'Log out');
  assert.equal(googleButton().hidden, true);
  assert.deepEqual(fragment(), [['s', s], ['p', 'seed:7']]);
});

test('a load with login_error: "login cancelled" for denied, "login failed" for any other, and the key leaves the address', async () => {
  for (const [error, said] of [['denied', 'login cancelled'], ['failed', 'login failed'], ['x', 'login failed']]) {
    fresh();
    await page(`#s=${s}&login_error=${error}`, false);
    assert.equal(byId.lamp.textContent, said);
    assert.deepEqual(fragment(), [['s', s]]);
  }
});

test('a close with 4403 at Play, mid-play and at a second deck stops the music, starts no reconnect, and the lamp names the moment', async () => {
  const said = `time is up, back at ${hhmm(BACK)}`;
  fresh('L1');
  WS.refuse = 4403; WS.reason = BACK;
  await page(`#s=${s}`); // at the first Play
  assert.equal(byId.lamp.textContent, said);
  WS.refuse = null;
  let n = sockets.length;
  mock.timers.tick(60_000); await settle();
  assert.equal(sockets.length, n);

  const [ws] = await page(`#s=${s}`); // mid-play
  screen(ws); ws.text({ deck: 0, chunk: {} });
  await settle();
  assert.equal(byId.lamp.textContent, 'playing');
  n = sockets.length;
  ws.close(4403, BACK);
  await settle();
  assert.equal(byId.lamp.textContent, said);
  mock.timers.tick(60_000); await settle();
  assert.equal(sockets.length, n);
  assert.equal(byId.stats.textContent, ''); // not playing
  made.find(e => e.textContent === 'NEXT').click(); await settle();
  assert.equal(sockets.length, n);

  const [ws2] = await page(`#s=${s}`); // at a second deck
  screen(ws2); ws2.text({ deck: 0, chunk: {} });
  await settle();
  WS.refuse = 4403;
  made.find(e => e.textContent === 'NEXT').click();
  await settle();
  WS.refuse = null;
  assert.equal(byId.lamp.textContent, said);
  assert.equal(ws2.readyState, 3);
  assert.ok(!up(ws2).some(f => f.control === 'reset'));
  n = sockets.length;
  mock.timers.tick(60_000); await settle();
  assert.equal(sockets.length, n);
});

test('a 4401 on a login forgets it and the control asks for a new one; with a token from before it says "log in to play", never "token rejected", and the page stays in view', async () => {
  fresh('L1');
  WS.refuse = 4401;
  await page(`#s=${s}`);
  assert.equal(byId.lamp.textContent, 'logged out, log in again');
  assert.equal(localStorage.relayLogin, undefined);
  assert.equal(localStorage.relayName, undefined);
  assert.equal(loginButton().textContent, 'Log in with GitHub');
  fresh();
  localStorage.relayToken = 'tok';
  WS.refuse = 4401;
  await page(`#s=${s}`);
  assert.equal(byId.lamp.textContent, 'log in to play'); // the id was refused
  assert.equal(localStorage.relayToken, 'tok'); // untouched
  assert.equal(document.body.hidden, false);
  WS.refuse = null;
  delete localStorage.relayToken;
});

test('Log out sends {"logout"} as the first frame of a new socket, closes the deck on the login and forgets it, also with no relay', async () => {
  fresh('L1');
  const [ws] = await page(`#s=${s}`);
  const n = sockets.length;
  loginButton().click();
  await settle();
  assert.equal(sockets.length, n + 1);
  assert.deepEqual(sockets.at(-1).sent, [{ logout: 'L1' }]);
  assert.equal(ws.readyState, 3);
  assert.equal(localStorage.relayLogin, undefined);
  assert.equal(localStorage.relayName, undefined);
  assert.equal(loginButton().textContent, 'Log in with GitHub');
  assert.equal(loginText('login__name'), '');
  mock.timers.tick(60_000); await settle();
  assert.equal(sockets.length, n + 1); // the closed deck does not reconnect

  fresh('L2');
  await page(`#s=${s}`, false);
  WS.down = true;
  loginButton().click();
  await settle();
  assert.equal(localStorage.relayLogin, undefined);
  assert.equal(loginButton().textContent, 'Log in with GitHub');
  WS.down = false;
});

test('a left frame shows the minutes left, counted down by the page\'s clock while the socket is open', async () => {
  fresh('L1');
  WS.greet = [{ deck: 0, left: 3000 }, ...ACK]; // the relay says the time left before its ack
  const [ws] = await page(`#s=${s}`);
  WS.greet = ACK;
  mock.timers.tick(500); await settle();
  assert.equal(loginText('login__left'), '50 min left');
  mock.timers.tick(120_000); await settle();
  assert.equal(loginText('login__left'), '48 min left');
  ws.text({ deck: 0, left: 600 });
  await settle();
  assert.equal(loginText('login__left'), '10 min left');
  byId.stop.click(); ws.close();
  mock.timers.tick(500); await settle();
  assert.equal(loginText('login__left'), '');
});

test('Log out while Play waits on the relay: no play goes up, the lamp asks to log in again', async () => {
  fresh('L1');
  await page(`#s=${s}`, false);
  const n = sockets.length;
  byId.play.click(); // the socket opens; the relay has not answered
  loginButton().click();
  await settle();
  const ws = sockets[n];
  assert.deepEqual(ws.sent, [{ login: 'L1' }]); // its hello only: no play
  assert.equal(ws.readyState, 3);
  assert.equal(byId.lamp.textContent, 'logged out, log in again');
  assert.equal(loginButton().textContent, 'Log in with GitHub');
});

test('a reconnect with no login left (another tab logged out) says "log in to play"', async () => {
  fresh('L1');
  const [ws] = await page(`#s=${s}`);
  screen(ws); ws.text({ deck: 0, chunk: {} });
  await settle();
  const n = sockets.length;
  location.hostname = 'pages.test'; // off localhost; on localhost the same
  try {
    ws.close(1006); // the relay drops: a reconnect in 1 s
    delete localStorage.relayLogin; delete localStorage.relayName;
    mock.timers.tick(1000); await settle();
    assert.equal(sockets.length, n);
    assert.equal(byId.lamp.textContent, 'log in to play');
    assert.equal(loginButton().textContent, 'Log in with GitHub');
  } finally { location.hostname = 'localhost'; }
});

// The line: a socket whose pool is full gets `{wait: place}` before its ack, then `left` when it is taken.
const WAIT = [{ deck: 0, wait: 3 }];
const TAKEN = [{ deck: 0, left: 600 }, ...ACK];
const inLine = n => `every stream is taken, place ${n} in line`;
const asBoth = async fn => { fresh('L1'); await fn(); fresh(); await offLocal(fn); }; // on a login, then anonymous

test('in line, on a login and anonymous: the lamp says the place, a later wait the new one, nothing goes up, no minutes; a second Play opens nothing; taken, the board plays with no click', async () => {
  await asBoth(async () => {
    WS.greet = WAIT;
    const [ws] = await page(`#s=${s}`);
    WS.greet = ACK;
    assert.equal(byId.lamp.textContent, inLine(3));
    ws.text({ deck: 0, wait: 2 });
    await settle();
    assert.equal(byId.lamp.textContent, inLine(2));
    mock.timers.tick(60_000); await settle(); // the clock's tick and the stats sent nothing either
    assert.deepEqual(up(ws), []);
    assert.equal(ws.sent.length, 1);
    assert.equal(loginText('login__left'), '');
    const n = sockets.length;
    byId.lamp.textContent = '';
    byId.play.click(); await settle();
    assert.equal(sockets.length, n);
    assert.equal(byId.lamp.textContent, inLine(2));
    ws.say(TAKEN); await settle();
    const [frame] = up(ws);
    assert.equal(frame.control, 'play');
    assert.equal(frame.board.s, s);
    mock.timers.tick(500); await settle(); // the page's clock redraws the time left
    assert.equal(loginText('login__left'), '10 min left');
    assert.equal(sockets.length, n);
  });
});

test('Stop in line closes the socket, the lamp says "stopped", nothing reconnects; Play again opens a socket', async () => {
  await asBoth(async () => {
    WS.greet = WAIT;
    const [ws] = await page(`#s=${s}`);
    WS.greet = ACK;
    byId.stop.click(); await settle();
    assert.equal(ws.readyState, 3);
    assert.equal(byId.lamp.textContent, 'stopped');
    const n = sockets.length;
    mock.timers.tick(60_000); await settle();
    assert.equal(sockets.length, n);
    assert.equal(byId.lamp.textContent, 'stopped');
    byId.play.click(); await settle();
    assert.equal(sockets.length, n + 1);
    assert.equal(up(sockets.at(-1))[0].control, 'play');
  });
});

test('a socket in line that drops: "reconnecting", then the same first frame on a new socket and the place again', async () => {
  await asBoth(async () => {
    WS.greet = WAIT;
    const [ws] = await page(`#s=${s}`);
    const n = sockets.length;
    ws.close(1006); await settle();
    assert.match(byId.lamp.textContent, /^reconnecting/);
    byId.play.click(); await settle(); // a Play during the redial: no stale place, no second socket
    assert.equal(byId.lamp.textContent, 'reconnecting');
    assert.equal(sockets.length, n);
    mock.timers.tick(1000); await settle();
    WS.greet = ACK;
    assert.equal(sockets.length, n + 1);
    assert.deepEqual(sockets.at(-1).sent, [ws.sent[0]]);
    assert.equal(byId.lamp.textContent, inLine(3));
    sockets.at(-1).say(TAKEN); await settle();
    assert.equal(up(sockets.at(-1))[0].control, 'play');
  });
});

test('a reconnect mid-play put in line shows the place, and the last board plays when it is taken', async () => {
  await asBoth(async () => {
    const [ws] = await page(`#s=${s}`);
    screen(ws); ws.text({ deck: 0, chunk: {} }); await settle();
    const played = lastBoard(ws);
    WS.greet = WAIT;
    ws.close(1006);
    mock.timers.tick(30_000); await settle(); // the reconnect's backoff, which earlier tests may have grown
    WS.greet = ACK;
    const again = sockets.at(-1);
    assert.notEqual(again, ws);
    assert.equal(byId.lamp.textContent, inLine(3));
    assert.deepEqual(up(again), []);
    again.say(TAKEN); await settle();
    const [frame] = up(again);
    assert.equal(frame.control, 'play');
    assert.deepEqual({ p: '', ...frame.board }, played);
  });
});

test('Log out while in line: no play goes up, the lamp asks to log in again, nothing dials again', async () => {
  fresh('L1');
  WS.greet = WAIT;
  const [ws] = await page(`#s=${s}`);
  WS.greet = ACK;
  assert.equal(byId.lamp.textContent, inLine(3));
  loginButton().click(); await settle();
  assert.equal(ws.readyState, 3);
  assert.deepEqual(ws.sent, [{ login: 'L1' }]);
  assert.equal(byId.lamp.textContent, 'logged out, log in again');
  const n = sockets.length;
  mock.timers.tick(60_000); await settle();
  assert.equal(sockets.length, n);
});

// Delete account: one confirm, the decks on the login stop, a new socket asks the relay, and the login stays until it
// answers (1000 "deleted" or 4401 forget it, any other close keeps it).
const ASK = 'Delete your account and its session log? This cannot be undone.';
let answer = true; const asks = [];
globalThis.confirm = text => { asks.push(text); return answer; };
const confirmed = (yes = true) => { answer = yes; asks.length = 0; };

test('Delete account shows only while the browser holds a login: not without one, not with a token from before', async () => {
  fresh();
  await page(`#s=${s}`, false);
  assert.equal(removeButton().hidden, true);
  localStorage.relayToken = 'tok';
  await page(`#s=${s}`, false);
  assert.equal(removeButton().hidden, true);
  localStorage.relayLogin = 'L1'; localStorage.relayName = 'ann'; // a login appears (another tab): the next redraw shows it
  mock.timers.tick(500); await settle();
  assert.equal(removeButton().hidden, false);
  delete localStorage.relayToken;
});

test('a declined confirm sends nothing and changes nothing', async () => {
  fresh('L1');
  const [ws] = await page(`#s=${s}`);
  screen(ws); ws.text({ deck: 0, chunk: {} }); await settle();
  const n = sockets.length, sent = ws.sent.length, said = byId.lamp.textContent;
  confirmed(false);
  removeButton().click(); await settle();
  assert.deepEqual(asks, [ASK]);
  assert.equal(sockets.length, n);
  assert.equal(ws.readyState, 1);
  assert.equal(ws.sent.length, sent);
  assert.equal(localStorage.relayLogin, 'L1');
  assert.equal(localStorage.relayName, 'ann');
  assert.equal(byId.lamp.textContent, said);
  assert.equal(removeButton().hidden, false);
  confirmed();
});

test('a confirmed delete closes the deck on the login, sends {"delete"} as the only frame of a new socket and keeps the login until the answer; a second press and Play open nothing; "deleted" forgets the login and the name', async () => {
  fresh('L1');
  const [ws] = await page(`#s=${s}`);
  screen(ws); ws.text({ deck: 0, chunk: {} }); await settle();
  const anon = localStorage.relayAnon, n = sockets.length;
  const crossed = ws.onclose; ws.close = () => { ws.readyState = 3; }; // a browser's close: the event comes later, with the relay's code
  confirmed();
  removeButton().click(); await settle();
  assert.deepEqual(asks, [ASK]);
  assert.equal(ws.readyState, 3);
  assert.equal(sockets.length, n + 1);
  const del = sockets.at(-1);
  assert.deepEqual(del.sent, [{ delete: 'L1' }]);
  assert.equal(byId.lamp.textContent, 'deleting the account');
  crossed({ code: 4401, reason: 'bad login' }); // the relay closed the deck's socket for the deletion as the page did
  assert.equal(localStorage.relayLogin, 'L1');
  assert.equal(loginText('login__name'), 'ann');
  removeButton().click(); byId.play.click(); await settle();
  assert.equal(asks.length, 1);
  assert.equal(sockets.length, n + 1);
  assert.equal(byId.lamp.textContent, 'deleting the account');
  mock.timers.tick(60_000); await settle();
  assert.equal(sockets.length, n + 1); // the closed deck does not reconnect
  assert.ok(!JSON.stringify(ws.sent.slice(1)).includes('L1'));
  assert.ok(!location.hash.includes('L1'));
  assert.equal(navigated, null);
  del.close(1000, 'deleted'); await settle();
  assert.equal(localStorage.relayLogin, undefined);
  assert.equal(localStorage.relayName, undefined);
  assert.equal(localStorage.relayAnon, anon); // the id for listening without a login stays
  assert.equal(byId.lamp.textContent, 'account deleted');
  assert.equal(loginText('login__name'), '');
  assert.equal(loginButton().textContent, 'Log in with GitHub');
  assert.equal(googleButton().hidden, false);
  assert.equal(removeButton().hidden, true);
});

test('a confirmed delete leaves a deck on the anonymous id playing', async () => {
  fresh();
  await offLocal(async () => {
    const [ws] = await page(`#s=${s}`);
    assert.deepEqual(ws.sent[0], { anon: localStorage.relayAnon });
    screen(ws); ws.text({ deck: 0, chunk: {} }); await settle();
    Object.assign(localStorage, { relayLogin: 'L1', relayName: 'ann' }); // another tab logged in
    mock.timers.tick(500); await settle();
    removeButton().click(); await settle();
    assert.deepEqual(sockets.at(-1).sent, [{ delete: 'L1' }]);
    assert.equal(ws.readyState, 1);
    sockets.at(-1).close(1000, 'deleted'); await settle();
    assert.equal(ws.readyState, 1);
    assert.equal(localStorage.relayLogin, undefined);
    assert.equal(byId.lamp.textContent, 'account deleted');
    const sent = up(ws).length;
    stopButton('Lunch').click(); await settle();
    assert.equal(up(ws).length, sent + 1); // still steered
  });
});

test('a confirmed delete ends a wait in line on the login and a Play the relay has not answered: nothing more goes up, nothing dials again', async () => {
  for (const greet of [WAIT, []]) {
    fresh('L1');
    WS.greet = greet;
    const [ws] = await page(`#s=${s}`);
    WS.greet = ACK;
    removeButton().click(); await settle();
    assert.equal(ws.readyState, 3);
    assert.deepEqual(ws.sent, [{ login: 'L1' }]);
    assert.equal(byId.lamp.textContent, 'deleting the account');
    const n = sockets.length;
    mock.timers.tick(60_000); await settle();
    assert.equal(sockets.length, n);
    assert.equal(localStorage.relayLogin, 'L1');
    sockets.at(-1).close(1000, 'deleted'); await settle();
    assert.equal(byId.lamp.textContent, 'account deleted');
  }
});

test('the relay\'s answer: 1011, any other close and no relay keep the login and say "not deleted, try again", and a press tries again; 4401 forgets it and says "logged out, log in again"', async () => {
  for (const [close, kept] of [[[1011, 'token store unreachable'], true], [[1000, ''], true], [[1006, ''], true], [null, true], [[4401, 'bad login'], false]]) {
    fresh('L1');
    await page(`#s=${s}`, false);
    WS.down = close === null; // a socket that never opens
    removeButton().click(); await settle();
    WS.down = false;
    if (close) sockets.at(-1).close(...close);
    await settle();
    const name = JSON.stringify(close);
    assert.equal(localStorage.relayLogin, kept ? 'L1' : undefined, name);
    assert.equal(localStorage.relayName, kept ? 'ann' : undefined, name);
    assert.equal(byId.lamp.textContent, kept ? 'not deleted, try again' : 'logged out, log in again', name);
    assert.equal(loginText('login__name'), kept ? 'ann' : '', name);
    assert.equal(removeButton().hidden, !kept, name);
    if (!kept) continue;
    const n = sockets.length;
    removeButton().click(); await settle();
    assert.equal(sockets.length, n + 1, name);
    assert.deepEqual(sockets.at(-1).sent, [{ delete: 'L1' }], name);
    sockets.at(-1).close(1000, 'deleted'); await settle();
  }
});

test('a deletion cut short (1011), then a 4401 on the login at Play: no confirm, the delete goes again, and the login stays until "deleted"', async () => {
  fresh('L1');
  await page(`#s=${s}`, false);
  removeButton().click(); await settle();
  sockets.at(-1).close(1011, 'token store unreachable'); await settle();
  assert.equal(byId.lamp.textContent, 'not deleted, try again');
  confirmed();
  WS.greet = [];
  byId.play.click(); await settle();
  const ws = sockets.at(-1), n = sockets.length;
  assert.deepEqual(ws.sent, [{ login: 'L1' }]);
  ws.close(4401, 'bad login'); await settle(); // the account doc went before the store failed: its logins are still there
  assert.equal(sockets.length, n + 1);
  assert.deepEqual(sockets.at(-1).sent, [{ delete: 'L1' }]);
  assert.deepEqual(asks, []);
  assert.equal(localStorage.relayLogin, 'L1');
  assert.equal(byId.lamp.textContent, 'deleting the account');
  sockets.at(-1).close(1000, 'deleted'); await settle();
  assert.equal(localStorage.relayLogin, undefined);
  assert.equal(localStorage.relayDeleteLeft, undefined);
  assert.equal(byId.lamp.textContent, 'account deleted');
  assert.equal(removeButton().hidden, true);
});

test('the privacy page says how deletion works now, and when it changed', () => {
  const html = readFileSync(new URL('./privacy.html', import.meta.url), 'utf8');
  const text = html.split('<h2>How long, and how to have it deleted</h2>')[1].split('</p>')[0].replace(/<[^>]+>/g, '').trim();
  assert.equal(text, 'The data is kept as long as the service runs. With a login, press Delete account on the page: your account, your logins, your saved days and your session log are deleted at once. If the owner blocked the account, its id and the block are kept. The relay\'s own log lines, which name your account and when you connected, stay at Fly.io for about a week. vibepult stays in the list of apps you allowed at GitHub or Google until you remove it there. For anything else, write to vibepult@gmail.com. It is deleted within 30 days.');
  assert.match(html, /Last changed: 2026-12-14\./);
  assert.match(html, /It keeps the days you compose and save: the name you give each one, and its pieces\./); // #128
});

// ---- a composed day: pieces on a bar of 24 hours from 04:00, saved with the relay (day.js, editor.js)

const follows = encodeState({ theme: 'house', position: null, board: decodeState(null).board, tweaks: {} }); // on the clock
const techno = builtin('techno'), afro = builtin('afro');
const barNow = () => { const d = new Date(); return (d.getHours() * 60 + d.getMinutes() - 240 + 1440) % 1440; }; // minutes from 04:00
// A day of two pieces, Techno's Focus then Afro's Party, with its border on the next quarter hour: [its pieces, the minutes to the border].
function twoPieces() {
  if (barNow() >= 1440 - 30 || barNow() < 15) mock.timers.tick(45 * 60_000); // clear of the bar's own seam
  const border = (Math.floor(barNow() / 15) + 1) * 15;
  return [[{ theme: 'techno', stop: 'focus', len: border }, { theme: 'afro', stop: 'party', len: 1440 - border }], border - barNow()];
}
const picks = () => made.slice(made.findLastIndex(e => e.className === 'label' && e.textContent === 'Day')).filter(e => e.className === 'pick');
const pieceButtons = () => made.filter(e => e.className === 'stop stop--piece').slice(-2); // the day row as last built
const boards = ws => up(ws).filter(f => f.board);

test('a saved day in the link plays its piece as that theme with the day on that stop; inside a piece the clock sends nothing, over a border one board, and its cross a second deck', async () => {
  fresh();
  const [segments, ahead] = twoPieces();
  book = [{ id: 'd1', name: 'Mine', segments }];
  crates = [{ theme: 'techno', stop: 'focus', word: 'minimal techno' }, { theme: 'afro', stop: 'party', word: 'afro tech' }, { theme: 'polka', stop: 'focus', word: 'x' }];
  dayAsks.length = 0;
  const [ws] = await page(`#s=${follows}&day=d1`);
  assert.deepEqual(dayAsks, [{ days: '' }]); // a local page asks without a login
  const [first] = boards(ws);
  assert.equal(first.control, 'play');
  assert.equal(first.board.position, stopPosition(techno, 1)); // Focus, exactly
  assert.equal(decodeState(first.board.s).theme, 'techno'); // the piece's theme, whatever the link's
  assert.equal(decodeState(first.board.s).position, Math.round(stopPosition(techno, 1))); // the session log reads a built-in board
  assert.equal(first.s, first.board.s);
  assert.equal(byId.meta.textContent, 'Mine · Techno · Focus work');
  assert.equal(byId['clock-stop'].textContent, 'minimal techno'); // the relay's word for the crate
  assert.deepEqual(pieceButtons().map(b => b.textContent), ['minimal techno', 'afro tech']);
  assert.match(location.hash, /day=d1/);
  assert.deepEqual(picks().map(b => [b.textContent, b['aria-pressed']]).slice(0, 2).map(([t]) => t), ['Built-in', 'Mine']);
  for (let i = 1; i < ahead; i++) { mock.timers.tick(60_000); await settle(); }
  assert.equal(boards(ws).length, 1); // inside the piece: nothing moves
  mock.timers.tick(60_000); await settle(); // the border
  const [, over, ...more] = boards(ws);
  assert.ok(over && !over.control && !more.length);
  assert.equal(decodeState(over.board.s).theme, 'afro');
  assert.equal(over.board.position, stopPosition(afro, 7));
  assert.equal(byId.meta.textContent, 'Mine · Afro & organic · Party');
  const before = sockets.length;
  screen(ws, { cross: true }); // the bpm or the beat left the last play's: the relay's cue
  await settle();
  assert.equal(sockets.length, before + 1);
  const [second] = boards(sockets.at(-1));
  assert.equal(second.control, 'play');
  assert.deepEqual(second.board, over.board);
  mock.timers.tick(60_000); await settle();
  assert.equal(boards(sockets.at(-1)).length, 1); // and nothing more inside the next piece
});

test('a press on a piece goes to its start; Built-in leaves the composed day, the link drops it, and the board is the built-in day\'s again', async () => {
  fresh();
  const [segments] = twoPieces();
  book = [{ id: 'd1', name: 'Mine', segments }];
  const [ws] = await page(`#s=${follows}&day=d1`);
  pieceButtons()[1].click();
  await settle();
  const pressed = boards(ws).at(-1);
  assert.equal(decodeState(pressed.board.s).theme, 'afro');
  assert.equal(pressed.board.position, 100);
  assert.notEqual(decodeState(new URLSearchParams(location.hash.slice(1)).get('s')).position, null); // the lever left the clock
  picks().find(b => b.textContent === 'Built-in').click();
  await settle();
  const back = boards(ws).at(-1);
  assert.equal(decodeState(back.board.s).theme, 'house'); // the listener's own theme, as the link had it
  assert.doesNotMatch(location.hash, /day=/);
  assert.equal(decodeState(back.board.s).position, null); // on the clock again
  assert.match(byId.meta.textContent, / · \d+$/); // the built-in day's line: theme, stop, position
});

test('a feeling pushed past the next theme\'s cap waits through that piece and counts again after it', async () => {
  fresh();
  const [segments] = twoPieces();
  book = [{ id: 'd1', name: 'Mine', segments }];
  const pushed = encodeState({ theme: 'techno', position: null, board: { ...decodeState(null).board, warmth: 80 }, tweaks: {} });
  const [ws] = await page(`#s=${pushed}&day=d1`);
  assert.equal(decodeState(boards(ws).at(-1).board.s).board.warmth, 80); // Techno rests at machines: toward hands counts
  pieceButtons()[1].click();
  await settle();
  assert.equal(decodeState(boards(ws).at(-1).board.s).board.warmth, 50); // Afro rests at hands: the push sends nothing
  pieceButtons()[0].click();
  await settle();
  assert.equal(decodeState(boards(ws).at(-1).board.s).board.warmth, 80);
});

test('the days are asked with the login; a day that names no crate is not listed; a day the link names but the relay does not hold plays the built-in day; off localhost with no login nothing is asked', async () => {
  fresh('L1');
  const [segments] = twoPieces();
  book = [{ id: 'd1', name: 'Mine', segments }, { id: 'd2', name: 'Polka', segments: [{ theme: 'polka', stop: 'focus', len: 1440 }] },
    { id: 'd3', name: 'Short', segments: [{ theme: 'techno', stop: 'focus', len: 600 }] }];
  dayAsks.length = 0;
  const [ws] = await page(`#s=${s}&day=gone`);
  assert.deepEqual(dayAsks, [{ days: 'L1' }]);
  assert.deepEqual(picks().map(b => b.textContent), ['Built-in', 'Mine', 'Edit days']);
  assert.deepEqual(boards(ws)[0].board, { s, position: more, track: 0 }); // the built-in day, as the link has it
  await offLocal(async () => {
    fresh();
    dayAsks.length = 0;
    await page(`#s=${s}&day=d1`, false);
    assert.equal(dayAsks.length, 0);
    assert.deepEqual(picks().map(b => b.textContent), ['Built-in']);
    assert.ok(made.some(e => e.className === 'days__how' && e.textContent === 'Log in to make your own day.'));
  });
  book = [];
});

test('a relay that refuses the login for the days leaves the page as it is, with the login kept', async () => {
  fresh('L1');
  book = null;
  const [ws] = await page(`#s=${s}&day=d1`);
  assert.equal(localStorage.relayLogin, 'L1'); // a refused list forgets nothing: the next Play says what the relay thinks
  assert.deepEqual(boards(ws)[0].board, { s, position: more, track: 0 });
  assert.deepEqual(picks().map(b => b.textContent), ['Built-in', 'Edit days']);
  book = [];
});

test('a carry in the editor ends when its pointer capture ends: the carried copy goes with no pointerup, and a hover carries nothing after it', async () => {
  fresh();
  book = [];
  await page(`#s=${s}`, false);
  picks().find(b => b.textContent === 'Edit days').click();
  await settle();
  const chip = made.find(e => e.className === 'crate'), copies = () => made.filter(e => e.className === 'crate crate--ghost');
  const down = { button: 0, isPrimary: true, pointerType: 'mouse', pointerId: 1, clientX: 10, clientY: 10 }, far = { clientX: 200, clientY: 300 };
  let gone = 0;
  const carry = () => { chip.fire('pointerdown', down); chip.fire('pointermove', far); copies().at(-1).remove = () => { gone++; }; };
  carry();
  assert.equal(copies().length, 1);
  chip.fire('lostpointercapture'); // the browser took the pointer (a context menu, its own drag): no pointerup comes
  assert.equal(gone, 1);
  chip.fire('pointermove', far); // the mouse is still over the chip
  assert.equal(copies().length, 1); // nothing is carried: no new copy
  carry();
  chip.fire('pointerup', far);
  chip.fire('lostpointercapture'); // the release that follows every pointerup: no second end
  assert.deepEqual([copies().length, gone], [2, 2]);
  chip.fire('pointerdown', down); // a carry whose end never came at all
  chip.fire('pointermove', far);
  copies().at(-1).remove = () => { gone++; };
  chip.fire('pointerdown', down); // the next press ends it
  assert.equal(gone, 3);
  chip.fire('pointercancel');
});

test('under a composed day the tweak bank is the piece\'s own five: a pulled tweak rides in the board at the piece\'s stop, the bank changes with the piece, and the value waits', async () => {
  fresh();
  const [segments] = twoPieces();
  book = [{ id: 'd1', name: 'Mine', segments }];
  const [ws] = await page(`#s=${follows}&day=d1`);
  const { ui, render } = await import('./desk.js');
  pieceButtons()[0].click(); // Techno's Focus, whatever the clock says
  await settle();
  const bank = () => Object.keys(ui.knobs).filter(id => id.includes('.'));
  assert.deepEqual(bank(), ['focus.deep', 'focus.warm', 'focus.pulse', 'focus.space', 'focus.calls']);
  assert.equal(byId['tweaks-label'].textContent, 'Tweak Focus work');
  ui.knobs['focus.deep'].ctl.value = 90; // the listener pulls Deep work
  render();
  await settle();
  mock.timers.tick(300); // the steer's debounce
  await settle();
  const pulled = boards(ws).at(-1);
  assert.equal(decodeState(pulled.board.s).tweaks['focus.deep'], 90);
  assert.equal(pulled.board.position, stopPosition(techno, 1)); // on the stop exactly: the tweak at its full weight
  pieceButtons()[1].click(); // Afro's Party
  await settle();
  assert.deepEqual(bank(), ['party.peak', 'party.acid', 'party.tribal', 'party.warehouse', 'party.afters']);
  assert.equal(decodeState(boards(ws).at(-1).board.s).tweaks['focus.deep'], 90); // kept, and silent here: it belongs to another stop
  pieceButtons()[0].click();
  await settle();
  assert.equal(ui.knobs['focus.deep'].ctl.value, 90);
});
