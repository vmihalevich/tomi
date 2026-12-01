import { S, save } from '@/settings/store';
import { api, signedIn } from '@/ai/backend';

const MAX_NOTES = 100;

/** content → server id, so a local delete can be mirrored */
let serverIds: Record<string, string> = {};
let onChange: (() => void) | null = null;

export function onMemoryChange(fn: () => void): void {
  onChange = fn;
}

export const notes = (): string[] => S.memory;

export function addNote(content: string): void {
  const c = content.trim();
  if (!c || S.memory.includes(c)) return;
  S.memory.push(c);
  S.memory = S.memory.slice(-MAX_NOTES);
  save();
  onChange?.();

  if (signedIn() && S.memMode !== 'off') {
    api<{ id: string }>('/api/memory', { method: 'POST', body: JSON.stringify({ content: c }) })
      .then((j) => {
        serverIds[c] = j.id;
      })
      .catch(() => {
        /* offline — the note still lives locally and syncs on the next sign-in */
      });
  }
}

export function removeNote(content: string): void {
  S.memory = S.memory.filter((n) => n !== content);
  save();
  onChange?.();

  const id = serverIds[content];
  if (signedIn() && id) {
    void api(`/api/memory/${id}`, { method: 'DELETE' }).catch(() => {});
    delete serverIds[content];
  }
}

export function clearNotes(): void {
  S.memory = [];
  save();
  onChange?.();
  if (signedIn()) void api('/api/memory', { method: 'DELETE' }).catch(() => {});
}

/** Two-way merge on sign-in: local notes go up, server notes come down. */
export async function syncMemory(): Promise<void> {
  if (!signedIn() || S.memMode === 'off') return;

  const server = await api<{ id: string; content: string }[]>('/api/memory');
  serverIds = {};
  for (const n of server) serverIds[n.content] = n.id;

  for (const m of S.memory) {
    if (m in serverIds) continue;
    const j = await api<{ id: string }>('/api/memory', {
      method: 'POST',
      body: JSON.stringify({ content: m }),
    });
    serverIds[m] = j.id;
  }
  for (const n of server) {
    if (!S.memory.includes(n.content)) S.memory.push(n.content);
  }
  S.memory = S.memory.slice(-MAX_NOTES);
  save();
  onChange?.();
}
