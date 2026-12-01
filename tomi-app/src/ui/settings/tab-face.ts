import { openMedia, release, setAllowed } from '@/platform/senses';
import { S, save } from '@/settings/store';
import { refreshOverlayGate, familyCounts } from '@/behaviour';
import { wxCanLocate, wxLocate } from '@/scenes/weather-source';
import { HEAD_GROUPS, HEAD_LABEL, SHELL_COUNT, type HeadKey } from '@/face/head-shell';
import { t } from '@/i18n';
import { el } from '../dom';
import { setStatus } from '../status';
import { toggle, range, gridSelect, onRefresh, refreshControls } from '../controls';

/** FACE: size & layout, visible features, and how alive it acts on its own. */
export function buildFace(p: HTMLElement): void {
  range(p, t('faceScale'), 0.5, 2, 0.05, () => S.faceScale, (v) => (S.faceScale = v), (v) => `${v.toFixed(2)}×`);
  toggle(p, t('split'), () => S.split, (v) => (S.split = v));

  const feat = el('div', '', p);
  el('label', 'glabel', feat, t('feat'));
  toggle(feat, t('eBrows'), () => S.showBrows, (v) => (S.showBrows = v));
  toggle(feat, t('eMouth'), () => S.showMouth, (v) => (S.showMouth = v));
  toggle(feat, t('eCheeks'), () => S.showBlush, (v) => (S.showBlush = v));

  buildHeadShell(p);

  const bhv = el('div', '', p);
  el('label', 'glabel', bhv, t('bhv'));
  toggle(bhv, t('eBob'), () => S.headBob, (v) => (S.headBob = v));
  toggle(bhv, t('idleEmotes'), () => S.idleEmotes, (v) => (S.idleEmotes = v));
  toggle(bhv, t('proactiveLbl'), () => S.proactive, (v) => (S.proactive = v));
  toggle(bhv, t('autoSleep'), () => S.autoSleep, (v) => (S.autoSleep = v));
  el('div', 'cnote', bhv, t('proactiveNote'));

  buildOverlayLayer(p);
  buildLiving(p);
  buildPrivacy(p);
}

/** Both switches gate the device itself (platform/senses.ts); off stops what is running. */
function buildPrivacy(parent: HTMLElement): void {
  const box = el('div', '', parent);
  el('label', 'glabel', box, t('privLbl'));
  toggle(box, t('privMic'), () => S.allowMic, (v) => setAllowed('mic', v));
  toggle(box, t('privCam'), () => S.allowCam, (v) => setAllowed('cam', v));
  el('div', 'cnote', box, t('privNote'));
}

/**
 * Which body the face sits in.
 *
 * One value out of sixteen, so it is a grid and not a switch — and four grids rather than one
 * of sixteen cells, because "robot", "animal" and "being" are the three questions a person is
 * actually choosing between and a flat wall of sixteen names makes them read the whole list.
 * `none` stands alone above them: it is the default, it is what the app looked like before
 * this existed, and it is not one of the animals.
 *
 * Nothing here knows there are fifteen shells. The groups and their labels come from the
 * registry (`face/head-shell.ts`) and the count in the note comes from it too, for the same
 * reason the overlay switches read their counts from the catalogue: a number typed into the
 * panel is a number that is wrong the day someone adds a shell, and wrong quietly.
 */
function buildHeadShell(parent: HTMLElement): void {
  const box = el('div', '', parent);
  el('label', 'glabel', box, t('headLbl'));

  const pick = (label: string, ids: readonly HeadKey[], cols3: boolean): void => {
    gridSelect(
      box,
      label,
      ids.map((k) => ({ k, l: t(HEAD_LABEL[k]) })),
      () => S.head,
      (v) => (S.head = v),
      cols3,
    );
  };

  // the off cell on its own row, in the two-column grid, so it reads as this block's OFF
  // rather than as the first robot
  pick('', ['none'], false);
  for (const g of HEAD_GROUPS) pick(t(g.label), g.ids, true);

  el('div', 'cnote', box, t('headNote', { n: SHELL_COUNT }));
}

/**
 * The overlay layer's own switches.
 *
 * The layer shipped with no control at all, riding on `idleEmotes` — which is a switch about
 * micro-expressions and says nothing about whether it is raining. Five switches, because the
 * families are genuinely different things and the complaint they answer is specific: the
 * gestures are usually welcome and the full-frame weather is what people find distracting.
 *
 * The counts are not decoration. A switch labelled WEATHER over a catalogue that grows every
 * month should say how much it is switching off, and the number is read from the catalogue
 * (see behaviour/overlay-families.ts) rather than typed here, so it cannot go stale.
 *
 * Flipping any of them calls `refreshOverlayGate`: the ambient layer rewrites itself twice a
 * second and would correct on its own, but a claimed gesture can be holding the channel for
 * ninety seconds, and a switch that visibly does nothing for a minute and a half reads as
 * broken.
 */
