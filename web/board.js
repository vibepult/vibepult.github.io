// The v2 page's own copy of what it shows: the labels, the share string and the `p=` pins. No prompt, push,
// clause or bpm table: the engine (compose.js, steer.js) stays on the relay's side, and what depends on the day comes
// down in the relay's `screen` frame (v2.js). board.test.js holds every table and the share code equal to the engine's.

// The controls (compose.js FADERS): the strip's name, its kind, and for a feeling the clause it owns.
export const FADERS = {
  energy: { label: 'Energy', kind: 'feeling', slot: 'beat' },
  mood: { label: 'Mood', kind: 'feeling', slot: 'keys' },
  presence: { label: 'Presence', kind: 'feeling', slot: 'keys' },
  warmth: { label: 'Warmth', kind: 'feeling', slot: 'beat' },
  space: { label: 'Space', kind: 'feeling', slot: 'keys' },
  tempo: { label: 'Tempo', kind: 'exact' },
  bass: { label: 'Bass', kind: 'exact' },
  change: { label: 'Change', kind: 'exact' },
  voice: { label: 'Voices', kind: 'switch' },
};
export const IDS = Object.keys(FADERS);
// Change: the strip's seven notches; `at` is what the share string stores, `every` seconds, 0 by hand, null off.
export const CHANGE = [{ at: 0, label: 'OFF', every: null }, { at: 50, label: 'CLICK', every: 0 },
  ...[5, 4, 3, 2, 1].map((m, i) => ({ at: 60 + 10 * i, label: `${m}m`, every: 60 * m }))];
export const changeNotch = v => CHANGE.reduce((best, n, i) => Math.abs(n.at - v) < Math.abs(CHANGE[best].at - v) ? i : best, 0);

// The built-in day's stops with their hours and their five tweaks, and the themes: a name, the end its tracks sit
// at (`rest`, the strip caps there), and Dubstep's own tweaks.
export const DAY = [
  { id: 'morning', label: 'Lofi morning', at: 7, tweaks: {
    coffee: { label: 'Second coffee', hint: 'waking up for real' },
    rain: { label: 'Grey sky', hint: 'rain on the window' },
    sunny: { label: 'Sunny', hint: 'blue sky, coffee on the terrace' },
    jazzy: { label: 'Jazzy', hint: 'warm keys and swing' },
    quiet: { label: 'Quiet', hint: 'the house still sleeps' },
  } },
  { id: 'focus', label: 'Focus work', at: 9, tweaks: {
    deep: { label: 'Deep work', hint: 'headphones on, door closed' },
    warm: { label: 'Warm', hint: 'less sterile' },
    pulse: { label: 'Pulse', hint: 'a beat to type to' },
    space: { label: 'Space', hint: 'more air, fewer notes' },
    calls: { label: 'Between calls', hint: 'background, never in the way' },
  } },
  { id: 'lunch', label: 'Lunch', at: 12.5, tweaks: {
    taverna: { label: 'Lunch from the taverna', hint: 'sunny, relaxed Mediterranean acoustic grooves by the sea' },
    shopping: { label: 'Michal went shopping', hint: 'sleek, upbeat, brightly melodic strutting music' },
    siesta: { label: 'Siesta', hint: 'slow down after eating' },
    disco: { label: 'Disco', hint: 'lunch turns into a party' },
    terrace: { label: 'Terrace', hint: 'blue sky, sea breeze' },
  } },
  { id: 'flow', label: 'More focus', at: 14, tweaks: {
    hypnotic: { label: 'Hypnotic', hint: 'loops that carry you' },
    drive: { label: 'Drive', hint: 'push through the slump' },
    drift: { label: 'Drift', hint: 'soft focus' },
    night: { label: 'Night mode', hint: 'darker, tighter' },
    words: { label: 'Voices', hint: 'more for some, a distraction for others' },
  } },
  { id: 'surf', label: 'Surf hype', at: 16.5, tweaks: {
    swell: { label: 'Swell is up', hint: 'boards on the car' },
    sunny: { label: 'Sunny', hint: 'blue sky, offshore wind' },
    tribal: { label: 'Tribal', hint: 'drums, drums, drums' },
    breaks: { label: 'Breaks', hint: 'broken beats' },
    anthem: { label: 'Anthem', hint: 'hands up' },
  } },
  { id: 'sunset', label: 'Sunset', at: 19, tweaks: {
    salt: { label: 'Salt and tired', hint: 'warm, slow, done' },
    golden: { label: 'Golden hour', hint: 'the last light' },
    deeper: { label: 'Deeper', hint: 'the sun is gone' },
    dusty: { label: 'Old records', hint: 'crackle and warmth' },
    hum: { label: 'Someone humming', hint: 'voices in the mix' },
  } },
  { id: 'dinner', label: 'Dinner', at: 20.5, tweaks: {
    bbq: { label: 'BBQ starting', hint: 'warm, sunny, organic grooves for a relaxed evening barbecue' },
    grilling: { label: 'Fish are grilling', hint: 'laid-back beachside cookout, acoustic percussion, lo-fi texture' },
    bottle: { label: 'Second bottle', hint: 'the table gets louder' },
    candle: { label: 'Candlelight', hint: 'a quiet table' },
    disco: { label: 'Disco', hint: 'someone pushes the table aside' },
  } },
  { id: 'party', label: 'Party', at: 22.5, tweaks: {
    peak: { label: 'Peak time', hint: 'hands in the air' },
    acid: { label: 'Acid', hint: 'squelch' },
    tribal: { label: 'Tribal', hint: 'drums and sweat' },
    warehouse: { label: 'Warehouse', hint: 'concrete and strobe' },
    afters: { label: 'Afters', hint: 'the sun is coming up' },
  } },
];

