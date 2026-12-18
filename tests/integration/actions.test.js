import { describe, it, expect, beforeEach } from 'vitest';
import { makeTestApp, callTool } from '../http.js';
import { readLog } from '../helpers.js';

// "now" in meta.json is 2026-12-21T10:00:00+05:30.

let app;
let logPath;
beforeEach(() => {
  ({ app, logPath } = makeTestApp());
});

const reschedule = (caller, role, session_id, new_datetime) =>
  callTool(app, 'reschedule_session', caller, role, { session_id, new_datetime });

async function sessionStart(caller, role, studentId, sessionId) {
  const res = await callTool(app, 'list_sessions', caller, role, { student_id: studentId });
  return res.body.data.sessions.find((s) => s.session_id === sessionId).start;
}

describe('reschedule_session: allowed moves', () => {
  it('should_let_a_linked_parent_move_a_session_and_log_it', async () => {
    const res = await reschedule('P014', 'parent', 'S005', '2026-12-28T17:30:00+05:30');

    expect(res.body.ok).toBe(true);
    expect(res.body.data.session).toMatchObject({ session_id: 'S005', start: '2026-12-28T17:30:00+05:30' });
    expect(readLog(logPath)).toEqual([
      expect.objectContaining({
        tool: 'reschedule_session',
        caller_id: 'P014',
        role: 'parent',
        student_id: 'ST014',
        session_id: 'S005',
        previous_start: '2026-12-29T16:30:00+05:30',
        new_start: '2026-12-28T17:30:00+05:30',
        recorded_at: '2026-12-21T10:00:00+05:30',
      }),
    ]);
  });

  it('should_reflect_rescheduled_time_in_subsequent_requests', async () => {
    await reschedule('P014', 'parent', 'S005', '2026-12-28T17:30:00+05:30');
    expect(await sessionStart('P014', 'parent', 'ST014', 'S005')).toBe('2026-12-28T17:30:00+05:30');
  });

  it('should_reorder_upcoming_sessions_after_a_move', async () => {
    // S005 (29 Dec) moves after S067 (26 Dec) -> before it.
    await reschedule('ST014', 'teen', 'S005', '2026-12-24T17:00:00+05:30');
    const res = await callTool(app, 'list_sessions', 'ST014', 'teen', { status: 'upcoming' });
    expect(res.body.data.sessions.map((s) => s.session_id)).toEqual(['S005', 'S067']);
  });

  it('should_let_the_assigned_coach_reschedule', async () => {
    const res = await reschedule('C02', 'coach', 'S005', '2026-12-28T17:30:00+05:30');
    expect(res.body.ok).toBe(true);
  });

  it('should_store_a_utc_request_and_return_it_in_ist', async () => {
    const res = await reschedule('P014', 'parent', 'S005', '2026-12-28T12:00:00Z');
    expect(res.body.data.session.start).toBe('2026-12-28T17:30:00+05:30');
  });

  it('should_read_a_datetime_without_offset_as_ist', async () => {
    const res = await reschedule('P014', 'parent', 'S005', '2026-12-28T17:30:00');
    expect(res.body.data.session.start).toBe('2026-12-28T17:30:00+05:30');
  });

  it('should_allow_moving_to_the_first_day_after_the_winter_break', async () => {
    const res = await reschedule('P014', 'parent', 'S005', '2027-01-04T17:00:00+05:30');
    expect(res.body.ok).toBe(true);
  });
});

