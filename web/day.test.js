// node --test web/day.test.js: a composed day's pieces (day.js): every edit leaves a full bar on the grid, the
// lookups meet the borders, and a day that is no day reads as none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEP, WHOLE, clean, starts, segmentAt, positionOf, clockAt, hourAt, timeText, insert, move, resize, remove, stopIndex, key } from './day.js';

const A = { theme: 'techno', stop: 'focus' }, B = { theme: 'house', stop: 'party' }, C = { theme: 'afro', stop: 'lunch' };
const full = segs => segs.every(s => s.len >= STEP && s.len % STEP === 0) && segs.reduce((n, s) => n + s.len, 0) === WHOLE;
const names = segs => segs.map(s => `${key(s)}:${s.len}`);
const day = (...pieces) => pieces.map(([c, len]) => ({ ...c, len }));

test('the first crate takes the whole bar, the next ones half of the piece they land on, before or behind it', () => {
  let segs = insert([], A);
  assert.deepEqual(names(segs), ['techno.focus:1440']);
  segs = insert(segs, B); // no place given: behind the last piece
  assert.deepEqual(names(segs), ['techno.focus:720', 'house.party:720']);
  segs = insert(segs, C, 0, false);
  assert.deepEqual(names(segs), ['afro.lunch:360', 'techno.focus:360', 'house.party:720']);
  segs = insert(segs, A, 2, true);
  assert.deepEqual(names(segs), ['afro.lunch:360', 'techno.focus:360', 'house.party:360', 'techno.focus:360']); // a crate may stand twice
  assert.ok(full(segs));
  assert.deepEqual(insert(day([A, 45], [B, 1395]), C, 0).map(s => s.len), [30, 15, 1395]); // half, down to the grid
  assert.equal(insert(day([A, 15], [B, 1425]), C, 0), null); // one step: no room
  assert.deepEqual(Object.keys(insert([], { ...A, word: 'minimal techno', len: 7 })[0]), ['theme', 'stop', 'len']); // nothing but the piece
});

test('a move changes the order and no length', () => {
  const segs = day([A, 300], [B, 600], [C, 540]);
  assert.deepEqual(names(move(segs, 0, 3)), ['house.party:600', 'afro.lunch:540', 'techno.focus:300']); // to the end
  assert.deepEqual(names(move(segs, 2, 0)), ['afro.lunch:540', 'techno.focus:300', 'house.party:600']);
  assert.deepEqual(names(move(segs, 0, 2)), ['house.party:600', 'techno.focus:300', 'afro.lunch:540']); // before the piece that was at 2
  assert.deepEqual(names(move(segs, 1, 1)), names(segs));
  assert.deepEqual(names(move(segs, 1, 2)), names(segs)); // before its own next: where it stands
  assert.equal(segs[0].len, 300); // the list given is not changed
});

test('a border moves on the grid and leaves each of its two pieces a step', () => {
  const segs = day([A, 300], [B, 600], [C, 540]);
  assert.deepEqual(resize(segs, 1, 247).map(s => s.len), [240, 660, 540]); // 247 is 240 on the grid
  assert.deepEqual(resize(segs, 1, 0).map(s => s.len), [15, 885, 540]);
  assert.deepEqual(resize(segs, 1, 5000).map(s => s.len), [885, 15, 540]); // never past the next border
  assert.deepEqual(resize(segs, 2, 0).map(s => s.len), [300, 15, 1125]);
  assert.ok([resize(segs, 1, 247), resize(segs, 1, 0), resize(segs, 1, 5000), resize(segs, 2, 0)].every(full));
});

test('a removed piece gives its time to the piece before it, the first one to the next', () => {
  const segs = day([A, 300], [B, 600], [C, 540]);
  assert.deepEqual(names(remove(segs, 1)), ['techno.focus:900', 'afro.lunch:540']);
  assert.deepEqual(names(remove(segs, 0)), ['house.party:900', 'afro.lunch:540']);
  assert.deepEqual(names(remove(segs, 2)), ['techno.focus:300', 'house.party:1140']);
  assert.deepEqual(remove(day([A, 1440]), 0), []);
});

test('a position is in the piece that starts at or before it, and every piece holds a whole position', () => {
  const segs = day([A, 300], [B, 15], [C, 1125]);
  assert.deepEqual(starts(segs), [0, 300, 315]);
  assert.deepEqual([0, 20, 300 / WHOLE * 100, 315 / WHOLE * 100, 50, 100, -5, 500].map(p => segmentAt(segs, p)), [0, 0, 1, 2, 2, 2, 0, 2]);
  for (const [i, at] of starts(segs).entries()) assert.equal(segmentAt(segs, positionOf(at)), i); // a click on a piece lands in it
  const quarters = Array.from({ length: 96 }, () => [A, 15]);
  for (const [i, at] of starts(day(...quarters)).entries()) assert.equal(segmentAt(day(...quarters), positionOf(at)), i);
});

test('the bar runs from 04:00 to 04:00', () => {
  const at = (h, m = 0) => clockAt(new Date(2026, 11, 14, h, m));
  assert.equal(at(4), 0);
  assert.equal(at(16), 50);
  assert.equal(at(3, 59), 1439 / WHOLE * 100);
  assert.equal(at(0), 1200 / WHOLE * 100); // after midnight: late on the same bar
  assert.deepEqual([0, 50, 100].map(hourAt), [4, 16, 28]);
  assert.deepEqual([0, 570, 1200, 1439, 1440].map(timeText), ['04:00', '13:30', '00:00', '03:59', '04:00']);
  const segs = day([A, 600], [B, 840]); // 04:00 to 14:00, then to 04:00
  assert.deepEqual([at(13, 59), at(14), at(2)].map(p => segmentAt(segs, p)), [0, 1, 1]);
});

test('a day that is no day reads as none, and a good one keeps only its own fields', () => {
  const good = { id: 'd1', name: 'Monday', segments: day([A, 600], [B, 840]) };
  assert.deepEqual(clean({ ...good, token: 'github:1', segments: good.segments.map(s => ({ ...s, word: 'x' })) }), good);
  for (const bad of [null, 5, {}, { ...good, id: 7 }, { ...good, name: null }, { ...good, segments: 'x' }, { ...good, segments: [] },
    { ...good, segments: day([A, 600], [B, 825]) }, { ...good, segments: day([A, 607], [B, 833]) }, { ...good, segments: day([A, 1440], [B, 0]) },
    { ...good, segments: day([{ theme: 'polka', stop: 'focus' }, 1440]) }, { ...good, segments: day([{ theme: 'techno', stop: 'brunch' }, 1440]) },
    { ...good, segments: day([{ theme: 'constructor', stop: 'focus' }, 1440]) }, { ...good, segments: [null] }, { ...good, segments: day([A, '1440']) }]) {
    assert.equal(clean(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual([stopIndex('morning'), stopIndex('party'), stopIndex('brunch')], [0, 7, -1]);
});