export const THEMES = {
  techno: { label: 'Techno', rest: { warmth: 'low', space: 'low' } },
  house: { label: 'House', rest: { warmth: 'low', space: 'low' } },
  bass: { label: 'Breaks & bass', rest: { warmth: 'low', space: 'low' } },
  balearic: { label: 'Balearic & trance', rest: { space: 'low' } },
  afro: { label: 'Afro & organic', rest: { warmth: 'high', space: 'low' } },
  dubstep: { label: 'Dubstep', rest: { warmth: 'low', space: 'low' }, tweaks: {
    morning: {
      piano: { label: 'Piano', hint: 'the melody on the keys' },
      strings: { label: 'Strings', hint: 'cinematic, wide' },
      wobble: { label: 'Soft wobble', hint: 'the bass moves, gently' },
      sunrise: { label: 'Sunrise', hint: 'bright, hopeful' },
      quiet: { label: 'Quiet', hint: 'the house still sleeps' },
    },
    focus: {
      headphones: { label: 'Headphones', hint: 'melodic and calm, no drops' },
      rain: { label: 'Rain', hint: 'pads and vinyl crackle' },
      pulse: { label: 'Pulse', hint: 'a snare to type to' },
      sub: { label: 'Sub', hint: 'bass you feel, not hear' },
      calls: { label: 'Between calls', hint: 'background, never in the way' },
    },
    lunch: {
      funky: { label: 'Funky', hint: 'bass guitar and swing' },
      sunny: { label: 'Sunny', hint: 'bright and bouncy' },
      crunchy: { label: 'Crunchy', hint: 'bitcrushed and chopped' },
      siesta: { label: 'Siesta', hint: 'slow down after eating' },
      bounce: { label: 'Bounce', hint: 'lunch turns into a party' },
    },
    flow: {
      hypnotic: { label: 'Hypnotic', hint: 'one bass note, forever' },
      drive: { label: 'Drive', hint: 'push through the slump' },
      drift: { label: 'Drift', hint: 'soft focus' },
      dungeon: { label: 'Dungeon', hint: 'dark, dry, sub-heavy' },
      words: { label: 'Voices', hint: 'more for some, a distraction for others' },
    },
    surf: {
      drop: { label: 'The drop', hint: 'build and release' },
      anthem: { label: 'Anthem', hint: 'hands up, big lead' },
      sunny: { label: 'Sunny', hint: 'blue sky, offshore wind' },
      wobble: { label: 'Wobble', hint: 'the bass talks' },
      trap: { label: 'Trap', hint: 'hi-hat rolls and 808s' },
    },
    sunset: {
      bus: { label: 'Night bus', hint: 'rain, vinyl crackle, ghost vocals' },
      golden: { label: 'Golden hour', hint: 'the last light' },
      deeper: { label: 'Deeper', hint: 'the sun is gone' },
      shuffle: { label: 'Shuffle', hint: 'swung, skipping hats' },
      salt: { label: 'Salt and tired', hint: 'warm, slow, done' },
    },
    dinner: {
      twostep: { label: '2-step', hint: 'skippy, swung drums' },
      soulful: { label: 'Soulful', hint: 'chopped vocals and warm keys' },
      bottle: { label: 'Second bottle', hint: 'the table gets louder' },
      candle: { label: 'Candlelight', hint: 'a quiet table' },
      bassline: { label: 'Bassline', hint: 'the bass leads' },
    },
    party: {
      chill: { label: 'Chill', hint: 'the growl, a bit laid back' },
      pedal: { label: 'Pedal to the metal', hint: 'electro house meets dubstep, flat out' },
      peak: { label: 'Peak time', hint: 'hands in the air' },
      euphoric: { label: 'Euphoric', hint: 'big melodic drops' },
      afters: { label: 'Afters', hint: 'the sun is coming up' },
    },
  } },
};

