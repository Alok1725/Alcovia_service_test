/**
 * Runs one tool call. This is the whole request pipeline, kept free of
 * Express so it reads top to bottom:
 *
 *   1. find the tool                    -> not_found
 *   2. check the request envelope       -> invalid_request
 *   3. verify the caller's identity     -> forbidden
 *   4. validate the tool's arguments    -> invalid_request
 *   5. run the tool (which authorises the specific student or session)
 *
 * Identity is checked before arguments so an unknown caller learns
 * nothing about the API beyond "not recognised".
 */
import { z } from 'zod';
import { invalidRequest, notFound } from './errors.js';
import { resolveCaller } from './services/access.js';
import { TOOLS, TOOLS_BY_NAME } from './tools/index.js';

const envelopeSchema = z.object({
  caller_id: z.string().trim().min(1),
  role: z.string(),
  args: z.unknown().optional(),
});

/** Turns Zod issues into one sentence that names each bad field. */
function describeIssues(issues, allowedKeys) {
  const parts = issues.map((issue) => {
    const field = issue.path.length > 0 ? issue.path.join('.') : 'args';
    return `${field}: ${issue.message}`;
  });
  let message = `Invalid arguments. ${parts.join('; ')}.`;
  if (issues.some((issue) => issue.code === 'unrecognized_keys')) {
    message += ` Allowed arguments: ${allowedKeys.join(', ') || 'none'}.`;
  }
  return message;
}

/**
 * @param {object} store
 * @param {string} toolName
 * @param {unknown} body - The parsed JSON request body.
 * @returns {object} The tool's `data` payload.
 * @throws {ToolError}
 */
export function runTool(store, toolName, body) {
  const tool = TOOLS_BY_NAME.get(toolName);
  if (!tool) {
    const names = TOOLS.map((t) => t.name).join(', ');
    throw notFound(`Unknown tool "${toolName}". Available tools: ${names}.`);
  }

  const envelope = envelopeSchema.safeParse(body);
  if (!envelope.success) {
    throw invalidRequest(
      'The request body must be a JSON object with string fields "caller_id" and "role", and an optional "args" object.',
    );
  }

  const caller = resolveCaller(store.data, envelope.data);

  const rawArgs = envelope.data.args === undefined ? {} : envelope.data.args;
  if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    throw invalidRequest('"args" must be a JSON object.');
  }

  const parsed = tool.args.safeParse(rawArgs);
  if (!parsed.success) {
    throw invalidRequest(describeIssues(parsed.error.issues, Object.keys(tool.args.shape)));
  }

  return tool.run({ store, caller, args: parsed.data });
}

/** Tool definitions for GET /tools, in the shape a model API expects. */
export function describeTools() {
  return TOOLS.map((tool) => {
    const { $schema, ...inputSchema } = z.toJSONSchema(tool.args, { io: 'input' });
    return { name: tool.name, description: tool.description, input_schema: inputSchema };
  });
}
