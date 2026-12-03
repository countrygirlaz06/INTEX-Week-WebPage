// Call scheduling: weekly open hours (schedule_hours) and booked calls (appointments).
//
// Everything is in Solomon Islands time (Pacific/Guadalcanal, UTC+11 all year: no daylight
// saving), which is where the team works. Visitors pick a 30-minute slot in the next two weeks,
// at least a day ahead. A booked slot disappears for everyone else; a unique index in the
// database stops two people booking the same time at once.

const TIME_ZONE = 'Pacific/Guadalcanal';
const OFFSET_MS = 11 * 60 * 60 * 1000; // UTC+11, fixed
const SLOT_MINUTES = 30;  // length of one call
const DAYS_AHEAD = 14;    // how far ahead visitors can book
const LEAD_HOURS = 24;    // earliest bookable slot is this many hours from now
// Day names, Monday first. The database numbers weekdays 1 (Monday) to 7 (Sunday) to match.
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Used when there is no database (demo mode). Matches the rows seeded in db/schema.sql.
// Monday to Friday open 9:00 to 17:00; Saturday and Sunday closed.
const DEFAULT_HOURS = WEEKDAYS.map((name, i) => ({
  weekday: i + 1, is_open: i < 5, start_time: '09:00', end_time: '17:00',
}));

// "09:30" -> 570 (minutes past midnight). Working in minutes makes slot maths simple.
const minutes = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};

// 'YYYY-MM-DD' of a moment, in Solomon Islands time.
// Trick used throughout this file: add 11 hours to the UTC time, then read it as if it were UTC.
// That works because the offset never changes (no daylight saving).
function localDate(date) {
  return new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 10);
}

// UTC moment for a Solomon Islands date + minutes past midnight.
function toUtc(ymd, mins) {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + mins * 60000 - OFFSET_MS);
}

// Minutes past midnight of a moment, in Solomon Islands time.
// (864e5 = milliseconds in a day; 60000 = milliseconds in a minute.)
function localMinutes(date) {
  return Math.floor(((date.getTime() + OFFSET_MS) % 864e5) / 60000);
}

// 'YYYY-MM-DD' plus n days (n can be negative), e.g. addDays('2026-12-31', 1) -> '2027-01-01'.
function addDays(ymd, n) {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
}

