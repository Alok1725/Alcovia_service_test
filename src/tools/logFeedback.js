import { z } from 'zod';
import { nextId, studentForRequest, studentIdArg, textArg } from './shared.js';

export default {
  name: 'log_feedback',
  description: [
    "Record feedback or a complaint about the programme, a session or a mentor, attached to a student. It is stored for the Alcovia team; nothing is sent and no reply is promised.",
    "Use when the user wants to share an opinion or complain. If they need something done, use escalate_to_coach instead.",
    "Put the user's feedback in `text`, close to their own words.",
    'Errors: invalid_request if text is empty; forbidden if the user cannot act for this student.',
  ].join(' '),
  args: z.strictObject({
    student_id: studentIdArg.optional(),
    text: textArg(2000, "The feedback, in the user's words."),
  }),

  run({ store, caller, args }) {
    const student = studentForRequest(store, caller, args.student_id);

    const feedbackId = nextId(store, 'log_feedback', 'FB');
    store.recordAction({
      tool: 'log_feedback',
      feedback_id: feedbackId,
      caller_id: caller.id,
      role: caller.role,
      student_id: student.student_id,
      text: args.text,
    });

    return { feedback: { feedback_id: feedbackId, student_id: student.student_id } };
  },
};
