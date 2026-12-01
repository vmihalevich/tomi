import { S } from '@/settings/store';
import { t, langTag, type TKey } from '@/i18n';
import { showScene } from '@/scenes';
import { openReader } from '@/scenes/reader';
import {
  readingBase, readingMax, readingStats, noteManualBase, schedulePush, syncReading, onReadingChange,
} from '@/reading/progress';
import { MIN_WPM } from '@/reading/progression';
import { el } from '../dom';
import { icon } from '../icons';
import { gridSelect, toggle, range, onRefresh, refreshControls } from '../controls';
import { closeCfg } from './panel';

function shortDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat(langTag(), { day: 'numeric', month: 'short' }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

const signed = (n: number): string => (n > 0 ? `+${n}%` : n < 0 ? `−${-n}%` : '0%');

/** READING: how the trainer shows text, its speed, and the two ways into it. */
export function buildReading(p: HTMLElement): void {
  gridSelect(p, t('rdMode'),
    [
      { k: 'auto' as const, l: t('rdModeAuto') },
      { k: 'rsvp' as const, l: t('rdModeRsvp') },
      { k: 'pacer' as const, l: t('rdModePacer') },
    ],
    () => S.readMode,
    (v) => {
      S.readMode = v;
      schedulePush();
    },
    true,
  );

  const rng = range(p, t('rdSpeed'), MIN_WPM, readingMax(), 5, readingBase, (v) => {
    S.readWpm = v;
    noteManualBase();
  }, (v) => t('rdWpm', { n: Math.round(v) }));
  const inp = rng.querySelector('input');
  // the ceiling follows the age, which the PROFILE tab or a sign-in can change
  onRefresh(() => {
    if (inp) inp.max = String(readingMax());
  });

  toggle(p, t('rdAuto'), () => S.readAuto, (v) => {
    S.readAuto = v;
    schedulePush();
  });
  toggle(p, t('rdReply'), () => S.replyMode === 'word', (v) => (S.replyMode = v ? 'word' : 'type'));

  gridSelect(p, t('rdLang'),
    [
      { k: 'auto' as const, l: t('rdLangAuto') },
      { k: 'ru' as const, l: 'Русский' },
      { k: 'en' as const, l: 'English' },
    ],
    () => S.readLang,
    (v) => (S.readLang = v),
    true,
  );

  const grid = el('div', 'gs-grid', p);
  const go = (kind: 'train' | 'check', label: string): void => {
    const b = el('button', kind === 'train' ? 'gs-primary' : '', grid);
    b.type = 'button';
    const name = el('b', '', b, label);
    if (kind === 'train') name.prepend(icon('play', true));
    b.onclick = () => {
      openReader(kind);
      // a scene already on screen is not re-entered by showScene, so step off it first
      showScene('face');
      showScene('reader');
      closeCfg();
    };
  };
  go('train', t('rdStart'));
  go('check', t('rdCheck'));

  const stats = el('div', 'ccard', p);
  const row = (k: TKey): HTMLElement => {
    const r = el('div', 'crow', stats);
    el('span', 'k', r, t(k));
    return el('span', 'v', r);
  };
  const vals = [row('rdKBase'), row('rdKCheck'), row('rdKWeek')];
  const paint = (): void => {
    const s = readingStats();
    vals[0].textContent = t('rdVBase', { n: s.base });
    vals[1].textContent = s.calibrated !== null && s.checkAt
      ? t('rdVCheck', { n: s.calibrated, date: shortDate(s.checkAt) })
      : t('rdVNoCheck');
    vals[2].textContent = s.week.sessions
      ? t('rdVWeek', {
        n: s.week.sessions,
        pct: s.week.total ? Math.round((s.week.correct / s.week.total) * 100) : 0,
        delta: signed(s.week.deltaPct ?? 0),
      })
      : t('rdVNone');
  };
  onRefresh(paint);
  onReadingChange(refreshControls);

  el('div', 'cnote', p, t('rdNote'));
}

/** Opening the tab is the moment to pick up progress made on another device. */
export function showReading(): void {
  void syncReading().then(refreshControls);
}
