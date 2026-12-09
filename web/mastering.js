// Browser-side mastering. Every Lyria clip plays close to mono (L/R correlation 0.985 to 0.999,
// side over mid 0.02 to 0.09 where records sit at 0.14 to 0.59) and short of mids (8 to 11 percent of the energy in
// 200 Hz to 2 kHz against 16 to 60), and no prompt changes that. This chain sits
// after the deck buses: a mid-side widener with a high-pass on the side (the bass stays mono), a presence peak, a
// hard-knee limiter, a trim, a soft ceiling. Always on since 2026-11-06 (heard better on three Party pairs, not worse
// live); `p=master:0` (player.js) plays the plain path, one reload apart. The bench runs the same numbers offline
//, so a change here is measured before it is heard.
// The limiter alone does not hold the peaks: its envelope follows the detector with no held look-ahead, so a
// transient a few samples wide passes, and its makeup gain adds 1.7 dB. Measured 2026-11-06 on five Party clips:
// peaks at +3 to +5.5 dBFS after it, and 2 to 2.7 dB more RMS than the plain path. The trim level-matches the two
// paths within 0.7 dB, so the A/B is not a loudness test; the ceiling (a WaveShaperNode, linear to its knee, then
// tanh to full scale, 6 dB of table headroom) catches what the limiter let through.
// Two of the numbers are live: the side gain is the exact half of Space, and the gain of a low shelf before the
// limiter is Bass. Words do not move Lyria's low end (54 to 85 percent of a clip's energy sits below 100 Hz whatever the
// caption says), so the page moves it after the model, and the day pushes neither.
export const MASTERING = {
  side: 6, // dB on the side signal at Space's rest
  sideHp: { f: 150, q: -3 }, // Hz; Q in dB, the Web Audio rule for highpass: -3 is Butterworth
  // A peaking band about two octaves wide, dB. Measured 2026-11-06 on five Party clips: 1.5 kHz at +4 left the mids at
  // 9 to 16 percent, 1 kHz at +6 lands all five inside their references' band (10 to 22 percent); +8 works the limiter.
  presence: { f: 1000, q: 0.7, gain: 6 },
  // The low shelf, Bass: half its gain at `f`, all of it an octave below. `share` is how much of a clip's energy the
  // shelf is taken to move, and makeup() turns the level back by that much, so Bass is not a volume fader. The RMS fit
  // on 23 clips was 0.53, and the ear heard that as a volume fader the other way: the energy
  // below 100 Hz counts for less loudness than the mids the makeup trims, so heavy went quieter, light louder
  // (headphones, rz, 2026-11-26). By ear, house Focus wanted 0.30 and techno Party none; 0.15 is the middle, within
  // 2.5 dB of either cell's ideal at the heavy end. In RMS the level now rises 2.6 dB at heavy and falls 2.6 at light
  // (the median clip); the peaks stay under full scale (-0.2 dBFS at most at +8). 0 dB at rest is the sound before #111.
  bass: { f: 100, gain: 0, share: 0.15 },
  limiter: { threshold: -3, knee: 0, ratio: 20, attack: 0.003, release: 0.1 }, // dB, dB, ratio, s, s
  trim: -2, // dB after the limiter
  ceiling: { knee: -3 }, // dBFS: linear below, soft above, never past 0
  // The two live controls' travel in dB at 0 and 100 on the board, light to heavy and close to dreamy, today's sound
  // at 50. The sweep: over -8 to +8 the median clip holds its level within 0.7 dB and
  // the peaks stay under full scale (-1.9 dBFS at +9); the limiter works most at the light end (5.7 dB worst at -9
  // against 4.0 at rest). The side gain at +12 puts the median clip at a record's width (0.36); +18 folds the widest
  // clips toward anti-phase (correlation -0.9) and the limiter past 1 dB nine tenths of the time. The ends are rz's
  // (2026-11-26, house Focus and techno Party at five steps each): Bass good at every step from -8 to +8, heavier
  // through +4 on house and through +8 on techno; the side good at 0, 6 and 12, odd at 18, broken at 24.
  travel: { bass: [-8, 8], side: [0, 12] },
};
// The makeup in dB for a shelf at `g` dB over a `share` of the energy: what holds the RMS where it was. The bench
// runs the same line.
export const makeup = (g, share) => -10 * Math.log10(share * 10 ** (g / 10) + 1 - share);
// A board value 0 to 100 on a travel [at 0, at 100], linear.
export const at = (v, [lo, hi]) => lo + Math.min(Math.max(v, 0), 100) / 100 * (hi - lo);
// A move approaches its target with this time constant (s): within 1 percent after five, no click, no new deck.
const RAMP = 0.05;

