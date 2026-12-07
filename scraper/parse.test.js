const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { applyNewsletterPdf, buildData, cleanLine, htmlToLines, parseDiary, parseNotices, resolveDate } = require('./parse');

const samples = path.join(__dirname, 'samples');
const readLines = (name) => fs.readFileSync(path.join(samples, name), 'utf8').split(/\r?\n/).filter(Boolean);
const newsletter = readLines('2026-11-01-newsletter.txt');
const diaryPage = readLines('2026-11-01-diary.txt');
const pdf = readLines('2026-11-01-pdf.txt');
const expected = JSON.parse(fs.readFileSync(path.join(samples, '2026-11-01-expected.json'), 'utf8'));
const TODAY = '2026-11-01';
const build = (extra = {}) => buildData({ newsletter, diaryPage, pdf, previous: null, today: TODAY, ...extra });
const shape = ({ date, time, title, note, category, icon }) => ({ date, time, title, note, category, icon });
const sortAll = (events) => [...events].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

test('the saved pages give exactly the events in the approved mockups', () => {
  const { data, unread } = build();
  assert.deepEqual(sortAll(data.events.map(shape)), sortAll(expected.events));
  assert.deepEqual(data.feasts, expected.feasts);
  assert.deepEqual(unread, []);
});

test('each day keeps the approved order', () => {
  const { data } = build();
  const titles = (date) => data.events.filter((e) => e.date === date && e.category === 'church').map((e) => e.time);
  assert.deepEqual(titles('2026-11-01'), ['9:00am', '11:00am', '2:00pm', '6:00pm']);
  assert.deepEqual(titles('2026-11-03'), ['7:00am', '10:15am', '10:45am', '7:00pm']);
  assert.deepEqual(titles('2026-11-07'), ['9:30am', '10:15am', 'After Mass', '3:00pm']);
});

test('intentions, names and contact details never reach the data', () => {
  const text = JSON.stringify(build().data);
  assert.doesNotMatch(text, /Sample Name|\bRIP\b|example\.org|0000 000/);
});

test('a date with no year takes the next time it falls', () => {
  assert.deepEqual(resolveDate({ day: 23, month: 'January', weekday: 'Saturday' }, TODAY), { key: '2027-01-23' });
  assert.deepEqual(resolveDate({ day: 14, month: 'Nov' }, TODAY), { key: '2026-11-14' });
});

test('a date that has only just gone is treated as past', () => {
  assert.deepEqual(resolveDate({ day: 3, month: 'October', weekday: 'Saturday' }, TODAY), { past: true });
});

test('impossible dates and wrong weekdays are rejected', () => {
  assert.ok(resolveDate({ day: 31, month: 'November' }, TODAY).error);
  assert.ok(resolveDate({ day: 14, month: 'November', weekday: 'Monday' }, TODAY).error);
});

test('a wrong weekday in a notice is reported and not published', () => {
  const broken = newsletter.map((line) => line.replace('Monday 2 Nov 7.30pm', 'Tuesday 2 Nov 7.30pm'));
  const { data, unread } = build({ newsletter: broken, diaryPage: null });
  assert.ok(!data.events.some((e) => e.title === 'Journey in Faith'));
  assert.ok(unread.some((line) => /weekday/.test(line)));
});

test('a notice with a date and no rule is listed with contact details removed', () => {
  const extra = [...newsletter];
  extra.splice(extra.indexOf('Notices') + 1, 0, 'Quiz supper Sat 21 Nov, ring 0121 706 0505 or a.person@example.org');
  const { unread } = build({ newsletter: extra });
  assert.equal(unread.length, 1);
  assert.match(unread[0], /Quiz supper/);
  assert.doesNotMatch(unread[0], /0121|example\.org/);
});

test('an unknown diary entry is reported without copying its text', () => {
  const extra = [...newsletter];
  extra.splice(extra.indexOf('10.45 Rosary of the unborn') + 1, 0, '4.00 Private Person RIP');
  const { data, unread } = build({ newsletter: extra, diaryPage: null });
  assert.doesNotMatch(JSON.stringify(data), /Private Person/);
  assert.doesNotMatch(unread.join(), /Private Person/);
  assert.equal(unread.length, 1);
});