// ISO weekday 1 (Monday) .. 7 (Sunday) of a 'YYYY-MM-DD'.
// JavaScript's getUTCDay() counts Sunday = 0; "+ 6) % 7) + 1" shifts it so Monday = 1, Sunday = 7.
function isoWeekday(ymd) {
  return ((new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

// The Monday of the week a date falls in (for the admin calendar's week view).
const weekStart = (ymd) => addDays(ymd, 1 - isoWeekday(ymd));

// Labels shown on the page, all in Solomon Islands time:
//   dayLabel   "Thursday 3 December"
//   timeLabel  "9:30 am"
//   whenLabel  "Thursday 3 December, 9:30 am"
//   callHoursLabel  a day's open hours, "9:00 am – 5:00 pm", or "Closed"
const dayFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' });
const timeFormat = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit' });
const dayLabel = (date) => dayFormat.format(date);
const timeLabel = (date) => timeFormat.format(date).toLowerCase().replace(' ', ' ');
const whenLabel = (date) => `${dayLabel(date)}, ${timeLabel(date)}`;
const callHoursLabel = (ymd, hours) => hours.is_open
  ? `${timeLabel(toUtc(ymd, minutes(hours.start_time)))} – ${timeLabel(toUtc(ymd, minutes(hours.end_time)))}`
  : 'Closed';

// The weekly open hours, always 7 entries (Monday first). A day missing from the table counts as closed.
async function getHours(pool) {
  if (!pool) return DEFAULT_HOURS;
  const { rows } = await pool.query(`SELECT weekday, is_open, to_char(start_time, 'HH24:MI') AS start_time,
      to_char(end_time, 'HH24:MI') AS end_time FROM srca.schedule_hours ORDER BY weekday`);
  return WEEKDAYS.map((name, i) => rows.find((r) => r.weekday === i + 1) || { ...DEFAULT_HOURS[i], is_open: false });
}

// Start times of booked (not cancelled) calls between `from` and `to`, as a Set of millisecond
// timestamps so a slot can be checked with one quick .has() lookup.
async function bookedTimes(pool, from, to) {
  if (!pool) return new Set();
  const { rows } = await pool.query(`SELECT starts_at FROM srca.appointments
    WHERE status = 'Booked' AND starts_at >= $1 AND starts_at < $2`, [from, to]);
  return new Set(rows.map((r) => r.starts_at.getTime()));
}

// Open slots grouped by day: [{ date, label, slots: [{ value (ISO), time }] }]
// `now` can be passed in so tests can pretend it's a particular time.
async function openSlots(pool, now = new Date()) {
  const hours = await getHours(pool);
  const earliest = now.getTime() + LEAD_HOURS * 3600e3; // 3600e3 = milliseconds in an hour
  const firstDay = localDate(now);
  const booked = await bookedTimes(pool, now, toUtc(addDays(firstDay, DAYS_AHEAD + 1), 0));
  const days = [];
  // Go through each day from today to DAYS_AHEAD days out, skipping closed days.
  for (let i = 0; i <= DAYS_AHEAD; i += 1) {
    const ymd = addDays(firstDay, i);
    const h = hours[isoWeekday(ymd) - 1];
    if (!h.is_open) continue;
    const slots = [];
    // Step through the open hours in 30-minute slots; the last slot must end by closing time.
    // Skip slots too soon (inside the 24-hour lead time) or already booked.
    for (let m = minutes(h.start_time); m + SLOT_MINUTES <= minutes(h.end_time); m += SLOT_MINUTES) {
      const at = toUtc(ymd, m);
      if (at.getTime() < earliest || booked.has(at.getTime())) continue;
      slots.push({ value: at.toISOString(), time: timeLabel(at) });
    }
    // Only list days that still have a free slot. The label uses noon so the date can't slip a day.
    if (slots.length) days.push({ date: ymd, label: dayLabel(toUtc(ymd, 12 * 60)), slots });
  }
  return days;
}

// The submitted slot if it is still open, otherwise null.
// The form's value is never trusted: it must exactly match a slot we would offer right now.
async function checkSlot(pool, value) {
  if (!value) return null;
  const days = await openSlots(pool);
  return days.some((d) => d.slots.some((s) => s.value === value)) ? new Date(value) : null;
}

// Booked (and cancelled) calls from `start` for `days` days, grouped by Solomon Islands day.
// Used by the admin Calendar page. Each day includes its open hours and its calls, with the
// caller's name and contact details from their inquiry.
async function agenda(pool, start, days) {
  const from = toUtc(start, 0);
  const to = toUtc(addDays(start, days), 0);
  const { rows } = await pool.query(`SELECT a.appointment_id, a.starts_at, a.status, a.inquiry_id,
      concat_ws(' ', i.first_name, i.middle_name, i.last_name) AS contact_name, i.inquiry_type, i.organization,
      i.email, i.phone
    FROM srca.appointments a JOIN srca.inquiries i USING (inquiry_id)
    WHERE a.starts_at >= $1 AND a.starts_at < $2
    ORDER BY a.starts_at, a.appointment_id`, [from, to]);
  const hours = await getHours(pool);
  const out = [];
  for (let i = 0; i < days; i += 1) {
    const ymd = addDays(start, i);
    const weekday = isoWeekday(ymd);
    const h = hours[weekday - 1];
    out.push({
      date: ymd,
      weekday,
      label: dayLabel(toUtc(ymd, 12 * 60)),
      hours: callHoursLabel(ymd, h),
      // minutes past midnight, for the week grid: open hours and each call's start
      open: h.is_open ? { start: minutes(h.start_time), end: minutes(h.end_time) } : null,
      calls: rows.filter((r) => localDate(r.starts_at) === ymd).map((r) => ({
        ...r, time: timeLabel(r.starts_at), mins: localMinutes(r.starts_at),
      })),
    });
  }
  return out;
}

module.exports = {
  TIME_ZONE, SLOT_MINUTES, DAYS_AHEAD, LEAD_HOURS, WEEKDAYS,
  getHours, openSlots, checkSlot, agenda, localDate, localMinutes, addDays, weekStart, dayLabel, timeLabel, whenLabel,
  callHoursLabel, toUtc,
};
