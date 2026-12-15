// The day editor: the frame a listener composes a day in. It takes the place of the desk on the same page (the
// console's data-view, style.css), so the music plays on; nothing plays from here, there is no preview.
// On top the crates, a chip each, a row per theme. In the middle the day: a bar of 24 hours from 04:00. Below, the
// listener's saved days and the save controls.
// A chip is dragged onto the bar with a mouse, or pressed (it lands at the end). A piece is dragged along the bar to
// change the order; a border between two pieces is dragged to change their lengths; a piece that is picked can be
// removed. Keys: on a piece the arrows move it and Delete removes it, on a border the arrows move it a step, an hour
// with Shift. Every edit goes through day.js, so the bar is always full.
// The genre word of a crate comes from the relay (v2.js reads it); a crate without one shows its theme and stop.
import { $, el } from './desk.js';
import { THEMES, DAY } from './board.js';
import { PALETTES } from './skins2.js';
import { STEP, WHOLE, starts, timeText, insert, move, resize, remove, key, stopIndex } from './day.js';

const DRAG = 4; // px a pointer travels before a press is a drag
const WHY = { 4401: 'Log in to save a day.', 4400: 'The relay refused this day.', 4404: 'This day is gone. Save again to keep it as a new one.' };
const span = minutes => [Math.floor(minutes / 60) && `${Math.floor(minutes / 60)} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ');
const button = (text, fn, cls = 'pick') => { const b = el('button', { class: cls, type: 'button', text }); b.addEventListener('click', fn); return b; };

// `save(day)` and `drop(id)` ask the relay and resolve with its answer ({ days, saved? }) or reject with `code`;
// `changed(days)` hands the relay's list to the page and returns it cleaned; `close()` brings the desk back.
// Returns { open(days, words, id) }: show the editor on the saved day `id`, or on a new day.
export function buildEditor({ save, drop, changed, close }) {
  let days = [], words = {}, day = { name: '', segments: [] }, dirty = false, picked = -1;
  let pieces = [], handles = [], drag = null, swallow = false;
  const name = c => words[key(c)] ?? `${THEMES[c.theme].label} ${DAY[stopIndex(c.stop)].label}`;

  const status = el('p', { class: 'hint', role: 'status' });
  const say = text => { status.textContent = text; };
  const crates = el('div', { class: 'crates' });
  const hours = el('div', { class: 'daybar__hours', 'aria-hidden': 'true' }, ...Array.from({ length: 13 }, (_, i) => {
    const t = el('span', { text: timeText(i * 120).slice(0, 2) });
    t.style.setProperty('--v', i * 100 / 12);
    return t;
  }));
  const bar = el('div', { class: 'daybar', role: 'list', 'aria-label': 'The day, from 04:00 to 04:00' });
  const marker = el('i', { class: 'daybar__mark', hidden: '' });
  const info = el('span', { class: 'lcd editor__info' });
  const cut = button('Remove piece', () => picked >= 0 && apply(remove(day.segments, picked), Math.max(0, picked - 1)));
  const list = el('div', { class: 'days' });
  const input = el('input', { class: 'search__input lcd', id: 'day-name', type: 'text', maxlength: '40', autocomplete: 'off' });
  input.addEventListener('input', () => { dirty = true; });
  const saveButton = button('Save', onSave), deleteButton = button('Delete', onDelete);
  const back = button('Back to the desk', () => { if (!dirty || confirm('Leave without saving the changes?')) close(); });
  $('editor').append(
    el('section', { class: 'row row--crates' }, el('section', { class: 'col panel' },
      el('div', { class: 'label', text: 'Crates · drag one onto the day, or press it' }), crates)),
    el('section', { class: 'row' }, el('section', { class: 'col panel' },
      el('div', { class: 'label', text: 'Day · 04:00 to 04:00' }), hours, bar,
      el('div', { class: 'editor__line' }, info, cut))),
    el('section', { class: 'row row--save' },
      el('section', { class: 'col panel' }, el('div', { class: 'label', text: 'Your days' }), list),
      el('section', { class: 'col panel' }, el('label', { class: 'label', for: 'day-name', text: 'Name' }), input,
        el('div', { class: 'editor__line' }, saveButton, deleteButton, back), status)));

  // A change of the pieces: `at` is the piece picked after it, and focused when the change came from its keys.
  function apply(segs, at, focus = false) {
    if (!segs) return say('No room there: that piece is one step long.');
    day.segments = segs; dirty = true; picked = Math.min(at, segs.length - 1);
    say('');
    draw();
    if (focus) pieces[picked]?.focus();
  }

  // Where a drop at the pointer lands: at the piece under it, on the nearer of its two edges; null off the bar.
  function slotAt(e) {
    const r = bar.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top - r.height || e.clientY > r.bottom + r.height) return null;
    if (!day.segments.length) return { i: 0, after: true, at: 0 };
    const m = (e.clientX - r.left) / r.width * WHOLE, at = starts(day.segments);
    const i = Math.max(0, at.findLastIndex(a => a <= m)), after = m > at[i] + day.segments[i].len / 2;
    return { i, after, at: after ? at[i] + day.segments[i].len : at[i] };
  }

  // The end of a carry, however it ends: the carried copy and the marker go. `slot`: where it was let go, null when
  // it was not let go on the bar, or not let go at all.
  function letGo(slot = null) {
    if (!drag) return;
    const { ghost, what } = drag;
    drag = null;
    marker.hidden = true;
    if (!ghost) return; // a press: the click handler has it
    ghost.remove();
    swallow = true; // the click that follows a drag is no press
    setTimeout(() => { swallow = false; }, 0);
    if (!slot) return;
    const to = slot.after ? slot.i + 1 : slot.i;
    if (what.crate) apply(insert(day.segments, what.crate, slot.i, slot.after), to);
    else apply(move(day.segments, what.from, to), to > what.from ? to - 1 : to);
  }

  // A chip (`crate`) or a piece (`from`, its index) that a pointer can carry to the bar. A chip follows a mouse only:
  // a finger on the chips scrolls the page, and a press adds the crate. A press without travel stays a click.
  // The browser can take the pointer away with no pointerup here (a context menu, its own drag of selected text, the
  // window losing the pointer): the capture ends then, and so does the carry, with no drop.
  function grab(node, what) {
    node.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary || (what.crate && e.pointerType === 'touch')) return;
      letGo(); // a carry whose end never came
      drag = { what, node, x: e.clientX, y: e.clientY, ghost: null, slot: null };
      node.setPointerCapture(e.pointerId);
    });
    node.addEventListener('pointermove', e => {
      if (drag?.node !== node) return;
      if (!drag.ghost) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG) return;
        drag.ghost = el('div', { class: 'crate crate--ghost', text: name(what.crate ?? day.segments[what.from]) });
        drag.ghost.style.setProperty('--c', PALETTES[(what.crate ?? day.segments[what.from]).theme].accent);
        document.body.append(drag.ghost);
      }
      drag.ghost.style.left = `${e.clientX}px`;
      drag.ghost.style.top = `${e.clientY}px`;
      drag.slot = slotAt(e);
      marker.hidden = !drag.slot;
      if (drag.slot) marker.style.left = `${drag.slot.at / WHOLE * 100}%`;
    });
    node.addEventListener('pointerup', () => { if (drag?.node === node) letGo(drag.slot); });
    for (const type of ['pointercancel', 'lostpointercapture']) node.addEventListener(type, () => { if (drag?.node === node) letGo(); });
  }

  function drawCrates() {
    crates.replaceChildren(...Object.entries(THEMES).map(([theme, t]) => el('div', { class: 'crates__row' },
      el('span', { class: 'crates__theme', text: t.label }),
      ...DAY.map(stop => {
        const c = { theme, stop: stop.id };
        const b = button(name(c), () => { if (!swallow) apply(insert(day.segments, c), day.segments.length); }, 'crate');
        b.title = `${t.label} · ${stop.label}`;
        b.style.setProperty('--c', PALETTES[theme].accent);
        grab(b, { crate: c });
        return b;
      }))));
  }

  function pick(i) { picked = i; layout(); }

  // The bar's pieces and borders, made anew after a change of their number or order; layout() places them.
  function draw() {
    pieces = day.segments.map((s, i) => {
      const n = el('div', { class: 'piece', role: 'listitem', tabindex: '0' }, el('span', { class: 'piece__word' }), el('span', { class: 'piece__time' }));
      n.style.setProperty('--c', PALETTES[s.theme].accent);
      grab(n, { from: i });
      n.addEventListener('click', () => { if (!swallow) pick(i); });
      n.addEventListener('focus', () => pick(i));
      n.addEventListener('keydown', e => {
        const move_ = { ArrowLeft: i > 0 && [i - 1, i - 1], ArrowRight: i < day.segments.length - 1 && [i + 2, i + 1] }[e.key];
        if (move_) { e.preventDefault(); apply(move(day.segments, i, move_[0]), move_[1], true); }
        if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); apply(remove(day.segments, i), Math.max(0, i - 1), true); }
      });
      return n;
    });
    handles = day.segments.slice(1).map((_, j) => {
      const i = j + 1, h = el('div', { class: 'handle', role: 'slider', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-valuemin': '0', 'aria-valuemax': String(WHOLE) });
      const to = at => { day.segments = resize(day.segments, i, at); dirty = true; layout(); };
      h.addEventListener('pointerdown', e => { if (e.button === 0 && e.isPrimary) { h.setPointerCapture(e.pointerId); h.dragging = true; } });
      h.addEventListener('pointermove', e => { if (h.dragging) { const r = bar.getBoundingClientRect(); to((e.clientX - r.left) / r.width * WHOLE); } });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) h.addEventListener(type, () => { h.dragging = false; });
      h.addEventListener('keydown', e => {
        const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
        if (d) { e.preventDefault(); to(starts(day.segments)[i] + d * (e.shiftKey ? 60 : STEP)); }
      });
      return h;
    });
    bar.replaceChildren(...pieces, ...handles, marker,
      ...(day.segments.length ? [] : [el('p', { class: 'daybar__empty', text: 'Drag a crate here, or press one, to start the day.' })]));
    layout();
  }

  // Where the pieces and the borders stand, and what they say. A border drag calls this alone: its nodes stay.
  function layout() {
    const at = starts(day.segments), range = i => `${timeText(at[i])} to ${timeText(at[i] + day.segments[i].len)}`;
    day.segments.forEach((s, i) => {
      const n = pieces[i];
      n.style.left = `${at[i] / WHOLE * 100}%`;
      n.style.width = `${s.len / WHOLE * 100}%`;
      n.firstChild.textContent = name(s);
      n.lastChild.textContent = timeText(at[i]);
      n.title = `${name(s)}, ${range(i)}`;
      n.setAttribute('aria-label', `${name(s)}, ${range(i)}, ${span(s.len)}. The arrow keys move it, Delete removes it.`);
      n.setAttribute('aria-current', String(i === picked));
    });
    handles.forEach((h, j) => {
      h.style.left = `${at[j + 1] / WHOLE * 100}%`;
      h.setAttribute('aria-valuenow', String(at[j + 1]));
      h.setAttribute('aria-valuetext', timeText(at[j + 1]));
      h.setAttribute('aria-label', `Border between ${name(day.segments[j])} and ${name(day.segments[j + 1])}`);
    });
    const s = day.segments[picked];
    info.textContent = s ? `${name(s)} · ${range(picked)} · ${span(s.len)}` : day.segments.length ? 'Press a piece to pick it.' : '';
    cut.disabled = !s;
    deleteButton.hidden = !day.id;
  }

  function drawList() {
    const one = (text, on, d) => { const b = button(text, () => edit(d)); b.setAttribute('aria-pressed', String(on)); return b; };
    list.replaceChildren(...days.map(d => one(d.name, d.id === day.id, d)), one('New day', !day.id, null));
  }

  // Put a saved day, or a new one (null), on the bar: a copy, the saved day changes at Save.
  function edit(d, ask = true) {
    if (ask && dirty && !confirm('Drop the changes you did not save?')) return;
    day = d ? { id: d.id, name: d.name, segments: d.segments.map(s => ({ ...s })) } : { name: 'My day', segments: [] };
    dirty = false; picked = -1;
    input.value = day.name;
    say('');
    drawList();
    draw();
  }

  async function onSave() {
    const text = input.value.trim();
    if (!text) return say('Give the day a name.');
    if (!day.segments.length) return say('Put a crate on the day first.');
    say('saving');
    try {
      const said = await save({ ...(day.id && { id: day.id }), name: text, segments: day.segments });
      day.id = said.saved; day.name = text; dirty = false;
      days = changed(said.days);
      say('saved');
    } catch (e) {
      if (e.code === 4404) delete day.id;
      say(WHY[e.code] ?? 'No relay: the day is not saved.');
    }
    drawList();
    layout();
  }

  async function onDelete() {
    if (!day.id || !confirm(`Delete the day "${day.name}"? This cannot be undone.`)) return;
    try {
      days = changed((await drop(day.id)).days);
      edit(null, false);
      say('deleted');
    } catch (e) { say(WHY[e.code] ?? 'No relay: the day is not deleted.'); }
  }

  return {
    open(saved, named, id) {
      days = saved; words = named;
      drawCrates();
      edit(days.find(d => d.id === id) ?? null, false);
      queueMicrotask(() => crates.querySelector('button')?.focus()); // once the frame shows: the keyboard starts at the first crate
    },
  };
}
