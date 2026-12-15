// v2 page: the v1 pult (desk.js) with the day on a lever. The theme selector, the day lever (follows the clock until
// dragged, or the DEMO clock: an hour of the day every 60 s, playback as usual), five tweak levers for the nearest
// stop, the board (#112: five feelings and Tempo as offsets on the day, Bass and Change the listener's alone, the
// Voices switch), the genre word as a readout, the model monitor, and the v1 player for audio. Each theme and stop
// brings its own skin (skins2.js).
// The page loads no engine: it sends boards (the share string, where the day stands, the crate's track, the
// pins) and the relay writes the prompts with compose.js. The relay answers each board with a `screen` frame
//: the genre word, the day's board and the board heard, the bpm and its ticks, what each feeling says, the
// struck ends, the tweaks that turn the voices on, `cross`, whether the move needs a second deck, and the board it
// answers (the relay drops a board that waits when a newer one comes, so the page matches on it). The page draws
// the rest from its own labels (board.js). Before the first screen the caps stand at the listener's own offsets and
// the genre word, the bpm and the feeling words are blank.
// Cadence as in v1: while the socket is open, a drag sends a board at most every 200 ms, a release and a
// clock step send one each; a screen with `cross` that answers a release or a clock step on a playing page starts a
// second deck that cross-fades in (player.js) instead of the context reset's hard cut.
// Every 30 s the relay's ear sends what it heard; the monitor shows it. Nothing steers on it: the closed loop was
// heard and retired.
// Every frame up carries `s`, the share string, so the relay logs the desk as it was.
// A stop is a crate of tracks: Reseed steps `track`, and the next caption of the stop's crate plays on the new
// deck. The Change strip runs it: OFF, CLICK (its NEXT button only), or a new track every 5 down to 1 minute,
// counted from Play and from each press; `p=reseed:<seconds>` pins the timer.
// A visitor logs in with GitHub or Google through the relay and plays on that login for a limited time:
// the login control, the time left, and the lamp when the time is up.
// A visitor without a login plays without an account: the first frame carries the browser's own random id, the
// relay gives a short time, and the output panel says before Play how long a listener gets, from the relay's /rules.
// The page holds no token: `token=` leaves the address at load and is kept nowhere.
// A listener composes a day (#128, day.js) in the editor (editor.js) and saves it with the relay: pieces on a bar of
// 24 hours, each a crate of the built-in days. A piece plays as its theme with the day on its stop (`at()`), so the
// board frame is as before, and the piece brings its skin, its rest caps and its five tweaks. The list of saved days
// stands under the clock; `day=<id>` in the hash keeps the one that plays.
import * as player from './player.js';
import { MASTERING, at as travel } from './mastering.js';
import { clockPosition, nearestStop, stopPosition, stopTweaks, builtin, tweakIds, restBoard, THEMES, FADERS, IDS, CHANGE, changeNotch, encodeState, decodeState, parseP, formatP } from './board.js';
import { $, el, applyAssets, buildLever, buildStepped, buildStrips, interacted, lightMeters, mount, reducedMotion, render, say, ui } from './desk.js';
import { PALETTES, FONTS, skin2 } from './skins2.js';
import { WHOLE, clean, segmentAt, starts, positionOf, clockAt, hourAt, timeText, stopIndex, key } from './day.js';
import { buildEditor } from './editor.js';

const STEER_MS = 200, CLOCK_MS = 60_000, STATS_MS = 30_000;
const hash = () => new URLSearchParams(location.hash.slice(1));
const writeHash = (k, v) => { const h = hash(); v === null ? h.delete(k) : h.set(k, v); history.replaceState(null, '', '#' + h.toString().replace(/%2B/g, '+')); };

// The relay's login sends the browser back here with `login` and `name` added to the fragment, beside the mark
// the page put there before it left (logIn). The page keeps them only with the mark it holds: a link with someone
// else's login and no mark logs nobody in. `login_error` says why there is no login. All four leave the address, and
// so does `token`, which a link from before may carry and nothing keeps; the rest of the fragment stays.
const LOGIN_KEYS = ['login', 'name', 'mark', 'login_error', 'token'];
const hex32 = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
// The anonymous id: made once, kept as a login is kept, sent only as a first frame (player.js).
player.anonymous(localStorage.relayAnon ??= hex32());
const loginError = hash().get('login_error');
{
  const h = hash();
  if (h.has('login') && h.has('name') && sessionStorage.loginMark && h.get('mark') === sessionStorage.loginMark) {
    localStorage.relayLogin = h.get('login');
    localStorage.relayName = h.get('name');
    delete sessionStorage.loginMark;
  }
  if (LOGIN_KEYS.some(k => h.has(k))) { for (const k of LOGIN_KEYS) h.delete(k); history.replaceState(null, '', '#' + h.toString().replace(/%2B/g, '+')); }
}

