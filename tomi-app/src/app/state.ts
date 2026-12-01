/** Cross-cutting runtime flags. Deliberately tiny — anything bigger belongs to a module. */
export const app = {
  /** active content scene id, or 'face' when the face has the screen to itself */
  scene: 'face',
  /** a reply is being typed out on screen */
  chatActive: false,
  /** waiting on the model */
  busy: false,
  /** TTS is playing — drives the mouth */
  speaking: false,
  /** voice-only mode (double-tap) */
  voiceMode: false,
  /** onboarding conversation in progress */
  onboarding: false,

  // debug
  paused: false,
  slowMo: false,
  idleBlink: true,
  fps: 0,
};
