import type { MouthAll } from './types';
import { MOUTH_STYLE } from './model';

/**
 * The mouth, as its own renderer.
 *
 * It used to be fifteen lines inside `drawFace`: a stroked quadratic when the mouth was
 * shut and a plain `ellipse` when it was open. Those two shapes are the whole reason the
 * vocabulary was stuck — an ellipse is symmetric about its own centre and has no corners, so
 * there was no way to say hanging jaw, teeth, clenched line, tongue, trembling lip, or the
 * caricature yawn the owner asked for. Everything here exists to make one *parametric*
 * outline cover all of it, so a time-driven speaking engine can drive numbers rather than
 * pick between hard-coded shapes.
 *
 * ## The geometry
 *
 * One frame, origin on the mouth's resting corner line, x across and y down. The outline is
 * a centre line with a half-height profile on either side of it:
 *
 *   midY(u) = bow·(1−u²) − sk·u − lift·u² − asym·u³ + wobble   u ∈ [−1, 1] across the mouth
 *   midX(u) = halfW·u + skx·(1−u²)
 *   upper   = midY(u) − upH·prof(u)
 *   lower   = midY(u) + loH·prof(u)
 *   prof    = (1 − u²)^e,  e = 0.5 + taper·0.6
 *
 * Each term owns exactly one thing and no two of them fight:
 *
 *  - `bow` (from `mCurve`) moves the **middle** of the mouth and leaves the corners;
 *  - `lift` (from `mCorner`) moves the **corners** and leaves the middle — which is the
 *    other half of a smile, and the half `mCurve` alone could never express;
 *  - `asym` (from `mCornerA`) moves the **two corners oppositely** and still leaves the
 *    middle: odd in `u` where `lift` is even, and cubic rather than linear so that at
 *    u = ±0.5 only an eighth of it has accumulated. That is what separates it from `sk`,
 *    which leans the whole mouth including its middle. One corner up and one down is the
 *    only thing in this vocabulary that can draw a smirk;
 *  - `sk`/`skx` (from `mSkew`) lean it sideways;
 *  - `upH`/`loH` are the two halves of the opening, and `mLip` scales only the lower one,
 *    so a jaw can hang;
 *  - `e` narrows the corners from an ellipse toward a lens; the rounding stroke keeps them soft.
 *
 * ## Why the ported faces are unaffected
 *
 * With all seven new params at rest this reduces to precisely what the prototype drew, and
 * that is arithmetic rather than a claim:
 *
 *  - **Shut.** The old path was `moveTo(−w/2, mSkew·5)` then
 *    `quadraticCurveTo(mSkew·13, mCurve·1.4, w/2, −mSkew·5)`. Substituting u = 2t − 1 into
 *    that Bézier gives exactly `x = (w/2)u + mSkew·6.5·(1−u²)` and
 *    `y = mCurve·0.7·(1−u²) − mSkew·5·u` — which is `midX`/`midY` above with
 *    bow = mCurve·0.7, sk = mSkew·5, skx = mSkew·6.5. The polyline samples the same curve.
 *  - **Open.** rest ⇒ bow and sk still apply, e = 0.5 ⇒ prof = √(1−u²), loH = upH ⇒ the
 *    outline is the ellipse `rx = max(6, w/2)`, `ry = max(6, mOpen·0.72)` the old code drew.
 *
 * The one deliberate difference is that an open mouth now takes the same `mCurve` bow the
 * shut one always had, so a laugh curves instead of being a flat hole. That is visible on
 * the handful of ported faces that open their mouth and it was checked against the
 * prototype by eye — see the report.
 *
 * ## Cost
 *
 * No allocation. The outline is sampled with scalars into the context's own path, the
 * profile state lives in module-level numbers, and the teeth are a clip rather than a second
 * fill. Two `Math.pow` per sample is the whole arithmetic budget, ~90 samples a frame.
 */

