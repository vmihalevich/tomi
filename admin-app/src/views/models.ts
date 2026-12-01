import { api } from '../api';
import { num } from '../format';
import type { ModelRow, ProvidersPayload, ReasoningVocab } from '../types';
import { card, esc, mutate, toast } from '../ui';
import type { Render } from './types';

/**
 * Which provider serves which job, and what each one costs.
 *
 * Three cards, in the order the questions actually get asked:
 *
 *   ROLES      four jobs — chat, memory, speech in, speech out — and which model is doing
 *              each right now. This is the screen that used to not exist: the default per
 *              kind was a button at the end of a long table, so "what is answering my
 *              users" was a question you answered by reading twenty rows.
 *   PROVIDERS  the eight this server can talk to, and whether each one's key is actually
 *              set in the process. The key never crosses the wire — one boolean does —
 *              but it is the boolean that explains "the model is unavailable right now".
 *   MODELS     every row, its price, and a form to add one. Adding a model used to mean
 *              writing a migration.
 *
 * A row is inserted switched off and never as the default, and the panel says so, because
 * the price on a new row is whatever was typed and it starts charging real credits the
 * moment the row is on.
 */

const KIND_LABEL: Record<string, string> = {
  chat: 'Chat — what answers your users',
  embedding: 'Memory — what turns a fact into a vector',
  stt: 'Speech in — what hears them',
  tts: 'Speech out — what speaks back',
};
const KINDS = ['chat', 'embedding', 'stt', 'tts'] as const;

// The allowed values come from the backend (REASONING_FLOORS); it is also the only validator,
// so a refused floor arrives as the server's own message.
const vocabText = (v: ReasoningVocab): string =>
  v.words.join(', ') + (v.budgetMax !== undefined ? `, or a thinking budget ${v.budgetMin ?? 0}–${v.budgetMax}` : '');
const floorHint = (v: ReasoningVocab | null | undefined): string =>
  v
    ? `Empty = reasoning off in the dialect default. Otherwise the lowest value the model accepts: ${vocabText(v)}. omit = send nothing.`
    : 'This provider has no reasoning setting.';
const datalist = (id: string, v: ReasoningVocab): string =>
  `<datalist id="${esc(id)}">${[...v.words, ...(v.budgetMax !== undefined ? [String(v.budgetMin ?? 0)] : [])]
    .map((o) => `<option value="${esc(o)}">`).join('')}</datalist>`;
const rowListId = (id: number): string => `rfloor-row-${id}`;
const providerListId = (provider: string): string => `rfloor-provider-${provider}`;

/** '' clears the column */
const readFloor = (raw: string): string | null => raw.trim().toLowerCase() || null;

const money = (micros: number): string => (micros / 1e6).toFixed(2);
// cache rates carry sub-cent digits that toFixed(2) would round away on the next save
const exactMoney = (micros: number): string => String(micros / 1e6);

