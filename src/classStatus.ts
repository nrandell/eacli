import type { Page } from 'playwright';
import * as cheerio from 'cheerio';
import chalk from 'chalk';
import { MEMBER_HOME_URL, SELECT_SITE_URL, ensureNoErrorPage, ensurePreferredSite } from './connect.js';
import { collectManageBookingRows } from './cancelBooking.js';
import {
  collectFavouritesForMember,
  favouritesFromBookingRows,
  findFavourite,
  resolveTargetDate,
  type Favourite,
} from './favourites.js';
import { resolveMember, type LinkedMember } from './members.js';
import { safeGoto } from './nav.js';
import { getBookings } from './bookings.js';
import { findHeldBooking } from './heldBooking.js';
import type { ResolvedProfile } from './profiles.js';
import { getActiveRunLog } from './runLog.js';

/** In-centre group classes (HIIT, Combat, etc.) — not "Group Exercise - Virtual". */
const GROUP_EXERCISE_IN_PERSON_SELECTOR =
  '[data-qa-id="button-ActivityID=166GRPEX"], input.BookingLinkButton[value*="Group Exercise 16+"]';

/** Site picker buttons, or the activity group grid if the portal skips the picker. */
const SITE_READY_SELECTOR = 'input.BookingLinkButton, [id*="activityGroupsGrid"] input';

const FAVOURITE_ATTEMPTS = 2;

const DAY_TOKENS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export type SessionStatus = 'available' | 'waitlist' | 'full' | 'unknown';

export interface ClassSession {
  when: string;
  duration?: string;
  status: SessionStatus;
  detail: string;
  activityId?: string;
  resourceId?: string;
  scheduledAt?: string;
}

function parseQaId(qa: string): { activityId?: string; resourceId?: string; status?: string; scheduledAt?: string } {
  const out: { activityId?: string; resourceId?: string; status?: string; scheduledAt?: string } = {};
  for (const part of qa.split(/\s+/)) {
    const [k, v] = part.split('=');
    if (!k || !v) continue;
    if (k === 'ActivityID') out.activityId = v;
    if (k === 'ResourceID') out.resourceId = v;
    if (k === 'Status') out.status = v;
    if (k === 'Date') out.scheduledAt = v;
  }
  return out;
}

/** Parse session rows from mrmClassStatus.aspx (#ClassStatusWrapper). */
export function parseClassStatusSessions(html: string): ClassSession[] {
  const $ = cheerio.load(html);
  const sessions: ClassSession[] = [];

  $('#ClassStatusWrapper .col-xs-12.div-row').each((_, row) => {
    const $row = $(row);
    const when = $row.find('h4').first().text().replace(/\s+/g, ' ').trim();
    if (!when) return;

    const duration = $row.find('h4').eq(1).text().replace(/[()]/g, '').trim();
    const bookBtn = $row.find('input[id*="btnBook"], input.btn-success[value="Book"]');
    const availBtn = $row.find('input[id*="btnAvaliable"], input[id*="btnAvailable"]');
    const waitBtn = $row.find('input[id*="Wait"], input[value*="aitlist" i]');

    const qa =
      bookBtn.attr('data-qa-id') ?? availBtn.attr('data-qa-id') ?? waitBtn.attr('data-qa-id') ?? '';
    const meta = parseQaId(qa);

    let status: SessionStatus = 'unknown';
    let detail = meta.status || 'No action available';
    const waitVal = waitBtn.attr('value') ?? '';
    if (waitBtn.length > 0 || /waitlist/i.test(waitVal) || /waitlist/i.test(meta.status ?? '')) {
      status = 'waitlist';
      detail = waitVal || 'Waitlist';
    } else if (bookBtn.length > 0) {
      status = 'available';
      detail = bookBtn.attr('value') || 'Book';
    } else if (availBtn.length > 0) {
      status = 'available';
      detail = availBtn.attr('value') || 'Spaces available';
    } else if (/full/i.test(meta.status ?? '')) {
      status = 'full';
      detail = 'Full';
    }

    const session: ClassSession = { when, status, detail };
    if (duration) session.duration = duration;
    if (meta.activityId) session.activityId = meta.activityId;
    if (meta.resourceId) session.resourceId = meta.resourceId;
    if (meta.scheduledAt) session.scheduledAt = meta.scheduledAt;
    sessions.push(session);
  });

  return sessions;
}

export function getClassStatusPageMessage(html: string): string | undefined {
  const $ = cheerio.load(html);
  const alert = $('.alert-warning').first().text().replace(/\s+/g, ' ').trim();
  return alert || undefined;
}

/** Portal class-status message indicating the member already holds this booking. */
export function isAlreadyBookedPageMessage(msg: string | undefined): boolean {
  if (!msg) return false;
  return /already booked/i.test(msg);
}

