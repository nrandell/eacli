import type { Booking } from './bookings.js';
import { parseSessionDateLabel, sameCalendarDay } from './favourites.js';

function compact(value: string): string {
  return value.toLowerCase().replace(/\s+/g, '');
}

export function isWaitingList(booking: Booking): boolean {
  return /wait/i.test(booking.status);
}

/** The booking this member already holds for the activity on that day, if any. */
export function findHeldBooking(
  bookings: Booking[],
  memberName: string,
  activity: string,
  target?: Date
): Booking | undefined {
  const query = compact(activity);
  const member = memberName.toLowerCase();
  const matches = bookings.filter((b) => {
    const day = target ? parseSessionDateLabel(b.date) : null;
    const name = compact(b.activity);
    if (target && (!day || !sameCalendarDay(day, target))) return false;
    if (!name.includes(query) || (name.startsWith('vir') && !query.startsWith('vir'))) return false;
    if (/cancel/i.test(b.status)) return false;
    return b.members.length === 0 || b.members.some((m) => m.toLowerCase().includes(member));
  });
  return matches.find((b) => !isWaitingList(b)) ?? matches[0];
}
