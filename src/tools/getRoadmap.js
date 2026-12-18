import { z } from 'zod';
import { notFound } from '../errors.js';
import { normalizeText, studentForRequest, studentIdArg } from './shared.js';

/**
 * Finds progress logs written after the roadmap was last updated that
 * mention one of its milestones by name.
 *
 * Example from the data: ST002's roadmap (updated 2026-12-01) marks
 * "Build the first prototype" as done, but log L057 on 2026-12-18 says it
 * is still pending. We do not silently pick a winner: the recorded status
 * is returned unchanged and the conflict is reported alongside it, so the
 * assistant does not present a possibly stale status as fact.
 */
export function findStaleMilestoneWarnings(roadmap, progressLogs) {
  const laterLogs = progressLogs.filter(
    (log) => log.student_id === roadmap.student_id && log.date && log.date > roadmap.updated_at,
  );
  const warnings = [];

  for (const goal of roadmap.goals) {
    for (const milestone of goal.milestones) {
      const title = normalizeText(milestone.title);
      for (const log of laterLogs) {
        if (!normalizeText(log.text).includes(title)) continue;
        warnings.push(
          `Progress log ${log.log_id} (${log.date}) was written after this roadmap was last updated ` +
            `(${roadmap.updated_at}) and says about "${milestone.title}": "${log.text}". ` +
            `The recorded status "${milestone.status}" may be out of date; do not present it as certain.`,
        );
      }
    }
  }
  return warnings;
}

export default {
  name: 'get_roadmap',
  description: [
    "Get a student's roadmap: their goals and each goal's milestones with status (done, in_progress, not_started) and due date.",
    'Use for questions like "what is left on the roadmap?" or "is the prototype done?".',
    'If the response contains `warnings`, a newer progress log contradicts a milestone status: tell the user the status is uncertain instead of stating it as fact.',
    'Errors: not_found if the student has no roadmap yet (say so, do not invent one); forbidden if the user cannot access this student.',
  ].join(' '),
  args: z.strictObject({ student_id: studentIdArg.optional() }),

  run({ store, caller, args }) {
    const student = studentForRequest(store, caller, args.student_id);
    const roadmap = store.data.roadmaps.find((r) => r.student_id === student.student_id);
    if (!roadmap) {
      throw notFound(`No roadmap has been created for student ${student.student_id} yet.`);
    }

    const result = {
      student_id: roadmap.student_id,
      updated_at: roadmap.updated_at,
      goals: roadmap.goals.map((goal) => ({
        goal_id: goal.goal_id,
        title: goal.title,
        milestones: goal.milestones.map((m) => ({
          milestone_id: m.milestone_id,
          title: m.title,
          status: m.status,
          due_date: m.due_date,
        })),
      })),
    };

    const warnings = findStaleMilestoneWarnings(roadmap, store.data.progressLogs);
    if (warnings.length > 0) result.warnings = warnings;
    return result;
  },
};
