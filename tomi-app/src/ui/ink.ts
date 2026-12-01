import { S, MAIN } from '@/settings/store';
import { hex2rgb, type RGB } from '@/config/themes';

/** The chrome's warm off-white (`--ink` in styles/base.css), for text painted on the canvas. */
const INK: RGB = hex2rgb('#f4efe8');

/**
 * Text colour on the canvas. On the crisp layer, text is read rather than looked at, so it is
 * ink with the theme kept for accents; rasterised into the grid it stays the theme colour,
 * because there it is part of the screen's own picture.
 */
export const textInk = (): RGB => (S.textOverlay ? INK : MAIN);
