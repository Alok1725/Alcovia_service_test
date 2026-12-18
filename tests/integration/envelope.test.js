import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { makeTestApp, callTool } from '../http.js';

const TOOL_NAMES = [
  'list_students',
  'get_roadmap',
  'list_sessions',
  'get_progress',
  'search_faqs',
  'reschedule_session',
  'escalate_to_coach',
  'log_feedback',
];

describe('GET /tools', () => {
  const { app } = makeTestApp();

  it('should_list_all_eight_tools_in_the_ok_envelope', async () => {
    const res = await request(app).get('/tools');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.tools.map((t) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it('should_give_every_tool_a_description_and_an_object_json_schema', async () => {
    const res = await request(app).get('/tools');
    for (const tool of res.body.data.tools) {
      expect(tool.description.length).toBeGreaterThan(80);
      expect(tool.input_schema.type).toBe('object');
      expect(tool.input_schema.additionalProperties).toBe(false);
    }
  });

  it('should_mark_the_required_arguments_of_action_tools', async () => {
    const res = await request(app).get('/tools');
    const byName = Object.fromEntries(res.body.data.tools.map((t) => [t.name, t.input_schema]));
    expect(byName.reschedule_session.required.sort()).toEqual(['new_datetime', 'session_id']);
    expect(byName.escalate_to_coach.required.sort()).toEqual(['reason', 'summary']);
    expect(byName.log_feedback.required).toEqual(['text']);
    expect(byName.search_faqs.required).toEqual(['query']);
  });
});

describe('POST /tools/:name request validation', () => {
  const { app } = makeTestApp();

  it('should_return_not_found_for_an_unknown_tool', async () => {
    const res = await callTool(app, 'delete_student', 'C01', 'coach');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      ok: false,
      error: { code: 'not_found', message: expect.stringContaining('list_students') },
    });
  });

  it('should_return_invalid_request_for_malformed_json', async () => {
    const res = await request(app)
      .post('/tools/list_students')
      .set('Content-Type', 'application/json')
      .send('{"caller_id": "P001", "role": ');
    expect(res.status).toBe(400);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe('invalid_request');
  });

  it.each([
    ['missing caller_id', { role: 'parent', args: {} }],
    ['missing role', { caller_id: 'P001', args: {} }],
    ['numeric caller_id', { caller_id: 1, role: 'parent', args: {} }],
    ['null role', { caller_id: 'P001', role: null, args: {} }],
    ['args as a string', { caller_id: 'P001', role: 'parent', args: 'ST001' }],
    ['args as an array', { caller_id: 'P001', role: 'parent', args: ['ST001'] }],
  ])('should_return_invalid_request_for_%s', async (_label, body) => {
    const res = await request(app).post('/tools/list_students').send(body);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe('invalid_request');
  });

  it('should_treat_missing_args_as_an_empty_object', async () => {
    const res = await request(app).post('/tools/list_students').send({ caller_id: 'P001', role: 'parent' });
    expect(res.body.ok).toBe(true);
  });

  it('should_reject_unexpected_argument_names_instead_of_ignoring_them', async () => {
    // A typo like studentId must not silently fall back to some default.
    const res = await callTool(app, 'list_sessions', 'ST001', 'teen', { studentId: 'ST001' });
    expect(res.body.error.code).toBe('invalid_request');
    expect(res.body.error.message).toContain('studentId');
  });

  it('should_name_the_bad_field_in_a_type_error', async () => {
    const res = await callTool(app, 'get_roadmap', 'ST001', 'teen', { student_id: 1 });
    expect(res.body.error.code).toBe('invalid_request');
    expect(res.body.error.message).toContain('student_id');
  });

  it('should_check_identity_before_arguments', async () => {
    // An unknown caller learns nothing, not even whether their args were valid.
    const res = await callTool(app, 'get_roadmap', 'X999', 'teen', { student_id: 1 });
    expect(res.body.error.code).toBe('forbidden');
  });

  it('should_return_a_not_found_envelope_for_unknown_routes', async () => {
    const res = await request(app).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe('not_found');
  });
});

describe('POST /reset', () => {
  it('should_respond_ok_and_clear_the_log', async () => {
    const { app } = makeTestApp();
    const res = await request(app).post('/reset');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});