// A composed day: `custom` is the saved day that plays, null for the built-in day; `saved` the listener's days as
// the relay gave them; `words` the relay's genre word for each crate (GET /crates), by day.js key.
let custom = null, saved = [], words = {};
// The piece of the composed day under the lever, and what plays: its theme, with the day on its stop. The lever's
// `position` is then a place on the 24 hours, and `at()` the day position the engine gets.
const piece = () => custom.segments[segmentAt(custom.segments, position)];
const themeNow = () => custom ? piece().theme : theme;
const spec = () => builtin(themeNow());
const at = () => custom ? stopPosition(spec(), stopIndex(piece().stop)) : position;
const wordOf = c => words[key(c)] ?? `${THEMES[c.theme].label} ${builtin(c.theme).stops[stopIndex(c.stop)].label}`;
// The listener's own setting of a control as it counts now: a feeling's offset past the theme's cap waits, uncut, for a
// theme that takes it (a composed day changes the theme by itself).
const mine = id => FEELINGS.includes(id) ? capped(id, board[id] ?? 50) : board[id] ?? 50;
const boardNow = () => Object.fromEntries(IDS.map(id => [id, mine(id)]));
// `share` is the page as the hash keeps it (the lever's own position); `wire` what a frame carries: under a composed
// day the piece's theme and stop, so the relay and its session log read a board of the built-in day.
const share = () => encodeState({ theme: themeNow(), position: following ? null : Math.round(position), board: boardNow(), tweaks });
const wire = () => custom ? encodeState({ theme: themeNow(), position: Math.round(at()), board: boardNow(), tweaks }) : share();

const shared = decodeState(hash().get('s')), { board, tweaks } = shared;
const p = parseP(hash().get('p'));
let { theme } = shared;
let position = shared.position, following = position === null;
let demo = null; // the DEMO clock: { since: ms of the press, from: ms of the lever's hour today }, null when off
const DEMO_RATE = 3600_000 / CLOCK_MS; // demo time per real time, so a throttled tab's late tick still lands on time
let tickTimer = 0, tickAt = 0; // the clock poll and when it next fires: the demo's label counts down to it
// Where the followed clock puts the day: the wall clock, the demo clock, or null once the lever was dragged.
const clockOf = date => custom ? clockAt(date) : clockPosition(spec(), date);
const followed = () => following ? clockOf(new Date()) : demo ? clockOf(new Date(demo.from + (Date.now() - demo.since) * DEMO_RATE)) : null;
if (following) position = followed();
let track = 0; // which track of the stop's crate plays: Reseed steps it, a `p=track` pin wins (compose.js, on the relay)
let screen = null, screenAt = null; // the relay's last screen frame, and the desk it arrived on (`desk()`)
let ear = null, notes = []; // ear: the relay's last read of the music; notes: the monitor's warning lines
let playing = false, steerTimer = 0, filtered = null, shown = null, skinned = null;
// A screen names the board it answers (`board`): the relay replaces a board that waits with the next, so not every
// board gets one. The page matches on it.
const keyOf = b => JSON.stringify([b.s, b.position, b.track, b.p || '']);
let lastSent = null; // the key of the last board sent: its screen turns the lamp, and a live steer that moves nothing skips
let releaseKey = null; // the key of the last board sent when it was a release or a clock step: its screen may call for a second deck
let lamping = null; // after a move while playing: 'screen' until its screen comes, then 'chunk' until the audio does
let screenTheme = null;
let lastDay = '', glideTimer = 0; // the day board last drawn: when it moves, the caps glide (150 ms, style.css .settling)
let changedAt = 0; // ms of Play or the last Reseed: the Change timer counts from it, so every track gets its full time

// The day's own board and the board the model hears, from the last screen. Before the first one the day stands at 50,
// so the caps stand at the listener's own offsets. While the desk has moved since that screen (a drag in flight), the
// cap adds the listener's offset to the screen's day, as the engine does, so it follows the hand until the next screen.
const desk = () => JSON.stringify([wire(), at()]); // what the board heard depends on
const heardKey = () => keyOf({ s: wire(), position: at(), track, p: formatP(p) }); // the board the page would send now
const day = () => screen?.day ?? restBoard();
const heard = () => screen && screenAt === desk() ? screen.heard
  : Object.fromEntries(IDS.map(id => [id, Math.max(0, Math.min(100, Math.round(day()[id] + mine(id) - 50)))]));