const BUILTIN = Object.fromEntries(Object.keys(THEMES).map(id => [id, { id, label: THEMES[id].label, skin: id, stops: DAY.map(s => ({ ...s, tweaks: THEMES[id].tweaks?.[s.id] ?? s.tweaks })), theme: THEMES[id] }]));
export const builtin = theme => Object.hasOwn(BUILTIN, theme) ? BUILTIN[theme] : BUILTIN.techno;

const unit = position => Math.max(0, Math.min(100, position)) / 100;
export const stopPosition = (spec, i) => i * 100 / (spec.stops.length - 1);
export const nearestStop = (spec, position) => Math.round(unit(position) * (spec.stops.length - 1));
export const stopTweaks = (spec, i) => Object.entries(spec.stops[i].tweaks).map(([t, tw]) => [`${spec.stops[i].id}.${t}`, tw]);
export const tweakIds = spec => spec.stops.flatMap((s, i) => stopTweaks(spec, i).map(([id]) => id));
export const restBoard = () => Object.fromEntries(IDS.map(id => [id, 50]));
export const restTweaks = spec => Object.fromEntries(tweakIds(spec).map(id => [id, 50]));

// The clock: each stop at its hour, a straight line between them; after midnight the last stop until 4:00.
export function clockPosition(spec, date) {
  const stops = spec.stops;
  let h = date.getHours() + date.getMinutes() / 60;
  if (h < 4) h += 24;
  if (h <= stops[0].at) return 0;
  const i = stops.findLastIndex(s => s.at <= h);
  if (i === stops.length - 1) return 100;
  return Math.round(stopPosition(spec, i) + (h - stops[i].at) / (stops[i + 1].at - stops[i].at) * stopPosition(spec, 1));
}

