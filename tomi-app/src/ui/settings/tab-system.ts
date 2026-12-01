import { S, saveNow, EXPORT_KEYS } from '@/settings/store';
import { LANGS } from '@/i18n/langs';
import { t } from '@/i18n';
import { el } from '../dom';
import { setStatus } from '../status';
import { gridSelect } from '../controls';

/** SYSTEM: language, performance, backup & reset. */
export function buildSystem(p: HTMLElement): void {
  gridSelect(p, t('language'), LANGS.map((l) => ({ k: l.code, l: l.short, sub: l.native, raw: true })),
    () => S.lang,
    (v) => {
      S.lang = v;
      saveNow(); // the reload reads this back immediately; a debounced write would be lost
      location.reload(); // the whole UI is built from the dictionary at boot
    },
    true,
  );
  gridSelect(p, t('fps'), [{ k: 30, l: '30' }, { k: 60, l: '60' }, { k: 0, l: t('max') }],
    () => S.fpsCap, (v) => (S.fpsCap = v), true);
  el('div', 'cnote', p, t('tapHint'));

  // export / import — provider keys and auth tokens are excluded by EXPORT_KEYS
  const row = el('div', 'gs-grid', p);
  const bExp = el('button', '', row);
  bExp.type = 'button';
  el('b', '', bExp, t('expBtn'));
  bExp.onclick = () => {
    const out: Record<string, unknown> = {};
    for (const k of EXPORT_KEYS) out[k] = S[k];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    a.download = 'tomi_settings.json';
    a.click();
  };

  const bImp = el('button', '', row);
  bImp.type = 'button';
  el('b', '', bImp, t('impBtn'));
  const fi = el('input', '', document.body);
  fi.type = 'file';
  fi.accept = '.json,application/json';
  fi.style.display = 'none';
  fi.onchange = () => {
    const f = fi.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      try {
        const j = JSON.parse(String(r.result)) as Record<string, unknown>;
        const target = S as unknown as Record<string, unknown>;
        for (const k of EXPORT_KEYS) {
          if (j[k] !== undefined) target[k] = j[k];
        }
        saveNow(); // same reason as the language switch above
        location.reload();
      } catch (e) {
        setStatus(`${t('error')}: ${(e as Error).message}`, 4000);
      }
    };
    r.readAsText(f);
  };
  bImp.onclick = () => fi.click();

  const reset = el('button', 'reset', p, t('reset'));
  reset.onclick = () => {
    if (!confirm(t('resetQ'))) return;
    // only our own keys — the origin may be shared with something else in dev
    for (const k of ['tomi_settings_v1', 'tomi_dbg_pos', 'tomi_dbg_h']) localStorage.removeItem(k);
    location.reload();
  };
}