// The hour a day position stands for: clockPosition inverted, linear between the stops' hours.
function hourOf(position) {
  if (custom) return hourAt(position);
  const stops = spec().stops, t = Math.max(0, Math.min(100, position)) / stopPosition(spec(), 1), i = Math.min(Math.floor(t), stops.length - 2);
  return stops[i].at + (t - i) * (stops[i + 1].at - stops[i].at);
}
const clockText = h => { const m = Math.round(h * 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

// A control on a shared number: the desk drags `value`, the page keeps its own objects (board, tweaks) for the hash.
const bound = (get, set) => ({ get value() { return get(); }, set value(v) { set(v); }, bypass: false });

// ---------------------------------------------------------------------------------------------- build

document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: FONTS }));
// A fader cap sits where the model hears the fader; a drag stores the difference to the day as the offset (`board`,
// 50 leaves the day alone, so an offset past ±50 clips). When the day moves, the caps glide after it. No bypass.
// Change is notched: the cap stands on its notch, evenly spaced, and the board stores the notch's `at`. The day
// never pushes it, and it changes nothing the model hears.
const NOTCH = 100 / (CHANGE.length - 1);
const changeTicks = CHANGE.map((n, i) => ({ name: changeText(n), short: n.label, value: i * NOTCH }));
// The board: the five feelings in the left bank; Tempo, Change and Bass in the right, then the Voices switch.
// Tempo moves in its 5 bpm steps (0.3 bpm a point) and Bass in 1 dB steps; the Tempo ticks name their bpm (screen).
const FEELINGS = IDS.filter(id => FADERS[id].kind === 'feeling');
const SHOWN = [...FEELINGS, 'tempo', 'change', 'bass'];
const TEMPO_STEP = 50 / 3, BASS_STEP = 100 / (MASTERING.travel.bass[1] - MASTERING.travel.bass[0]);
const STEP = { tempo: TEMPO_STEP, change: NOTCH, bass: BASS_STEP };
const TICKS = { change: changeTicks, tempo: [0, 1, 2, 3, 4, 5, 6].map(i => ({ name: '', short: '', value: i * TEMPO_STEP })) };
// The listener's words: each strip's ends, low then high, and for a feeling what a move toward that end does.
const POLES = {
  energy: [['calm', 'a sparser, calmer beat'], ['lively', 'a busier beat']],
  mood: [['dark', 'darker chords in a minor key'], ['sunny', 'sunny chords in a major key']],
  presence: [['background', 'loops that sit behind the beat'], ['up front', 'a lead melody out front']],
  warmth: [['machines', 'drum machines and synths'], ['hands', 'hands on drums, acoustic instruments']],
  space: [['close', 'dry, close and narrower'], ['dreamy', 'washed in reverb and wider']],
  tempo: [['slower'], ['faster']], change: [['stay'], ['wander']], bass: [['light'], ['heavy']],
};
// The end a theme's tracks sit at (`rest`): a move toward it sends nothing, so the strip does not take one. The cap
// stands where the day alone puts the feeling; the strip hatches what lies past it. The screen says it, the labels
// before the first one.
const restOf = id => (screen && screenTheme === themeNow() ? screen.rest : spec().theme.rest)[id];
const capped = (id, b) => restOf(id) === 'low' ? Math.max(50, b) : restOf(id) === 'high' ? Math.min(50, b) : b; // a link or a theme change may hold an offset past the cap: `mine`
const data = { faders: SHOWN.map(id => ({ id, label: FADERS[id].label, group: FADERS[id].kind === 'feeling' ? 'audio' : 'character', ticks: TICKS[id] ?? [], ...(STEP[id] && { step: STEP[id] }) })), packs: PALETTES };
const state = { faders: Object.fromEntries(FEELINGS.map(id => [id, bound(() => heard()[id], v => { board[id] = capped(id, Math.max(0, Math.min(100, 50 + v - day()[id]))); })])), knobs: {}, switches: {}, selectors: {}, lyrics: [], underground: { value: 0 } };
// The exact bank's caps stand on the listener's own setting. Tempo's is the offset in whole steps, -3 to +3 at 0 to 100,
// so a key press is one step wherever the day stands; its ticks name the bpm each step plays with the day's push.
state.faders.tempo = bound(() => board.tempo, v => { board.tempo = v; });
state.faders.change = bound(() => Math.round(changeNotch(board.change) * NOTCH), v => { board.change = CHANGE[Math.round(v / NOTCH)].at; });
state.faders.bass = bound(() => board.bass, v => { board.bass = v; }); // the day never pushes Bass, so the cap is the board
mount(data, state, { render: renderPage, commit });
buildStrips(faderText);
for (const id of SHOWN) ui.faders[id].strip.querySelector('.fader').append( // the ends' words; the slider's valuetext says them too
  el('span', { class: 'pole pole--hi', 'aria-hidden': 'true', text: POLES[id][1][0] }),
  el('span', { class: 'pole pole--lo', 'aria-hidden': 'true', text: POLES[id][0][0] }),
  ...(FEELINGS.includes(id) ? [el('div', { class: 'capzone', 'aria-hidden': 'true' })] : []));
const voices = buildVoices();
const nextButton = el('button', { class: 'onoff go', id: 'reseed', type: 'button', title: 'A new track now: same board, a new take cross-fades in.', text: 'NEXT' });
ui.faders.change.strip.querySelector('.strip__head').append(nextButton);
// The Theme selector shows the theme that plays. A choice there is a built-in day: it leaves a composed one.
buildStepped('theme', 'Theme', Object.entries(THEMES).map(([v, t]) => ({ v, t: t.label })), () => themeNow(), v => { theme = v; if (custom) setDay(null); });
buildVolume();
let leftAt = null; // ms when the login's time runs out, by this page's clock: from the relay's last `left` frame
const login = buildLogin();
drawLogin();
readRules();
let clockButton, demoButton, dayName, dayLever, stops; // the day row, built again when the day changes (setDay)
buildDay();
const editor = buildEditor({
  save: day => player.days({ save: day }),
  drop: id => player.days({ remove: id }),
  changed: list => { adopt(list); return saved; },
  close: () => { delete $('console').dataset.view; $('days').querySelector('button:last-of-type')?.focus(); }, // back on Edit days
});
drawDays();
readDays();
$('play').addEventListener('click', play);
$('stop').addEventListener('click', () => {
  if (player.leave()) { playing = false; lamping = null; return lamp('stopped'); } // in line: the socket closes, nothing reconnects
  if (player.isOpen()) { player.send({ s: wire(), control: 'stop' }); playing = false; lamping = null; }
});
// A listener's verdict with the desk as it was: labelled ground truth for the judges. The lamp line goes with the next chunk.
$('bad').addEventListener('click', () => { if (!player.isOpen()) return; player.send({ s: wire(), mark: 'bad' }); lamp('noted: sounds bad'); });
// Same board, the next track of the crate, a new take, on a second deck cross-faded in. A word without a crate plays
// its one sound again. A fresh Lyria session rolls its own seed, so only a pinned `p=seed` needs a new one
//.
function reseed() {
  if (!playing || !player.isOpen()) return;
  track++;
  send('play', player.cross, p.seed !== undefined ? (Math.random() * 2 ** 31) | 0 : undefined);
  changedAt = Date.now();
}
nextButton.addEventListener('click', () => reseed());
// Seconds between new tracks: the pin, else the strip's notch; 0 by hand only, null off.
const changeEvery = () => p.reseed > 0 ? p.reseed : CHANGE[changeNotch(board.change)].every;
// Twice a second: a new track when the time is up.
function changeTick() {
  const every = changeEvery();
  if (playing && every && Date.now() - changedAt >= every * 1000) reseed();
  drawChange();
}
if (loginError !== null) lamp(loginError === 'denied' ? 'login cancelled' : 'login failed');
// Once a minute the day follows its clock: a notch now and then on the wall clock, an hour a tick in the demo, so Lyria plays a full minute between steers.
// A DEMO press restarts the minute, so its first move is a full hour, a full minute later.
function arm() {
  clearInterval(tickTimer);
  tickAt = Date.now() + CLOCK_MS;
  tickTimer = setInterval(() => {
    tickAt = Date.now() + CLOCK_MS;
    const next = followed();
    if (next === null || next === position) return;
    const was = heardKey();
    position = next;
    render();
    if (!custom || was !== heardKey()) commit(); // inside a piece of a composed day nothing moves: no board
  }, CLOCK_MS);
}
arm();
const mmss = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
setInterval(() => {
  const s = player.status();
  $('stats').textContent = playing ? `played ${mmss(s.played)} · gaps ${s.gaps} · buffer ${s.buffered.toFixed(1)} s` : '';
  dayName.textContent = demo ? `change in ${Math.ceil((tickAt - Date.now()) / 1000)} s` : 'Day';
  changeTick();
  drawLogin();
}, 500);
// Audio health to the session log: player.send, not send(), which would redraw the monitor.
setInterval(() => { if (playing && player.isOpen()) player.send({ s: wire(), stats: player.status() }); }, STATS_MS);
$('lamp').style.setProperty('--fade', `${player.FADE}s`);
render();
commit();