export const models: Render = async (root) => {
  const draw = async (): Promise<void> => {
    const [list, reg] = await Promise.all([
      api<ModelRow[]>('/api/admin/models'),
      api<ProvidersPayload>('/api/admin/providers'),
    ]);
    const provider = (id: string) => reg.providers.find((p) => p.id === id);

    // ---- 1. the four jobs -------------------------------------------------
    const roles = KINDS.map((kind) => {
      const here = list.filter((m) => m.kind === kind);
      const active = here.find((m) => m.is_default && m.enabled);
      const p = active ? provider(active.provider) : undefined;
      const options = here
        .filter((m) => m.enabled)
        .map((m) => `<option value="${m.id}"${m.is_default ? ' selected' : ''}>${esc(m.provider)} / ${esc(m.model_id)}</option>`)
        .join('');

      const state = !active
        ? '<span class="badge text-bg-danger">nothing serving this</span>'
        : p && !p.hasKey
          ? `<span class="badge text-bg-danger">no ${esc(p.label)} key on the server</span>`
          : '<span class="badge text-bg-success">serving</span>';

      return `<tr data-kind="${kind}">
        <td>
          <div>${esc(KIND_LABEL[kind])}</div>
          <div class="small text-body-secondary">${here.filter((m) => m.enabled).length} of ${here.length} rows switched on</div>
        </td>
        <td style="min-width:16rem">
          ${options
            ? `<select class="form-select form-select-sm pick">${options}</select>`
            : '<span class="small text-body-secondary">no enabled model of this kind</span>'}
        </td>
        <td class="text-end">${state}</td>
      </tr>`;
    }).join('');

    // ---- 2. the providers -------------------------------------------------
    const providers = reg.providers.map((p) => {
      const mine = reg.counts.filter((c) => c.provider === p.id);
      const total = mine.reduce((a, c) => a + c.n, 0);
      const on = mine.reduce((a, c) => a + c.on, 0);
      return `<tr>
        <td>
          <div>${esc(p.label)}</div>
          <div class="small text-body-secondary">${esc(p.id)}${p.needsBaseUrl ? ' · needs a base URL' : ''}</div>
        </td>
        <td class="small">${p.kinds.map((k) => `<span class="badge text-bg-secondary me-1">${esc(k)}</span>`).join('')}</td>
        <td class="text-end small text-body-secondary">${on} on / ${total} rows</td>
        <td class="text-end">${
          p.keyless
            ? '<span class="badge text-bg-secondary">no key needed</span>'
            : p.hasKey
              ? '<span class="badge text-bg-success">key set</span>'
              : '<span class="badge text-bg-warning text-dark">key missing</span>'
        }</td>
        <td class="text-end">${p.docs ? `<a class="small" href="${esc(p.docs)}" target="_blank" rel="noreferrer noopener">prices</a>` : ''}</td>
      </tr>`;
    }).join('');

    // ---- 3. every row, and the form that adds one -------------------------
    const rows = list.map((m) => {
      const p = provider(m.provider);
      const keyless = p?.keyless ?? false;
      return `<tr data-id="${m.id}">
        <td>
          <div>${esc(m.label)}${p && !p.hasKey && !keyless && m.enabled ? ' <span class="badge text-bg-warning text-dark">no key</span>' : ''}</div>
          <div class="small text-body-secondary">${esc(m.provider)} / ${esc(m.model_id)} · ${esc(m.kind)} · per ${esc(m.unit)}</div>
          ${m.base_url ? `<div class="small text-body-secondary">at ${esc(m.base_url)}</div>` : ''}
        </td>
        <td class="text-end"><input class="form-control form-control-sm num pin" value="${money(m.price_in_micros_per_mtok)}"></td>
        <td class="text-end"><input class="form-control form-control-sm num pout" value="${money(m.price_out_micros_per_mtok)}"></td>
        <td class="text-end text-nowrap">
          <input class="form-control form-control-sm num pcr d-inline-block" style="width:5.5em" value="${exactMoney(m.price_cache_read_micros_per_mtok ?? 0)}">
          <input class="form-control form-control-sm num pcw d-inline-block" style="width:5.5em" value="${exactMoney(m.price_cache_write_micros_per_mtok ?? 0)}">
        </td>
        <td class="text-end"><input class="form-control form-control-sm num mout" value="${num(m.max_output_tokens)}"></td>
        <td>${
          m.kind === 'chat'
            ? `<input class="form-control form-control-sm rfloor" style="width:7.5em"${m.reasoning_vocab ? ` list="${rowListId(m.id)}"` : ''} placeholder="off" title="${esc(floorHint(m.reasoning_vocab))}" value="${esc(m.reasoning_floor ?? '')}">${
                m.reasoning_floor_problem
                  ? ` <span class="badge text-bg-warning text-dark" title="${esc(m.reasoning_floor_problem)}">invalid</span>`
                  : ''
              }`
            : ''
        }</td>
        <td>${
          m.price_stale
            ? `<span class="badge text-bg-danger">${m.price_checked_at ? 'stale' : 'never'}</span>`
            : `<span class="badge text-bg-success">${esc(new Date(m.price_checked_at!).toLocaleDateString())}</span>`
        }</td>
        <td class="text-end text-nowrap">
          <button class="btn btn-sm btn-outline-primary save" type="button">Save</button>
          <button class="btn btn-sm btn-outline-secondary verify" type="button">Verified</button>
          ${m.kind === 'chat' ? `<button class="btn btn-sm ${m.vision ? 'btn-info' : 'btn-outline-secondary'} vision" type="button" title="Reads camera frames">${m.vision ? 'Vision' : 'No vision'}</button>` : ''}
          <button class="btn btn-sm ${m.enabled ? 'btn-success' : 'btn-outline-secondary'} toggle" type="button">${m.enabled ? 'On' : 'Off'}</button>
        </td>
      </tr>`;
    }).join('');

    const providerOptions = reg.providers
      .map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`)
      .join('');

    root.innerHTML =
      card(
        'What is serving what',
        `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
          <tbody>${roles}</tbody>
        </table></div>
        <p class="text-body-secondary small mt-3 mb-0">
          One default per job — switching the chat model never touches the memory one. The change
          takes effect on the next request, with no restart. A user who picked a model for themselves
          gets that one instead; the rest get these.
        </p>`,
      ) +
      card(
        'Providers',
        `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
          <thead><tr><th>Provider</th><th>Can serve</th><th class="text-end">Models</th><th class="text-end">Key</th><th></th></tr></thead>
          <tbody>${providers}</tbody>
        </table></div>
        <p class="text-body-secondary small mt-3 mb-0">
          Keys live in <code>tomi-backend/.env</code> on the server and never reach this page — the
          column above is one boolean, not a masked value. A model whose provider has no key is
          answered with “the model is unavailable right now”, which is why an enabled row with a
          missing key is flagged in the list below. Memory needs vectors
          ${reg.embeddingDims} wide; a model of any other width is refused when it answers.
        </p>`,
      ) +
      card(
        'Models & prices',
        `<div class="alert alert-secondary small py-2 px-3">
          Prices are USD per 1M tokens (or per minute / per 1M characters, whichever the row says) and
          are what the credit system charges. A wrong price here makes every cost figure and every
          deduction wrong the same way. Check the provider's own pricing page, then press
          <b>Verified</b> to stamp the date.
        </div>
        <div class="table-responsive"><table class="table table-sm align-middle mb-0">
          <thead><tr>
            <th>Model</th><th class="text-end">In</th><th class="text-end">Out</th>
            <th class="text-end">Cache r/w</th><th class="text-end">Max out</th>
            <th title="The lowest reasoning setting the model accepts; empty = off. Hover a cell for what its provider takes.">Reasoning</th><th>Checked</th><th></th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        ${list.filter((m) => m.reasoning_vocab).map((m) => datalist(rowListId(m.id), m.reasoning_vocab!)).join('')}
        ${reg.providers.filter((p) => p.reasoningFloors).map((p) => datalist(providerListId(p.id), p.reasoningFloors!)).join('')}`,
        {
          aside: '<button class="btn btn-sm btn-outline-primary" type="button" id="add-toggle">Add a model</button>',
        },
      ) +
      card(
        'Add a model',
        `<form id="add-model" class="row g-3" novalidate>
          <div class="col-md-3">
            <label class="form-label small">Provider</label>
            <select class="form-select form-select-sm" name="provider">${providerOptions}</select>
          </div>
          <div class="col-md-3">
            <label class="form-label small">Job</label>
            <select class="form-select form-select-sm" name="kind">
              ${KINDS.map((k) => `<option value="${k}">${esc(k)}</option>`).join('')}
            </select>
          </div>
          <div class="col-md-6">
            <label class="form-label small">Model id — exactly as the provider spells it</label>
            <input class="form-control form-control-sm" name="model_id" placeholder="gpt-5.6-luna">
          </div>
          <div class="col-md-6">
            <label class="form-label small">Label — what the user sees in the picker</label>
            <input class="form-control form-control-sm" name="label" placeholder="GPT-5.6 Luna">
          </div>
          <div class="col-md-3">
            <label class="form-label small">Priced per</label>
            <select class="form-select form-select-sm" name="unit">
              <option value="mtok">1M tokens</option>
              <option value="mchar">1M characters</option>
              <option value="minute">minute of audio</option>
              <option value="second">second of audio</option>
            </select>
          </div>
          <div class="col-md-3">
            <label class="form-label small">Parameters</label>
            <select class="form-select form-select-sm" name="param_style">
              <option value="classic">classic</option>
              <option value="reasoning">reasoning</option>
            </select>
          </div>
          <div class="col-md-3">
            <label class="form-label small">Reasoning floor — empty = off</label>
            <input class="form-control form-control-sm" name="reasoning_floor" placeholder="off">
          </div>
          <div class="col-md-3">
            <label class="form-label small">Price in, USD</label>
            <input class="form-control form-control-sm num" name="price_in" value="0.00">
          </div>
          <div class="col-md-3">
            <label class="form-label small">Price out, USD</label>
            <input class="form-control form-control-sm num" name="price_out" value="0.00">
          </div>
          <div class="col-md-3">
            <label class="form-label small">Price cache read, USD</label>
            <input class="form-control form-control-sm num" name="price_cache_read" value="0.00">
          </div>
          <div class="col-md-3">
            <label class="form-label small">Price cache write, USD</label>
            <input class="form-control form-control-sm num" name="price_cache_write" value="0.00">
          </div>
          <div class="col-md-3">
            <label class="form-label small">Max output tokens</label>
            <input class="form-control form-control-sm num" name="max_output_tokens" value="400">
          </div>
          <div class="col-md-3">
            <label class="form-label small">Min billed units</label>
            <input class="form-control form-control-sm num" name="min_billed_units" value="0">
          </div>
          <div class="col-md-6">
            <label class="form-label small">Base URL — required for Groq, ElevenLabs and anything self-hosted</label>
            <input class="form-control form-control-sm" name="base_url" placeholder="https://api.groq.com/openai/v1">
          </div>
          <div class="col-md-6">
            <label class="form-label small">Voices — comma separated, speech out only</label>
            <input class="form-control form-control-sm" name="voices" placeholder="alloy,echo,fable">
          </div>
          <div class="col-md-6">
            <label class="form-label small">Where you read the price</label>
            <input class="form-control form-control-sm" name="price_source" placeholder="openai.com/api/pricing">
          </div>
          <div class="col-12 d-flex align-items-center gap-3">
            <button class="btn btn-sm btn-primary" type="submit">Add it</button>
            <span class="small text-body-secondary">
              It arrives switched off and is never the default. Check the price, switch it on, then
              give it a job above.
            </span>
          </div>
        </form>`,
        { cls: 'd-none', },
      );

    // The add form starts folded: it is nine fields and it is used rarely, where the table
    // above it is read constantly.
    const addCard = root.querySelector<HTMLElement>('.card:last-child')!;
    root.querySelector<HTMLButtonElement>('#add-toggle')!.onclick = () => {
      addCard.classList.toggle('d-none');
      if (!addCard.classList.contains('d-none')) addCard.scrollIntoView({ block: 'nearest' });
    };

    // ---- the four job pickers --------------------------------------------
    root.querySelectorAll<HTMLTableRowElement>('tbody tr[data-kind]').forEach((tr) => {
      const sel = tr.querySelector<HTMLSelectElement>('.pick');
      if (!sel) return;
      sel.onchange = () => {
        void mutate(() => api(`/api/admin/models/${sel.value}/default`, { method: 'POST' }), draw);
      };
    });

    // ---- one row of the price table --------------------------------------
    root.querySelectorAll<HTMLTableRowElement>('tbody tr[data-id]').forEach((tr) => {
      const id = tr.dataset.id!;
      const val = (sel: string): number => Number(tr.querySelector<HTMLInputElement>(sel)!.value.replace(',', '.'));
      const patch = (bodyObj: Record<string, unknown>): void => {
        void mutate(() => api(`/api/admin/models/${id}`, { method: 'PATCH', body: JSON.stringify(bodyObj) }), draw);
      };

      tr.querySelector<HTMLButtonElement>('.save')!.onclick = () => {
        const floorInput = tr.querySelector<HTMLInputElement>('.rfloor');
        const floor = floorInput ? readFloor(floorInput.value) : null;
        patch({
          // dollars in the input, integer micros on the wire — the price never becomes a float in the db
          price_in_micros_per_mtok: Math.round(val('.pin') * 1e6),
          price_out_micros_per_mtok: Math.round(val('.pout') * 1e6),
          price_cache_read_micros_per_mtok: Math.round(val('.pcr') * 1e6),
          price_cache_write_micros_per_mtok: Math.round(val('.pcw') * 1e6),
          max_output_tokens: val('.mout'),
          ...(floorInput ? { reasoning_floor: floor } : {}),
        });
      };

      tr.querySelector<HTMLButtonElement>('.verify')!.onclick = () => patch({ mark_price_checked: true });

      const vis = tr.querySelector<HTMLButtonElement>('.vision');
      if (vis) vis.onclick = () => patch({ vision: !vis.classList.contains('btn-info') });

      tr.querySelector<HTMLButtonElement>('.toggle')!.onclick = (e) => {
        const on = (e.currentTarget as HTMLElement).textContent?.trim() === 'On';
        patch({ enabled: !on });
      };
    });

    // ---- the add form -----------------------------------------------------
    const form = root.querySelector<HTMLFormElement>('#add-model')!;
    const floorField = form.querySelector<HTMLInputElement>('[name="reasoning_floor"]')!;
    // the floor follows the chosen provider: its own suggestions, and no input where it has none
    const syncFloor = (): void => {
      const p = provider(form.querySelector<HTMLSelectElement>('[name="provider"]')!.value);
      const kind = form.querySelector<HTMLSelectElement>('[name="kind"]')!.value;
      const usable = kind === 'chat' && !!p?.reasoningFloors;
      floorField.disabled = !usable;
      if (!usable) floorField.value = '';
      floorField.title = kind === 'chat' ? floorHint(p?.reasoningFloors) : 'Only chat models have a reasoning floor.';
      if (p?.reasoningFloors) floorField.setAttribute('list', providerListId(p.id));
      else floorField.removeAttribute('list');
    };
    form.querySelectorAll<HTMLSelectElement>('[name="provider"], [name="kind"]').forEach((s) => (s.onchange = syncFloor));
    syncFloor();
    form.onsubmit = (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const str = (k: string): string => String(f.get(k) ?? '').trim();
      const dollars = (k: string): number => Math.round(Number(str(k).replace(',', '.') || '0') * 1e6);
      const int = (k: string): number => Math.round(Number(str(k).replace(',', '.') || '0'));

      if (!str('model_id') || !str('label')) {
        toast('A model needs an id and a label.');
        return;
      }
      const floor = readFloor(str('reasoning_floor'));
      void mutate(
        () => api('/api/admin/models', {
          method: 'POST',
          body: JSON.stringify({
            provider: str('provider'),
            kind: str('kind'),
            unit: str('unit'),
            param_style: str('param_style'),
            reasoning_floor: floor,
            model_id: str('model_id'),
            label: str('label'),
            price_in_micros_per_mtok: dollars('price_in'),
            price_out_micros_per_mtok: dollars('price_out'),
            price_cache_read_micros_per_mtok: dollars('price_cache_read'),
            price_cache_write_micros_per_mtok: dollars('price_cache_write'),
            max_output_tokens: int('max_output_tokens') || 400,
            min_billed_units: int('min_billed_units'),
            base_url: str('base_url') || null,
            voices: str('voices') || null,
            price_source: str('price_source') || undefined,
          }),
        }),
        draw,
      );
    };
  };

  await draw();
};
