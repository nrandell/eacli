import assert from 'node:assert/strict';
import test from 'node:test';
import { findHeldBooking } from '../src/bookAndVerify.js';
import { isOnBehalfMessage } from '../src/classStatus.js';
import { resolveTargetDate } from '../src/favourites.js';
import { BACKOFF_MS, DEFAULT_ATTEMPTS, NAV_TIMEOUT_MS } from '../src/nav.js';

const target = resolveTargetDate('today');
const [weekday, month, day] = target.toDateString().split(' ');
const booking = {
  date: `${weekday} ${day} ${month}`,
  time: '10:30',
  activity: 'BodyCombat Sun 10:30',
  location: 'Centre',
  status: 'Confirmed',
  members: ['Sam Example'],
};

test('findHeldBooking matches member, activity and day', () => {
  assert.equal(findHeldBooking([booking], 'Sam Example', 'combat', target), booking);
  assert.equal(findHeldBooking([booking], 'Alex Example', 'combat', target), undefined);
  assert.equal(findHeldBooking([booking], 'Sam Example', 'hiit', target), undefined);
  const virtual = { ...booking, activity: 'Vir BodyCombat' };
  assert.equal(findHeldBooking([virtual], 'Sam Example', 'combat', target), undefined);
});

test('only the on-behalf banner sends the favourites route to browse', () => {
  assert.equal(isOnBehalfMessage("You're booking on behalf of Sam"), true);
  assert.equal(isOnBehalfMessage('Already booked'), false);
  assert.equal(isOnBehalfMessage(undefined), false);
});

test('navigation allows a slow portal', () => {
  assert.ok(NAV_TIMEOUT_MS >= 45_000);
  assert.equal(DEFAULT_ATTEMPTS, 4);
  assert.deepEqual(BACKOFF_MS, [10_000, 30_000, 60_000]);
});