function buildOverlayLayer(parent: HTMLElement): void {
  const n = familyCounts();
  const box = el('div', '', parent);
  el('label', 'glabel', box, t('ovlLbl'));

  const gate = (set: (v: boolean) => void) => (v: boolean) => {
    set(v);
    refreshOverlayGate();
  };

  toggle(box, t('ovlOn'), () => S.overlays, gate((v) => (S.overlays = v)));

  const fams = el('div', '', box);
  // the three families and the acts all hang off the master switch; showing them greyed is
  // more honest than hiding them, which would make the master look like it deleted features
  onRefresh(() => {
    fams.style.opacity = S.overlays ? '1' : '0.4';
    fams.style.pointerEvents = S.overlays ? '' : 'none';
    // A model reply may have changed one of these (they are on the settings allow-list), and
    // that arrives here rather than through the setters above: `onSettingsApplied` feeds the
    // same `refreshControls` this handler hangs off. `setOverlays` only moves fade targets,
    // so running the gate on every panel refresh costs a filter over at most four ids.
    refreshOverlayGate();
  });

  const count = (key: 'ovlWorn' | 'ovlWeather' | 'ovlProps', k: number): string =>
    k ? `${t(key)} · ${k}` : t(key);

  toggle(fams, count('ovlWorn', n.worn), () => S.ovlWorn, gate((v) => (S.ovlWorn = v)));
  toggle(fams, count('ovlWeather', n.weather), () => S.ovlWeather, gate((v) => (S.ovlWeather = v)));
  toggle(fams, count('ovlProps', n.props), () => S.ovlProps, gate((v) => (S.ovlProps = v)));
  toggle(fams, t('ovlActs'), () => S.ovlActs, gate((v) => (S.ovlActs = v)));

  el('div', 'cnote', box, t('ovlNote'));
}

/**
 * Living mode: the eyes, the self-started activities, when it nods off, and the two senses
 * (weather, room sound).
 *
 * Separate controls rather than one, because they answer unrelated objections and folding
 * them together would mean somebody who does not want to be watched also loses the drawings.
 * The senses sit below the local-only note on purpose: weather goes over the network and the
 * microphone is a permission, so neither belongs under "nothing leaves the device".
 * The gaze switch in particular earns its place twice: "it follows my mouse" is a real thing
 * to dislike, and it is the switch you want before recording the screen.
 *
 * The delay is a grid rather than a slider on purpose. The auto setting is a *draw* — five to
 * fifteen minutes, redrawn on every waking, less after dark — and there is no position on a
 * slider that means "a range". Six cells say it: AUTO, then the five values worth pinning.
 */
function buildLiving(parent: HTMLElement): void {
  const box = el('div', '', parent);
  el('label', 'glabel', box, t('livLbl'));

  toggle(box, t('livGaze'), () => S.pointerGaze, (v) => (S.pointerGaze = v));
  toggle(box, t('livSelf'), () => S.selfActivity, (v) => (S.selfActivity = v));

  const delay = gridSelect(
    box,
    t('livSleep'),
    // the minutes carry a localized unit rather than standing as bare numerals: "5" in a
    // grid under a heading is a guess, and "min" is not the same abbreviation in fifteen
    // languages
    [0, 5, 10, 15, 30, 60].map((m) => ({
      k: m,
      l: m === 0 ? t('livSleepAuto') : t('livSleepMin', { n: m }),
    })),
    () => S.sleepDelay,
    (v) => (S.sleepDelay = v),
    true,
  );
  // The delay hangs off the auto-sleep master in BEHAVIOR above, and only the delay does:
  // the gaze and the activities are awake behaviour and have nothing to do with it. Dimmed
  // rather than hidden, for the same reason the overlay families are — a control that
  // disappears makes the master look as though it deleted the feature.
  onRefresh(() => {
    delay.style.opacity = S.autoSleep ? '1' : '0.4';
    delay.style.pointerEvents = S.autoSleep ? '' : 'none';
  });

  el('div', 'cnote', box, t('livNote'));

  toggle(box, t('livWeather'), () => S.senseWeather, (v) => {
    S.senseWeather = v;
    if (v) askLocation();
  });
  toggle(box, t('livSound'), () => S.senseSound, (v) => {
    S.senseSound = v;
    // listening to the room is a use of the microphone, so asking for it is the user's yes
    if (v) {
      setAllowed('mic', true);
      void askMic();
    }
  });
  el('div', 'cnote', box, t('livSenseNote'));
}

/**
 * The weather sense never prompts on its own, so switching it on is the one moment to ask.
 * Only an undecided permission is asked; granted needs nothing and denied stays denied.
 */
function askLocation(): void {
  if (!wxCanLocate() || !navigator.permissions) return;
  navigator.permissions
    .query({ name: 'geolocation' })
    .then((st) => {
      if (st.state === 'prompt') wxLocate();
    })
    .catch(() => {});
}

/**
 * Listening needs the microphone, and the switch is the user gesture to ask on. The probe
 * stream is closed at once; a refusal turns the switch back off so it never claims to listen.
 */
async function askMic(): Promise<void> {
  const off = (): void => {
    S.senseSound = false;
    save();
    refreshControls();
    setStatus(t('micDenied'), 4000);
  };
  try {
    const st = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (st?.state === 'granted') return;
    if (st?.state === 'denied') return off();
  } catch {
    /* Firefox cannot query the microphone; fall through to asking */
  }
  try {
    release(await openMedia('mic', { audio: true }));
  } catch {
    // the switch may have been flipped off while the prompt was open
    if (S.senseSound) off();
  }
}
