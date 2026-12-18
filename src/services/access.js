/**
 * Centralised access rules. Every tool goes through these functions; no
 * tool decides on its own who may see a student.
 *
 * Permission matrix (derived from students.json, parents.json, coaches.json):
 *
 *   role    | may act for
 *   --------+--------------------------------------------------------------
 *   teen    | themselves only
 *   parent  | a student who lists the parent AND whom the parent lists
 *   coach   | a student whose coach_id is the coach AND whom the coach lists
 *
 * We require both sides of a relationship to agree. In the shipped data
 * they always do, but if one file were edited by mistake, a one-sided
 * link must not be enough to open a child's records: when the sources
 * disagree we choose the smaller set of permissions.
 *
 * The functions take the dataset as a plain object ({ students, parents,
 * coaches }) so they can be unit-tested without files or HTTP.
 */
import { forbidden, notFound, needsClarification } from '../errors.js';

export const ROLES = ['teen', 'parent', 'coach'];

/** Upper-cases and trims an id so "st003" and "ST003" are the same student. */
export function normalizeId(id) {
  return typeof id === 'string' ? id.trim().toUpperCase() : id;
}

function findStudent(data, studentId) {
  return data.students.find((student) => student.student_id === studentId);
}

/**
 * Checks that the identity in the request is a real person with that role.
 *
 * caller_id and role come from the logged-in app, so we do not
 * re-authenticate. We do check that the pair exists in the data: an id
 * with the wrong role (a parent claiming to be a coach) or an unknown id
 * is refused, so a manipulated identity cannot widen access.
 *
 * @param {object} data - Dataset with students, parents, coaches.
 * @param {{caller_id: string, role: string}} identity
 * @returns {{id: string, role: string}} The verified caller.
 * @throws {ToolError} forbidden when the identity is not recognised.
 */
export function resolveCaller(data, { caller_id, role }) {
  const id = normalizeId(caller_id);
  const exists =
    (role === 'teen' && data.students.some((s) => s.student_id === id)) ||
    (role === 'parent' && data.parents.some((p) => p.parent_id === id)) ||
    (role === 'coach' && data.coaches.some((c) => c.coach_id === id));

  if (!exists) {
    // One message for every failure, so the response does not tell an
    // attacker whether the id exists under a different role.
    throw forbidden(
      'The caller identity is not recognised: caller_id must be an existing teen, parent or coach with the matching role.',
    );
  }
  return { id, role };
}

/**
 * Lists the ids of every student this caller may act for, sorted.
 *
 * @param {object} data
 * @param {{id: string, role: string}} caller - From resolveCaller.
 * @returns {string[]}
 */
export function accessibleStudentIds(data, caller) {
  let allowed;

  if (caller.role === 'teen') {
    allowed = data.students.filter((s) => s.student_id === caller.id);
  } else if (caller.role === 'parent') {
    const parent = data.parents.find((p) => p.parent_id === caller.id);
    const listedByParent = parent ? parent.student_ids.map(normalizeId) : [];
    allowed = data.students.filter(
      (s) => listedByParent.includes(s.student_id) && (s.parent_ids || []).includes(caller.id),
    );
  } else if (caller.role === 'coach') {
    const coach = data.coaches.find((c) => c.coach_id === caller.id);
    const listedByCoach = coach ? coach.student_ids.map(normalizeId) : [];
    allowed = data.students.filter(
      (s) => listedByCoach.includes(s.student_id) && s.coach_id === caller.id,
    );
  } else {
    allowed = [];
  }

  return allowed.map((s) => s.student_id).sort();
}

/**
 * Confirms the caller may act for a student and returns that student.
 *
 * This is the single gate in front of every per-student read and action.
 * The requested id is only a pointer: access is decided from the
 * relationship data, never from the request.
 *
 * @param {object} data
 * @param {{id: string, role: string}} caller
 * @param {string} requestedId
 * @returns {object} The student record.
 * @throws {ToolError} not_found if no such student exists;
 *   forbidden if it exists but is not linked to the caller.
 */
export function authorizeStudent(data, caller, requestedId) {
  const studentId = normalizeId(requestedId);
  const student = findStudent(data, studentId);

  if (!student) {
    throw notFound(`No student with id ${studentId} exists.`);
  }
  if (!accessibleStudentIds(data, caller).includes(studentId)) {
    // Do not echo the student's name or anything else about the record.
    throw forbidden(
      `You are not permitted to access student ${studentId}. Use list_students to see the students you can act for.`,
    );
  }
  return student;
}

/**
 * Works out which student a request is about when student_id may be omitted.
 *
 * A teen can only mean themselves, and a parent with one child can only
 * mean that child, so we fill those in. Anyone with several students
 * must say which one: we never pick for them.
 *
 * @param {object} data
 * @param {{id: string, role: string}} caller
 * @param {string|undefined} requestedId
 * @returns {string} A normalised student id (not yet authorised).
 * @throws {ToolError} needs_clarification when the choice is ambiguous.
 */
export function resolveStudentId(data, caller, requestedId) {
  if (requestedId !== undefined) return normalizeId(requestedId);

  const options = accessibleStudentIds(data, caller);
  if (options.length === 1) return options[0];

  if (options.length === 0) {
    throw forbidden('You are not linked to any student.');
  }
  // Listing the caller's own students is safe: they are allowed to see them.
  const choices = options
    .map((id) => `${id} (${findStudent(data, id).name})`)
    .join(', ');
  throw needsClarification(
    `student_id is required because you can act for more than one student: ${choices}. Ask the user which student they mean.`,
  );
}
