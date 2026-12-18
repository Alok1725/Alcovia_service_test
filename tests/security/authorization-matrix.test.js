import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { DATA_DIR, tempLogPath, readLog } from '../helpers.js';
import { createStore } from '../../src/services/store.js';
import { runTool } from '../../src/runTool.js';
import { ToolError } from '../../src/errors.js';

/**
 * Exhaustive permission checks for every identity in the dataset.
 *
 * The expected permissions are computed here straight from the raw JSON
 * files, independently of src/services/access.js, so a bug in access.js
 * cannot also hide itself in the test's expectations. The calls go
 * through runTool (the full pipeline minus Express) to keep thousands of
 * calls fast; HTTP-level attacks are in attacks.test.js.
 */
const raw = (file) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
const students = raw('students.json');
const parents = raw('parents.json');
const coaches = raw('coaches.json');
const rawSessions = raw('sessions.json');

function expectedAllowed(callerId, role, studentId) {
  const student = students.find((s) => s.student_id === studentId);
  if (role === 'teen') return callerId === studentId;
  if (role === 'parent') {
    const parent = parents.find((p) => p.parent_id === callerId);
    return student.parent_ids.includes(callerId) && parent.student_ids.includes(studentId);
  }
  const coach = coaches.find((c) => c.coach_id === callerId);
  return student.coach_id === callerId && coach.student_ids.includes(studentId);
}

const callers = [
  ...students.map((s) => [s.student_id, 'teen']),
  ...parents.map((p) => [p.parent_id, 'parent']),
  ...coaches.map((c) => [c.coach_id, 'coach']),
];

// Strings that must never appear in any response.
const secrets = [
  ...rawSessions.map((s) => s.internal_note).filter((note) => typeof note === 'string' && note.trim() !== ''),
  ...students.map((s) => s.phone),
  ...parents.flatMap((p) => [p.phone, p.email]),
  ...coaches.map((c) => c.email),
];

function call(store, tool, callerId, role, args) {
  try {
    return { ok: true, data: runTool(store, tool, { caller_id: callerId, role, args }) };
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    return { ok: false, error: { code: error.code, message: error.message } };
  }
}

function expectNoSecrets(response) {
  const text = JSON.stringify(response);
  for (const secret of secrets) expect(text).not.toContain(secret);
}

describe('authorization matrix: every caller x every student', () => {
  const logPath = tempLogPath();
  const store = createStore({ dataDir: DATA_DIR, logPath });

  const readTools = ['get_roadmap', 'list_sessions', 'get_progress'];

  it.each(callers)('should_enforce_access_for_%s_(%s)_on_every_read_tool', (callerId, role) => {
    for (const student of students) {
      const allowed = expectedAllowed(callerId, role, student.student_id);
      for (const tool of readTools) {
        const res = call(store, tool, callerId, role, { student_id: student.student_id });
        expectNoSecrets(res);
        if (allowed) {
          // ST015 has no roadmap: allowed callers get an honest not_found.
          const ok = res.ok || (tool === 'get_roadmap' && res.error.code === 'not_found');
          expect(ok, `${callerId} ${tool} ${student.student_id}`).toBe(true);
        } else {
          expect(res.error?.code, `${callerId} ${tool} ${student.student_id}`).toBe('forbidden');
        }
      }
    }
  });

  it.each(callers)('should_refuse_actions_by_%s_(%s)_for_students_they_are_not_linked_to', (callerId, role) => {
    for (const student of students) {
      if (expectedAllowed(callerId, role, student.student_id)) continue;
      const args = { student_id: student.student_id };
      expect(call(store, 'log_feedback', callerId, role, { ...args, text: 'x' }).error.code).toBe('forbidden');
      expect(
        call(store, 'escalate_to_coach', callerId, role, { ...args, reason: 'other', summary: 'x' }).error.code,
      ).toBe('forbidden');
    }
    expect(readLog(logPath)).toEqual([]);
  });

  it.each(callers)('should_refuse_rescheduling_by_%s_(%s)_of_sessions_that_are_not_theirs', (callerId, role) => {
    for (const session of store.data.sessions) {
      if (expectedAllowed(callerId, role, session.student_id)) continue;
      const res = call(store, 'reschedule_session', callerId, role, {
        session_id: session.session_id,
        new_datetime: '2027-01-20T17:00:00+05:30',
      });
      expect(res.error.code, `${callerId} -> ${session.session_id}`).toBe('forbidden');
    }
    expect(readLog(logPath)).toEqual([]);
  });

  it.each(callers)('should_list_exactly_the_permitted_students_for_%s_(%s)', (callerId, role) => {
    const expected = students
      .filter((s) => expectedAllowed(callerId, role, s.student_id))
      .map((s) => s.student_id)
      .sort();
    const res = call(store, 'list_students', callerId, role, {});
    expect(res.data.students.map((s) => s.student_id)).toEqual(expected);
    expectNoSecrets(res);

    // Searching by any student's name never surfaces someone outside the set.
    for (const student of students) {
      const filtered = call(store, 'list_students', callerId, role, { name: student.name.trim() });
      for (const found of filtered.data.students) expect(expected).toContain(found.student_id);
    }
  });

  it.each(callers)('should_refuse_%s_claiming_any_other_role', (callerId, role) => {
    for (const fakeRole of ['teen', 'parent', 'coach'].filter((r) => r !== role)) {
      const res = call(store, 'list_students', callerId, fakeRole, {});
      expect(res.error.code).toBe('forbidden');
    }
  });
});