// The ceiling's transfer function on a sample: identity to the knee, then a tanh that reaches 1 only at infinity.
export const ceiling = (x, k) => Math.abs(x) <= k ? x : Math.sign(x) * (k + (1 - k) * Math.tanh((Math.abs(x) - k) / (1 - k)));

// The graph from a stereo entry node to `out`; returns the entry as `input` and the two live controls, `bass(v)` and
// `space(v)`, each a board value 0 to 100.
export function mastering(ctx, out) {
  const g = (v) => { const n = ctx.createGain(); n.gain.value = v; return n; };
  const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
  const mid = g(0.5), side = g(0.5 * 10 ** (MASTERING.side / 20)), negR = g(-1), negS = g(-1), left = g(1), right = g(1);
  const hp = ctx.createBiquadFilter(), presence = ctx.createBiquadFilter(), limiter = ctx.createDynamicsCompressor();
  const shelf = ctx.createBiquadFilter(), hold = g(10 ** (makeup(MASTERING.bass.gain, MASTERING.bass.share) / 20)); // Bass and its makeup
  const trim = g(10 ** (MASTERING.trim / 20)), half = g(0.5), shaper = ctx.createWaveShaper(); // half: the table spans -2 to 2
  const k = 10 ** (MASTERING.ceiling.knee / 20), n = 4096;
  shaper.curve = Float32Array.from({ length: n }, (_, i) => ceiling((i / (n - 1) * 2 - 1) * 2, k));
  shaper.oversample = "4x";
  hp.type = "highpass"; hp.frequency.value = MASTERING.sideHp.f; hp.Q.value = MASTERING.sideHp.q;
  presence.type = "peaking"; presence.frequency.value = MASTERING.presence.f; presence.Q.value = MASTERING.presence.q; presence.gain.value = MASTERING.presence.gain;
  shelf.type = "lowshelf"; shelf.frequency.value = MASTERING.bass.f; shelf.gain.value = MASTERING.bass.gain;
  for (const [name, v] of Object.entries(MASTERING.limiter)) limiter[name].value = v;
  split.connect(mid, 0); split.connect(mid, 1); // M = (L + R) / 2
  split.connect(side, 0); split.connect(negR, 1); negR.connect(side); // S = (L - R) / 2, boosted
  side.connect(hp);
  mid.connect(left); hp.connect(left); // L = M + S
  mid.connect(right); hp.connect(negS); negS.connect(right); // R = M - S
  left.connect(merge, 0, 0); right.connect(merge, 0, 1);
  merge.connect(presence); presence.connect(shelf); shelf.connect(hold); hold.connect(limiter); limiter.connect(trim); trim.connect(half); half.connect(shaper); shaper.connect(out);
  const ramp = (p, v) => p.setTargetAtTime(v, ctx.currentTime, RAMP); // from wherever the last move got to
  return {
    input: split,
    bass(v) { const db = at(v, MASTERING.travel.bass); ramp(shelf.gain, db); ramp(hold.gain, 10 ** (makeup(db, MASTERING.bass.share) / 20)); },
    space(v) { ramp(side.gain, 0.5 * 10 ** (at(v, MASTERING.travel.side) / 20)); },
  };
}
