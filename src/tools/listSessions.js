import { z } from 'zod';
import { studentForRequest, studentIdArg, toPublicSession } from './shared.js';

/**
 * Decides whether a session belongs in the requested view.
 *
 * Time decides past vs upcoming, not the stored status: S006 is dated
 * 15 Dec but still says "scheduled" because nobody updated it. A session
 * counts as past once its start time is reached.
 * "upcoming" also requires status "scheduled", so a cancelled future
 * session (S009) is not offered as the user's next session; it is still
 * returned, with status "cancelled", when no status filter is given.
 */
export function matchesStatusFilter(session, filter, nowMs) {
  if (filter === 'upcoming') return session.startMs > nowMs && session.status === 'scheduled';
  if (filter === 'past') return session.startMs <= nowMs;
  return true;
}

export default {
  name: 'list_sessions',
  description: [
    "List a student's mentor sessions, sorted by start time (earliest first). Times are ISO 8601 in IST (+05:30).",
    'Use status "upcoming" for "when is my next session?" (only sessions still scheduled and not yet started), "past" for sessions that have already started or happened, or omit it for everything, including cancelled sessions.',
    'Use the returned session_id with reschedule_session.',
    'Errors: forbidden if the user cannot access this student; needs_clarification if student_id is omitted and the user has several students.',
  ].join(' '),
  args: z.strictObject({
    student_id: studentIdArg.optional(),
    status: z
      .enum(['upcoming', 'past'])
      .optional()
      .describe('"upcoming", "past", or omit for all sessions.'),
  }),

  run({ store, caller, args }) {
    const student = studentForRequest(store, caller, args.student_id);
    const sessions = store.data.sessions
      .filter((s) => s.student_id === student.student_id)
      .filter((s) => matchesStatusFilter(s, args.status, store.nowMs))
      .sort((a, b) => a.startMs - b.startMs)
      .map(toPublicSession);

    return { sessions };
  },
};
