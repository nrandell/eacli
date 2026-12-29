#!/usr/bin/env node

import { createServer, type Server } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hostHeaderValidation, localhostHostValidation } from '@modelcontextprotocol/sdk/server/middleware/hostHeaderValidation.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import dotenv from 'dotenv';
import { createEacliMcpServer } from './createServer.js';
import { VERSION } from '../version.js';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const LOCALHOST_NAMES = ['localhost', '127.0.0.1', '[::1]'];

/** Whole MCP HTTP request, including a slow Playwright tool call. */
export const HTTP_REQUEST_TIMEOUT_MS = 600_000;

export interface HttpListenConfig {
  host: string;
  port: number;
  token?: string;
  allowedHosts?: string[];
}

export function bearerMatches(authorization: string | undefined, token: string): boolean {
  if (!authorization) return false;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
  const presented = match?.[1];
  if (!presented) return false;
  const got = Buffer.from(presented);
  const expected = Buffer.from(token);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(got, expected);
}

export function assertHttpBindAllowed(host: string, token: string | undefined): void {
  if (!LOOPBACK_HOSTS.has(host) && !token) {
    throw new Error(
      'EACLI_MCP_TOKEN is required when EACLI_MCP_HOST is not loopback (127.0.0.1, localhost, or ::1)'
    );
  }
}

export function resolveHttpListenConfig(env: NodeJS.ProcessEnv = process.env): HttpListenConfig {
  const host = (env.EACLI_MCP_HOST || '127.0.0.1').trim() || '127.0.0.1';
  const portRaw = (env.EACLI_MCP_PORT || '3333').trim() || '3333';
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid EACLI_MCP_PORT: ${portRaw}`);
  }
  const token = env.EACLI_MCP_TOKEN?.trim() || undefined;
  assertHttpBindAllowed(host, token);
  const allowedHosts = (env.EACLI_MCP_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  return {
    host,
    port,
    ...(token ? { token } : {}),
    ...(allowedHosts.length > 0 ? { allowedHosts } : {}),
  };
}

function withLoopback(hosts: readonly string[]): string[] {
  return [...new Set([...LOCALHOST_NAMES, ...hosts])];
}

/**
 * Tailscale Serve forwards the MagicDNS name in `Host`. Localhost-only host
 * checks would reject that. With a bearer token, skip the host list unless
 * EACLI_MCP_ALLOWED_HOSTS is set. The listen address is still `config.host`.
 */
function buildExpressApp(token: string | undefined, allowedHosts: readonly string[] | undefined): Express {
  const app = express();
  app.use(express.json());
  if (allowedHosts && allowedHosts.length > 0) {
    app.use(hostHeaderValidation(withLoopback(allowedHosts)));
  } else if (!token) {
    app.use(localhostHostValidation());
  }
  return app;
}

function requireBearer(token: string | undefined) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!token || bearerMatches(req.header('authorization'), token)) {
      next();
      return;
    }
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized' },
      id: null,
    });
  };
}

/** Path secret for clients that can put a secret in the URL and not in a header. */
const PRIVATE_PATH_TOKEN = /^[A-Za-z0-9_-]{16,}$/;

export function privateMcpPath(token: string | undefined): string | undefined {
  if (!token || !PRIVATE_PATH_TOKEN.test(token)) return undefined;
  return `/private_${token}`;
}

export function redactRequestUrl(url: string, token: string | undefined): string {
  if (!token) return url;
  return url.split(token).join('[redacted]');
}

export function createEacliHttpApp(options: { token?: string; allowedHosts?: string[] } = {}): Express {
  const token = options.token?.trim() || undefined;
  const app = buildExpressApp(token, options.allowedHosts);

  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      const accept = req.get('accept') ?? '';
      console.error(
        `[eacli] http ${req.method} ${redactRequestUrl(req.originalUrl, token)} ${res.statusCode} ${Date.now() - started}ms accept=${JSON.stringify(accept)}`
      );
    });
    next();
  });

  app.get('/healthz', (_req, res) => {
    res.json({ ok: true, service: 'eacli', version: VERSION });
  });

  mountMcp(app, '/mcp', requireBearer(token));
  const secretPath = privateMcpPath(token);
  if (secretPath) mountMcp(app, secretPath);

  return app;
}

function mountMcp(app: Express, routePath: string, guard?: (req: Request, res: Response, next: NextFunction) => void): void {
  if (guard) app.use(routePath, guard);

  app.post(routePath, async (req, res) => {
    const mcp = createEacliMcpServer();
    try {
      const transport = new StreamableHTTPServerTransport();
      await mcp.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on('close', () => {
        void transport.close();
        void mcp.close();
      });
    } catch (error) {
      console.error(error);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null,
        });
      }
    }
  });

  const methodNotAllowed = (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    });
  };
  app.get(routePath, methodNotAllowed);
  app.delete(routePath, methodNotAllowed);
}

export async function startHttpServer(config: HttpListenConfig): Promise<Server> {
  const app = createEacliHttpApp(config);
  const server = createServer(app);
  server.requestTimeout = HTTP_REQUEST_TIMEOUT_MS;
  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => reject(err);
    server.once('error', onError);
    server.listen(config.port, config.host, () => {
      server.off('error', onError);
      resolve();
    });
  });
  return server;
}

function invokedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

async function main(): Promise<void> {
  dotenv.config({ quiet: true });
  const config = resolveHttpListenConfig();
  await startHttpServer(config);
  const where = config.host.includes(':') ? `[${config.host}]` : config.host;
  const secret = privateMcpPath(config.token);
  console.error(
    `[eacli] MCP http ${VERSION} listening on http://${where}:${config.port}/mcp${secret ? ' and a private path' : ''}`
  );
}

if (invokedDirectly()) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
