import request from 'supertest';
import { createApp } from '../src/app.js';
import { DATA_DIR, tempLogPath } from './helpers.js';

/** Builds an app backed by the real data and a throwaway action log. */
export function makeTestApp() {
  const logPath = tempLogPath();
  const app = createApp({ dataDir: DATA_DIR, logPath });
  return { app, logPath };
}

/** Calls POST /tools/<tool> with the given identity and args. */
export function callTool(app, tool, caller_id, role, args = {}) {
  return request(app).post(`/tools/${tool}`).send({ caller_id, role, args });
}
