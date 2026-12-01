import { EMOTION_NAMES, PROMPT_EMOTIONS, variantCount } from '@/face/emotions';
import { setEmotion, getEmotion, transientMs } from '@/face/state';
import { setAutonomous } from '@/behaviour/autonomous';

/**
 * Catalogue triage: `?review` walks every emotion and lets the owner mark each one
 * "delete" or "redo", then prints the two lists to paste back. Marks survive a reload.
 *
 * Keys: ←/→ step, D delete, F redo, V next rendition, R replay, L the lists.
 */

type Mark = 'del' | 'fix';
const STORE = 'tomi.review.v1';
const REPLAY_MS = 2600;

function load(): Record<string, Mark> {
  try {
    return JSON.parse(storeGet(STORE) ?? '{}') as Record<string, Mark>;
  } catch {
    return {};
  }
}

function save(m: Record<string, Mark>): void {
  storeSet(STORE, JSON.stringify(m));
}

const POS = 'tomi.review.pos';

function storeGet(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

function storeSet(k: string, v: string): void {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode: marks live for this tab only */
  }
}

const CSS = `
#rv{position:fixed;top:64px;left:24px;z-index:100;width:min(300px,calc(100vw - 48px));
font:500 13px/1.4 "JetBrains Mono",ui-monospace,monospace;color:#e8eef0;background:rgba(10,12,16,.92);
border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:10px 12px;box-shadow:0 8px 30px rgba(0,0,0,.4)}
#rv .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#rv .name{font-weight:700;font-size:16px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
#rv .meta{color:#8b979c;font-size:11px}
#rv button{font:inherit;color:inherit;background:#1d2228;border:1px solid rgba(255,255,255,.12);border-radius:8px;
padding:6px 10px;cursor:pointer}
#rv button:hover{background:#262c33}
#rv button.on-del{background:#5a1f26;border-color:#ff6b7a}
#rv button.on-fix{background:#4d3d12;border-color:#ffc94a}
#rv .bar{height:4px;background:#1d2228;border-radius:2px;margin:8px 0 6px;overflow:hidden}
#rv .bar i{display:block;height:100%;background:#35f2d3}
#rv .chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
#rv textarea{width:100%;height:180px;margin-top:8px;background:#0b0d10;color:#e8eef0;border:1px solid rgba(255,255,255,.12);
border-radius:8px;padding:8px;font:12px/1.4 ui-monospace,monospace;resize:vertical;box-sizing:border-box}
#rv .hint{color:#6c777c;font-size:11px;margin-top:6px}
`;

