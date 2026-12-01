import { t } from '@/i18n';
import { EMOTIONS, EMOTION_NAMES, variantCount } from '@/face/emotions';
import { queueEmotions } from '@/core/loop';
import { getEmotion } from '@/face/state';
import { SOUNDS, playSnd, SOUND_NAMES } from '@/audio/sounds';
import { showScene } from '@/scenes';
import { showAnswer } from './reply';
import { setStatus } from './status';
import type { CmdHint } from './quickbar';

export const clearHistory = { fn: () => {} };

export function cmdHints(): CmdHint[] {
  return [
    { c: '/emotion', d: t('cdE'), arg: true },
    { c: '/widget', d: t('cdW'), arg: true },
    { c: '/app', d: t('cdA'), arg: true },
    { c: '/game', d: t('cdG'), arg: true },
    { c: '/screen', d: t('cdS'), arg: true },
    { c: '/show-text', d: t('cdT'), arg: true },
    { c: '/sound', d: t('cdSo'), arg: true },
    { c: '/clear', d: t('cdC') },
  ];
}

export function handleCommand(msg: string): void {
  const sp = msg.indexOf(' ');
  const cmd = (sp < 0 ? msg : msg.slice(0, sp)).slice(1).toLowerCase();
  const arg = sp < 0 ? '' : msg.slice(sp + 1).trim();

  switch (cmd) {
    case 'emotion': {
      const n = arg.toUpperCase();
      if (EMOTIONS[n]) queueEmotions([{ name: n, sec: 0 }]);
      else {
        // variant keys exist only in dev builds (face/emotions.ts), so only there is a range worth naming
        const base = n.replace(/-V\d+$/, '');
        const k = import.meta.env.DEV && EMOTION_NAMES.includes(base) ? variantCount(base) : 0;
        setStatus(k ? `${t('cmdNoEmo')}: ${base} v0–v${k - 1}` : t('cmdNoEmo'), 4000);
      }
      return;
    }
    case 'widget':
    case 'app':
    case 'game':
    case 'screen':
      if (!showScene(arg)) setStatus(t('cmdNoScene', { cmd }), 2500);
      return;

    case 'show-text':
    case 'text':
      if (arg) showAnswer(arg, getEmotion());
      return;

    case 'sound':
      if (arg in SOUNDS) playSnd(arg);
      else setStatus(t('cmdSounds', { list: SOUND_NAMES.join(', ') }), 4000);
      return;

    case 'clear':
      clearHistory.fn();
      setStatus(t('cmdCleared'), 2000);
      return;

    default:
      setStatus(t('cmdNoCmd'), 2500);
  }
}