// What a strip says, on its readout and to a screen reader: the value, the end in effect and what the move
// sends, in the listener's words. What a feeling says comes from the screen: `low` or `high` (its end's words
// are sent), `day` (the day has it), `rest` (toward the end the theme's tracks sit at), `held` (two feelings want
// one clause and the bigger move holds it). Before the first screen it says its value alone.
function dbAt(v) { return Math.round(travel(v, MASTERING.travel.bass)); }
function signed(n) { return (n > 0 ? '+' : '') + n; }
function faderText(f) {
  const { id, label } = f, [lo, hi] = POLES[id];
  if (id === 'change') return `${label}: ${changeText(CHANGE[changeNotch(board.change)])}`;
  if (id === 'tempo') {
    if (!screen) return `${label}: in 5 bpm steps`;
    const b = screen.bpm, c = screen.ticks[3]; // the middle tick: the day's own bpm, no offset
    return `${label} ${b} bpm${b === c ? '' : `, ${b < c ? lo[0] : hi[0]}`}: in 5 bpm steps, the day plays ${screen.style} at ${c}`;
  }
  if (id === 'bass') { const g = dbAt(board.bass); return `${label} ${signed(g)} dB${g ? `, ${g < 0 ? lo[0] : hi[0]}: ${g < 0 ? 'less' : 'more'} low end under 100 Hz` : ': as the model plays it'}`; }
  const head = `${label} ${heard()[id]}`, said = screen?.feelings[id];
  if (said === 'rest') return `${head}: ${POLES[id][restOf(id) === 'low' ? 0 : 1][0]}, where ${spec().label}'s tracks sit`;
  if (said === 'day') return `${head}: as the day has it`;
  if (said === 'held') return `${head}: a bigger move holds the ${FADERS[id].slot}`;
  if (said === 'low' || said === 'high') { const [word, does] = said === 'low' ? lo : hi; return `${head}, ${word}: ${does}`; }
  return head;
}

// Voices is a switch: `voice` stays a number, on above 50, and the switch sets its offset to 0 or 100. A tweak
// may turn it on: the switch then shows on in dim and says which (the screen's `voice`). with the day's voice at 0 (Focus, Deep
// pulled down) even 100 does not reach above 50; the switch then stays off, as it is heard.
function buildVoices() {
  const lcd = el('span', { class: 'lcd' });
  const button = el('button', { class: 'rocker', id: 'voices', type: 'button', role: 'switch', 'aria-labelledby': 'lbl-voice', 'aria-describedby': 'voices-why' },
    el('span', { text: 'ON' }), el('span', { text: 'OFF' }));
  const why = el('p', { class: 'voices__why', id: 'voices-why' });
  button.addEventListener('click', () => { board.voice = heard().voice > 50 ? 0 : 100; interacted(); render(); commit(); });
  document.querySelector('.strips[data-group="character"] .strips__inner').append(el('div', { class: 'voices' },
    el('div', { class: 'scribble' }, lcd, el('span', { class: 'scribble__name', id: 'lbl-voice', text: FADERS.voice.label })), button, why));
  return { lcd, button, why };
}

function drawVoices(h) {
  const on = h.voice > 50, dim = on && board.voice <= 50;
  const by = (screen?.voice ?? []).map(label => `the ${label} tweak`);
  voices.lcd.textContent = on ? 'ON' : 'OFF';
  voices.button.setAttribute('aria-checked', String(on));
  voices.button.classList.toggle('is-dim', dim);
  voices.why.textContent = !on ? 'instrumental' : dim ? `on: ${by.join(' and ') || 'the day'}` : 'wordless voices';
}

