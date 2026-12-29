import { AsyncLocalStorage } from 'node:async_hooks';
import { EacliCommandError } from './output.js';

interface Scope {
  deadline: number;
  expired: boolean;
  aborts: Array<() => Promise<unknown>>;
}

const scope = new AsyncLocalStorage<Scope>();

/** One MCP tool call, kept inside the connector's 180s client timeout. */
export const DEFAULT_TOOL_TIMEOUT_MS = 150_000;

export function toolTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.EACLI_TOOL_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TOOL_TIMEOUT_MS;
}

/** Time left for the current call; unlimited outside a deadline (CLI). */
export function remainingMs(): number {
  const current = scope.getStore();
  if (!current) return Number.POSITIVE_INFINITY;
  return current.expired ? 0 : Math.max(0, current.deadline - Date.now());
}

/** Run `abort` when the current call's deadline passes, or now if it already has. */
export function onDeadline(abort: () => Promise<unknown>): void {
  const current = scope.getStore();
  if (!current) return;
  if (current.expired) void abort().catch(() => {});
  else current.aborts.push(abort);
}

export function deadlineError(): EacliCommandError {
  return new EacliCommandError(
    'Gave up before the client timeout because the portal is slow or another call is still running. ' +
      'A booking or cancellation may or may not have gone through: check list_bookings before retrying.',
    'TIMEOUT'
  );
}

/** Reject at `deadline`, after aborting the job so it cannot act once the caller has been told it failed. */
export async function runWithDeadline<T>(deadline: number, job: () => Promise<T>, graceMs = 5_000): Promise<T> {
  const current: Scope = { deadline, expired: false, aborts: [] };
  if (deadline <= Date.now()) throw deadlineError();

  return scope.run(current, async () => {
    const running = job();
    const settled = running.then(
      () => undefined,
      () => undefined
    );
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), deadline - Date.now());
    });

    const first = await Promise.race([settled.then(() => 'done' as const), timedOut]);
    clearTimeout(timer);
    if (first === 'done') return running;

    current.expired = true;
    const cleanup = Promise.allSettled([...current.aborts.map((abort) => abort()), settled]);
    let graceTimer: NodeJS.Timeout | undefined;
    await Promise.race([
      cleanup,
      new Promise((resolve) => {
        graceTimer = setTimeout(resolve, graceMs);
      }),
    ]);
    clearTimeout(graceTimer);
    throw deadlineError();
  });
}
