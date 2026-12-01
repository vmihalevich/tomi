import './styles/fonts.css';
import './styles/base.css';
import './styles/dock.css';
import './styles/settings.css';
import './styles/debug.css';

import { sizeAll } from '@/core/canvas';
import { watchKeyboard } from '@/core/viewport';
import { setRes } from '@/core/grid';
import { startLoop, selectEmotion } from '@/core/loop';
import { S, setTheme, applyFont } from '@/settings/store';
import { watchBattery } from '@/platform/battery';
import '@/scenes'; // side effect: registers every scene
import { loadLang } from '@/i18n';
import { initUI } from '@/ui';
import { initTelemetry } from '@/telemetry';
import { startEmotionCycle } from '@/dev/emotion-cycle';
import { startEmotionReview } from '@/dev/emotion-review';
import { startSpeechLab } from '@/dev/speech-lab';

async function boot(): Promise<void> {
  setTheme(S.theme);
  applyFont();
  sizeAll();
  setRes(S.res, true);
  watchBattery();

  /*
   * The face starts drawing before the dictionary arrives.
   *
   * Nothing about rendering a face is localised, and the loop already tolerates a missing
   * text renderer (`drawText` is optional, and with no reply and no scene it is never
   * called). Behind the await, a reader of any of the fourteen non-English languages waited
   * a network round trip on a blank screen before the first frame: 345 ms cold against
   * 182 ms once the chunk was cached, on a local server — a real connection is worse.
   */
  selectEmotion('NEUTRAL');
  startLoop();

  // The interface itself is built from the dictionary once, so the chosen language does have
  // to be here before initUI(). English is bundled; anything else is one fetch. A failure is
  // deliberately swallowed — t() falls back to English key by key, so an offline first switch
  // shows English rather than an empty interface.
  await loadLang(S.lang).catch(() => {
    /* the fallback chain in t() covers it */
  });

  initUI();
  initTelemetry();

  // debounced: iOS fires resize repeatedly through a rotation, and sizeAll reallocates buffers
  let t: ReturnType<typeof setTimeout>;
  addEventListener('resize', () => {
    clearTimeout(t);
    t = setTimeout(sizeAll, 150);
  });
  watchKeyboard(sizeAll);

  if (!startEmotionReview()) startEmotionCycle();
  startSpeechLab();
}

void boot();