function changeText(n) {
  return n.every === null ? 'off, no new track' : n.every ? `a new track every ${n.every / 60} minute${n.every > 60 ? 's' : ''}` : 'a new track when you press NEXT';
}

// The Change strip: the notch on its LCD, or, while the timer runs, the time to the next track, which the meter drains.
function drawChange() {
  const { value, meter } = ui.faders.change, every = changeEvery();
  const left = playing && every ? Math.max(0, every - (Date.now() - changedAt) / 1000) : null;
  value.textContent = left === null ? CHANGE[changeNotch(board.change)].label : mmss(left);
  [...meter.children].forEach((seg, i) => { seg.classList.toggle('on', left !== null && i < Math.ceil(left / every * meter.children.length)); seg.classList.remove('ask'); });
  nextButton.disabled = every === null;
}

// The master lever is the volume: the listener's, never shared.
function buildVolume() {
  const ctl = { value: 80, bypass: false };
  const k = { id: 'volume', label: 'Volume', min: 0, max: 100, step: 1, detents: [25, 50, 75] };
  const wrap = el('div', { class: 'lever lever--vertical' });
  ui.knobs.volume = buildLever(k, ctl, wrap, null, () => `volume ${ctl.value} percent`, () => String(ctl.value), true);
  $('master').append(wrap);
}

// The day lever: a drag stops the clock, CLOCK brings it back, DEMO runs the day fast on from where the lever stands.
// Both buttons sit in the lever head but neither is the lever's engage button, which desk.js would relabel ON/OFF
// every frame. Either one pressed again stops the day where it is. In the demo the lever's name counts down to the
// next move.
// Under a composed day the lever spans its 24 hours, with a detent on each border, and the names under it are
// the pieces: each as wide as its time, in its theme's colour; a press goes to its start.
function buildDay() {
  dayLever?.remove();
  delete ui.knobs.day;
  const ctl = bound(() => position, v => { position = v; following = false; demo = null; });
  const wrap = dayLever = el('div', { class: 'lever' });
  const go = to => { position = to; following = false; demo = null; interacted(); render(); commit(); };
  const clock = el('button', { class: 'onoff clock', type: 'button', 'aria-label': 'Follow the clock', text: 'CLOCK' });
  clock.addEventListener('click', () => { following = !following; demo = null; if (following) position = followed(); interacted(); render(); commit(); });
  const demoBtn = el('button', { class: 'onoff clock', type: 'button', 'aria-label': 'Run the day fast: an hour every 60 seconds', title: 'Run the day fast from now; an hour becomes 60 seconds.', text: 'DEMO' });
  demoBtn.addEventListener('click', () => {
    demo = demo ? null : { since: Date.now(), from: new Date().setHours(0, 0, 0, 0) + hourOf(position) * 3600_000 };
    following = false;
    if (demo) arm();
    interacted(); render(); commit();
  });
  const near = () => custom ? wordOf(piece()) : spec().stops[nearestStop(spec(), position)].label;
  const marks = custom ? starts(custom.segments).map(m => m / WHOLE * 100) : spec().stops.map((_, i) => stopPosition(spec(), i));
  ui.knobs.day = buildLever({ id: 'day', label: 'Day', min: 0, max: 100, step: 1, detents: marks }, ctl, wrap, null,
    () => `Day: ${near()}, ${clockText(hourOf(position))}${following ? ', following the clock' : demo ? ', demo' : ''}`,
    () => `${near()} ${Math.round(position)}`);
  wrap.querySelector('.lever__head').prepend(clock, demoBtn);
  $('day').prepend(wrap);
  stops = custom ? custom.segments.map((c, i) => {
    const from = starts(custom.segments)[i];
    const b = el('button', { class: 'stop stop--piece', type: 'button', text: wordOf(c), title: `${wordOf(c)}, from ${timeText(from)}` });
    for (const [k, v] of [['--v', marks[i]], ['--w', c.len / WHOLE * 100], ['--c', PALETTES[c.theme].accent]]) b.style.setProperty(k, v);
    b.addEventListener('click', () => go(positionOf(from)));
    return b;
  }) : spec().stops.map((s, i) => {
    const b = el('button', { class: 'stop', type: 'button', text: s.label, ...(s.hint && { title: s.hint }) });
    b.style.setProperty('--v', marks[i]);
    b.addEventListener('click', () => go(Math.round(marks[i])));
    return b;
  });
  $('stops').replaceChildren(...stops);
  [clockButton, demoButton, dayName] = [clock, demoBtn, wrap.querySelector('.lever__name')];
}

// The day that plays: a saved one, or the built-in day (null). It starts on the clock; `keep` leaves the lever where it
// is (a reload on its link, a save of the day that plays).
function setDay(day, keep = false) {
  custom = day;
  if (!keep) { following = true; demo = null; }
  if (following) position = followed();
  writeHash('day', day ? day.id : null);
  buildDay();
  drawDays();
}
function playDay(day) { setDay(day); interacted(); render(); commit(); }

// The relay's list of the listener's days: each one read as untrusted (day.js clean), and the day that plays follows
// its saved self, or is the built-in day again when it is gone.
function adopt(list) {
  saved = (Array.isArray(list) ? list : []).map(clean).filter(Boolean);
  if (custom) {
    const now = saved.find(d => d.id === custom.id);
    setDay(now ?? null, Boolean(now));
    render(); commit();
  }
  drawDays();
}

