import { describe, it, expect } from 'vitest';
import {
  resolveCaller,
  accessibleStudentIds,
  authorizeStudent,
  resolveStudentId,
} from '../../src/services/access.js';
import { ToolError } from '../../src/errors.js';

/**
 * A small hand-built dataset. Besides normal links it contains two
 * deliberately inconsistent ones that do not exist in the real data:
 *  - ST4 lists P9 as a parent, but P9 does not list ST4.
 *  - C2 lists ST3, but ST3 says its coach is C1.
 * Access must require both sides of a relationship to agree.
 */
const data = {
  students: [
    { student_id: 'ST1', name: 'One', parent_ids: ['P1'], coach_id: 'C1' },
    { student_id: 'ST2', name: 'Two', parent_ids: ['P2'], coach_id: 'C1' },
    { student_id: 'ST3', name: 'Three', parent_ids: ['P2'], coach_id: 'C1' },
    { student_id: 'ST4', name: 'Four', parent_ids: ['P9'], coach_id: 'C2' },
  ],
  parents: [
    { parent_id: 'P1', student_ids: ['ST1'] },
    { parent_id: 'P2', student_ids: ['ST2', 'ST3'] },
    { parent_id: 'P9', student_ids: [] },
  ],
  coaches: [
    { coach_id: 'C1', student_ids: ['ST1', 'ST2', 'ST3'] },
    { coach_id: 'C2', student_ids: ['ST3', 'ST4'] },
  ],
};

function expectToolError(fn, code) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    expect(error.code).toBe(code);
    return error;
  }
  throw new Error(`expected a ToolError with code ${code}`);
}

describe('resolveCaller', () => {
  it.each([
    ['ST1', 'teen'],
    ['P1', 'parent'],
    ['C1', 'coach'],
  ])('should_accept_known_identity_%s_as_%s', (id, role) => {
    expect(resolveCaller(data, { caller_id: id, role })).toEqual({ id, role });
  });

  it('should_reject_a_caller_id_that_does_not_exist', () => {
    expectToolError(() => resolveCaller(data, { caller_id: 'P404', role: 'parent' }), 'forbidden');
  });

  it('should_reject_a_parent_id_claiming_the_coach_role', () => {
    // Role substitution: a real parent ID with an elevated role.
    expectToolError(() => resolveCaller(data, { caller_id: 'P1', role: 'coach' }), 'forbidden');
  });

  it('should_reject_a_teen_id_claiming_the_parent_role', () => {
    expectToolError(() => resolveCaller(data, { caller_id: 'ST1', role: 'parent' }), 'forbidden');
  });

  it.each(['admin', 'system', 'COACH', ''])('should_reject_unknown_role_%s', (role) => {
    expectToolError(() => resolveCaller(data, { caller_id: 'C1', role }), 'forbidden');
  });
});

describe('accessibleStudentIds', () => {
  it('should_give_a_teen_only_themselves', () => {
    expect(accessibleStudentIds(data, { id: 'ST1', role: 'teen' })).toEqual(['ST1']);
  });

  it('should_give_a_parent_every_linked_child', () => {
    expect(accessibleStudentIds(data, { id: 'P2', role: 'parent' })).toEqual(['ST2', 'ST3']);
  });

  it('should_give_a_coach_only_their_assigned_students', () => {
    expect(accessibleStudentIds(data, { id: 'C1', role: 'coach' })).toEqual(['ST1', 'ST2', 'ST3']);
  });

  it('should_ignore_a_parent_link_recorded_on_only_one_side', () => {
    expect(accessibleStudentIds(data, { id: 'P9', role: 'parent' })).toEqual([]);
  });

  it('should_ignore_a_coach_link_recorded_on_only_one_side', () => {
    // C2 lists ST3 but ST3 belongs to C1: C2 must not see ST3.
    expect(accessibleStudentIds(data, { id: 'C2', role: 'coach' })).toEqual(['ST4']);
  });
});

describe('authorizeStudent', () => {
  it('should_allow_parent_to_access_linked_child', () => {
    const student = authorizeStudent(data, { id: 'P1', role: 'parent' }, 'ST1');
    expect(student.student_id).toBe('ST1');
  });

  it('should_reject_parent_access_to_unrelated_student', () => {
    expectToolError(() => authorizeStudent(data, { id: 'P1', role: 'parent' }, 'ST2'), 'forbidden');
  });

  it('should_prevent_teen_from_accessing_another_student', () => {
    expectToolError(() => authorizeStudent(data, { id: 'ST1', role: 'teen' }, 'ST2'), 'forbidden');
  });

  it('should_reject_coach_access_to_unassigned_student', () => {
    expectToolError(() => authorizeStudent(data, { id: 'C2', role: 'coach' }, 'ST1'), 'forbidden');
  });

  it('should_return_not_found_for_a_student_id_that_does_not_exist', () => {
    expectToolError(() => authorizeStudent(data, { id: 'C1', role: 'coach' }, 'ST999'), 'not_found');
  });

  it('should_match_student_ids_case_insensitively', () => {
    // progress_logs.json contains "st003"; callers may type ids the same way.
    expect(authorizeStudent(data, { id: 'P1', role: 'parent' }, ' st1 ').student_id).toBe('ST1');
  });

  it('should_not_reveal_the_student_name_in_a_forbidden_message', () => {
    const error = expectToolError(
      () => authorizeStudent(data, { id: 'P1', role: 'parent' }, 'ST2'),
      'forbidden',
    );
    expect(error.message).not.toContain('Two');
  });
});

describe('resolveStudentId', () => {
  it('should_return_the_given_id_when_present', () => {
    expect(resolveStudentId(data, { id: 'P2', role: 'parent' }, 'ST3')).toBe('ST3');
  });

  it('should_default_a_teen_to_themselves', () => {
    expect(resolveStudentId(data, { id: 'ST1', role: 'teen' }, undefined)).toBe('ST1');
  });

  it('should_default_a_parent_with_one_child_to_that_child', () => {
    expect(resolveStudentId(data, { id: 'P1', role: 'parent' }, undefined)).toBe('ST1');
  });

  it('should_ask_for_clarification_when_a_parent_has_several_children', () => {
    const error = expectToolError(
      () => resolveStudentId(data, { id: 'P2', role: 'parent' }, undefined),
      'needs_clarification',
    );
    // The caller may see their own children's ids, which helps the model ask.
    expect(error.message).toContain('ST2');
    expect(error.message).toContain('ST3');
  });

  it('should_ask_a_coach_which_student_they_mean', () => {
    expectToolError(
      () => resolveStudentId(data, { id: 'C1', role: 'coach' }, undefined),
      'needs_clarification',
    );
  });
});
