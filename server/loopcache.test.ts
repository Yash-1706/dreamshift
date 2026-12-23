// Claude on OpenRouter caches a prompt only when the request asks for it (#7300). Dreamshift's own loop asks in a turn's
// calls, where the next step reads the cache, not in a summary, and AI cost knows the tokens written to it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loopcache-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_LOOP_CONTEXT = '200000'; // no lookup at OpenRouter

type Call = { tools?: unknown[]; cache_control?: unknown; session_id?: string };
let calls: Call[] = [];
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  assert.equal(String(url), 'https://openrouter.ai/api/v1/chat/completions');
  calls.push(JSON.parse(String(init?.body)) as Call);
  const message = calls.length === 1 ? { tool_calls: [{ id: 'c1', function: { name: 'Bash', arguments: '{"command": "true"}' } }] } : { content: 'ok' };
  return Response.json({ id: `gen-${calls.length}`, choices: [{ message, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 1, prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 30 } } });
}) as typeof fetch;

const store = await import('./store.ts');
const { addProvider, setLocalKey } = await import('./providers.ts');
const { isRunning, send } = await import('./runner.ts');
const { flushUsage } = await import('./usagelog.ts');
setLocalKey('OPENROUTER_API_KEY', 'test');
const p = addProvider({ kind: 'openrouter', name: 'Router', key: 'OPENROUTER_API_KEY', models: ['anthropic/claude-x', 'other/model'] });

async function chat(model: string, ...messages: string[]) {
  calls = [];
  const { id } = store.createTask({ prompt: messages[0], cwd: dir, model, provider: p.id });
  for (const text of messages) {
    await send(id, text, 'wait', 'person');
    await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  }
  return store.getTask(id)!;
}

test('Claude on OpenRouter: a turn asks for the prompt cache, a summary does not, and AI cost gets the writes', async () => {
  const t = await chat('anthropic/claude-x', 'hello', '/compact');
  const turn = calls.filter((c) => c.tools);
  assert.equal(turn.length, 2);
  for (const c of turn) assert.deepEqual([c.cache_control, c.session_id], [{ type: 'ephemeral' }, t.sessionId]);
  const rest = calls.filter((c) => !c.tools);
  assert.ok(rest.length, 'the summary was asked for');
  for (const c of rest) assert.equal(c.cache_control, undefined);

  flushUsage();
  const usage = path.join(dir, 'data', 'usage');
  const row = fs.readdirSync(usage).flatMap((f) => fs.readFileSync(path.join(usage, f), 'utf8').trim().split('\n')).map((l) => JSON.parse(l)).find((r) => r.task === t.id);
  assert.deepEqual([row.i, row.cr, row.cw], [10, 60, 30]);

  await chat('other/model', 'hello');
  for (const c of calls) assert.equal(c.cache_control, undefined, 'a model that caches by itself');
});
