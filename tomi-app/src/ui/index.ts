import { S } from '@/settings/store';
import { app } from '@/app/state';
import { setTextRenderer } from '@/core/loop';
import { setStageHooks, stage } from '@/core/layout';
import { onSceneChange } from '@/scenes';
import { bindInput, initCanvasInput } from '@/app/input';
import { dom } from './dom';
import { initA11y, reduceMotion } from './a11y';
import { setStatus } from './status';
import { t } from '@/i18n';
import { initChat, toggleVoice } from './chat';
import { drawReply, drawEcho, dismissReply, replyCaptionHeight, replyEcho } from './reply';
import { placeKeys, hideQuick } from './quickbar';
import { conversing } from './convo';
import { drawDemo, resetDemo } from './demo-text';
import { startOnboarding } from './onboarding';
import { watchCase } from './soft-case';
import { initLcd } from './lcd';
import type { TextMode } from './typewriter';

/**
 * The settings panel and the debug console are ~35 kB and ~5 kB gzipped, they are the only
 * remaining importers of GSAP, and neither is needed to draw a face — so they are fetched on
 * the first click instead of at boot.
 *
 * The shims assign to `onclick` rather than adding a listener, which is what makes this safe:
 * `buildSettings()` and `buildDebug()` assign the real handler to the same property, so the
 * shim replaces itself. With addEventListener the second click would toggle twice — close via
 * the real handler, reopen via the shim.
 */
function armPanels(): void {
  dom.btnCfg.onclick = () => {
    void import('./settings/panel').then((m) => {
      m.buildSettings();
      m.openCfg();
    });
  };
  dom.btnDbg.onclick = () => {
    void import('./debug-cli').then((m) => {
      m.buildDebug();
      dom.btnDbg.click(); // the real handler now owns the button; let it do the opening
    });
  };
}

/** the content zone shows a live reply, the last one dimmed, or the canned demo text */
function drawText(c: CanvasRenderingContext2D | null, now: number, mode: TextMode): void {
  if (!app.chatActive && app.scene === 'face') {
    if (c) drawEcho(c, now, mode);
    return;
  }
  // faded out: nothing is painted, so the typed reply's mouth does not start ahead of its words
  const a = c ? stage.textAlpha : 1;
  const cc = a > 0.01 ? c : null;
  if (cc) cc.globalAlpha = a;
  // the reveal starts while the text is still fading in, so the first word is not held back
  if (app.chatActive) drawReply(cc, now, mode, a < 0.25);
  else drawDemo(cc, now, mode);
  if (cc) cc.globalAlpha = 1;
}

export function initUI(): void {
  setTextRenderer(drawText);
  setStageHooks({
    conversing,
    captionHeight: replyCaptionHeight,
    // the keys belong to the reply: they fade with its dimmed echo and leave with the
    // conversation (a scene's own keys are not the reply's, so a scene is left alone)
    echo: (keep) => {
      const on = replyEcho(keep);
      if (!keep && !on && dom.qbar.classList.contains('dim') && app.scene === 'face') hideQuick();
      dom.qbar.classList.toggle('dim', on);
      return on;
    },
    placeKeys,
  });
  // the status line sits above the dock, whose height changes with the quick bar
  new ResizeObserver(() => {
    document.documentElement.style.setProperty('--dock-h', `${dom.dock.offsetHeight}px`);
  }).observe(dom.dock);

  armPanels();
  initChat();
  initLcd();

  bindInput({
    dismissReply,
    toggleVoice,
    revealDebug: () => {
      dom.btnDbg.classList.add('rev');
      if (app.voiceMode) toggleVoice();
      setStatus(t('dbgUnlocked'), 2500);
    },
  });
  initCanvasInput();

  // the TEXT DEMO scene restarts its typewriter each time it's selected
  onSceneChange((id) => {
    if (id === 'text') resetDemo();
  });

  // labels, live regions and the RTL direction of the text zones
  initA11y();
  watchCase(dom.qbar);
  watchCase(dom.status);

  // CSS, not GSAP: these two tweens were the whole reason the library was on the critical
  // path, and the settings panel — which does need it — is the only importer left. See the
  // keyframes in styles/dock.css for why the class-based version lands on the same values.
  if (!reduceMotion()) {
    dom.btnDbg.classList.add('introDrop');
    dom.btnCfg.classList.add('introDrop', 'stg');
    dom.btnVoice.classList.add('introDrop', 'stg');
    dom.lcd.classList.add('introDrop');
    dom.form.classList.add('introRise');
  }

  // ask for a profile once; it can be redone any time from settings. The flag is set by the
  // flow itself — marking it here lost onboarding for good if the first question was reloaded
  if (!S.onboarded) setTimeout(startOnboarding, 1400);
}
