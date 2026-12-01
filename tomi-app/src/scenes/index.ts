import { register, sceneIds, setScene, currentScene, bindSceneHook, bindTapNotifier } from './registry';
import { app } from '@/app/state';
import { WIDGETS } from './widgets';
import { WIDGETS_EXTRA } from './widgets-extra';
import { SKY_WIDGETS } from './sky';
import { APPS } from './apps';
import { BREATHE_APPS } from './breathe';
import { SKETCH_APPS } from './sketch';
import { VINYL_APPS } from './vinyl';
import { READER_APPS, bindReaderHome } from './reader';
import { GAMES } from './games';
import { GAMES_EXTRA } from './games-extra';
import { SCREENS } from './screens';
import { SCREENS_EXTRA } from './screens-extra';
import { BONSAI_SCREENS } from './bonsai';
import { PONDER_SCREENS } from './ponder';
import { WINDOW_SCREENS } from './window';
import { noteSceneEnter, noteSceneTap, type SceneOpener } from './signals';
import { sceneReleaseFace } from './face-link';
import { bindSceneHome, noteSceneOpener, startSceneClock, stopSceneClock } from './autoreturn';
import { bindActivityOpener, bindActivityHome } from './activities';
import { wxPrime } from './weather-source';

register(
  ...WIDGETS, ...WIDGETS_EXTRA, ...SKY_WIDGETS,
  ...APPS, ...BREATHE_APPS, ...SKETCH_APPS, ...VINYL_APPS, ...READER_APPS,
  ...GAMES, ...GAMES_EXTRA,
  ...SCREENS, ...SCREENS_EXTRA, ...BONSAI_SCREENS, ...PONDER_SCREENS, ...WINDOW_SCREENS,
);

/** 'text' is drawn by the UI layer, not the registry — it's the typewriter demo. */
const VIRTUAL = ['face', 'text'];

const listeners: ((id: string) => void)[] = [];
export function onSceneChange(fn: (id: string) => void): void {
  listeners.push(fn);
}

bindTapNotifier(noteSceneTap);
bindSceneHome(() => {
  showScene('face');
});
bindActivityOpener((id, by) => showScene(id, by));
bindActivityHome(() => {
  showScene('face');
});
bindReaderHome(() => {
  showScene('face');
});

/**
 * The sky, asked for once, from here.
 *
 * `behaviour/signals.ts` polls `/api/weather` on a quarter-hour timer of its own and
 * suppresses that poll for fifteen minutes whenever `publishWeather` is called — which
 * `weather-source.ts` does at the end of every successful fetch. Priming from the scene
 * layer at boot is what makes that suppression actually cover the first request instead of
 * racing it: the widget's fetch goes out first, the reading lands, and the behaviour layer's
 * own poll never has a window to fire in. See the handoff note — with this in place that
 * poll is dead weight and can go.
 */
wxPrime();

/**
 * Who put the current scene on screen.
 *
 * A module-level variable rather than an argument threaded through `setScene`, because
 * `registry.ts` must not gain an import and its hook signature is the only channel there is.
 * Safe because `showScene` is the only caller of `setScene`, and it assigns this immediately
 * before calling it.
 */
let lastBy: SceneOpener = 'user';

/**
 * Everything that has to happen on *every* transition, including into 'face'.
 *
 * The face hand-back is the load-bearing one. A scene claims the face at `PRIORITY.scene`,
 * and before this hook existed nothing released that claim — `releaseFace` had no call site
 * anywhere in the app — so a game closed on a loss left the bot looking defeated until
 * something else happened to claim it, and the neutral drift could not, because the drift
 * only moves a face that is already neutral.
 */
bindSceneHook((next, prev) => {
  if (prev) sceneReleaseFace();
  noteSceneEnter(next?.id ?? app.scene, next?.kind ?? 'face', lastBy);
  if (next) startSceneClock();
  else stopSceneClock();
});

/**
 * Switch the content zone. 'face' means "give the face the whole screen".
 * Returns false for an unknown id so callers (slash commands, the model) can complain.
 *
 * `by` decides how patient the auto-return is with it: a screen the person asked for is
 * theirs to leave open, a screen the model opened unprompted goes away in ninety seconds,
 * and one Tomi started for itself goes away twenty seconds after it finishes. Only
 * `ui/chat.ts` can pass 'model', and it does not yet — see the handoff note; 'self' comes
 * from `scenes/activities.ts` and nowhere else.
 */
export function showScene(ask: string, by: SceneOpener = 'user'): boolean {
  const { id, param } = resolveScene(ask);
  if (!id) return false;
  app.scene = id;
  // 'face' is nobody's activity: going home must not leave the previous opener in place, or
  // the *next* scene inherits a window that was never meant for it
  lastBy = id === 'face' ? 'user' : by;
  noteSceneOpener(lastBy);
  setScene(id);
  if (param) currentScene()?.arg?.(param);
  for (const fn of listeners) fn(id);
  return true;
}

/**
 * "clockD", "/widget clockd" and "timer 10" all name a scene: ids match regardless of case,
 * and whatever follows the id after a space or a colon goes to the scene's `arg`.
 */
function resolveScene(ask: string): { id: string | null; param: string } {
  const s = ask.trim();
  const cut = s.search(/[\s:]/);
  const head = (cut < 0 ? s : s.slice(0, cut)).toLowerCase();
  const param = cut < 0 ? '' : s.slice(cut + 1).trim();
  const id = [...VIRTUAL, ...sceneIds()].find((k) => k.toLowerCase() === head) ?? null;
  return { id, param };
}

/** catalogues handed to the model in the system prompt */
export const AI_WIDGETS = sceneIds('widget');
export const AI_APPS = sceneIds('app');
export const AI_GAMES = sceneIds('game');
export const AI_SCREENS = [...sceneIds('screen'), 'face'];

export * from './registry';
