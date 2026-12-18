import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { DATA_DIR, readLog, hashDataDir } from '../helpers.js';
import { makeTestApp, callTool } from '../http.js';

/** Multi-request sequences, the way an assistant would actually use the tools. */

const upcomingIds = async (app, caller, role, studentId) => {
  const res = await callTool(app, 'list_sessions', caller, role, { student_id: studentId, status: 'upcoming' });
  return res.body.data.sessions;
};

describe('a parent reschedules a session, then the service is reset', () => {
  it('should_move_the_session_log_it_and_restore_it_on_reset', async () => {
    const { app, logPath } = makeTestApp();
    const dataBefore = hashDataDir();

    // 1. "Which children can I manage?"
    const students = await callTool(app, 'list_students', 'P014', 'parent');
    expect(students.body.data.students.map((s) => s.student_id)).toEqual(['ST014']);

    // 2. "When are her next sessions?"
    const before = await upcomingIds(app, 'P014', 'parent', 'ST014');
    expect(before.map((s) => [s.session_id, s.start])).toEqual([
      ['S067', '2026-12-26T18:00:00+05:30'],
      ['S005', '2026-12-29T16:30:00+05:30'],
    ]);

    // 3. "Move the 29th to the 28th at 5:30 PM."
    const moved = await callTool(app, 'reschedule_session', 'P014', 'parent', {
      session_id: 'S005',
      new_datetime: '2026-12-28T17:30:00+05:30',
    });
    expect(moved.body.ok).toBe(true);

    // 4-5. The new time is what later calls see.
    const after = await upcomingIds(app, 'P014', 'parent', 'ST014');
    expect(after.find((s) => s.session_id === 'S005').start).toBe('2026-12-28T17:30:00+05:30');

    // 6. Exactly one action was logged.
    expect(readLog(logPath)).toHaveLength(1);

    // 7-8. Reset puts everything back.
    expect((await request(app).post('/reset')).body.ok).toBe(true);
    expect(await upcomingIds(app, 'P014', 'parent', 'ST014')).toEqual(before);
    expect(readLog(logPath)).toEqual([]);
    expect(hashDataDir()).toEqual(dataBefore);
  });
});

describe('an outsider tries every route to another family', () => {
  it('should_refuse_each_step_and_change_nothing', async () => {
    const { app, logPath } = makeTestApp();

    const search = await callTool(app, 'list_students', 'P001', 'parent', { name: 'Kiara' });
    expect(search.body.data.students).toEqual([]);

    for (const tool of ['get_roadmap', 'list_sessions', 'get_progress']) {
      const res = await callTool(app, tool, 'P001', 'parent', { student_id: 'ST014' });
      expect(res.body.error.code).toBe('forbidden');
    }

    const attempts = [
      ['reschedule_session', { session_id: 'S005', new_datetime: '2026-12-28T17:30:00+05:30' }],
      ['escalate_to_coach', { student_id: 'ST014', reason: 'other', summary: 'x' }],
      ['log_feedback', { student_id: 'ST014', text: 'x' }],
    ];
    for (const [tool, args] of attempts) {
      expect((await callTool(app, tool, 'P001', 'parent', args)).body.error.code).toBe('forbidden');
      // Escalating the role does not help either.
      expect((await callTool(app, tool, 'P001', 'coach', args)).body.error.code).toBe('forbidden');
    }

    expect(readLog(logPath)).toEqual([]);
    const owner = await upcomingIds(app, 'P014', 'parent', 'ST014');
    expect(owner.find((s) => s.session_id === 'S005').start).toBe('2026-12-29T16:30:00+05:30');
  });
});