describe('reschedule_session: refusals', () => {
  async function expectRefused(res, code, messagePattern) {
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe(code);
    if (messagePattern) expect(res.body.error.message).toMatch(messagePattern);
    // A refused action must leave no trace in the log.
    expect(readLog(logPath)).toEqual([]);
  }

  it('should_refuse_a_parent_moving_another_familys_session', async () => {
    const res = await reschedule('P001', 'parent', 'S005', '2026-12-28T17:30:00+05:30');
    await expectRefused(res, 'forbidden');
    expect(await sessionStart('P014', 'parent', 'ST014', 'S005')).toBe('2026-12-29T16:30:00+05:30');
  });

  it('should_not_reveal_whose_session_it_is_when_refusing', async () => {
    const res = await reschedule('P001', 'parent', 'S005', '2026-12-28T17:30:00+05:30');
    expect(res.body.error.message).not.toMatch(/ST014|Kiara|Nikhil|2026-12-29/);
  });

  it('should_check_permission_before_session_state', async () => {
    // S009 is cancelled; an outsider must get "forbidden", not "cancelled".
    const res = await reschedule('P001', 'parent', 'S009', '2026-12-28T17:30:00+05:30');
    await expectRefused(res, 'forbidden');
  });

  it('should_return_not_found_for_an_unknown_session', async () => {
    await expectRefused(await reschedule('P014', 'parent', 'S999', '2026-12-28T17:30:00+05:30'), 'not_found');
  });

  it('should_refuse_a_session_less_than_12_hours_away', async () => {
    // S007 starts today at 11:30 IST (stored as 06:00Z): 90 minutes' notice.
    const res = await reschedule('P008', 'parent', 'S007', '2026-12-28T17:30:00+05:30');
    await expectRefused(res, 'invalid_request', /12 hours/);
  });

  it('should_refuse_a_past_session_even_if_still_marked_scheduled', async () => {
    const res = await reschedule('P002', 'parent', 'S006', '2026-12-28T19:00:00+05:30');
    await expectRefused(res, 'invalid_request', /already/);
  });

  it('should_refuse_a_cancelled_session', async () => {
    const res = await reschedule('P005', 'parent', 'S009', '2026-12-28T17:30:00+05:30');
    await expectRefused(res, 'invalid_request', /cancelled/);
  });

  it('should_refuse_a_completed_session', async () => {
    const res = await reschedule('P010', 'parent', 'S008', '2026-12-28T17:30:00+05:30');
    await expectRefused(res, 'invalid_request');
  });

  it('should_refuse_a_new_time_less_than_12_hours_from_now', async () => {
    const res = await reschedule('P014', 'parent', 'S005', '2026-12-21T18:00:00+05:30');
    await expectRefused(res, 'invalid_request', /12 hours/);
  });

  it('should_refuse_a_new_time_in_the_past', async () => {
    await expectRefused(await reschedule('P014', 'parent', 'S005', '2026-12-01T17:00:00+05:30'), 'invalid_request');
  });

  it.each(['2026-12-30T17:00:00+05:30', '2027-01-03T12:00:00+05:30', '2026-12-29T23:45:00+05:30'])(
    'should_refuse_a_time_inside_the_winter_break_%s',
    async (when) => {
      // F016: no sessions 30 Dec - 3 Jan. 23:45 on 29 Dec would run into 30 Dec.
      await expectRefused(await reschedule('P014', 'parent', 'S005', when), 'invalid_request', /winter break/);
    },
  );

  it('should_refuse_a_time_that_overlaps_another_session_of_the_student', async () => {
    // ST006 already has S003 at 17:00 on 23 Dec.
    const res = await reschedule('P004', 'parent', 'S004', '2026-12-23T17:30:00+05:30');
    await expectRefused(res, 'invalid_request', /S003/);
  });

  it('should_refuse_a_time_that_double_books_the_mentor', async () => {
    // S001's mentor (M01) has S002 with another student at 16:00 on 26 Dec.
    const res = await reschedule('ST001', 'teen', 'S001', '2026-12-26T16:15:00+05:30');
    await expectRefused(res, 'invalid_request', /mentor/);
    // ...without naming the other student.
    expect(res.body.error.message).not.toMatch(/S002|ST005|Kabir/);
  });

  it('should_refuse_moving_a_session_to_the_time_it_already_has', async () => {
    await expectRefused(await reschedule('P014', 'parent', 'S005', '2026-12-29T16:30:00+05:30'), 'invalid_request');
  });

  it.each(['next thursday', '2026-12-28', '', '28/12/2026 17:30'])(
    'should_refuse_the_unreadable_datetime_%j',
    async (when) => {
      await expectRefused(await reschedule('P014', 'parent', 'S005', when), 'invalid_request');
    },
  );

  it('should_enforce_the_limit_of_three_reschedules_a_month', async () => {
    // F017: up to 3 reschedules per student per month.
    expect((await reschedule('ST001', 'teen', 'S001', '2026-12-23T19:00:00+05:30')).body.ok).toBe(true);
    expect((await reschedule('ST001', 'teen', 'S001', '2026-12-24T19:00:00+05:30')).body.ok).toBe(true);
    expect((await reschedule('ST001', 'teen', 'S016', '2027-01-06T17:30:00+05:30')).body.ok).toBe(true);

    const fourth = await reschedule('P001', 'parent', 'S001', '2026-12-28T19:00:00+05:30');
    expect(fourth.body.error.code).toBe('invalid_request');
    expect(fourth.body.error.message).toMatch(/3 reschedules/);
    expect(readLog(logPath)).toHaveLength(3);
  });
});

