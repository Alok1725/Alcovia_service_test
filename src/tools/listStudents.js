import { z } from 'zod';
import { accessibleStudentIds } from '../services/access.js';
import { normalizeText, textArg } from './shared.js';

export default {
  name: 'list_students',
  description: [
    'List the students the current user can act for: a teen sees only themselves, a parent sees their linked children, a coach sees their assigned students.',
    'Call this first when the user refers to a student by name ("how is Kabir doing?") to get the student_id other tools need, or when you do not know which students the user has.',
    'Optional `name` filters by a case-insensitive partial match. Several matches mean you must ask the user which one they mean; an empty list means no student by that name is available to this user (do not guess another one).',
  ].join(' '),
  args: z.strictObject({
    name: textArg(100, 'Optional full or partial student name, e.g. "Kabir".').optional(),
  }),

  run({ store, caller, args }) {
    const allowed = new Set(accessibleStudentIds(store.data, caller));
    const wanted = args.name ? normalizeText(args.name) : null;

    // Filtering happens only inside the caller's own students, so a name
    // search can never reveal that some other student exists.
    const students = store.data.students
      .filter((student) => allowed.has(student.student_id))
      .filter((student) => !wanted || normalizeText(student.name).includes(wanted))
      .sort((a, b) => a.student_id.localeCompare(b.student_id))
      .map((student) => ({
        student_id: student.student_id,
        name: student.name,
        grade: student.grade,
        coach_id: student.coach_id,
        status: student.status,
      }));

    return { students };
  },
};
