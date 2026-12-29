import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { parseSessionDateLabel } from '../src/favourites.js';
import { cancelLinkFor, findMatchingManageBookingRow, parseManageBookings } from '../src/cancelBooking.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(__dirname, 'fixtures');

function loadFixture(name: string): string {
  return readFileSync(join(fixtureDir, name), 'utf8');
}

test('parseManageBookings marks enabled cancel links as cancellable', () => {
  const rows = parseManageBookings(loadFixture('manage-bookings-waitlist-and-confirmed.html'));
  const cancellable = rows.filter((r) => r.cancellable);
  assert.ok(cancellable.length > 0);
  assert.equal(cancellable.some((r) => r.status === 'Waiting List'), true);
});

test('parseManageBookings marks disabled cancel icons as not cancellable', () => {
  const html = `
    <table id="ctl00_MainContent_rptMain_ctl01_gvBookings">
      <caption><h4>Confirmed bookings</h4></caption>
      <tr>
        <td>Combat Thu 19:00</td><td>Thu 25 Jun</td><td>19:00</td><td>Alton</td><td>Paid</td><td>Nick</td>
        <td><a class="aspNetDisabled" title="This booking cannot be cancelled"
          data-qa-id="lnkbutton-Cancel-ID123 Date&amp;Time=25/06/2026">Cancel</a></td>
      </tr>
    </table>`;
  const rows = parseManageBookings(html);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.cancellable, false);
});
const household = () => parseManageBookings(loadFixture('manage-bookings-multi-member.html'));
// Rows carry no year, so the query date has to be in the year the parser will infer.
const may = (day: number) => {
  const d = parseSessionDateLabel(`Thu ${day} May, 19:00`)!;
  return `${d.getFullYear()}-05-${day}`;
};

test('findMatchingManageBookingRow picks the requested member', () => {
  const row = findMatchingManageBookingRow(household(), {
    activity: 'combat',
    date: may(21),
    memberName: 'Hayley Randell',
  });
  assert.equal(row.member, 'Hayley Randell');
});

test('findMatchingManageBookingRow never falls back to another member', () => {
  const rows = household().filter((r) => r.member === 'Nick Randell');
  assert.throws(
    () => findMatchingManageBookingRow(rows, { activity: 'combat', date: may(21), memberName: 'Hayley Randell' }),
    /No booking found/
  );
});

test('findMatchingManageBookingRow narrows by time', () => {
  const [first] = household().filter((r) => r.member === 'Nick Randell');
  const rows = [first!, { ...first!, time: '07:00' }];
  const query = { activity: 'hiit', date: may(19), memberName: 'Nick Randell' };
  assert.throws(() => findMatchingManageBookingRow(rows, query), /Multiple bookings/);
  assert.equal(findMatchingManageBookingRow(rows, { ...query, time: '7:00' }).time, '07:00');
});

test('cancelLinkFor targets one member when both share a cancel id', async () => {
  const link = (row: string) =>
    `<a data-qa-id="lnkbutton-Cancel-ID1 Date&amp;Time=05/01/2027" href="#${row}">Cancel</a>`;
  const tr = (member: string) => `<tr><td>H I I T</td><td> ${member} </td><td>${link(member.split(' ')[0]!)}</td></tr>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<table id="x_gvBookings">${tr('Nick Randell')}${tr('Hayley Randell')}</table>`);
    for (const member of ['Nick Randell', 'Hayley Randell']) {
      const target = cancelLinkFor(page, {
        activity: 'H I I T',
        date: 'Tue 05 Jan',
        time: '18:40',
        site: '',
        member,
        cancelQaId: 'lnkbutton-Cancel-ID1 Date&Time=05/01/2027',
        status: 'Confirmed',
      });
      assert.equal(await target.count(), 1);
      assert.equal(await target.getAttribute('href'), `#${member.split(' ')[0]}`);
    }
  } finally {
    await browser.close();
  }
});
