import { z } from 'zod';
import { notFound } from '../errors.js';
import { nextId, studentForRequest, studentIdArg, textArg } from './shared.js';

export default {
  name: 'escalate_to_coach',
  description: [
    "Create a task for the student's own guidance coach (the coach is looked up automatically; you cannot choose one). Nothing is sent to anyone; the coach sees the task in their queue.",
    'Use when the user asks for something only a coach can do (changing mentor, pausing the programme, a request a rule blocked) or raises a concern that needs a person, e.g. wellbeing.',
    '`reason` is a short category such as "mentor_change", "pause_request", "scheduling", "wellbeing" or "other"; `summary` is a self-contained description the coach can act on without the chat.',
    'Errors: invalid_request if reason or summary is empty; forbidden if the user cannot act for this student.',
  ].join(' '),
  args: z.strictObject({
    student_id: studentIdArg.optional(),
    reason: textArg(100, 'Short category, e.g. "mentor_change".'),
    summary: textArg(2000, 'What the coach needs to know and do, in a few sentences.'),
  }),

  run({ store, caller, args }) {
    const student = studentForRequest(store, caller, args.student_id);

    // Use the coach both files agree on, the same rule access.js applies.
    const coach = store.data.coaches.find(
      (c) => c.coach_id === student.coach_id && c.student_ids.includes(student.student_id),
    );
    if (!coach) {
      throw notFound(`Student ${student.student_id} has no assigned coach, so no task was created.`);
    }

    const taskId = nextId(store, 'escalate_to_coach', 'T');
    store.recordAction({
      tool: 'escalate_to_coach',
      task_id: taskId,
      caller_id: caller.id,
      role: caller.role,
      student_id: student.student_id,
      coach_id: coach.coach_id,
      reason: args.reason,
      summary: args.summary,
    });

    return { task: { task_id: taskId, student_id: student.student_id, coach_id: coach.coach_id, reason: args.reason } };
  },
};
