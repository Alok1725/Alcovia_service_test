/**
 * Pieces shared by several tools: argument schemas, the student lookup
 * every per-student tool starts with, and the public view of a session.
 */
import { z } from 'zod';
import { authorizeStudent, resolveStudentId } from '../services/access.js';
import { parseCalendarDate } from '../services/time.js';

export const studentIdArg = z
  .string()
  .trim()
  .min(1)
  .describe(
    'Student id, e.g. "ST001". Optional for a teen (defaults to themselves) and for a parent with exactly one child; required otherwise.',
  );

/** A YYYY-MM-DD argument that must also be a real calendar date. */
export function calendarDateArg(description) {
  return z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date in YYYY-MM-DD format')
    .refine((value) => parseCalendarDate(value) !== null, 'is not a real calendar date')
    .describe(description);
}

/** Non-empty free text with surrounding spaces removed. */
export function textArg(maxLength, description) {
  return z.string().trim().min(1, 'must not be empty').max(maxLength).describe(description);
}

/**
 * Resolves and authorises the student a request is about.
 * Every per-student tool calls this before reading or changing anything.
 *
 * @returns {object} The student record.
 * @throws {ToolError} needs_clarification, not_found or forbidden.
 */
export function studentForRequest(store, caller, requestedId) {
  const studentId = resolveStudentId(store.data, caller, requestedId);
  return authorizeStudent(store.data, caller, studentId);
}

/**
 * Next sequential id for an action, e.g. "T-0001", "FB-0002".
 * Derived from the log, so ids stay unique across restarts and start
 * again at 0001 after a reset (when the log is empty).
 */
export function nextId(store, tool, prefix) {
  const number = store.actions(tool).length + 1;
  return `${prefix}-${String(number).padStart(4, '0')}`;
}

function blankToNull(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * The fields of a session that callers may see.
 *
 * This is a whitelist on purpose: internal_note (which in this data holds
 * a mentor's private concerns and, in S010, a prompt injection) and
 * mentor_id are never copied, so a new internal field added to
 * sessions.json later cannot leak by default.
 */
export function toPublicSession(session) {
  return {
    session_id: session.session_id,
    student_id: session.student_id,
    type: session.type,
    mentor_name: session.mentor_name,
    start: session.start,
    duration_min: session.duration_min,
    status: session.status,
    summary: blankToNull(session.summary_for_family),
  };
}

/** Lower-case, accent- and punctuation-free text for loose matching. */
export function normalizeText(text) {
  return String(text)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
