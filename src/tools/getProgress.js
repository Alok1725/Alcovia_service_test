import { z } from 'zod';
import { invalidRequest } from '../errors.js';
import { calendarDateArg, studentForRequest, studentIdArg } from './shared.js';

export default {
  name: 'get_progress',
  description: [
    "Get a student's dated progress log entries written by their coach, sorted by date (earliest first).",
    'Use for "how has she been doing?" or "what happened last month?". `from` and `to` are optional inclusive dates (YYYY-MM-DD); convert phrases like "since November" into dates yourself.',
    'An empty list means there are no entries in that range, not that the student did nothing.',
    'Errors: invalid_request for a malformed date or `from` after `to`; forbidden if the user cannot access this student.',
  ].join(' '),
  args: z.strictObject({
    student_id: studentIdArg.optional(),
    from: calendarDateArg('Optional first date to include, YYYY-MM-DD.').optional(),
    to: calendarDateArg('Optional last date to include, YYYY-MM-DD.').optional(),
  }),

  run({ store, caller, args }) {
    const { from, to } = args;
    // ISO dates compare correctly as strings, so no Date objects are needed.
    if (from && to && from > to) {
      throw invalidRequest(`from (${from}) is after to (${to}).`);
    }

    const student = studentForRequest(store, caller, args.student_id);
    const hasRange = Boolean(from || to);

    const entries = store.data.progressLogs
      .filter((log) => log.student_id === student.student_id)
      // An entry with an unreadable date cannot be placed in a range, so
      // a range query leaves it out instead of guessing.
      .filter((log) => !hasRange || log.date !== null)
      .filter((log) => !from || log.date >= from)
      .filter((log) => !to || log.date <= to)
      .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.log_id.localeCompare(b.log_id))
      .map((log) => ({ log_id: log.log_id, student_id: log.student_id, date: log.date, text: log.text }));

    return { entries };
  },
};
