// OpenRouter's daily limit for free models is not a limit of the account: paid models on the same key still answer. Only
// the chat that hit it waits (or stays on the provider it moved to) until the reset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-freelimit-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_LOOP_CONTEXT = '200000'; // no lookup at OpenRouter

globalThis.fetch = (async (url: string | URL) => String(url).endsWith('/chat/completions')
  ? Response.json({ error: { message: 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day', code: 429 } }, { status: 429 })
  : Response.json({ data: {} })) as typeof fetch;

const store = await import('./store.ts');
const { addProvider, setLocalKey } = await import('./providers.ts');
const { isRunning, providerLimitedUntil, returnFromLimit, send } = await import('./runner.ts');
const { saveSettings } = await import('./settings.ts');
setLocalKey('OPENROUTER_API_KEY', 'test');
const free = addProvider({ kind: 'openrouter', name: 'Router', key: 'OPENROUTER_API_KEY', models: ['vendor/model:free'] });
const other = addProvider({ kind: 'lmstudio', name: 'Local', baseUrl: 'http://127.0.0.1:9', models: ['m'] });
saveSettings({ fallback: { by: 'order', order: [free.id, other.id], modes: { [free.id]: 'auto', [other.id]: 'ask' } } });

test("OpenRouter's daily limit for free models holds up the chat, not the provider", async () => {
  const { id } = store.createTask({ prompt: 'hello', cwd: dir, model: 'vendor/model:free', provider: free.id });
  await send(id, 'hello', 'wait', 'person');
  await until('the chat waits at the limit', () => !isRunning(id) && store.getTask(id)?.pending === 'limit');
  assert.ok(store.getTask(id)!.limitResetsAt! > Date.now());
  assert.equal(providerLimitedUntil(null, free.id), null, 'paid models stay usable');

  store.updateTask(id, { provider: other.id, model: 'm', pending: 'reply', limitFrom: { provider: free.id, model: 'vendor/model:free' } });
  await returnFromLimit();
  assert.equal(store.getTask(id)!.provider, other.id, 'not back before the reset');
});
