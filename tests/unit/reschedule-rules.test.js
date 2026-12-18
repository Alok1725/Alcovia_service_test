import { describe, it, expect } from 'vitest';
import { checkRescheduleRules } from '../../src/tools/rescheduleSession.js';
import { parseInstant } from '../../src/services/time.js';
import { ToolError } from '../../src/errors.js';

/**
 * The scheduling rules in isolation, against a hand-built store, so the
 * boundaries (exactly 12 hours, the break's first/last minute) can be
 * tested precisely without depending on the shipped sessions.
 */
const TZ = 'Asia/Kolkata';
const at = (text) => parseInstant(text, TZ);
const NOW = '2026-12-21T10:00:00+05:30';

function makeSession(overrides = {}) {
  const start = overrides.start ?? '2026-12-26T17:00:00+05:30';
  return {
    session_id: 'X1',
    student_id: 'ST1',
    mentor_id: 'M1',
    mentor_name: 'Mentor One',
    duration_min: 45,
    status: 'scheduled',
    ...overrides,
    start,
    startMs: at(start),
  };
}

function makeStore({ sessions = [], actions = [] } = {}) {
  return {
    nowMs: at(NOW),
    timeZone: TZ,
    data: { sessions },
    actions: (tool) => actions.filter((a) => a.tool === tool),
  };
}

function check(session, newStart, store = makeStore({ sessions: [session] })) {
  return () => checkRescheduleRules({ session, newStartMs: at(newStart), store });
}

describe('checkRescheduleRules: notice period boundaries', () => {
  it('should_allow_a_session_exactly_12_hours_away', () => {
    const session = makeSession({ start: '2026-12-21T22:00:00+05:30' });
    expect(check(session, '2026-12-26T17:00:00+05:30')).not.toThrow();
  });

  it('should_refuse_a_session_one_minute_short_of_12_hours', () => {
    const session = makeSession({ start: '2026-12-21T21:59:00+05:30' });
    expect(check(session, '2026-12-26T17:00:00+05:30')).toThrow(/12 hours/);
  });

  it('should_allow_a_new_time_exactly_12_hours_from_now', () => {
    expect(check(makeSession(), '2026-12-21T22:00:00+05:30')).not.toThrow();
  });
});

describe('checkRescheduleRules: winter break boundaries', () => {
  it.each([
    ['last slot before the break', '2026-12-29T23:15:00+05:30', false],
    ['session running past midnight into 30 Dec', '2026-12-29T23:16:00+05:30', true],
    ['first minute of the break', '2026-12-30T00:00:00+05:30', true],
    ['last day of the break', '2027-01-03T20:00:00+05:30', true],
    ['first day after the break', '2027-01-04T00:00:00+05:30', false],
  ])('%s', (_label, newStart, refused) => {
    const assertion = expect(check(makeSession(), newStart));
    if (refused) assertion.toThrow(/winter break/);
    else assertion.not.toThrow();
  });
});

describe('checkRescheduleRules: overlaps', () => {
  it('should_allow_back_to_back_sessions_that_only_touch', () => {
    const other = makeSession({ session_id: 'X2', start: '2026-12-27T17:00:00+05:30' });
    const session = makeSession();
    const store = makeStore({ sessions: [session, other] });
    // 16:15 + 45 min ends exactly at 17:00 when the other session starts.
    expect(check(session, '2026-12-27T16:15:00+05:30', store)).not.toThrow();
  });

  it('should_ignore_cancelled_sessions_when_checking_overlap', () => {
    const cancelled = makeSession({ session_id: 'X2', start: '2026-12-27T17:00:00+05:30', status: 'cancelled' });
    const session = makeSession();
    expect(check(session, '2026-12-27T17:00:00+05:30', makeStore({ sessions: [session, cancelled] }))).not.toThrow();
  });
});

describe('checkRescheduleRules: monthly limit', () => {
  const reschedule = (studentId, recordedAt) => ({ tool: 'reschedule_session', student_id: studentId, recorded_at: recordedAt });

  it('should_count_only_this_students_reschedules_in_the_current_month', () => {
    const session = makeSession();
    const store = makeStore({
      sessions: [session],
      actions: [
        reschedule('ST1', '2026-11-30T10:00:00+05:30'), // last month
        reschedule('ST1', '2026-12-02T10:00:00+05:30'),
        reschedule('ST1', '2026-12-10T10:00:00+05:30'),
        reschedule('ST2', '2026-12-11T10:00:00+05:30'), // another student
      ],
    });
    expect(check(session, '2026-12-27T17:00:00+05:30', store)).not.toThrow();
  });

  it('should_refuse_the_fourth_reschedule_in_a_month', () => {
    const session = makeSession();
    const store = makeStore({
      sessions: [session],
      actions: ['01', '05', '09'].map((d) => reschedule('ST1', `2026-12-${d}T10:00:00+05:30`)),
    });
    expect(check(session, '2026-12-27T17:00:00+05:30', store)).toThrow(ToolError);
  });
});
