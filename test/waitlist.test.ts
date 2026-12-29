import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { bookAndVerify } from '../src/bookAndVerify.js';
import { resolveTargetDate } from '../src/favourites.js';

const [weekday, month, day] = resolveTargetDate('today').toDateString().split(' ');
const booking = (status: string) => ({
  date: `${weekday} ${day} ${month}`,
  time: '10:30',
  activity: 'H I I T',
  location: 'Centre',
  status,
  members: ['Sam Example'],
});
const options = { memberName: 'Sam Example', activity: 'hiit', date: 'today' };

function portal(lists: ReturnType<typeof booking>[][], joinsWaitingList = false) {
  return {
    resolveMember: async () => null,
    getBookings: async () => lists.shift() ?? [],
    bookClass: async () => ({ waitlisted: joinsWaitingList }),
  } as never;
}

const run = (p: never) => bookAndVerify({} as never, options, undefined, p);

test('book_and_verify never reports a waiting-list place as booked', async () => {
  const waiting = booking('Waiting List');
  await assert.rejects(run(portal([[waiting]])), { code: 'WAITLISTED' });
  await assert.rejects(run(portal([[], [waiting]], true)), { code: 'WAITLISTED' });
  await assert.rejects(run(portal([[], []], true)), { code: 'WAITLISTED' });
  assert.equal((await run(portal([[waiting, booking('Confirmed')]]))).outcome, 'already_booked');
  assert.equal((await run(portal([[], [booking('Confirmed')]]))).outcome, 'booked');
});

test('backup script fails on a waiting-list place without retrying it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eacli-backup-'));
  writeFileSync(
    join(dir, 'node'),
    '#!/bin/sh\ncase "$*" in *"--member sam"*) echo \'{"ok":false,"error":{"code":"WAITLISTED"}}\'; exit 1;; esac\necho \'{"ok":true}\'\n'
  );
  chmodSync(join(dir, 'node'), 0o755);
  const script = fileURLToPath(new URL('../bin/backup-book.sh', import.meta.url));
  const result = await new Promise<{ code: number; stdout: string }>((resolve) => {
    execFile(
      'bash',
      [script, 'hiit', 'saturday'],
      { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, EACLI_BACKUP_PROFILES: 'sam alex' } },
      (err, stdout) => resolve({ code: Number(err?.code ?? 0), stdout })
    );
  });
  assert.equal(result.code, 1);
  assert.equal(result.stdout.match(/backup-book WAITLISTED profile=sam/g)?.length, 1);
  assert.match(result.stdout, /backup-book OK profile=alex/);
});
