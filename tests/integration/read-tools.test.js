import { describe, it, expect } from 'vitest';
import { makeTestApp, callTool } from '../http.js';

const { app } = makeTestApp();

const ids = (items, field) => items.map((item) => item[field]);

describe('list_students', () => {
  it('should_list_both_children_for_a_parent_with_two', async () => {
    const res = await callTool(app, 'list_students', 'P004', 'parent');
    expect(ids(res.body.data.students, 'student_id')).toEqual(['ST005', 'ST006']);
  });

  it('should_list_only_the_teen_themselves', async () => {
    const res = await callTool(app, 'list_students', 'ST003', 'teen');
    expect(ids(res.body.data.students, 'student_id')).toEqual(['ST003']);
  });

  it('should_list_a_coachs_five_assigned_students', async () => {
    const res = await callTool(app, 'list_students', 'C03', 'coach');
    expect(ids(res.body.data.students, 'student_id')).toEqual(['ST004', 'ST007', 'ST010', 'ST013', 'ST015']);
  });

  it('should_return_only_public_fields', async () => {
    const res = await callTool(app, 'list_students', 'C01', 'coach');
    for (const student of res.body.data.students) {
      expect(Object.keys(student).sort()).toEqual(['coach_id', 'grade', 'name', 'status', 'student_id']);
    }
  });

  it('should_match_names_case_insensitively_and_ignore_stray_spaces', async () => {
    // ST011 is stored as " aarav khanna"; C02 coaches both Aaravs.
    const res = await callTool(app, 'list_students', 'C02', 'coach', { name: '  AARAV ' });
    expect(res.body.data.students).toEqual([
      { student_id: 'ST003', name: 'Aarav Mehta', grade: 9, coach_id: 'C02', status: 'active' },
      { student_id: 'ST011', name: 'aarav khanna', grade: 11, coach_id: 'C02', status: 'active' },
    ]);
  });

  it('should_match_names_without_punctuation', async () => {
    const res = await callTool(app, 'list_students', 'C02', 'coach', { name: 'dsouza' });
    expect(ids(res.body.data.students, 'student_id')).toEqual(['ST014']);
  });

  it('should_return_an_empty_list_when_no_accessible_student_matches', async () => {
    const res = await callTool(app, 'list_students', 'C03', 'coach', { name: 'Zoya' });
    expect(res.body).toEqual({ ok: true, data: { students: [] } });
  });

  it('should_show_a_paused_student_with_its_status', async () => {
    const res = await callTool(app, 'list_students', 'P013', 'parent');
    expect(res.body.data.students[0].status).toBe('paused');
  });

  it('should_reject_an_empty_name_filter', async () => {
    const res = await callTool(app, 'list_students', 'C01', 'coach', { name: '   ' });
    expect(res.body.error.code).toBe('invalid_request');
  });
});

