import { SPRING } from '@/core/spring-model';

const [LO, HI] = SPRING.rateClamp;

/**
 * Damped spring with a per-instance speed (`rate`) and damping ratio (`zeta`). Rate scales the
 * natural frequency only, so a fast spring overshoots exactly as much as a slow one with the
 * same `zeta`. Long frames are substepped: semi-implicit Euler rings once ω·dt nears 1.
 */
export class Spring {
  x: number;
  v = 0;
  t: number;
  /** speed multiplier on the natural frequency; per instance because parts of one face differ */
  rate = 1;
  /** damping ratio; 1 settles without overshoot, ~0.6 lands with a small follow-through */
  zeta: number = SPRING.zeta;

  constructor(x: number) {
    this.x = x;
    this.t = x;
  }

  step(dt: number): void {
    const m = this.rate < LO ? LO : this.rate > HI ? HI : this.rate;
    const w = SPRING.omega * m;
    const n = Math.max(1, Math.ceil((w * dt) / SPRING.maxStep));
    const h = dt / n;
    const k = w * w * h;
    const decay = Math.exp(-2 * this.zeta * w * h);
    for (let i = 0; i < n; i++) {
      this.v += (this.t - this.x) * k;
      this.v *= decay;
      this.x += this.v * h;
    }
  }
}