// The share string, as compose.js encodeState writes it: a version bit, the tweak count in 6 bits, the theme in 3, a
// spare bit, follow-the-clock in 1 and else the day in 7, a mask bit per control and 7 bits per moved one, then the
// moved tweaks' count in 7 and per tweak 7 bits of index and 7 of value. Untrusted on the way in: junk is the opening page.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const THEME_IDS = Object.keys(THEMES);
export const openingState = () => ({ theme: 'techno', position: null, board: restBoard(), tweaks: restTweaks(builtin('techno')) });
export function encodeState({ theme, position, board, tweaks }) {
  const ids = tweakIds(builtin(theme));
  const bits = [], push = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  const at = (b, id) => Math.round(b[id] ?? 50);
  push(1, 1); push(ids.length, 6); push(Math.max(0, THEME_IDS.indexOf(theme)), 3); push(0, 1);
  push(position === null ? 1 : 0, 1); if (position !== null) push(position, 7);
  for (const id of IDS) push(at(board, id) !== 50 ? 1 : 0, 1);
  for (const id of IDS) if (at(board, id) !== 50) push(at(board, id), 7);
  const moved = ids.map((id, i) => [i, at(tweaks, id)]).filter(([, v]) => v !== 50);
  push(moved.length, 7);
  for (const [i, v] of moved) { push(i, 7); push(v, 7); }
  while (bits.length % 6) bits.push(0);
  let out = '';
  for (let j = 0; j < bits.length; j += 6) out += B64[bits.slice(j, j + 6).reduce((a, b) => 2 * a + b, 0)];
  return out;
}
export function decodeState(text) {
  const s = openingState(), bad = () => { throw new RangeError(); };
  if (typeof text !== 'string' || !text.length || [...text].some(c => !B64.includes(c))) return s;
  const bits = [];
  for (const c of text) for (let i = 5; i >= 0; i--) bits.push((B64.indexOf(c) >> i) & 1);
  let pos = 0;
  const read = n => { if (pos + n > bits.length) bad(); let v = 0; for (let i = 0; i < n; i++) v = 2 * v + bits[pos++]; return v; };
  const value = () => { const v = read(7); if (v > 100) bad(); return v; };
  try {
    if (!read(1)) bad(); // a link from before #112
    const count = read(6);
    s.theme = THEME_IDS[read(3)] ?? bad();
    const ids = tweakIds(builtin(s.theme));
    if (count !== ids.length) bad();
    s.tweaks = Object.fromEntries(ids.map(id => [id, 50]));
    read(1); // the spare bit
    if (!read(1)) s.position = value();
    const mask = IDS.map(() => read(1) === 1);
    IDS.forEach((id, i) => { if (mask[i]) s.board[id] = value(); });
    for (let n = read(7), last = -1; n > 0; n--) { const i = read(7); if (i <= last || i >= ids.length) bad(); s.tweaks[ids[i]] = value(); last = i; }
    if (bits.length - pos >= 6 || bits.slice(pos).some(b => b)) bad(); // exactly the padding, nothing else
    return s;
  } catch (e) { if (e instanceof RangeError) return openingState(); throw e; }
}

// `p=` pins for an A/B by ear (steer.js parseP): `mode:QUALITY,seed:7,bass:60`. The page reads bass, space and reseed
// itself and passes them all up in the board; the relay's engine reads the rest. v1's style and inst are not v2's.
const NUMBERS = ['guidance', 'seed', 'bpm', 'temperature', 'density', 'brightness', 'production', 'master', 'bass', 'space', 'track', 'reseed'];
export function parseP(text) {
  const p = {};
  for (const kv of (text || '').split(',')) {
    const [k, v] = kv.split(':');
    if (k === 'mode' && ['QUALITY', 'DIVERSITY', 'VOCALIZATION'].includes(v)) p.mode = v;
    else if (k === 'scale' && /^[A-G](_FLAT)?_MAJOR_[A-G](_FLAT)?_MINOR$/.test(v)) p.scale = v;
    else if (NUMBERS.includes(k) && Number.isFinite(+v) && v !== '') p[k] = +v;
  }
  return p;
}
export const formatP = p => Object.entries(p).map(([k, v]) => `${k}:${v}`).join(',');