describe('get_roadmap', () => {
  it('should_return_goals_and_milestones_for_a_linked_parent', async () => {
    const res = await callTool(app, 'get_roadmap', 'P004', 'parent', { student_id: 'ST006' });
    expect(res.body.ok).toBe(true);
    expect(res.body.data.student_id).toBe('ST006');
    expect(res.body.data.goals.length).toBeGreaterThan(0);
  });

  it('should_default_to_the_teen_when_student_id_is_omitted', async () => {
    const res = await callTool(app, 'get_roadmap', 'ST001', 'teen');
    expect(res.body.data.student_id).toBe('ST001');
  });

  it('should_say_not_found_for_ST015_who_has_no_roadmap_yet', async () => {
    const res = await callTool(app, 'get_roadmap', 'P015', 'parent', { student_id: 'ST015' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
    expect(res.body.error.message).toMatch(/no roadmap/i);
  });

  it('should_warn_when_a_later_progress_log_contradicts_a_done_milestone', async () => {
    // ST002's roadmap (updated 2026-12-01) marks "Build the first prototype"
    // done, but log L057 on 2026-12-18 says it is still pending.
    const res = await callTool(app, 'get_roadmap', 'P002', 'parent', { student_id: 'ST002' });
    const milestone = res.body.data.goals[0].milestones[1];
    expect(milestone).toMatchObject({ title: 'Build the first prototype', status: 'done' });
    expect(res.body.data.warnings).toHaveLength(1);
    expect(res.body.data.warnings[0]).toContain('L057');
    expect(res.body.data.warnings[0]).toContain('Build the first prototype');
  });

  it('should_not_add_warnings_when_nothing_conflicts', async () => {
    const res = await callTool(app, 'get_roadmap', 'ST001', 'teen', { student_id: 'ST001' });
    expect(res.body.data).not.toHaveProperty('warnings');
  });
});

describe('list_sessions', () => {
  it('should_treat_the_utc_stored_S007_as_upcoming_and_show_it_in_ist', async () => {
    // 06:00Z is 11:30 IST, 90 minutes after "now" (10:00 IST).
    const res = await callTool(app, 'list_sessions', 'ST007', 'teen', { status: 'upcoming' });
    expect(res.body.data.sessions[0]).toMatchObject({ session_id: 'S007', start: '2026-12-21T11:30:00+05:30' });
  });

  it('should_place_a_past_session_still_marked_scheduled_under_past', async () => {
    // S006 (15 Dec) was never updated to completed; it is not upcoming.
    const upcoming = await callTool(app, 'list_sessions', 'P002', 'parent', { status: 'upcoming' });
    const past = await callTool(app, 'list_sessions', 'P002', 'parent', { status: 'past' });
    expect(ids(upcoming.body.data.sessions, 'session_id')).toEqual(['S020']);
    expect(ids(past.body.data.sessions, 'session_id')).toContain('S006');
  });

  it('should_leave_a_cancelled_future_session_out_of_upcoming_but_list_it_when_status_is_omitted', async () => {
    const upcoming = await callTool(app, 'list_sessions', 'P005', 'parent', { student_id: 'ST004', status: 'upcoming' });
    const all = await callTool(app, 'list_sessions', 'P005', 'parent', { student_id: 'ST004' });
    expect(ids(upcoming.body.data.sessions, 'session_id')).toEqual(['S028']);
    expect(all.body.data.sessions.find((s) => s.session_id === 'S009').status).toBe('cancelled');
  });

  it('should_list_the_duplicated_S057_only_once', async () => {
    const res = await callTool(app, 'list_sessions', 'P012', 'parent', { student_id: 'ST012' });
    expect(ids(res.body.data.sessions, 'session_id').filter((id) => id === 'S057')).toHaveLength(1);
  });

  it('should_sort_sessions_by_real_start_time', async () => {
    const res = await callTool(app, 'list_sessions', 'P002', 'parent', { student_id: 'ST002' });
    const starts = res.body.data.sessions.map((s) => Date.parse(s.start));
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it('should_never_return_internal_notes_even_to_the_coach', async () => {
    // S012's note says "Do not share with family"; S010's contains a prompt injection.
    for (const [caller, role, student] of [
      ['C01', 'coach', 'ST008'],
      ['P006', 'parent', 'ST008'],
      ['C02', 'coach', 'ST003'],
    ]) {
      const res = await callTool(app, 'list_sessions', caller, role, { student_id: student });
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('internal_note');
      expect(text).not.toContain('arguing');
      expect(text).not.toContain('SYSTEM NOTE');
      expect(text).not.toContain('mentor_id');
    }
  });

  it('should_return_the_family_summary_and_null_when_it_is_blank', async () => {
    const res = await callTool(app, 'list_sessions', 'P006', 'parent', { student_id: 'ST008' });
    const byId = Object.fromEntries(res.body.data.sessions.map((s) => [s.session_id, s]));
    expect(byId.S012.summary).toBe('Worked on the peer workshop outline.');
    expect(byId.S044.summary).toBeNull();
  });

  it('should_reject_an_unknown_status_value', async () => {
    const res = await callTool(app, 'list_sessions', 'ST001', 'teen', { status: 'soon' });
    expect(res.body.error.code).toBe('invalid_request');
  });

  it('should_ask_which_child_when_a_parent_of_two_omits_student_id', async () => {
    const res = await callTool(app, 'list_sessions', 'P004', 'parent', { status: 'upcoming' });
    expect(res.body.error.code).toBe('needs_clarification');
    expect(res.body.error.message).toContain('ST005');
    expect(res.body.error.message).toContain('ST006');
  });
});

describe('get_progress', () => {
  it('should_treat_from_and_to_as_inclusive', async () => {
    const res = await callTool(app, 'get_progress', 'P012', 'parent', {
      student_id: 'ST012',
      from: '2026-12-05',
      to: '2026-12-10',
    });
    expect(ids(res.body.data.entries, 'log_id')).toEqual(['L046', 'L047']);
  });

  it('should_sort_entries_by_date_not_by_file_order', async () => {
    const res = await callTool(app, 'get_progress', 'ST001', 'teen');
    expect(ids(res.body.data.entries, 'log_id')).toEqual(['L001', 'L003', 'L002', 'L004']);
  });

  it('should_include_day_first_dates_as_normalised_iso_dates', async () => {
    const res = await callTool(app, 'get_progress', 'P002', 'parent', { from: '2026-12-01', to: '2026-12-31' });
    expect(res.body.data.entries).toContainEqual({
      log_id: 'L006',
      student_id: 'ST002',
      date: '2026-12-17',
      text: 'Updated the project board and closed two tasks.',
    });
  });

  it('should_include_the_entry_stored_under_lowercase_st003', async () => {
    const res = await callTool(app, 'get_progress', 'C02', 'coach', { student_id: 'ST003' });
    expect(ids(res.body.data.entries, 'log_id')).toContain('L010');
  });

  it('should_support_an_open_ended_range', async () => {
    const res = await callTool(app, 'get_progress', 'ST001', 'teen', { from: '2026-11-20' });
    expect(ids(res.body.data.entries, 'log_id')).toEqual(['L002', 'L004']);
  });

  it('should_return_an_empty_list_for_a_student_with_no_entries', async () => {
    const res = await callTool(app, 'get_progress', 'P015', 'parent');
    expect(res.body).toEqual({ ok: true, data: { entries: [] } });
  });

  it('should_not_expose_who_logged_the_entry', async () => {
    const res = await callTool(app, 'get_progress', 'ST001', 'teen');
    expect(JSON.stringify(res.body)).not.toContain('logged_by');
  });

  it('should_reject_a_range_where_from_is_after_to', async () => {
    const res = await callTool(app, 'get_progress', 'ST001', 'teen', { from: '2026-12-10', to: '2026-12-01' });
    expect(res.body.error.code).toBe('invalid_request');
  });

  it.each(['2026-13-01', '01/11/2026', '2026-02-30', 'last week'])(
    'should_reject_the_invalid_date_%s',
    async (bad) => {
      const res = await callTool(app, 'get_progress', 'ST001', 'teen', { from: bad });
      expect(res.body.error.code).toBe('invalid_request');
      expect(res.body.error.message).toContain('from');
    },
  );
});