test('events stay stored when a newsletter stops mentioning them', () => {
  const previous = { feasts: { '2026-12-25': 'Christmas Day', '2026-10-01': 'Old' }, events: [
    { date: '2026-12-20', time: '3:00pm', title: 'Carol Service', note: '', category: 'church', icon: '⛪', source: 'newsletter' },
    { date: '2026-10-01', time: '3:00pm', title: 'Old Event', note: '', category: 'church', icon: '⛪', source: 'newsletter' }
  ] };
  const { data } = build({ previous });
  assert.ok(data.events.some((e) => e.title === 'Carol Service'));
  assert.ok(!data.events.some((e) => e.title === 'Old Event'));
  assert.equal(data.feasts['2026-12-25'], 'Christmas Day');
  assert.equal(data.feasts['2026-10-01'], undefined);
});

test('running again on the same pages changes nothing', () => {
  const first = build().data;
  const stored = JSON.parse(JSON.stringify(first));
  assert.deepEqual(build({ previous: stored }).data, first);
});

test('newer details replace what was stored for the same event', () => {
  const stored = JSON.parse(JSON.stringify(build().data));
  stored.events.find((e) => e.title === 'Christmas Market').note = 'An older and much longer note than the one in the newest notice';
  const market = build({ previous: stored }).data.events.filter((e) => e.title === 'Christmas Market');
  assert.equal(market.length, 1);
  assert.equal(market[0].note, 'Until 2:00pm. Parish Hall. Tables £15');
});

test('a fresh diary replaces its own days, so a moved Mass does not linger', () => {
  const previous = { feasts: {}, events: [
    { date: '2026-11-05', time: '8:00am', title: 'Mass', note: '', category: 'church', icon: 'mass', source: 'newsletter-diary' }
  ] };
  const { data } = build({ previous });
  assert.ok(!data.events.some((e) => e.date === '2026-11-05' && e.time === '8:00am'));
});

test('sample events never carry into real data', () => {
  const previous = { feasts: {}, events: [
    { date: '2026-12-20', time: '3:00pm', title: 'Pretend', note: '', category: 'church', icon: '⛪', source: 'sample' }
  ] };
  assert.ok(!build({ previous }).data.events.some((e) => e.title === 'Pretend'));
});

test('a run that reads far fewer events than before stops', () => {
  const previous = { feasts: {}, events: Array.from({ length: 200 }, (_, i) => (
    { date: '2026-12-20', time: '3:00pm', title: `Event ${i}`, note: '', category: 'church', icon: '⛪', source: 'newsletter' }
  )) };
  assert.throws(() => build({ previous }), /looks wrong/);
});

test('a page with no diary stops the run', () => {
  assert.throws(() => build({ newsletter: ['Nothing useful here'] }), /no Weekly Diary/);
});

test('a page that reads as almost empty stops the run', () => {
  assert.throws(() => build({ newsletter: newsletter.slice(0, 8), pdf: [] }), /looks wrong/);
});

test('the site\'s habits are tidied before reading', () => {
  assert.equal(cleanLine('Monday 2 nd November'), 'Monday 2nd November');
  assert.equal(cleanLine('6 . 00 Mass'), '6.00 Mass');
  assert.equal(cleanLine('10 .15 Mass'), '10.15 Mass');
  assert.deepEqual(htmlToLines('<p>Tickets &pound;12&nbsp;now</p><script>x</script><div>Next</div>'), ['Tickets £12 now', 'Next']);
});

test('newsletter PDF events replace the website copy of the same event', () => {
  const { data } = build();
  const newsletterPdf = { feasts: { '2026-11-08': '32nd Sunday, Remembrance Sunday' }, events: [
    { date: '2026-11-08', time: '9:00am', title: 'Mass', note: 'Sample Intention', category: 'church', icon: 'mass' },
    { date: '2026-11-14', time: '11:00am', title: 'Christmas Market', note: 'Fuller note', category: 'social', icon: '🎄' },
    { date: '2026-12-05', time: '12:00pm', title: 'Parish and School Christmas Fayre', note: 'Until 3:00pm', category: 'social', icon: '🎁' }
  ] };
  const result = applyNewsletterPdf(data, newsletterPdf, '2026-11-08');
  const masses = result.events.filter((e) => e.date === '2026-11-08' && e.time === '9:00am');
  assert.equal(masses.length, 1);
  assert.equal(masses[0].note, 'Sample Intention');
  assert.equal(result.events.filter((e) => e.title === 'Christmas Market').length, 1);
  assert.equal(result.events.find((e) => e.title === 'Parish and School Christmas Fayre').time, '12:00pm');
  assert.equal(result.feasts['2026-11-08'], '32nd Sunday, Remembrance Sunday');
});

