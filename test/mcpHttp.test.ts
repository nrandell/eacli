import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import { test } from 'node:test';
import {
  assertHttpBindAllowed,
  createEacliHttpApp,
  resolveHttpListenConfig,
} from '../src/mcp/http.js';
import { createSerialQueue } from '../src/mcp/queue.js';

async function withApp(app: Express, fn: (base: string) => Promise<void>): Promise<void> {
  const server = createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('loopback bind is allowed without a token', () => {
  assert.doesNotThrow(() => assertHttpBindAllowed('127.0.0.1', undefined));
  assert.doesNotThrow(() => assertHttpBindAllowed('localhost', undefined));
  assert.doesNotThrow(() => assertHttpBindAllowed('::1', undefined));
});

test('non-loopback bind without a token is refused', () => {
  assert.throws(() => assertHttpBindAllowed('0.0.0.0', undefined), /EACLI_MCP_TOKEN/);
  assert.throws(() => assertHttpBindAllowed('100.100.1.2', undefined), /EACLI_MCP_TOKEN/);
  assert.doesNotThrow(() => assertHttpBindAllowed('100.100.1.2', 'secret'));
});

test('resolveHttpListenConfig defaults to loopback :3333', () => {
  const config = resolveHttpListenConfig({});
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.port, 3333);
  assert.equal(config.token, undefined);
});

test('resolveHttpListenConfig refuses a public host with no token', () => {
  assert.throws(
    () => resolveHttpListenConfig({ EACLI_MCP_HOST: '0.0.0.0' }),
    /EACLI_MCP_TOKEN/
  );
});

test('healthz does not require a bearer token', async () => {
  const app = createEacliHttpApp({ token: 'secret' });
  await withApp(app, async (base) => {
    const res = await fetch(`${base}/healthz`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; service: string; password?: string };
    assert.equal(body.ok, true);
    assert.equal(body.service, 'eacli');
    assert.equal(body.password, undefined);
    assert.equal(JSON.stringify(body).includes('secret'), false);
  });
});

test('mcp rejects a missing or wrong bearer token', async () => {
  const app = createEacliHttpApp({ token: 'secret' });
  await withApp(app, async (base) => {
    const missing = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: '{}',
    });
    assert.equal(missing.status, 401);

    const wrong = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer other',
      },
      body: '{}',
    });
    assert.equal(wrong.status, 401);
  });
});

test('mcp accepts the configured bearer token', async () => {
  const app = createEacliHttpApp({ token: 'secret' });
  await withApp(app, async (base) => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: 'Bearer secret',
        host: 'oakclaw.example.ts.net',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      signal: AbortSignal.timeout(8000),
    });
    assert.notEqual(res.status, 401);
    assert.notEqual(res.status, 403);
    await res.text();
  });
});

test('without a token, a non-local Host is rejected', async () => {
  const app = createEacliHttpApp();
  await withApp(app, async (base) => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        `${base}/healthz`,
        { method: 'GET', headers: { host: 'evil.example' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 403);
  });
});

test('serial queue runs overlapping jobs one after another', async () => {
  const enqueue = createSerialQueue();
  const order: string[] = [];
  let releaseFirst: () => void = () => {};
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const first = enqueue(async () => {
    order.push('first-start');
    await firstGate;
    order.push('first-end');
  });
  const second = enqueue(async () => {
    order.push('second');
  });

  await Promise.resolve();
  assert.deepEqual(order, ['first-start']);
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(order, ['first-start', 'first-end', 'second']);
});

test('private path accepts the token in the URL and is off for a short token', async () => {
  const token = 'abcdefghijklmnop';
  await withApp(createEacliHttpApp({ token }), async (base) => {
    assert.equal((await fetch(`${base}/private_${token}`)).status, 405);
    assert.equal((await fetch(`${base}/private_wrongwrongwrong`)).status, 404);
    assert.equal((await fetch(`${base}/mcp`)).status, 401);
  });
  await withApp(createEacliHttpApp({ token: 'short' }), async (base) => {
    assert.equal((await fetch(`${base}/private_short`)).status, 404);
  });
});