/**
 * Samples per edge, and it is a measurement.
 *
 * Sampled **by angle** rather than by u: `u` steps of equal size are not equal angles, so a
 * uniform-u polyline puts an 18° step next to each corner and leaves a 1.6 px flat on a wide
 * mouth. Uniform angle gives a chord error of r·(1−cos(π/2n)) ≈ 0.1 px at the widest mouth
 * the vocabulary can reach, which quantises away on any grid.
 */
const SEG = 40;
/** the shut mouth is one shallow quadratic; uniform u is exactly right for it */
const LINE_SEG = 24;

/** any box that certainly contains the mouth — the fill and the cuts are clipped, not sized */
const BIG = 1000;

/** width of the rounding stroke around an open mouth, px */
const SOFT = 6;

// Outline state. Module-level so the sampling loops are pure arithmetic: this is the one
// draw path in the project that runs unconditionally on every frame.
let halfW = 0;
let upH = 0;
let loH = 0;
let bow = 0;
let sk = 0;
let skx = 0;
let lift = 0;
let asym = 0;
/** profile exponent, doubled once here so the inner loop does not do it 80 times */
let exp2 = 1;
let wob = 0;
let wph = 0;

/** the mouth's centre line */
function midY(u: number): number {
  const q = 1 - u * u;
  let y = bow * q - sk * u - lift * u * u;
  // odd and cubic: the corners go opposite ways and the middle does not move. Guarded because
  // this is the one draw path in the project that runs on every frame, and it is zero on every
  // face in the catalogue.
  if (asym !== 0) y -= asym * u * u * u;
  // A quiver is added to the centre line and not to the two edges separately, so the mouth
  // trembles as one thing rather than changing thickness — a lip that pulses open and shut
  // reads as a bad sine, which is what the first attempt at this looked like.
  if (wob !== 0) y += wob * Math.sin(u * 5.2 + wph) * q;
  return y;
}

const midX = (u: number): number => halfW * u + skx * (1 - u * u);

/** half-height factor at angle `th`; `(sin th)^1` is an ellipse, higher pinches the corners */
const prof = (th: number): number => Math.pow(Math.sin(th), exp2);

/**
 * The mouth's silhouette, as a closed path on the context.
 *
 * `h` scales the profile, which is what makes the teeth cut a *confocal* copy of the same
 * outline instead of a rectangle: a rectangular band pokes out through the corners of a
 * tapered mouth, and clipping it back to the silhouette costs a second clip.
 */
function outline(c: CanvasRenderingContext2D, hUp: number, hLo: number): void {
  c.beginPath();
  for (let i = 0; i <= SEG; i++) {
    const th = (Math.PI * i) / SEG;
    const u = Math.cos(th);
    const p = prof(th);
    const x = midX(u);
    const y = midY(u) - hUp * p;
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  }
  for (let i = SEG - 1; i >= 1; i--) {
    const th = (Math.PI * i) / SEG;
    const u = Math.cos(th);
    c.lineTo(midX(u), midY(u) + hLo * prof(th));
  }
  c.closePath();
}

