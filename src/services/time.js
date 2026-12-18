/**
 * Date and time helpers.
 *
 * Nothing in this module reads the system clock. "Now" comes from
 * data/meta.json and is passed in by the caller, so every time comparison
 * in the service is reproducible.
 *
 * We parse timestamps with explicit regular expressions instead of
 * Date.parse(), because Date.parse() silently accepts many loose formats
 * (and treats a date-only string as UTC midnight), which would let a
 * malformed request turn into a real but wrong reschedule.
 */

const ISO_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_FIRST_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

const MS_PER_MINUTE = 60 * 1000;

function daysInMonth(year, month) {
  // Day 0 of the next month is the last day of this month.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isValidCalendarDay(year, month, day) {
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

function pad(number) {
  return String(number).padStart(2, '0');
}

/**
 * Returns the UTC offset of a time zone at a given instant, in minutes.
 * Uses Intl so that any IANA zone in meta.json works, not only IST.
 *
 * @param {number} epochMs
 * @param {string} timeZone - IANA name, e.g. "Asia/Kolkata".
 * @returns {number} Offset in minutes (330 for IST).
 */
export function offsetMinutes(epochMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  }).formatToParts(new Date(epochMs));
  const label = parts.find((part) => part.type === 'timeZoneName').value; // "GMT+05:30" or "GMT"
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(label);
  if (!match) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

/**
 * Parses an ISO 8601 date-time into epoch milliseconds.
 *
 * A timestamp without an offset is read as wall-clock time in `timeZone`
 * (the programme time zone from meta.json); every family in the data is
 * in India and every session is stored in IST.
 *
 * @param {unknown} text
 * @param {string} timeZone
 * @returns {number|null} Epoch milliseconds, or null if the text is not a
 *   complete, real date-time.
 */
export function parseInstant(text, timeZone) {
  if (typeof text !== 'string') return null;
  const match = ISO_DATETIME.exec(text.trim());
  if (!match) return null;

  const [, y, mo, d, h, mi, s = '00', offset] = match;
  const [year, month, day, hour, minute, second] = [y, mo, d, h, mi, s].map(Number);
  if (!isValidCalendarDay(year, month, day)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  const wallClockAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);

  if (offset === 'Z') return wallClockAsUtc;

  if (offset) {
    const sign = offset[0] === '-' ? -1 : 1;
    const offsetHours = Number(offset.slice(1, 3));
    const offsetMins = Number(offset.slice(4, 6));
    if (offsetHours > 14 || offsetMins > 59) return null;
    return wallClockAsUtc - sign * (offsetHours * 60 + offsetMins) * MS_PER_MINUTE;
  }

  // No offset: resolve in the programme time zone. The second lookup
  // corrects the rare case where a DST change sits between the two guesses.
  const firstGuess = wallClockAsUtc - offsetMinutes(wallClockAsUtc, timeZone) * MS_PER_MINUTE;
  return wallClockAsUtc - offsetMinutes(firstGuess, timeZone) * MS_PER_MINUTE;
}

/**
 * Formats an instant as an ISO 8601 string in the given time zone,
 * e.g. "2026-12-21T11:30:00+05:30".
 *
 * Sessions are returned in one consistent zone so that the model never
 * has to convert "06:00Z" into the family's local time itself.
 *
 * @param {number} epochMs
 * @param {string} timeZone
 * @returns {string}
 */
export function formatInTimeZone(epochMs, timeZone) {
  const offset = offsetMinutes(epochMs, timeZone);
  const local = new Date(epochMs + offset * MS_PER_MINUTE);
  const sign = offset < 0 ? '-' : '+';
  const absolute = Math.abs(offset);
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}` +
    `T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}` +
    `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
  );
}

/**
 * Returns the calendar date (YYYY-MM-DD) of an instant in a time zone.
 * Used to compare an instant against date-only rules such as the winter break.
 *
 * @param {number} epochMs
 * @param {string} timeZone
 * @returns {string}
 */
export function calendarDateInTimeZone(epochMs, timeZone) {
  return formatInTimeZone(epochMs, timeZone).slice(0, 10);
}

/**
 * Validates a strict YYYY-MM-DD date supplied by a caller.
 *
 * @param {unknown} text
 * @returns {string|null} The same date string, or null if invalid.
 */
export function parseCalendarDate(text) {
  if (typeof text !== 'string') return null;
  const match = ISO_DATE.exec(text);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  return isValidCalendarDay(year, month, day) ? text : null;
}

/**
 * Normalises a date found in progress_logs.json to YYYY-MM-DD.
 *
 * Some log entries use DD/MM/YYYY (e.g. "17/12/2026"). We read slashed
 * dates as day-first because that is the Indian convention and because
 * "17/12/2026" can only be day-first; we apply the same rule to every
 * slashed date rather than guessing per entry.
 *
 * @param {unknown} raw
 * @returns {string|null} ISO date, or null when the value cannot be read.
 */
export function normalizeLogDate(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (parseCalendarDate(text)) return text;

  const match = DAY_FIRST_DATE.exec(text);
  if (!match) return null;
  const [day, month, year] = match.slice(1).map(Number);
  if (!isValidCalendarDay(year, month, day)) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}
