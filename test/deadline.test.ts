import assert from 'node:assert/strict';
import test from 'node:test';
import { onDeadline, remainingMs, runWithDeadline, toolTimeoutMs } from '../src/deadline.js';
import { safeGoto } from '../src/nav.js';

test('tool calls default to a limit inside the 180s client timeout', () => {
  assert.equal(toolTimeoutMs({}), 150_000);
  assert.equal(toolTimeoutMs({ EACLI_TOOL_TIMEOUT_MS: '1000' }), 1000);
});

test('a job past its deadline is aborted and rejected with TIMEOUT', async () => {
  let aborted = false;
  const job = () =>
    new Promise<void>((resolve) => {
      onDeadline(async () => {
        aborted = true;
        resolve();
      });
    });
  await assert.rejects(runWithDeadline(Date.now() + 20, job), { code: 'TIMEOUT' });
  assert.equal(aborted, true);
});

test('a call whose time has gone is never started', async () => {
  let started = false;
  await assert.rejects(
    runWithDeadline(Date.now() - 1, async () => {
      started = true;
    }),
    { code: 'TIMEOUT' }
  );
  assert.equal(started, false);
  assert.equal(remainingMs(), Number.POSITIVE_INFINITY);
});

test('navigation does not back off past the deadline', async () => {
  let attempts = 0;
  const page = {
    goto: async () => {
      attempts++;
      throw new Error('net::ERR_CONNECTION_RESET');
    },
  };
  const started = Date.now();
  await assert.rejects(
    runWithDeadline(Date.now() + 2_000, () => safeGoto(page as never, 'https://example.test/')),
    /ERR_CONNECTION_RESET/
  );
  assert.equal(attempts, 1);
  assert.ok(Date.now() - started < 1_000);
});
