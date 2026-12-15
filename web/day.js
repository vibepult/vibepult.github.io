// A day a listener composes: pieces on a 24-hour bar. A piece is a crate of the built-in days, a theme and a
// stop (board.js), and its minutes; it plays as that theme with the day on that stop (v2.js). No DOM, no genre word:
// the relay names the crates (GET /crates). The bar starts at 04:00, where the built-in day turns over (board.js
// clockPosition). day.test.js holds every edit to a full bar on the grid.
import { THEMES, DAY } from './board.js';

export const STEP = 15, WHOLE = 1440, FROM = 240; // minutes: the grid, the bar, and the time of day the bar starts at
const STOPS = DAY.map(s => s.id);
export const stopIndex = stop => STOPS.indexOf(stop);
export const key = ({ theme, stop }) => `${theme}.${stop}`;

// A day from the relay, or from anywhere else: untrusted. The day with nothing but its own fields, or null when a
// piece names no crate of this page, a length is off the grid, or the pieces do not fill the bar.
export function clean(day) {
  const segs = day?.segments;
  if (typeof day?.id !== 'string' || typeof day.name !== 'string' || !Array.isArray(segs)) return null;
  const ok = s => typeof s?.theme === 'string' && Object.hasOwn(THEMES, s.theme) && STOPS.includes(s.stop)
    && Number.isInteger(s.len) && s.len >= STEP && s.len % STEP === 0;
  if (!segs.every(ok) || segs.reduce((n, s) => n + s.len, 0) !== WHOLE) return null;
  return { id: day.id, name: day.name, segments: segs.map(({ theme, stop, len }) => ({ theme, stop, len })) };
}

// Where each piece starts, in minutes from the bar's start.
export const starts = segs => segs.map((_, i) => segs.slice(0, i).reduce((n, s) => n + s.len, 0));
// The piece a bar position (0 to 100) falls in. A border belongs to the piece that starts on it.
export const segmentAt = (segs, position) => {
  const m = Math.round(Math.max(0, Math.min(100, position)) / 100 * WHOLE * 1000) / 1000; // clockAt's position back to its minute, exactly
  return Math.max(0, starts(segs).findLastIndex(a => a <= m));
};
// The first whole bar position inside the piece that starts at `minutes`: the lever and the share link hold whole ones.
export const positionOf = minutes => Math.ceil(minutes / WHOLE * 100);
// The bar position of a moment, not rounded: a border is met to the minute. And the hour of a position, 4 to 28.
export const clockAt = date => (date.getHours() * 60 + date.getMinutes() - FROM + WHOLE) % WHOLE / WHOLE * 100;
export const hourAt = position => (FROM + Math.max(0, Math.min(100, position)) / 100 * WHOLE) / 60;
// A time on the bar as the clock says it: minutes from the bar's start -> "13:30".
export const timeText = minutes => { const m = (FROM + minutes) % WHOLE; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

// The edits. Each gives a new list that fills the bar on the grid.
// A crate lands at the piece `i`, before it or (`after`) behind it, and takes half of that piece's time. null when
// that piece is one step long: no room. The first piece of a day takes the whole bar.
export function insert(segs, crate, i = segs.length - 1, after = true) {
  if (!segs.length) return [{ theme: crate.theme, stop: crate.stop, len: WHOLE }];
  const take = Math.floor(segs[i].len / 2 / STEP) * STEP;
  if (!take) return null;
  const out = segs.map((s, j) => j === i ? { ...s, len: s.len - take } : s);
  out.splice(after ? i + 1 : i, 0, { theme: crate.theme, stop: crate.stop, len: take });
  return out;
}
// The piece `from` moves to stand before the piece that is now at `to` (segs.length: to the end). Lengths stay.
export function move(segs, from, to) {
  const out = segs.slice(), [s] = out.splice(from, 1);
  out.splice(to > from ? to - 1 : to, 0, s);
  return out;
}
// The border before the piece `i` (1 or later) moves to `at` minutes from the bar's start, on the grid; each of its
// two pieces keeps one step at least.
export function resize(segs, i, at) {
  const a = starts(segs), to = Math.max(a[i - 1] + STEP, Math.min(a[i] + segs[i].len - STEP, Math.round(at / STEP) * STEP)), d = to - a[i];
  return segs.map((s, j) => j === i - 1 ? { ...s, len: s.len + d } : j === i ? { ...s, len: s.len - d } : s);
}
// The piece `i` goes. Its time goes to the piece before it, or to the next one when it was the first.
export function remove(segs, i) {
  const out = segs.filter((_, j) => j !== i), heir = Math.max(0, i - 1);
  if (out.length) out[heir] = { ...out[heir], len: out[heir].len + segs[i].len };
  return out;
}