export function startEmotionReview(): boolean {
  if (!new URLSearchParams(location.search).has('review')) return false;
  setAutonomous(false);

  const names = EMOTION_NAMES;
  const inPrompt = new Set(PROMPT_EMOTIONS);
  const marks = load();
  let i = 0;
  let variant = 0;
  let shownAt = 0;

  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const box = document.createElement('div');
  box.id = 'rv';
  box.innerHTML = `
    <div class="row">
      <button data-a="prev" title="←">←</button>
      <div class="name"></div>
      <button data-a="next" title="→">→</button>
    </div>
    <div class="bar"><i></i></div>
    <div class="row">
      <span class="meta"></span>
      <div class="chips">
        <button data-a="del" title="D">Удалить</button>
        <button data-a="fix" title="F">Переделать</button>
        <button data-a="var" title="V">Вариант</button>
        <button data-a="list" title="L">Список</button>
      </div>
    </div>
    <div class="out" hidden>
      <textarea readonly></textarea>
      <div class="row" style="margin-top:6px">
        <button data-a="copy">Скопировать</button>
        <button data-a="reset">Сбросить отметки</button>
      </div>
    </div>
    <div class="hint">← → листать · D удалить · F переделать · V вариант · R повтор · L список</div>`;
  document.body.appendChild(box);

  const $ = <T extends Element>(s: string) => box.querySelector(s) as T;
  const nameEl = $<HTMLDivElement>('.name');
  const metaEl = $<HTMLSpanElement>('.meta');
  const barEl = $<HTMLElement>('.bar i');
  const delBtn = $<HTMLButtonElement>('[data-a=del]');
  const fixBtn = $<HTMLButtonElement>('[data-a=fix]');
  const varBtn = $<HTMLButtonElement>('[data-a=var]');
  const out = $<HTMLDivElement>('.out');
  const ta = $<HTMLTextAreaElement>('textarea');

  const listText = (): string => {
    const del = names.filter((n) => marks[n] === 'del');
    const fix = names.filter((n) => marks[n] === 'fix');
    return `Удалить (${del.length}):\n${del.join(' ')}\n\nПеределать (${fix.length}):\n${fix.join(' ')}`;
  };

  const play = (): void => {
    setEmotion(names[i], variant);
    shownAt = performance.now();
  };

  const render = (): void => {
    const n = names[i];
    const m = marks[n];
    const vc = variantCount(n);
    nameEl.textContent = `${n}${variant ? ` · v${variant}` : ''}`;
    const done = Object.keys(marks).length;
    metaEl.textContent =
      `${i + 1}/${names.length}` +
      (inPrompt.has(n) ? ' · модель' : ' · локальная') +
      (transientMs(n) ? ' · разовая' : '') +
      (vc > 1 ? ` · вариантов ${vc}` : '') +
      ` · отмечено ${done}`;
    barEl.style.width = `${((i + 1) / names.length) * 100}%`;
    delBtn.className = m === 'del' ? 'on-del' : '';
    fixBtn.className = m === 'fix' ? 'on-fix' : '';
    varBtn.disabled = vc < 2;
    if (!out.hidden) ta.value = listText();
  };

  const go = (d: number): void => {
    i = (i + d + names.length) % names.length;
    variant = 0;
    storeSet(POS, names[i]);
    play();
    render();
  };

  const toggle = (m: Mark): void => {
    const n = names[i];
    if (marks[n] === m) delete marks[n];
    else marks[n] = m;
    save(marks);
    render();
  };

  const act = (a: string): void => {
    switch (a) {
      case 'prev': go(-1); break;
      case 'next': go(1); break;
      case 'del': toggle('del'); break;
      case 'fix': toggle('fix'); break;
      case 'var':
        variant = (variant + 1) % variantCount(names[i]);
        play();
        render();
        break;
      case 'replay': play(); break;
      case 'list':
        out.hidden = !out.hidden;
        render();
        break;
      case 'copy':
        ta.value = listText();
        void navigator.clipboard?.writeText(ta.value).catch(() => ta.select());
        break;
      case 'reset':
        for (const k of Object.keys(marks)) delete marks[k];
        save(marks);
        render();
        break;
    }
  };

  box.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b?.dataset.a) act(b.dataset.a);
  });

  const KEYS: Record<string, string> = {
    ArrowLeft: 'prev', ArrowRight: 'next', KeyD: 'del', KeyF: 'fix', KeyV: 'var', KeyR: 'replay', KeyL: 'list',
  };
  addEventListener(
    'keydown',
    (e) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const a = KEYS[e.code];
      if (!a) return;
      e.preventDefault();
      e.stopPropagation();
      act(a);
    },
    true,
  );

  // a one-shot face hands itself back, and the idle layer may drift off it: put it back
  const tick = setInterval(() => {
    const n = names[i];
    if (getEmotion() !== n || (transientMs(n) && performance.now() - shownAt > REPLAY_MS)) play();
  }, 250);
  addEventListener('beforeunload', () => clearInterval(tick));

  // unmarked means "keep", not "unseen", so the position is stored on its own
  const at = names.indexOf(storeGet(POS) ?? '');
  i = at > 0 ? at : 0;
  play();
  render();
  return true;
}