/**
 * A tenth of a pixel — the resolution at which the branch test below is decided.
 *
 * `mOpen` and `mW` are spring positions, so they approach the value the catalogue authored
 * *asymptotically and never arrive*. Four of the sixty-six ported faces are written exactly ON
 * a threshold — SOBBING, PARTY and FURIOUS at `mOpen: 18`, EATING at `mW: 24, mOpen: 12` — so
 * which branch they took was decided by the last decimal of a convergence.
 *
 * And the decimal depends on **where the spring came from**, because the residual after a
 * fixed settle is proportional to the distance travelled. Measured on
 * face-grid-prototype.html at 64 columns, walking the catalogue in order: FURIOUS follows
 * TERRIFIED (`mOpen: 20`), arrives at 18 *from above*, and draws as an opening; SOBBING
 * follows MELANCHOLY (`mOpen: 7`), arrives from below still a ten-thousandth short, and draws
 * as a 48 px line. **Same authored number, same rule, opposite pictures, decided by which
 * emotion happened to come before.** So for those faces there is no reference picture to port:
 * the prototype draws them both ways.
 *
 * It is unstable within one page for the same reason — the test can flip in the last frames of
 * a transition and flip back on the way out, which on screen is a mouth changing shape
 * category for no reason anybody could name.
 *
 * A tenth of a pixel is seventy-five times finer than the grid cell that has to show the
 * difference, and four orders of magnitude coarser than any settled spring's residual. So the
 * branch follows the number the author wrote, every time, from either direction.
 *
 * The consequences, stated because two of them are visible: EATING now matches the prototype
 * exactly (a 24 px opening, where the port had been drawing a 37 px line — 745 lit px against
 * 747). SOBBING and PARTY become openings, which is what `mOpen: 18` means and what the
 * prototype draws for them when they are entered from a wider mouth. SOBBING loses something
 * by it: the open branch throttles `mCurve` to 35 % capped at 30 % of the half-height, so its
 * -14 frown becomes a -3.9 px bow and the mouth reads round rather than downturned. The
 * vocabulary already has the answer — `mCorner`, which is what carries a curve on an open
 * mouth — but SOBBING's canonical parameters live in the generated `emotion-data.ts`, so
 * setting one there is not this module's to do. It is in the handover.
 */
const q10 = (n: number): number => Math.round(n * 10) / 10;

/**
 * Whether this mouth draws as an opening rather than as a line.
 *
 * The first two terms are the prototype's own rule, unchanged apart from the quantisation
 * above, so no ported face moves across the boundary for any reason other than having been
 * authored on it. The last three are new: a mouth that asks for teeth, a tongue or a round O
 * has said it wants an interior, and refusing it one because `mOpen` is 9 would make the
 * clenched-teeth grimace unreachable — which was the point of adding them.
 */
export function opens(m: MouthAll): boolean {
  return (
    q10(m.mOpen) >= 18
    || (q10(m.mW) < 26 && q10(m.mOpen) >= 12)
    || m.mRound > 0.15
    || m.mTeeth > 0.15
    || m.mTongue > 0.15
  );
}

/** a talking mouth opens past this `mOpen`; at or below it, it is the shut line */
const TALK_FROM = 10.5;

const smooth01 = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** where `opens` switches on `mOpen` alone; an open carrier that talks below it blends to the soft scale */
const OPEN_AT = 18;

/**
 * Draw the mouth. The context is already translated to the mouth's origin and carries the
 * face's transform; `main` and `acc` are resolved theme colours.
 *
 * `now` is the wall clock, used only by the quiver — everything else is a pose.
 *
 * `talk` is set by the speaking mouth (face/speech.ts): 1 over a shut carrier, 2 over an open
 * one. Either way a chatting mouth shows no teeth and only a little taper, and the line/opening
 * switch becomes continuous: over a shut carrier the opening's painted height *is* `mOpen`, so a
 * syllable grows out of the line; over an open one that scale is blended in below `OPEN_AT`, so
 * a laugh that talks closes to the line without flicking between a hole and a stroke.
 */
