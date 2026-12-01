import { AI_WIDGETS, AI_APPS, AI_GAMES, AI_SCREENS, showScene } from '@/scenes';
import { t, type TKey } from '@/i18n';
import { el } from '../dom';
import { cmdHints } from '../commands';
import { closeCfg } from './panel';

/**
 * WHAT I CAN DO: the catalogues, read from the registry rather than restated here.
 * A scene added to `src/scenes` shows up in this list on its own; a list kept by hand
 * would start lying the day someone forgets to update it.
 */

const SECTIONS: [TKey, string[]][] = [
  ['abWidgets', AI_WIDGETS],
  ['abApps', AI_APPS],
  ['abGames', AI_GAMES],
  ['abScreens', AI_SCREENS],
];

/** `sc_<id>` in i18n; a scene added without a name falls back to its id. */
const sceneName = (id: string): string => t(`sc_${id}` as TKey) ?? id;

export function buildAbilities(p: HTMLElement): void {
  for (const [label, ids] of SECTIONS) {
    if (!ids.length) continue;
    const box = el('div', '', p);
    el('label', 'glabel', box, t(label));
    const grid = el('div', 'gs-grid c3', box);

    for (const id of ids) {
      const b = el('button', '', grid);
      b.type = 'button';
      el('b', '', b, sceneName(id));
      // the id is what a command takes, so it stays exactly as typed
      el('small', '', b, id).dataset.raw = '';
      b.onclick = () => {
        showScene(id);
        closeCfg();
      };
    }
  }

  const cmds = el('div', '', p);
  el('label', 'glabel', cmds, t('cmd'));
  const list = el('div', 'clist', cmds);

  for (const c of cmdHints()) {
    const row = el('div', 'tgl static', list);
    el('span', 'cmd', row, c.c);
    el('span', 'desc', row, c.d);
  }

  el('div', 'cnote', p, t('abNote'));
}