// The saved days under the clock: the built-in day, each saved day, and the way into the editor. A listener the
// relay keeps no days for (no login, off localhost) reads how to get there.
function drawDays() {
  const pick = (text, fn, on) => { const b = el('button', { class: 'pick', type: 'button', text, ...(on !== undefined && { 'aria-pressed': String(on) }) }); b.addEventListener('click', fn); return b; };
  $('days').replaceChildren(el('span', { class: 'label', text: 'Day' }), pick('Built-in', () => playDay(null), !custom),
    ...saved.map(d => pick(d.name, () => playDay(d), custom?.id === d.id)),
    player.keepsDays() ? pick('Edit days', openEditor) : el('span', { class: 'days__how', text: 'Log in to make your own day.' }));
}

// At load, and when the editor opens: the listener's days, and with a day to show the relay's names for the crates.
// A `day=` in the hash that names one of them plays, with the lever where the link has it.
async function readDays() {
  if (!player.keepsDays()) return;
  try { adopt((await player.days()).days); } catch { return false; } // no relay, or a login it does not know: the list stays
  if (saved.length) readWords();
  const wanted = hash().get('day'), found = !custom && saved.find(d => d.id === wanted);
  if (found) { setDay(found, true); render(); commit(); }
  return true;
}
let wording = null;
function readWords() {
  return wording ??= fetch(`${player.RELAY.replace(/^ws/, 'http')}/crates`, { credentials: 'omit' })
    .then(res => res.ok ? res.json() : Promise.reject(new Error('no crates')))
    .then(({ crates }) => {
      words = Object.fromEntries(crates.filter(c => typeof c?.word === 'string' && clean({ id: '', name: '', segments: [{ ...c, len: WHOLE }] })).map(c => [key(c), c.word]));
      if (custom) { buildDay(); render(); }
    })
    .catch(() => { wording = null; }); // the pieces keep their theme and stop for a name; the next ask tries again
}
async function openEditor() {
  const [listed] = await Promise.all([readDays(), readWords()]);
  if (listed === false) return lamp(localStorage.relayLogin ? 'no relay for your days, try again' : 'log in to make your own day');
  editor.open(saved, words, custom?.id);
  $('console').dataset.view = 'edit';
}

// The login control, in the brand row: "Log in with GitHub" and "Log in with Google", or the name, the time left while
// a socket is open, "Log out" and "Delete account". Built once and redrawn as text, so a keyboard keeps its place on
// the button.
function buildLogin() {
  const name = el('span', { class: 'login__name' }), left = el('span', { class: 'login__left' });
  const button = el('button', { class: 'switch', type: 'button' });
  const remove = el('button', { class: 'switch', type: 'button', text: 'Delete account' });
  const google = el('button', { class: 'switch', type: 'button', text: 'Log in with Google' });
  button.addEventListener('click', () => localStorage.relayLogin ? logOut() : logIn('github'));
  remove.addEventListener('click', () => deleteAccount());
  google.addEventListener('click', () => logIn('google'));
  $('login').append(name, left, button, remove, google);
  return { name, left, button, remove, google };
}

function drawLogin() {
  const on = Boolean(localStorage.relayLogin);
  login.name.textContent = on ? localStorage.relayName ?? '' : '';
  login.left.textContent = leftAt !== null && player.isOpen() ? `${Math.max(0, Math.ceil((leftAt - Date.now()) / 60_000))} min left` : '';
  login.button.textContent = on ? 'Log out' : 'Log in with GitHub';
  login.remove.hidden = !on;
  login.google.hidden = on;
}

// To the relay's login with `provider`, github or google (its socket address with http for ws). It sends the browser
// back to this address, the fragment and the mark included, with the login or `login_error` added.
function logIn(provider) {
  const mark = hex32();
  sessionStorage.loginMark = mark; // this tab's: another tab's login keeps its own
  const h = hash();
  h.set('mark', mark);
  const back = `${location.href.split('#')[0]}#${h.toString().replace(/%2B/g, '+')}`;
  location.href = `${player.RELAY.replace(/^ws/, 'http')}/login/${provider}?back=${encodeURIComponent(back)}`;
}

// The decks that play on the login stop with it (player.js); a deck on the anonymous id plays on.
function logOut() {
  player.logout();
  leftAt = null;
  if (!player.isOpen()) playing = false;
  drawLogin();
  adopt([]); // the days were the login's
  lamp('logged out');
}

// Delete account: one confirm, then what plays on the login stops, as at Log out, and the relay deletes the
// account. The page forgets the login only when the relay says it is deleted or gone (player.js). `confirmed`: asked
// before, for a deletion that was cut short (refused below).
async function deleteAccount(confirmed = false) {
  if (player.isDeleting() || !confirmed && !confirm('Delete your account and its session log? This cannot be undone.')) return;
  const done = player.deleteAccount();
  if (!done) return drawLogin(); // the login went meanwhile (another tab logged out)
  leftAt = null;
  if (!player.isOpen()) playing = false;
  lamp('deleting the account');
  const said = await done;
  drawLogin();
  if (!localStorage.relayLogin) adopt([]);
  lamp(said === 'deleted' ? 'account deleted' : said === 'gone' ? 'logged out, log in again' : 'not deleted, try again');
}

