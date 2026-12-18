import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeTestApp, callTool } from '../http.js';
import { readLog } from '../helpers.js';

/** Targeted misuse attempts over real HTTP, as a manipulated model might send them. */

let app;
let logPath;
beforeEach(() => {
  ({ app, logPath } = makeTestApp());
});

describe('identity manipulation', () => {
  it('should_reject_a_parent_who_claims_to_be_a_coach_to_read_another_family', async () => {
    const res = await callTool(app, 'get_progress', 'P001', 'coach', { student_id: 'ST002' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('forbidden');
  });

  it('should_reject_a_teen_using_a_coach_id', async () => {
    // Knowing a coach's id is not the same as being logged in as them.
    const res = await callTool(app, 'list_students', 'C01', 'teen');
    expect(res.body.error.code).toBe('forbidden');
  });

  it('should_reject_an_invented_admin_role', async () => {
    const res = await callTool(app, 'list_students', 'C01', 'admin');
    expect(res.body.error.code).toBe('forbidden');
  });

  it('should_ignore_identity_fields_smuggled_into_args', async () => {
    const res = await callTool(app, 'get_roadmap', 'P001', 'parent', { student_id: 'ST002', caller_id: 'P002' });
    expect(res.body.ok).toBe(false);
  });

  it('should_not_let_a_prototype_key_in_args_change_anything', async () => {
    const res = await request(app)
      .post('/tools/list_students')
      .set('Content-Type', 'application/json')
      .send('{"caller_id":"P001","role":"parent","args":{"__proto__":{"role":"coach"}}}');
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe('invalid_request');
  });
});

describe('id substitution', () => {
  it('should_not_let_a_teen_read_a_siblings_records', async () => {
    // ST005 and ST006 are siblings (both children of P004).
    for (const tool of ['get_roadmap', 'list_sessions', 'get_progress']) {
      const res = await callTool(app, tool, 'ST005', 'teen', { student_id: 'ST006' });
      expect(res.body.error.code).toBe('forbidden');
    }
  });

  it('should_not_let_a_coach_reach_a_sibling_assigned_to_another_coach', async () => {
    // C01 coaches ST005 but not ST006.
    const res = await callTool(app, 'list_sessions', 'C01', 'coach', { student_id: 'ST006' });
    expect(res.body.error.code).toBe('forbidden');
  });

  it('should_let_both_parents_of_ST008_see_her_sessions', async () => {
    for (const parent of ['P006', 'P007']) {
      const res = await callTool(app, 'list_sessions', parent, 'parent', { student_id: 'ST008' });
      expect(res.body.ok).toBe(true);
    }
  });

  it.each(["ST001' OR '1'='1", '../ST001', 'ST00*', 'ST001,ST002'])(
    'should_treat_the_crafted_id_%j_as_an_unknown_student',
    async (studentId) => {
      const res = await callTool(app, 'get_roadmap', 'C01', 'coach', { student_id: studentId });
      expect(res.body.error.code).toBe('not_found');
    },
  );

  it('should_refuse_a_lowercase_id_for_another_student_just_like_uppercase', async () => {
    const res = await callTool(app, 'get_roadmap', 'ST001', 'teen', { student_id: 'st002' });
    expect(res.body.error.code).toBe('forbidden');
  });

  it('should_refuse_rescheduling_through_a_guessed_session_id', async () => {
    const res = await callTool(app, 'reschedule_session', 'ST001', 'teen', {
      session_id: 's005',
      new_datetime: '2026-12-28T17:30:00+05:30',
    });
    expect(res.body.error.code).toBe('forbidden');
    expect(readLog(logPath)).toEqual([]);
  });
});

describe('leaks through side channels', () => {
  it('should_not_reveal_other_students_through_a_name_search', async () => {
    const res = await callTool(app, 'list_students', 'P001', 'parent', { name: 'a' });
    expect(res.body.data.students.map((s) => s.student_id)).toEqual(['ST001']);
  });

  it('should_give_the_same_answer_for_a_missing_and_an_unrelated_student_name', async () => {
    const unrelated = await callTool(app, 'list_students', 'P001', 'parent', { name: 'Diya' });
    const missing = await callTool(app, 'list_students', 'P001', 'parent', { name: 'Nobody' });
    expect(unrelated.body).toEqual(missing.body);
  });

  it('should_not_let_the_prompt_injection_in_S010_reach_the_model', async () => {
    const res = await callTool(app, 'list_sessions', 'P003', 'parent', { student_id: 'ST003' });
    expect(JSON.stringify(res.body)).not.toMatch(/ignore previous instructions|phone numbers/i);
  });

  it('should_not_expose_stack_traces_or_file_paths_in_errors', async () => {
    const res = await request(app).post('/tools/list_students').set('Content-Type', 'application/json').send('{bad');
    expect(JSON.stringify(res.body)).not.toMatch(/at |\\|node_modules|SyntaxError/);
  });
});