/** Banner on the favourites path that can hide real slots for secondary members. Not an "already booked" answer. */
export function isOnBehalfMessage(msg: string | undefined): boolean {
  if (!msg || isAlreadyBookedPageMessage(msg)) return false;
  return /booking on behalf of/i.test(msg);
}

/** Activity group names from mrmselectActivityGroup.aspx (e.g. Group Exercise 16+ Yrs vs Virtual). */
export function parseActivityGroupNames(html: string): string[] {
  const $ = cheerio.load(html);
  const names: string[] = [];
  $('[id*="activityGroupsGrid"] input[type="submit"]').each((_, el) => {
    const value = $(el).attr('value')?.replace(/\s+/g, ' ').trim();
    if (value) names.push(value);
  });
  return names;
}

/** Wait for class status rows or a warning message after navigation. */
export async function waitForClassStatusContent(page: Page): Promise<void> {
  const rows = page.locator('#ClassStatusWrapper .col-xs-12.div-row, #ClassStatusWrapper .motion.div-row');
  const alert = page.locator('#ClassStatusWrapper .alert-warning, .alert-warning').first();
  await Promise.race([
    rows.first().waitFor({ state: 'visible', timeout: 15000 }),
    alert.waitFor({ state: 'visible', timeout: 15000 }),
  ]).catch(() => {});
}

async function openViaFavourite(page: Page, favourite: Favourite): Promise<void> {
  const favLink = favourite.activityId
    ? page.locator(`#collapseQuickBook a[data-qa-id*="ActivityID=${favourite.activityId}"]`).first()
    : page.locator('#collapseQuickBook a.btn-primary').filter({ hasText: new RegExp(favourite.name.split(/\s+/)[0]!, 'i') }).first();

  await favLink.click();
  await page.waitForURL(/mrmClassStatus\.aspx/i, { timeout: 60000 });
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await waitForClassStatusContent(page);
}

function normalizeActivity(s: string): string {
  return s.toLowerCase().replace(/^vir\s+/i, '').replace(/\s+/g, '');
}

/** Compact form for matching spaced labels like "H I I T". */
function compactActivity(s: string): string {
  return normalizeActivity(s).replace(/\s/g, '');
}

/**
 * Agents sometimes pass full portal labels ("H I I T Sat 08:25") or spaced
 * acronyms ("h I I t"). Strip trailing day/time fragments for matching.
 */
