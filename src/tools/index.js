/**
 * The tool registry. Each tool module exports
 *   { name, description, args: <Zod schema>, run({ store, caller, args }) }.
 * The same Zod schema validates incoming arguments and is converted to
 * the JSON Schema published by GET /tools, so the two cannot drift apart.
 */
import listStudents from './listStudents.js';
import getRoadmap from './getRoadmap.js';
import listSessions from './listSessions.js';
import getProgress from './getProgress.js';

export const TOOLS = [listStudents, getRoadmap, listSessions, getProgress];

export const TOOLS_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]));