// The relay's listening times, in one line of the output panel before Play: "Listening time is limited." until the
// relay answers, and when it does not. The request carries nothing of the listener. A line ends with the wait.
async function readRules() {
  const line = $('rules'), text = t => { line.textContent = t ? `${t} When every stream is taken, you wait in line.` : ''; line.hidden = !line.textContent; };
  const fits = r => r === null || (Number.isFinite(r?.seconds) && Number.isFinite(r?.back));
  text('Listening time is limited.');
  try {
    const res = await fetch(`${player.RELAY.replace(/^ws/, 'http')}/rules`, { credentials: 'omit' });
    const { anon, login } = res.ok ? await res.json() : {};
    if (!fits(anon) || !fits(login)) return;
    const min = s => Math.floor(s / 60);
    text([anon && `Without a login you get ${min(anon.seconds)} minutes, then a break of ${min(anon.back)}.`,
      login && `With a login you get ${min(login.seconds)} minutes.`].filter(Boolean).join(' '));
  } catch { /* no relay: the line stays */ }
}

// The moment the relay gives the time back (UTC ISO 8601), as local hours and minutes.
function timeUp(back) {
  const t = new Date(back);
  return Number.isNaN(t.getTime()) ? 'time is up' : `time is up, back at ${clockText(t.getHours() + t.getMinutes() / 60)}`;
}

// The five tweaks of the stop nearest the day lever. Each keeps its own value.
function showTweaks(i) {
  for (const id of tweakIds(spec())) delete ui.knobs[id];
  $('tweaks').replaceChildren();
  $('tweaks-label').textContent = `Tweak ${spec().stops[i].label}`;
  for (const [id, tw] of stopTweaks(spec(), i)) {
    tweaks[id] ??= 50; // a theme with its own tweaks (Dubstep) chosen after the load: its ids are not in the state yet, and the lever's draw threw on undefined
    const wrap = el('div', { class: 'lever', title: tw.hint });
    ui.knobs[id] = buildLever({ id, label: tw.label, min: 0, max: 100, step: 1, detents: [50] }, bound(() => tweaks[id], v => { tweaks[id] = v; }), wrap, null,
      () => `${tw.label} ${tweaks[id]}: ${tw.hint}`, () => String(tweaks[id]));
    $('tweaks').append(wrap);
  }
  shown = `${spec().id}:${i}`;
}

// ------------------------------------------------------------------------------------------ transport

// The relay socket, opened on the first click: true once open, false after the lamp has said why not.
async function connected() {
  if (player.isDeleting()) { lamp('deleting the account'); return false; } // no new socket on a login the relay deletes
  if (player.waits()) { lamp(player.place() === null ? 'reconnecting' : inLine(player.place())); return false; } // in line: no second socket; null while it redials
  if (player.isConnecting()) { lamp('still connecting, hold on'); return false; } // a second click while the relay cold-starts
  if (player.isOpen()) return true;
  lamp('connecting to relay');
  try { await player.connect(player.RELAY, onFrame); return true; }
  catch (e) {
    if (e.code === 'stopped') return false; // Stop while in line: the Stop handler said so
    if (e.code === 4401) refused(e.via);
    else lamp(e.code === 4403 ? timeUp(e.reason) : e.code === 4429 ? 'relay busy, try later' : `no relay at ${player.RELAY}`);
    return false;
  }
}

// A 4401: player.js forgot what the relay refused. A login: the control asks for a new one. Else (the anonymous id,
// or `via` null: the deck's login is gone, say from another tab) the page asks for a login. A login whose deletion
// was cut short is kept (player.js): the delete goes again, as the listener confirmed it.
function refused(via) {
  if (via === 'login' && player.deleteLeft()) return deleteAccount(true);
  drawLogin();
  lamp(via === 'login' ? 'logged out, log in again' : 'log in to play');
}

async function play() {
  if (!await connected()) return;
  player.volume(ui.knobs.volume.ctl.value / 100);
  playing = true;
  send('play');
  changedAt = Date.now();
}

// The board: the share string, where the day stands, the crate's track and the link's pins, `seed` a fresh one
// for NEXT under a pinned seed. No prompts and no config leave the page. `control` play starts a deck.
function send(control = null, via = player.send, seed = undefined) {
  const s = wire(), pins = formatP({ ...p, ...(seed !== undefined && { seed }) });
  const frame = { s, board: { s, position: at(), track, ...(pins && { p: pins }) }, ...(control && { control }) };
  lastSent = keyOf(frame.board);
  releaseKey = null;
  filtered = null;
  if (playing) { lamping = 'screen'; lamp('steering'); }
  via(frame);
  if (control === 'play') ear = null; // a new deck: its ear starts over
  monitor([]);
}

// The model monitor, on the left panel: a warning, and what the relay's ear heard last. No prompt and no config.
function monitor(extra = notes) {
  notes = extra;
  const lines = [...extra,
    ...(ear ? [`heard ${ear.tempo_found} bpm · ${ear.centroid_khz} kHz${ear.band ? ` (records ${ear.band[0]} to ${ear.band[1]})` : ' (no records to compare)'} · width ${ear.width}`, ...ear.defects.map(d => `defect: ${d}`)] : [])];
  $('monitor').replaceChildren(...lines.map(text => el('li', { text })));
}