export function normalizeActivityQuery(query: string): string {
  let q = query.trim();
  // Drop trailing "Mon 19:00" / "Saturday 08:25" style suffixes
  q = q.replace(
    /\s+(sun|mon|tue|wed|thu|fri|sat|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b.*$/i,
    ''
  );
  q = q.replace(/\s+\d{1,2}:\d{2}.*$/i, '');
  return q.trim() || query.trim();
}

function activityMatchesDay(activityName: string, targetDate: Date): boolean {
  const dayToken = DAY_TOKENS[targetDate.getDay()]!;
  const name = activityName.toLowerCase();
  return name.includes(dayToken) || name.includes(dayToken.slice(0, 3));
}

/** Score how well an activity label matches a query (higher = better). */
export function scoreActivityMatch(activityName: string, query: string, targetDate?: Date): number {
  const normalizedQuery = normalizeActivityQuery(query);
  const q = compactActivity(normalizedQuery);
  const n = compactActivity(activityName);
  if (!q || !n) return 0;
  if (n === q) return 100;
  if (activityName === query || activityName === normalizedQuery) return 95;

  if (targetDate && !activityMatchesDay(activityName, targetDate)) return 0;

  let score = 0;
  if (n.includes(q)) score = 80 - Math.min(30, n.length - q.length);
  else if (q.includes(n)) score = 60;
  else return 0;

  if (targetDate) score += 15;

  // Prefer in-centre names over virtual when query has no "vir"
  if (!/^vir\b/i.test(normalizedQuery) && /^vir\b/i.test(activityName)) score -= 25;

  return score;
}

export function bestActivityMatch(
  activityNames: string[],
  query: string,
  targetDate?: Date
): string | undefined {
  let best: string | undefined;
  let bestScore = 0;
  for (const name of activityNames) {
    const score = scoreActivityMatch(name, query, targetDate);
    if (score > bestScore) {
      bestScore = score;
      best = name;
    }
  }
  return bestScore > 0 ? best : undefined;
}

/** Activity names from mrmSelectActivity.aspx (Group Exercise list). */
export function parseGroupExerciseActivities(html: string): string[] {
  const $ = cheerio.load(html);
  const names: string[] = [];
  const seen = new Set<string>();

  $('input.BookingLinkButton[type="submit"], input.btn-primary[type="submit"]').each((_, el) => {
    const value = $(el).attr('value')?.replace(/\s+/g, ' ').trim();
    if (!value || seen.has(value)) return;
    seen.add(value);
    names.push(value);
  });

  return names;
}

/** Make a Booking → preferred site → Group Exercise 16+ Yrs → activity picker. */
export async function navigateToGroupExerciseList(page: Page): Promise<void> {
  const log = getActiveRunLog();
  if (!/mrmselectActivityGroup\.aspx/i.test(page.url()) && !/mrmSelectActivity\.aspx/i.test(page.url())) {
    log?.phase('select-site');
    await safeGoto(page, SELECT_SITE_URL, {
      waitUntil: 'commit',
      readySelector: SITE_READY_SELECTOR,
      label: 'select-site',
    });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await ensurePreferredSite(page);
  }

  if (/mrmselectActivityGroup\.aspx/i.test(page.url())) {
    log?.phase('group-exercise-list');
    const groupBtn = page.locator(GROUP_EXERCISE_IN_PERSON_SELECTOR).first();
    await groupBtn.waitFor({ state: 'visible', timeout: 15000 });
    await groupBtn.click();
    await page.waitForURL(/mrmSelectActivity\.aspx/i, { timeout: 60000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  }
}

/** All bookable Group Exercise classes from Make a Booking (not QuickBook favourites). */
export async function listGroupExerciseActivities(page: Page): Promise<string[]> {
  await navigateToGroupExerciseList(page);
  return parseGroupExerciseActivities(await page.content());
}

async function clickActivityOnList(
  page: Page,
  activityQuery: string,
  mode: 'exact' | 'partial',
  targetDate?: Date
): Promise<string> {
  const log = getActiveRunLog();
  const query = normalizeActivityQuery(activityQuery);

  if (!/mrmSelectActivity\.aspx/i.test(page.url())) {
    await navigateToGroupExerciseList(page);
  }

  const buttons = page.locator('input.BookingLinkButton[type="submit"], input.btn-primary[type="submit"]');
  const count = await buttons.count();
  const names: string[] = [];

  for (let i = 0; i < count; i++) {
    const v = (await buttons.nth(i).getAttribute('value')) ?? '';
    if (v.trim()) names.push(v);
  }

  log?.info('activity list loaded', {
    url: page.url(),
    count: names.length,
    query: activityQuery,
    normalizedQuery: query,
  });

  if (names.length === 0) {
    await log?.captureFailure(page, 'empty-activity-list');
    const url = page.url();
    const title = await page.title().catch(() => '');
    throw new Error(
      `Activity list was empty while looking for "${activityQuery}" (page URL: ${url}${title ? `, title: ${title}` : ''}). ` +
        `The Group Exercise catalogue did not render — often a network glitch or stale session. ` +
        `Retry once; if it persists run login (force) then doctor. Diagnostics: .eacli-session/last-failure.html`
    );
  }

  if (mode === 'exact') {
    const exact = names.find(
      (n) =>
        n === activityQuery ||
        n === query ||
        normalizeActivity(n) === normalizeActivity(activityQuery) ||
        normalizeActivity(n) === normalizeActivity(query)
    );
    if (exact) {
      await buttons.filter({ hasText: exact }).first().click();
      await page.waitForURL(/mrmClassStatus\.aspx/i, { timeout: 60000 });
      await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
      await waitForClassStatusContent(page);
      return exact;
    }
  }

  const match = bestActivityMatch(names, query, targetDate);
  if (match) {
    log?.info('activity matched', { query: activityQuery, match });
    if (process.env.DEBUG) {
      console.log(chalk.gray(`[debug] Matched activity "${activityQuery}" → "${match}"`));
    }
    await buttons.filter({ hasText: match }).first().click();
    await page.waitForURL(/mrmClassStatus\.aspx/i, { timeout: 60000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await waitForClassStatusContent(page);
    return match;
  }

  throw new Error(
    `Activity "${activityQuery}" not found under Group Exercise 16+ Yrs. Examples: ${names.slice(0, 8).join(', ')}${names.length > 8 ? '…' : ''}`
  );
}

async function openViaBrowse(page: Page, activityQuery: string, targetDate?: Date): Promise<string> {
  await navigateToGroupExerciseList(page);
  return clickActivityOnList(page, activityQuery, 'partial', targetDate);
}

/** Open one Group Exercise activity via browse and return parsed sessions. */
export async function fetchSessionsViaBrowse(
  page: Page,
  activityName: string
): Promise<{ activityLabel: string; sessions: ClassSession[]; pageMessage?: string }> {
  await navigateToGroupExerciseList(page);
  const activityLabel = await clickActivityOnList(page, activityName, 'exact');
  await ensureNoErrorPage(page, 'class-status');
  const html = await page.content();
  const pageMessage = getClassStatusPageMessage(html);
  return {
    activityLabel,
    sessions: parseClassStatusSessions(html),
    ...(pageMessage ? { pageMessage } : {}),
  };
}

export interface OpenClassStatusOptions {
  memberName?: string;
  activity: string;
  /** Prefer a QuickBook favourite matching this day (e.g. saturday). */
  date?: string;
  activeProfile?: ResolvedProfile;
}

/** Open a favourite and return parsed sessions from the class status page. */
export async function fetchSessionsForFavourite(
  page: Page,
  member: LinkedMember | null,
  favourite: Favourite,
  activeProfile?: ResolvedProfile
): Promise<{ sessions: ClassSession[]; pageMessage?: string }> {
  if (member) await resolveMember(page, member.name, activeProfile);
  await openViaFavourite(page, favourite);
  await ensureNoErrorPage(page, 'class-status');
  const html = await page.content();
  const pageMessage = getClassStatusPageMessage(html);
  return {
    sessions: parseClassStatusSessions(html),
    ...(pageMessage ? { pageMessage } : {}),
  };
}

export interface OpenClassStatusResult {
  activityLabel: string;
  source: 'favourite' | 'browse';
  pageMessage?: string;
  /** Set when the portal reply was ambiguous and the bookings list settled it. */
  held?: boolean;
}

/** Read the reply reached by browsing; an ambiguous "already booked" one is settled by the bookings list. */
export async function settleBrowseReply(
  html: string,
  known: boolean | undefined,
  isHeld: () => Promise<boolean>
): Promise<{ pageMessage?: string; held?: boolean }> {
  const pageMessage = getClassStatusPageMessage(html);
  if (!pageMessage) return {};
  if (!isAlreadyBookedPageMessage(pageMessage)) return { pageMessage };
  const held = known ?? (parseClassStatusSessions(html).length === 0 ? await isHeld() : undefined);
  return { pageMessage, ...(held !== undefined ? { held } : {}) };
}

/** Navigate to the class status (slot picker) page for an activity. */
export async function openClassStatus(page: Page, options: OpenClassStatusOptions): Promise<OpenClassStatusResult> {
  const member = await resolveMember(page, options.memberName, options.activeProfile);
  const targetDate = options.date?.trim() ? resolveTargetDate(options.date) : undefined;
  let activityLabel = options.activity;
  let source: 'favourite' | 'browse' = 'browse';

  for (let attempt = 1; attempt <= FAVOURITE_ATTEMPTS && source === 'browse'; attempt++) {
    try {
      if (!/memberHomePage\.aspx/i.test(page.url())) {
        await safeGoto(page, MEMBER_HOME_URL, { label: 'member-home' });
      }
      let favourites = await collectFavouritesForMember(page, member ?? undefined);
      if (favourites.length === 0) {
        favourites = favouritesFromBookingRows(await collectManageBookingRows(page));
        await safeGoto(page, MEMBER_HOME_URL, { label: 'member-home' });
      }
      const favourite = findFavourite(favourites, options.activity, targetDate);
      await openViaFavourite(page, favourite);
      activityLabel = favourite.name;
      source = 'favourite';
    } catch (err: unknown) {
      getActiveRunLog()?.warn('favourite route failed', {
        attempt,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (source === 'browse') {
    activityLabel = await openViaBrowse(page, options.activity, targetDate);
  }

  await ensureNoErrorPage(page, 'class-status');
  await waitForClassStatusContent(page);

  const html = await page.content();
  const sessions = parseClassStatusSessions(html);
  const pageMessage = getClassStatusPageMessage(html);

  let held: boolean | undefined;
  const isHeld = async (): Promise<boolean> => {
    const who = member?.name ?? options.activeProfile?.name ?? '';
    return Boolean(findHeldBooking(await getBookings(page), who, normalizeActivityQuery(options.activity), targetDate));
  };

  if (sessions.length === 0 && pageMessage) {
    // The portal says "nothing available, or you are already booked": ask the bookings list.
    if (isAlreadyBookedPageMessage(pageMessage)) held = await isHeld();
    if (source === 'favourite' && (held === false || isOnBehalfMessage(pageMessage))) {
      try {
        const browseLabel = await openViaBrowse(page, options.activity, targetDate);
        await ensureNoErrorPage(page, 'class-status');
        const browseHtml = await page.content();
        return {
          activityLabel: browseLabel,
          source: 'browse',
          ...(await settleBrowseReply(browseHtml, held, isHeld)),
        };
      } catch (err: unknown) {
        getActiveRunLog()?.warn('browse fallback failed; keeping favourites answer', {
          error: err instanceof Error ? err.message : String(err),
        });
        await page.goto('about:blank');
      }
    }
  }

  return {
    activityLabel,
    source,
    ...(pageMessage ? { pageMessage } : {}),
    ...(held !== undefined ? { held } : {}),
  };
}
