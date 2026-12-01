import { S } from '@/settings/store';
import { t, langTag, dirAttr } from '@/i18n';
import { dom, need } from './dom';

/**
 * Everything Tomi says is painted into a canvas, where a screen reader cannot follow it.
 * The visually-hidden region below is the only copy of a reply that assistive tech can read,
 * so it has to be written to on every reply, not only on the ones that look important.
 */
let live: HTMLElement | null = null;

export function announce(text: string): void {
  if (!live || !text) return;
  // an identical string is not re-announced; a space forces the region to look changed
  if (live.textContent === text) live.textContent = `${text} `;
  else live.textContent = text;
}

export const reduceMotion = (): boolean =>
  matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Runs once at boot: labels, live regions and everything the markup cannot know statically. */
export function initA11y(): void {
  const dir = dirAttr();

  document.title = t('appTitle');
  document.documentElement.lang = langTag();
  document.documentElement.dir = 'ltr'; // the chrome stays LTR; only text zones flip

  live = need('srLive');
  live.setAttribute('aria-label', t('aReply'));

  // the status line already carries role/aria-live from the markup — it only needs direction
  dom.status.dir = dir;
  dom.dock.dir = dir;
  need('cfgBody').dir = dir;

  const label = (e: HTMLElement, text: string): void => {
    e.title = text;
    e.setAttribute('aria-label', text);
  };
  label(dom.btnCfg, t('ttSettings'));
  label(dom.btnVoice, t('ttVoiceMode'));
  label(dom.btnDbg, t('ttDebug'));
  label(dom.micBtn, t('ttVoice'));
  label(dom.sendBtn, t('ttSend'));

  dom.input.setAttribute('aria-label', t('aInput'));
  dom.input.lang = S.lang;
}
