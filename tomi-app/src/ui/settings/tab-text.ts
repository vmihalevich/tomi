import { S, applyFont } from '@/settings/store';
import { FONTS } from '@/config/fonts';
import { t } from '@/i18n';
import { gridSelect, toggle, range } from '../controls';

/** TEXT: font and typography of replies and input. */
export function buildText(p: HTMLElement): void {
  toggle(p, t('crisp'), () => S.textOverlay, (v) => (S.textOverlay = v));
  gridSelect(p, t('font'),
    // the sample doubles as the script note: a face without Cyrillic shows Latin only
    FONTS.map((f) => ({ k: f.k, l: f.n, sub: f.cyr ? 'Aa Бб 123' : 'Aa 123', ff: f.f, raw: true })),
    () => S.font,
    (v) => {
      S.font = v;
      applyFont();
    },
  );
  range(p, t('txtSize'), 0.6, 2, 0.05, () => S.txtScale, (v) => (S.txtScale = v), (v) => `${Math.round(v * 100)}%`);
  gridSelect(p, t('textLife'),
    [3, 5, 7, 10, 30].map((k) => ({ k, l: `${k} s` })).concat({ k: 0, l: '∞' }),
    () => S.textLife, (v) => (S.textLife = v), true);
}
