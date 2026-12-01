import { limits } from './limits';
import { models } from './models';
import type { Render } from './types';

/** One page, two independent editors — they share nothing but the screen. */
export const settings: Render = async (root) => {
  root.innerHTML = '<div id="sec-models"></div><div id="sec-limits"></div>';
  await Promise.all([
    models(root.querySelector<HTMLElement>('#sec-models')!),
    limits(root.querySelector<HTMLElement>('#sec-limits')!),
  ]);
};