test('a newer newsletter PDF replaces the older one, so a moved event shows once', () => {
  const { data } = build();
  const older = { events: [{ date: '2026-11-24', time: '', title: 'Funeral', note: '', category: 'church', icon: '⛪' }] };
  const newer = { events: [{ date: '2026-11-25', time: '10:00am', title: 'Funeral', note: '', category: 'church', icon: '⛪' }] };
  const result = applyNewsletterPdf(applyNewsletterPdf(data, older, TODAY), newer, TODAY);
  assert.deepEqual(result.events.filter((e) => e.title === 'Funeral').map((e) => e.date), ['2026-11-25']);
});

test('the Monday refresh keeps newsletter PDF events', () => {
  const stored = applyNewsletterPdf(build().data, { events: [
    { date: '2026-11-24', time: '', title: 'Funeral', note: '', category: 'church', icon: '⛪' }
  ] }, TODAY);
  assert.ok(build({ previous: stored }).data.events.some((e) => e.title === 'Funeral'));
});

test('a sentence that only mentions an event never gives it a date', () => {
  const extra = [...newsletter];
  extra.splice(extra.indexOf('Notices') + 1, 0, 'A good time to wind down after the Christmas Fayre at OLC Please email Paul by November 23 to signal attendance');
  const { data, unread } = build({ newsletter: extra });
  assert.ok(!data.events.some((e) => e.date === '2026-11-23'));
  assert.equal(unread.length, 1);
});

test('a day heading with a feast after the date starts a new day', () => {
  const lines = [
    'Weekly Diary', '6th December - 13th December 2026', 'Second Sunday of Advent 6th December',
    '9.00 Mass Sample Name', '6.00 Mass Sample Name',
    'Thursday 10th December', '7.00 Mass Sample Name', '10.15 Mass Sample Name', '7.00pm Advent Reflection',
    'Friday 11th December St.Damasus', '7.00 Mass Sample Name', '10.15 Mass Sample Name',
    'Saturday 12thDecember Our Lady of Guadelupe', '9.30 Confessions', '10.15 Sample Name', 'Notices'
  ];
  const diary = parseDiary(lines.map(cleanLine), '2026-12-06');
  const on = (date) => diary.events.filter((e) => e.date === date).map((e) => `${e.time} ${e.title}`);
  assert.deepEqual(on('2026-12-11'), ['7:00am Mass', '10:15am Mass']);
  assert.deepEqual(on('2026-12-12'), ['9:30am Confessions', '10:15am Mass']);
  assert.equal(diary.feasts['2026-12-11'], 'St.Damasus');
  assert.ok(!diary.events.some((e) => /pm$/.test(e.time) && Number(e.time.split(':')[0]) >= 9 && Number(e.time.split(':')[0]) !== 12));
});

test('a diary time that works out after 9pm is reported, never published', () => {
  const lines = ['Weekly Diary', '6th December - 13th December 2026', 'Thursday 10th December',
    '7.00 Mass Sample Name', '7.00pm Advent Reflection', '9.30 Confessions', 'Notices'];
  const diary = parseDiary(lines.map(cleanLine), '2026-12-06');
  assert.ok(!diary.events.some((e) => e.title === 'Confessions'));
  assert.ok(diary.unread.some((line) => /looks wrong/.test(line)));
});

test('Monday Meditation dates that aren\'t Mondays are reported', () => {
  const lines = ['Notices', 'MONDAY MEDITATION AT HOLY SOULS: 1pm in Parish Meeting Room, Jan 11 & 2; Feb 8', 'REGULAR ACTIVITIES IN OUR PARISH HALL'];
  const out = parseNotices(lines, '2026-12-07', { dates: [], feasts: {}, events: [] });
  assert.deepEqual(out.events.map((e) => e.date), ['2027-01-11', '2027-02-08']);
  assert.match(out.unread.join(), /not a Monday/);
});