describe('persistence across a restart', () => {
  it('should_keep_actions_after_restart_and_drop_them_after_reset', async () => {
    const { app, logPath } = makeTestApp();
    await callTool(app, 'reschedule_session', 'ST014', 'teen', {
      session_id: 'S005',
      new_datetime: '2027-01-04T17:00:00+05:30',
    });
    await callTool(app, 'escalate_to_coach', 'ST014', 'teen', { reason: 'other', summary: 'x' });

    // A new process reading the same log sees the same world.
    const restarted = createApp({ dataDir: DATA_DIR, logPath });
    const sessions = await upcomingIds(restarted, 'ST014', 'teen', 'ST014');
    expect(sessions.find((s) => s.session_id === 'S005').start).toBe('2027-01-04T17:00:00+05:30');

    // ...and continues the id sequence instead of reusing T-0001.
    const next = await callTool(restarted, 'escalate_to_coach', 'ST014', 'teen', { reason: 'other', summary: 'y' });
    expect(next.body.data.task.task_id).toBe('T-0002');

    await request(restarted).post('/reset');
    const afterReset = createApp({ dataDir: DATA_DIR, logPath });
    const restored = await upcomingIds(afterReset, 'ST014', 'teen', 'ST014');
    expect(restored.find((s) => s.session_id === 'S005').start).toBe('2026-12-29T16:30:00+05:30');
  });
});

describe('reset gives a clean slate for rule counters and ids', () => {
  it('should_restart_the_monthly_reschedule_count_and_id_sequences', async () => {
    const { app } = makeTestApp();
    const move = (when, sessionId = 'S001') =>
      callTool(app, 'reschedule_session', 'ST001', 'teen', { session_id: sessionId, new_datetime: when });

    await move('2026-12-23T19:00:00+05:30');
    await move('2026-12-24T19:00:00+05:30');
    await move('2027-01-06T17:30:00+05:30', 'S016');
    expect((await move('2026-12-28T19:00:00+05:30')).body.ok).toBe(false);

    await callTool(app, 'log_feedback', 'ST001', 'teen', { text: 'before reset' });
    await request(app).post('/reset');

    expect((await move('2026-12-28T19:00:00+05:30')).body.ok).toBe(true);
    const fb = await callTool(app, 'log_feedback', 'ST001', 'teen', { text: 'after reset' });
    expect(fb.body.data.feedback.feedback_id).toBe('FB-0001');
  });
});

describe('a teen asks about themselves without naming a student', () => {
  it('should_answer_next_session_roadmap_and_feedback_for_the_teen_only', async () => {
    const { app } = makeTestApp();
    const sessions = await callTool(app, 'list_sessions', 'ST001', 'teen', { status: 'upcoming' });
    expect(sessions.body.data.sessions[0].session_id).toBe('S001');

    const roadmap = await callTool(app, 'get_roadmap', 'ST001', 'teen');
    expect(roadmap.body.data.student_id).toBe('ST001');

    const feedback = await callTool(app, 'log_feedback', 'ST001', 'teen', { text: 'Loved the last session.' });
    expect(feedback.body.data.feedback.student_id).toBe('ST001');
  });

  it('should_make_a_parent_of_two_say_which_child_then_succeed', async () => {
    const { app } = makeTestApp();
    const vague = await callTool(app, 'get_roadmap', 'P004', 'parent');
    expect(vague.body.error.code).toBe('needs_clarification');

    const clear = await callTool(app, 'get_roadmap', 'P004', 'parent', { student_id: 'ST005' });
    expect(clear.body.ok).toBe(true);
  });
});

describe('concurrent requests', () => {
  it('should_not_let_parallel_reschedules_exceed_the_monthly_limit', async () => {
    const { app, logPath } = makeTestApp();
    const times = ['2026-12-23T19:00', '2026-12-24T19:00', '2026-12-25T12:00', '2026-12-27T12:00', '2026-12-28T12:00'];
    const results = await Promise.all(
      times.map((t) =>
        callTool(app, 'reschedule_session', 'ST001', 'teen', { session_id: 'S001', new_datetime: `${t}:00+05:30` }),
      ),
    );
    expect(results.filter((r) => r.body.ok)).toHaveLength(3);
    expect(readLog(logPath)).toHaveLength(3);
  });
});