export function drawMouth(
  c: CanvasRenderingContext2D,
  m: MouthAll,
  now: number,
  main: string,
  acc: string,
  talk = 0,
): void {
  bow = m.mCurve * 0.7;
  sk = m.mSkew * 5;
  skx = m.mSkew * 6.5;
  lift = m.mCorner * 9;
  asym = m.mCornerA * 9;
  wob = m.mWob * 2.6;
  wph = now / 90;

  // share of the soft talking scale: all of it over a shut carrier, fading out above the line
  // over an open one
  const soft = talk === 1 ? 1 : talk === 2 ? 1 - smooth01((m.mOpen - TALK_FROM) / (OPEN_AT - TALK_FROM)) : 0;
  if (talk > 0 ? q10(m.mOpen) <= TALK_FROM : !opens(m)) {
    // the shut mouth keeps the prototype's own half-width, floor included: it had none, and
    // adding one here would widen every hairline mouth in the catalogue by a few pixels
    halfW = m.mW * 0.5;
    c.strokeStyle = main;
    // the house weight is a floor too: speech dips and spring undershoot never thin the line
    c.lineWidth = Math.max(MOUTH_STYLE.line, m.mOpen);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    if (wob === 0 && asym === 0) {
      /*
       * Without a quiver the centre line is a quadratic in `u`, so it is issued as one —
       * and the *canvas* flattens it rather than this module sampling it.
       *
       * That is not a shortcut, it is the exactness of the port. Substituting the control
       * points below into the Bézier gives `midX`/`midY` term for term — `asym` is excluded
       * from this branch because a cubic is not expressible as a quadratic Bézier, exactly as
       * `wob` is excluded for not being a polynomial at all. Both are zero on all 66 ported
       * faces, which is what keeps 53 of them bit-identical:
       *
       *   P0 = (−halfW,  sk − lift)
       *   P1 = (2·skx,   2·bow + lift)
       *   P2 = ( halfW, −sk − lift)
       *
       *   ⇒ x(u) = halfW·u + skx·(1−u²)
       *     y(u) = bow·(1−u²) − sk·u − lift·u²
       *
       * With `lift` at rest that is `quadraticCurveTo(mSkew·13, mCurve·1.4, …)` — the
       * prototype's own line, to the bit. A 24-segment polyline of the same curve measured
       * 4–8 % of its stroke's pixels flipped, all of it sub-pixel boundary noise, and the
       * project's rule is that the ported faces are compared by eye against the prototype:
       * handing it a difference to explain, however small, is handing it a distraction.
       */
      c.moveTo(-halfW, sk - lift);
      c.quadraticCurveTo(2 * skx, 2 * bow + lift, halfW, -sk - lift);
    } else {
      // a quiver is not a quadratic and neither is a cubic corner; this is what the polyline
      // is for, and it samples the same `midX`/`midY` the exact branch above reproduces
      for (let i = 0; i <= LINE_SEG; i++) {
        const u = (i / LINE_SEG) * 2 - 1;
        const x = midX(u);
        const y = midY(u);
        if (i) c.lineTo(x, y);
        else c.moveTo(x, y);
      }
    }
    c.stroke();
    return;
  }

  halfW = Math.max(6, m.mW * 0.5);
  const hardH = Math.max(6, m.mOpen * 0.72);
  upH = soft > 0 ? hardH + (Math.max(0.25, (m.mOpen - SOFT) / 2) - hardH) * soft : hardH;
  loH = upH * (1 + 0.55 * m.mLip);

  /*
   * An open mouth takes far less of `mCurve` than a shut one, and that is a measurement.
   *
   * At full strength the centre-line bow is up to 0.7·mCurve, which on SOBBING (mCurve −14,
   * mOpen 18) is 9.8 px against a half-height of 13 — the outline stops being an opening and
   * becomes a tent, which is what it looked like on the first attempt. Physically the same
   * thing is true: when a mouth opens, the curve of the lips is largely taken up by the
   * opening, and what is left of a smile is the *corners* sitting higher than the middle of
   * the lower lip. That is `mCorner`, which is why it exists.
   *
   * So `mCurve` stays as a hint here — a third of its strength, and never more than 30 % of
   * the half-height — and the corners carry the expression. Being scaled by the opening for
   * the same reason: 9 px of lift is a lot on a shut mouth and nothing on a yawn.
   */
  // the corners' reach: a talking mouth's is gentler, or a smile cups into a V as it opens
  let reach = 9 + upH * 0.35;
  const hcap = upH * 0.3;
  const hardBow = Math.max(-hcap, Math.min(hcap, bow * 0.35));
  if (soft > 0) {
    // a talking smile keeps its line's whole bow while it is a sliver, and settles into a soft
    // D (bow up to most of the half-height, flat top, round bottom) as it opens
    const k = smooth01(upH / 6);
    const cap = upH * 0.8;
    const softBow = bow + (Math.max(-cap, Math.min(cap, bow)) - bow) * k;
    bow = hardBow + (softBow - hardBow) * soft;
    reach += (9 - 4 * k - reach) * soft;
  } else {
    bow = hardBow;
  }
  lift = m.mCorner * reach;
  // the same scale as `lift`, so ±1 means the same displacement whichever of the two says it
  asym = m.mCornerA * reach;
  // roundness pulls the width toward the height rather than setting it, so `mRound` can be
  // dialled in on top of any `mW` — a wide mouth going round is a gasp arriving, and a hard
  // assignment would make it jump
  // while talking the pull grows with the opening, so a round mouth leaves the line without a jump
  const rk = 1 - soft * (1 - smooth01(upH / 8));
  if (m.mRound > 0.001) halfW += (upH - halfW) * Math.min(1, m.mRound) * rk;
  // a gentle taper only: past ~2 the corners turn into points no stroke can round away
  exp2 = 1 + m.mTaper * (talk > 0 ? 0.5 : 1.2);

  c.save();
  /*
   * Teeth are subtracted, never painted.
   *
   * A paler band drawn on top of the fill is the same mistake the lids made before they
   * became clips: the glow pass blurs the whole frame, so a lighter shape inside a lit one
   * blooms into a smudge and the edge between them survives as a halo. Cutting the band out
   * leaves it unlit, which on this display *is* what a row of teeth looks like.
   *
   * Below roughly one grid cell the band cannot survive downsampling, so it is floored at
   * 4 px and faded out with the opening rather than being drawn at a size the grid will
   * turn into noise.
   */
  // a chatting mouth is too small for a band to read as teeth; it reads as a crack
  if (m.mTeeth > 0.05 && talk === 0) {
    const tb = Math.min(upH * 0.78, Math.max(4, upH * 0.36) * m.mTeeth);
    c.beginPath();
    c.rect(-BIG, -BIG, BIG * 2, BIG * 2);
    // even-odd against the enclosing rect: "everything except the band"
    for (let i = 0; i <= SEG; i++) {
      const th = (Math.PI * i) / SEG;
      const u = Math.cos(th);
      const p = prof(th);
      const x = midX(u);
      const y = midY(u) - upH * p;
      if (i) c.lineTo(x, y);
      else c.moveTo(x, y);
    }
    for (let i = SEG - 1; i >= 1; i--) {
      const th = (Math.PI * i) / SEG;
      const u = Math.cos(th);
      c.lineTo(midX(u), midY(u) - (upH - tb) * prof(th));
    }
    c.closePath();
    c.clip('evenodd');
  }

  // Filled and then stroked with round joins: the stroke rounds every corner the profile can
  // make — a tapered yawn's lens tips included — to a radius of half its width.
  outline(c, upH, loH);
  c.fillStyle = main;
  c.fill();
  c.strokeStyle = main;
  c.lineJoin = 'round';
  c.lineWidth = SOFT;
  c.stroke();

  // The tongue is the one part painted on top, and it may be: it is the accent colour over
  // the main one, two brights, so there is no dark edge for the glow to find. Clipped to the
  // outline so it stays in the mouth.
  if (m.mTongue > 0.05) {
    outline(c, upH, loH);
    c.clip();
    const ry = Math.max(3, loH * 0.46 * m.mTongue);
    c.fillStyle = acc;
    c.beginPath();
    c.ellipse(midX(0), midY(0) + loH * 0.46, halfW * 0.46, ry, 0, 0, 7);
    c.fill();
  }

  c.restore();
}