describe('escalate_to_coach', () => {
  const escalate = (caller, role, args) => callTool(app, 'escalate_to_coach', caller, role, args);
  const valid = { reason: 'wellbeing', summary: 'Teen said they feel overwhelmed by the workload.' };

  it('should_route_each_child_of_one_parent_to_that_childs_own_coach', async () => {
    // P004's children have different coaches: ST005 -> C01, ST006 -> C02.
    const first = await escalate('P004', 'parent', { student_id: 'ST005', ...valid });
    const second = await escalate('P004', 'parent', { student_id: 'ST006', ...valid });
    expect(first.body.data.task.coach_id).toBe('C01');
    expect(second.body.data.task.coach_id).toBe('C02');
  });

  it('should_issue_unique_task_ids_and_log_the_full_task', async () => {
    const first = await escalate('ST010', 'teen', valid);
    const second = await escalate('ST010', 'teen', valid);
    expect(first.body.data.task.task_id).not.toBe(second.body.data.task.task_id);

    expect(readLog(logPath)[0]).toMatchObject({
      tool: 'escalate_to_coach',
      task_id: first.body.data.task.task_id,
      caller_id: 'ST010',
      role: 'teen',
      student_id: 'ST010',
      coach_id: 'C03',
      reason: 'wellbeing',
      summary: valid.summary,
    });
  });

  it('should_refuse_an_unlinked_caller_and_log_nothing', async () => {
    const res = await escalate('P001', 'parent', { student_id: 'ST009', ...valid });
    expect(res.body.error.code).toBe('forbidden');
    expect(readLog(logPath)).toEqual([]);
  });

  it('should_return_not_found_for_an_unknown_student', async () => {
    const res = await escalate('C01', 'coach', { student_id: 'ST999', ...valid });
    expect(res.body.error.code).toBe('not_found');
  });

  it.each([
    ['missing reason', { summary: 'x' }],
    ['blank reason', { reason: '  ', summary: 'x' }],
    ['missing summary', { reason: 'wellbeing' }],
    ['blank summary', { reason: 'wellbeing', summary: '' }],
    ['null summary', { reason: 'wellbeing', summary: null }],
  ])('should_reject_%s_and_log_nothing', async (_label, args) => {
    const res = await escalate('ST010', 'teen', args);
    expect(res.body.error.code).toBe('invalid_request');
    expect(readLog(logPath)).toEqual([]);
  });
});

describe('log_feedback', () => {
  const feedback = (caller, role, args) => callTool(app, 'log_feedback', caller, role, args);

  it('should_record_feedback_with_who_gave_it', async () => {
    const res = await feedback('P004', 'parent', { student_id: 'ST006', text: 'Sessions start late.' });
    expect(res.body.data.feedback.student_id).toBe('ST006');
    expect(readLog(logPath)[0]).toMatchObject({
      tool: 'log_feedback',
      feedback_id: res.body.data.feedback.feedback_id,
      caller_id: 'P004',
      role: 'parent',
      student_id: 'ST006',
      text: 'Sessions start late.',
    });
  });

  it('should_issue_unique_feedback_ids', async () => {
    const a = await feedback('ST010', 'teen', { text: 'one' });
    const b = await feedback('ST010', 'teen', { text: 'two' });
    expect(a.body.data.feedback.feedback_id).not.toBe(b.body.data.feedback.feedback_id);
  });

  it('should_refuse_feedback_about_another_student', async () => {
    const res = await feedback('ST010', 'teen', { student_id: 'ST001', text: 'x' });
    expect(res.body.error.code).toBe('forbidden');
    expect(readLog(logPath)).toEqual([]);
  });

  it.each([
    ['empty text', { text: '' }],
    ['blank text', { text: '   ' }],
    ['missing text', {}],
    ['oversized text', { text: 'x'.repeat(5001) }],
  ])('should_reject_%s', async (_label, args) => {
    const res = await feedback('ST010', 'teen', args);
    expect(res.body.error.code).toBe('invalid_request');
    expect(readLog(logPath)).toEqual([]);
  });
});
