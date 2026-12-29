/** Run async jobs one at a time. Playwright and the saved EA session are process-wide. */
export function createSerialQueue() {
  let tail = Promise.resolve();

  return function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = tail.then(job, job);
    tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };
}
