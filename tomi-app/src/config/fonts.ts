interface FontDef {
  k: string;
  n: string;
  /** css family, quoted; a sans face carries its own fallback ahead of the monospace one */
  f: string;
  cyr: boolean;
  /** pixel font — needs a smaller size and ignores weight */
  px?: boolean;
}

export const FONTS: FontDef[] = [
  { k: 'rubik', n: 'Rubik', f: '"Rubik",system-ui,sans-serif', cyr: true },
  { k: 'golos', n: 'Golos Text', f: '"Golos Text",system-ui,sans-serif', cyr: true },
  { k: 'onest', n: 'Onest', f: '"Onest",system-ui,sans-serif', cyr: true },
  { k: 'jetbrains', n: 'JetBrains Mono', f: '"JetBrains Mono"', cyr: true },
  { k: 'ibm', n: 'IBM Plex Mono', f: '"IBM Plex Mono"', cyr: true },
  { k: 'fira', n: 'Fira Code', f: '"Fira Code"', cyr: true },
  { k: 'roboto', n: 'Roboto Mono', f: '"Roboto Mono"', cyr: true },
  { k: 'source', n: 'Source Code Pro', f: '"Source Code Pro"', cyr: true },
  { k: 'ubuntu', n: 'Ubuntu Mono', f: '"Ubuntu Mono"', cyr: true },
  { k: 'pt', n: 'PT Mono', f: '"PT Mono"', cyr: true },
  { k: 'anon', n: 'Anonymous Pro', f: '"Anonymous Pro"', cyr: true },
  { k: 'press', n: 'Press Start 2P', f: '"Press Start 2P"', cyr: true, px: true },
  { k: 'vt', n: 'VT323', f: '"VT323"', cyr: false, px: true },
];

export const FALLBACK = 'ui-monospace,Menlo,monospace';
