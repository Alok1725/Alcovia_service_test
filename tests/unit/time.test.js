import { describe, it, expect } from 'vitest';
import {
  parseInstant,
  formatInTimeZone,
  parseCalendarDate,
  normalizeLogDate,
} from '../../src/services/time.js';

const IST = 'Asia/Kolkata';

describe('parseInstant', () => {
  it('should_treat_utc_and_ist_spellings_of_the_same_moment_as_equal', () => {
    // S007 in the data is stored as 06:00Z, which is 11:30 IST.
    expect(parseInstant('2026-12-21T06:00:00Z', IST)).toBe(
      parseInstant('2026-12-21T11:30:00+05:30', IST),
    );
  });

  it('should_order_a_utc_session_after_now_when_it_is_later_in_real_time', () => {
    // A plain string comparison would wrongly put "06:00Z" before "10:00+05:30".
    const now = parseInstant('2026-12-21T10:00:00+05:30', IST);
    expect(parseInstant('2026-12-21T06:00:00Z', IST)).toBeGreaterThan(now);
  });

  it('should_interpret_a_datetime_without_offset_in_the_programme_timezone', () => {
    expect(parseInstant('2026-12-28T17:30:00', IST)).toBe(
      parseInstant('2026-12-28T17:30:00+05:30', IST),
    );
  });

  it('should_accept_minutes_precision_without_seconds', () => {
    expect(parseInstant('2026-12-28T17:30+05:30', IST)).toBe(
      parseInstant('2026-12-28T17:30:00+05:30', IST),
    );
  });

  it.each([
    ['empty string', ''],
    ['date only', '2026-12-28'],
    ['natural language', 'next thursday 5pm'],
    ['impossible day', '2026-02-30T10:00:00+05:30'],
    ['impossible hour', '2026-12-28T25:00:00+05:30'],
    ['bad offset', '2026-12-28T10:00:00+99:00'],
    ['non-string', 12345],
  ])('should_reject_%s', (_label, value) => {
    expect(parseInstant(value, IST)).toBeNull();
  });
});

describe('formatInTimeZone', () => {
  it('should_render_an_instant_with_the_ist_offset', () => {
    const ms = parseInstant('2026-12-21T06:00:00Z', IST);
    expect(formatInTimeZone(ms, IST)).toBe('2026-12-21T11:30:00+05:30');
  });

  it('should_round_trip_an_ist_timestamp_unchanged', () => {
    const text = '2026-12-22T18:00:00+05:30';
    expect(formatInTimeZone(parseInstant(text, IST), IST)).toBe(text);
  });
});

describe('parseCalendarDate', () => {
  it('should_accept_a_valid_iso_date', () => {
    expect(parseCalendarDate('2026-11-01')).toBe('2026-11-01');
  });

  it.each(['2026-13-01', '2026-02-29', '01/11/2026', '2026-1-1', '', null, 20261101])(
    'should_reject_%s',
    (value) => {
      expect(parseCalendarDate(value)).toBeNull();
    },
  );
});

describe('normalizeLogDate', () => {
  it('should_keep_iso_dates', () => {
    expect(normalizeLogDate('2026-12-07')).toBe('2026-12-07');
  });

  it('should_convert_day_first_dates_found_in_the_progress_logs', () => {
    // L006 is "17/12/2026": day-first, since there is no 17th month.
    expect(normalizeLogDate('17/12/2026')).toBe('2026-12-17');
    expect(normalizeLogDate('09/11/2026')).toBe('2026-11-09');
  });

  it('should_return_null_for_unreadable_dates', () => {
    expect(normalizeLogDate('31/02/2026')).toBeNull();
    expect(normalizeLogDate('yesterday')).toBeNull();
  });
});