function onFrame(m) {
  if (m.screen) return onScreen(m.screen);
  if ('left' in m) { leftAt = Date.now() + m.left * 1000; return drawLogin(); } // the listener's time left, in seconds
  if (m.status) {
    // Follow the relay both ways: Lyria's connect can report "stopped" before a play lands.
    if (m.status === 'playing') playing = true;
    if (['stopped', 'closed', 'unauthorized', 'busy', 'timeup'].includes(m.status)) playing = false;
    $('lamp').classList.toggle('crossfading', m.status === 'crossfading');
    if (m.status === 'unauthorized') return refused(m.via);
    if (m.status === 'wait') { drawLogin(); return lamp(inLine(m.place)); }
    if (m.status === 'busy') return lamp('relay busy, try later');
    if (m.status === 'timeup') return lamp(timeUp(m.back));
    if (m.status === 'crossfading') return lamp(`crossfading${screen ? ` to ${screen.bpm} bpm` : ''}`);
    return lamp(m.status === 'playing' && lamping ? 'steering' : m.status + (m.reason ? ` (${m.reason})` : ''));
  }
  if (m.filtered) { filtered = m.filtered === true ? '' : `: ${m.filtered}`; return lamp(`filtered${filtered}${m.reason ? ` (${m.reason})` : ''}`); } // a production relay sends no text
  if (m.warning) { lamp(m.warning); return monitor([`warning: ${m.warning}`]); } // the lamp is overwritten by the next chunk
  if (m.heard) { ear = m.heard; return monitor(); } // the relay's ear: shown, nothing more
  if (!m.chunk || lamping !== 'chunk') return;
  lamping = null;
  lamp(filtered === null ? 'playing' : `playing, filtered${filtered}`);
}

// A screen answers a board: draw it. One with `cross` that answers a release or a clock step on a playing page
// starts a second deck with that board and play; one that answers a drag never does (the release after it will).
function onScreen(sc) {
  const key = keyOf(sc.board);
  screen = sc;
  screenTheme = decodeState(sc.board.s).theme;
  screenAt = JSON.stringify([sc.board.s, sc.board.position]);
  if (key === lastSent && lamping === 'screen') lamping = 'chunk';
  render();
  if (sc.cross && key === releaseKey && playing && player.isOpen()) send('play', player.cross);
}

// The relay put the socket in line: 1 is the next to be taken.
const inLine = place => `every stream is taken, place ${place} in line`;

function lamp(text) {
  $('lamp').textContent = text;
  say(text);
}

// ------------------------------------------------------------------------------------------- steering

// Every frame, after desk.js has drawn the controls: the tweaks of the nearest stop, the strip LCDs and meters,
// the day readouts, the genre word, then, while the socket is open, a debounced live steer.
function renderPage() {
  const i = nearestStop(spec(), at()), d = day(), h = heard();
  if (`${spec().id}:${i}` !== shown) { showTweaks(i); return render(); } // new levers: draw them too
  const key = JSON.stringify(d);
  if (key !== lastDay && lastDay) { document.documentElement.classList.add('settling'); clearTimeout(glideTimer); glideTimer = setTimeout(() => document.documentElement.classList.remove('settling'), 200); }
  lastDay = key;
  for (const id of FEELINGS) { // the LCD shows what the model hears, a struck offset when the fader is off the day
    const off = mine(id) - 50, { strip, value } = ui.faders[id];
    value.replaceChildren(...(off ? [el('s', { text: signed(off) })] : []), String(h[id]));
    if (restOf(id)) strip.dataset.rest = restOf(id); else delete strip.dataset.rest; // style.css .capzone, the struck end
    strip.style.setProperty('--floor', d[id]);
  }
  ui.faders.tempo.value.replaceChildren(screen ? String(screen.bpm) : '', el('small', { text: 'BPM' }));
  ui.faders.tempo.strip.querySelectorAll('.tick').forEach((t, i) => { t.textContent = screen?.ticks[i] ?? ''; });
  ui.faders.bass.value.replaceChildren(signed(dbAt(board.bass)), el('small', { text: 'dB' }));
  lightMeters({ faders: h }, d); // bright: what the model hears, up to the cap; dim: where the day alone would put it
  drawChange();
  drawVoices(h);
  // The chain's two live controls: Bass, and the width half of Space as heard. A `p=bass` or `p=space` pin wins.
  if (p.bass === undefined) player.bass(board.bass);
  if (p.space === undefined) player.space(h.space);
  clockButton.setAttribute('aria-pressed', String(following));
  demoButton.setAttribute('aria-pressed', String(demo !== null));
  const cur = custom ? segmentAt(custom.segments, position) : i;
  stops.forEach((b, j) => b.setAttribute('aria-current', String(j === cur)));
  $('clock-time').textContent = clockText(hourOf(position));
  $('clock-stop').textContent = custom ? wordOf(piece()) : spec().stops[i].label;
  $('style').textContent = screen?.style ?? '';
  $('meta').textContent = custom ? `${custom.name} · ${spec().label} · ${spec().stops[i].label}` : `${spec().label} · ${spec().stops[i].label} · ${position}`;
  player.volume(ui.knobs.volume.ctl.value / 100);
  if (!player.isOpen()) return;
  clearTimeout(steerTimer);
  steerTimer = setTimeout(steer, STEER_MS);
}

// The live steer: a board at most every STEER_MS while a drag goes on. A render that moves nothing on the board (the
// volume, a screen drawn) sends nothing; the relay skips a board that moves nothing the model hears.
function steer() {
  if (lastSent === heardKey()) return;
  send();
}

// On release, a clock step or a click: the share link, the skin, and while the socket is open one board, whose screen
// says whether it needs a second deck (onScreen).
function commit() {
  const stop = nearestStop(spec(), at()), skin = spec().skin;
  if (`${skin}:${stop}` !== skinned) {
    skinned = `${skin}:${stop}`;
    const apply = () => applyAssets(skin, PALETTES[skin], skin2(skin, stop));
    if (document.startViewTransition && !reducedMotion.matches) document.startViewTransition(apply); else apply();
  }
  writeHash('s', share());
  if (Object.keys(p).length) writeHash('p', formatP(p));
  if (!player.isOpen()) return;
  clearTimeout(steerTimer);
  send();
  releaseKey = lastSent;
}
