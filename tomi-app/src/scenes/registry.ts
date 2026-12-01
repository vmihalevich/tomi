/**
 * Everything the content zone can show — widgets, apps, games, ambient screens —
 * is a Scene. The loop only knows this interface; adding a scene means adding a
 * file and registering it, not editing a dispatch chain.
 *
 * This file has no imports, and must not gain any.
 *
 * `core/loop.ts` reaches it directly, and the loop is inside the cycle that already runs
 * between the render loop and the behaviour arbiter. A scene file imports
 * `scenes/face-link.ts`, which imports the arbiter — so the moment this module imports
 * anything that can reach a scene file, `register()` starts being called from inside the
 * cycle, before `registry` below has been initialised, and the app dies at load with
 * "cannot access 'registry' before initialization". Hence the hooks: whatever wants to know
 * about a scene change injects a function instead of being imported.
 */
export type SceneKind = 'widget' | 'app' | 'game' | 'screen';

export interface SceneCtx {
  /** the src layer, already transformed into logical 480x270 content space */
  c: CanvasRenderingContext2D;
  now: number;
  dt: number;
}

export interface Scene {
  id: string;
  kind: SceneKind;
  draw(ctx: SceneCtx): void;
  /** called when the scene becomes active */
  enter?(): void;
  /** called when another scene takes over */
  exit?(): void;
  /** canvas taps, in logical 480x270 coordinates */
  tap?(x: number, y: number): void;
  /**
   * "Do not take my screen away yet."
   *
   * True while the scene is mid-something the person set going and is waiting on: a
   * countdown running, a track playing, a hand of a game in play. Read once a second by
   * `scenes/autoreturn.ts`, and published to the behaviour layer as `sceneSignals.busy` so a
   * rule can tell a game being played from a screensaver left on.
   *
   * It must answer for the scene's own state and nothing else — a `hold` that consults the
   * clock or the user is a second auto-return policy.
   */
  hold?(): boolean;
  /** The scene draws its own way out, so the loop leaves off the close chip. */
  ownExit?: boolean;
  /** A key pressed while the scene is up; true when it was used. */
  key?(e: KeyboardEvent): boolean;
  /** Whatever followed the id when the scene was asked for — "timer 10" hands the timer "10". */
  arg?(param: string): void;
}

const registry = new Map<string, Scene>();

/**
 * Told about every tap that lands inside the content frame, before the scene sees it.
 *
 * Wired here rather than in `app/input.ts` because the input layer belongs to somebody else,
 * and rather than in each scene because "every scene remembers to report its taps" is a rule
 * that holds until the eleventh scene. Wrapping at registration means a scene cannot forget.
 */
let tapNotify: (() => void) | null = null;
export function bindTapNotifier(fn: () => void): void {
  tapNotify = fn;
}

export function register(...scenes: Scene[]): void {
  for (const s of scenes) {
    if (registry.has(s.id)) throw new Error(`duplicate scene id: ${s.id}`);
    const inner = s.tap;
    if (inner) {
      s.tap = (x, y) => {
        // `input.ts` forwards every pointerup on the canvas, including ones in the face zone
        // and outside the content rect entirely — several scenes wrote their own ±20 guard
        // against exactly that. Only a tap actually on the content counts as interaction.
        if (x >= 0 && x <= 480 && y >= 0 && y <= 270) tapNotify?.();
        inner.call(s, x, y);
      };
    }
    registry.set(s.id, s);
  }
}

export const sceneIds = (kind?: SceneKind): string[] =>
  [...registry.values()].filter((s) => !kind || s.kind === kind).map((s) => s.id);

let current: Scene | null = null;

/**
 * Told about every change, after `exit` and before `enter`.
 *
 * One hook, injected by `scenes/index.ts`: the signal channel and the face hand-back both
 * have to happen on *every* transition including into 'face', and putting them in
 * `showScene` instead would leave a way to change scene without them.
 */
type SceneHook = (next: Scene | null, prev: Scene | null) => void;
let hook: SceneHook | null = null;
export function bindSceneHook(fn: SceneHook): void {
  hook = fn;
}

/** 'face' is not a registered scene — it means "content zone is empty". */
export function setScene(id: string): void {
  if (current?.id === id) return;
  const prev = current;
  prev?.exit?.();
  current = registry.get(id) ?? null;
  hook?.(current, prev);
  current?.enter?.();
}

export const currentScene = (): Scene | null => current;
