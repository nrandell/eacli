import type { Page } from 'playwright';
import { bookClass } from './booking.js';
import { getBookings, type Booking } from './bookings.js';
import { resolveTargetDate } from './favourites.js';
import { findHeldBooking, isWaitingList } from './heldBooking.js';
import { resolveMember } from './members.js';
import { EacliCommandError } from './output.js';
import type { ResolvedProfile } from './profiles.js';

export interface BookAndVerifyOptions {
  memberName: string;
  activity: string;
  date: string;
}

export interface BookAndVerifyResult {
  outcome: 'booked' | 'already_booked';
  member: string;
  activity: string;
  date: string;
  time: string;
  status: string;
  reference?: string;
}

function toResult(outcome: BookAndVerifyResult['outcome'], member: string, b: Booking): BookAndVerifyResult {
  return {
    outcome,
    member,
    activity: b.activity,
    date: b.date,
    time: b.time,
    status: b.status,
    ...(b.reference ? { reference: b.reference } : {}),
  };
}

export { findHeldBooking };

const defaultPortal = { bookClass, getBookings, resolveMember };

function waitlisted(member: string, options: BookAndVerifyOptions): EacliCommandError {
  return new EacliCommandError(
    `${member} is only on the WAITING LIST for ${options.activity} on ${options.date}: no place is booked.`,
    'WAITLISTED'
  );
}

/** List bookings, book if not already held, then confirm from the bookings list. A waiting-list place is a failure. */
export async function bookAndVerify(
  page: Page,
  options: BookAndVerifyOptions,
  activeProfile?: ResolvedProfile,
  portal: typeof defaultPortal = defaultPortal
): Promise<BookAndVerifyResult> {
  const target = resolveTargetDate(options.date);
  const member = (await portal.resolveMember(page, options.memberName, activeProfile))?.name ?? options.memberName;
  const find = async () => findHeldBooking(await portal.getBookings(page), member, options.activity, target);

  const held = await find();
  if (held && isWaitingList(held)) throw waitlisted(member, options);
  if (held) return toResult('already_booked', member, held);

  let outcome: BookAndVerifyResult['outcome'] = 'booked';
  let bookError: unknown;
  let joinedWaitingList = false;
  try {
    joinedWaitingList = (await portal.bookClass(page, options, activeProfile)).waitlisted;
  } catch (err: unknown) {
    if (err instanceof EacliCommandError && err.code === 'ALREADY_BOOKED') outcome = 'already_booked';
    else bookError = err;
  }

  const after = await find();
  if (after ? isWaitingList(after) || (joinedWaitingList && after.status !== 'Confirmed') : joinedWaitingList) {
    throw waitlisted(member, options);
  }
  if (after) return toResult(outcome, member, after);
  if (bookError) throw bookError;
  throw new Error(
    `${member}: ${options.activity} on ${options.date} is not in the bookings list after ${outcome === 'booked' ? 'booking' : 'an "already booked" reply'}.`
  );
}
