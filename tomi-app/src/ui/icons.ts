/** Stroke icons for the chrome, one 24-unit grid and one stroke weight, coloured by `currentColor`. */
const PATHS = {
  close: 'M6 6l12 12M18 6L6 18',
  expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  collapse: 'M20 4l-6 6M14 5v5h5M4 20l6-6M10 19v-5H5',
  star: 'M12 3.8l2.5 5.1 5.6.8-4 3.9 1 5.6-5.1-2.7-5 2.7.9-5.6-4-3.9 5.6-.8z',
  trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  play: 'M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z',
} as const;

type IconName = keyof typeof PATHS;

const NS = 'http://www.w3.org/2000/svg';

export function icon(name: IconName, filled = false): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ico');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', PATHS[name]);
  if (filled) p.setAttribute('fill', 'currentColor');
  svg.appendChild(p);
  return svg;
}

/** Swap the icon inside a button without rebuilding the button. */
export function setIcon(btn: HTMLElement, name: IconName, filled = false): void {
  btn.querySelector('svg.ico')?.remove();
  btn.prepend(icon(name, filled));
}

/**
 * 5×5 dot glyphs for the settings tabs — the face's own LED grid in miniature, so the tab
 * list reads as part of the same device. Keyed by the tab id in ui/settings/panel.ts.
 */
const GLYPHS = {
  sys: ['#.#.#', '.###.', '##.##', '.###.', '#.#.#'],
  dsp: ['#####', '#...#', '#...#', '#####', '..#..'],
  fx: ['..#..', '..#..', '##.##', '..#..', '..#..'],
  col: ['..#..', '.###.', '#####', '#####', '.###.'],
  txt: ['#####', '..#..', '..#..', '..#..', '..#..'],
  face: ['#...#', '#...#', '.....', '#...#', '.###.'],
  ai: ['.#.#.', '#####', '#...#', '#####', '.#.#.'],
  voice: ['.###.', '.###.', '.###.', '#.#.#', '.###.'],
  prof: ['.###.', '.###.', '..#..', '.###.', '#####'],
  acc: ['.##..', '#..#.', '#..##', '#..#.', '.##..'],
  mem: ['#####', '#...#', '#.###', '#...#', '#####'],
  read: ['##.##', '#.#.#', '#.#.#', '#.#.#', '##.##'],
  can: ['..#..', '#####', '.###.', '.#.#.', '#...#'],
} as const;

export type GlyphName = keyof typeof GLYPHS;

export function glyph(name: GlyphName): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'glyph');
  svg.setAttribute('fill', 'currentColor');
  GLYPHS[name].forEach((row, y) => {
    [...row].forEach((c, x) => {
      if (c !== '#') return;
      const r = document.createElementNS(NS, 'rect');
      r.setAttribute('x', String(x * 4));
      r.setAttribute('y', String(y * 4));
      r.setAttribute('width', '3.4');
      r.setAttribute('height', '3.4');
      r.setAttribute('rx', '1');
      svg.appendChild(r);
    });
  });
  return svg;
}
