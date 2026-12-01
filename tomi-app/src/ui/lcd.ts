import { onEmotion } from '@/core/loop';
import { getEmotion } from '@/face/state';
import { S } from '@/settings/store';
import { onNeeds } from '@/behaviour/needs';
import { NEEDS } from '@/behaviour/needs-model';
import { need } from './dom';

type Names = Partial<Record<string, string>>;

// one chunk per language, fetched for the language in use only; a reload switches it
const TABLES = import.meta.glob<{ default: Names }>('./lcd-names/*.ts');

/**
 * The corner LCD chip: the face on screen, in the user's language, and three pips for energy,
 * company and fun. An emotion the table does not know yet shows its code name, so a new face
 * never leaves the chip blank.
 */
export function initLcd(): void {
  const txt = need('lcdTxt');
  let names: Names = {};
  const paint = (): void => {
    const id = getEmotion();
    const name = names[id] ?? id.replace(/_/g, ' ').toLowerCase();
    if (txt.textContent !== name) txt.textContent = name;
  };
  onEmotion(paint);
  paint();

  const pips = [...need('lcdNeeds').children] as HTMLElement[];
  onNeeds((n) => {
    [n.energy, n.social, n.fun].forEach((v, i) => {
      const pip = pips[i];
      if (!pip) return;
      // never quite empty: a bare pip reads as a missing one
      pip.style.setProperty('--lv', String(Math.max(0.12, Math.min(1, v)).toFixed(2)));
      pip.classList.toggle('low', v < NEEDS.low);
    });
  });
  void TABLES[`./lcd-names/${S.lang}.ts`]?.().then((m) => {
    names = m.default;
    paint();
  });
}
