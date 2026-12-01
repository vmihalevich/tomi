/** The spring's own numbers, as data; `Spring.step()` in `spring.ts` reads them from here. */
export const SPRING = {
  /** natural frequency at `rate` 1, rad/s */
  omega: 11.4,
  /** damping ratio when a spring sets none: 1 is critical, below it overshoots */
  zeta: 0.57,
  /** `rate` comes from emotion data, so it is clamped rather than trusted */
  rateClamp: [0.2, 4.8],
  /** largest ω·dt one integration substep may take; above ~0.5 a stiff spring rings */
  maxStep: 0.35,
} as const;
