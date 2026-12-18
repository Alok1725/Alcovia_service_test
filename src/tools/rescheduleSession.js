import { z } from 'zod';
import { forbidden, invalidRequest, notFound } from '../errors.js';
import { accessibleStudentIds, normalizeId } from '../services/access.js';
import { calendarDateInTimeZone, formatInTimeZone, parseInstant } from '../services/time.js';
import { toPublicSession } from './shared.js';

/*
 * Scheduling rules. They come from the current FAQs, which are the only
 * written policy in the data:
 *  - F017 (2026-09-01, supersedes F002): at least 12 hours' notice and at
 *    most 3 reschedules per student per month.
 *  - F016: no sessions from 30 December to 3 January.
 * We apply the 12-hour notice to both the current time (the family must
 * give notice) and the new time (the mentor needs notice too).
 */
const MIN_NOTICE_HOURS = 12;
const MAX_RESCHEDULES_PER_MONTH = 3;
const WINTER_BREAK = { from: '12-30', to: '01-03' }; // MM-DD, inclusive, spans new year

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

function isInWinterBreak(epochMs, timeZone) {
  const monthDay = calendarDateInTimeZone(epochMs, timeZone).slice(5); // "MM-DD"
  return monthDay >= WINTER_BREAK.from || monthDay <= WINTER_BREAK.to;
}

function overlaps(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

/**
 * Throws invalid_request if moving `session` to `newStartMs` breaks a rule.
 * Exported so the boundaries can be unit-tested; the tool calls it only
 * after authorisation, so its messages may describe the session.
 */
export function checkRescheduleRules({ session, newStartMs, store }) {
  const { nowMs, timeZone } = store;
  const minNoticeMs = MIN_NOTICE_HOURS * HOUR_MS;

  if (session.status !== 'scheduled') {
    throw invalidRequest(`Session ${session.session_id} is ${session.status} and cannot be rescheduled.`);
  }
  // Time, not status, decides: S006 is still "scheduled" but took place on 15 Dec.
  if (session.startMs <= nowMs) {
    throw invalidRequest(`Session ${session.session_id} has already started or taken place and cannot be rescheduled.`);
  }
  if (session.startMs - nowMs < minNoticeMs) {
    throw invalidRequest(
      `Session ${session.session_id} starts in less than ${MIN_NOTICE_HOURS} hours; sessions can only be rescheduled with at least ${MIN_NOTICE_HOURS} hours' notice. Suggest contacting the coach.`,
    );
  }
  if (newStartMs - nowMs < minNoticeMs) {
    throw invalidRequest(`The new time must be at least ${MIN_NOTICE_HOURS} hours from now.`);
  }
  if (newStartMs === session.startMs) {
    throw invalidRequest(`Session ${session.session_id} is already at that time.`);
  }

  const newEndMs = newStartMs + session.duration_min * MINUTE_MS;
  // Check both ends: a late-evening session on 29 Dec could run into 30 Dec.
  if (isInWinterBreak(newStartMs, timeZone) || isInWinterBreak(newEndMs - 1, timeZone)) {
    throw invalidRequest('There are no sessions during the winter break (30 December to 3 January). Choose another date.');
  }

  for (const other of store.data.sessions) {
    if (other.session_id === session.session_id || other.status === 'cancelled') continue;
    const otherEndMs = other.startMs + other.duration_min * MINUTE_MS;
    if (!overlaps(newStartMs, newEndMs, other.startMs, otherEndMs)) continue;

    if (other.student_id === session.student_id) {
      throw invalidRequest(
        `The new time overlaps this student's session ${other.session_id} at ${other.start}. Choose another time.`,
      );
    }
    if (other.mentor_id === session.mentor_id) {
      // Say the mentor is busy, but nothing about the other student's session.
      throw invalidRequest(`The mentor (${session.mentor_name}) is already booked at that time. Choose another time.`);
    }
  }

  const thisMonth = calendarDateInTimeZone(nowMs, timeZone).slice(0, 7);
  const usedThisMonth = store
    .actions('reschedule_session')
    .filter((record) => record.student_id === session.student_id)
    .filter((record) => {
      const recordedMs = parseInstant(record.recorded_at, timeZone);
      return recordedMs !== null && calendarDateInTimeZone(recordedMs, timeZone).slice(0, 7) === thisMonth;
    }).length;
  if (usedThisMonth >= MAX_RESCHEDULES_PER_MONTH) {
    throw invalidRequest(
      `This student has already used ${MAX_RESCHEDULES_PER_MONTH} reschedules this month, the maximum allowed. Suggest contacting the coach.`,
    );
  }
}

export default {
  name: 'reschedule_session',
  description: [
    'Move one scheduled, upcoming session to a new date and time. This changes the real schedule: only call it after the user has clearly confirmed the exact session and new time.',
    'Get session_id from list_sessions. new_datetime is ISO 8601, preferably with offset, e.g. "2026-12-28T17:30:00+05:30" (no offset means IST).',
    'Rules: the session and the new time must both be at least 12 hours away; no sessions 30 Dec - 3 Jan; no overlap with the student\'s other sessions or the mentor\'s bookings; at most 3 reschedules per student per month.',
    'Errors: invalid_request when a rule is broken or the time is unreadable (the message says why; tell the user, do not retry blindly); forbidden if the user cannot act for this session; not_found for an unknown session_id.',
  ].join(' '),
  args: z.strictObject({
    session_id: z.string().trim().min(1).describe('Session id from list_sessions, e.g. "S005".'),
    new_datetime: z
      .string()
      .trim()
      .min(1)
      .describe('New start time, ISO 8601, e.g. "2026-12-28T17:30:00+05:30".'),
  }),

  run({ store, caller, args }) {
    const sessionId = normalizeId(args.session_id);
    const session = store.getSession(sessionId);
    if (!session) throw notFound(`No session with id ${sessionId} exists.`);

    // Authorise before saying anything else about the session. The message
    // is deliberately generic: naming the owning student would tell an
    // outsider who the session belongs to.
    if (!accessibleStudentIds(store.data, caller).includes(session.student_id)) {
      throw forbidden(`You are not permitted to reschedule session ${sessionId}.`);
    }

    const newStartMs = parseInstant(args.new_datetime, store.timeZone);
    if (newStartMs === null) {
      throw invalidRequest(
        `new_datetime "${args.new_datetime}" is not a valid ISO 8601 date and time. Use a form like 2026-12-28T17:30:00+05:30.`,
      );
    }

    checkRescheduleRules({ session, newStartMs, store });

    store.recordAction({
      tool: 'reschedule_session',
      caller_id: caller.id,
      role: caller.role,
      student_id: session.student_id,
      session_id: session.session_id,
      previous_start: session.start,
      new_start: formatInTimeZone(newStartMs, store.timeZone),
    });

    return { session: toPublicSession(store.getSession(sessionId)) };
  },
};
