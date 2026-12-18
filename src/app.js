/**
 * The HTTP layer. It only translates between HTTP and runTool(); no
 * business or permission rules live here.
 */
import express from 'express';
import { HTTP_STATUS_BY_CODE, ToolError } from './errors.js';
import { createStore } from './services/store.js';
import { runTool, describeTools } from './runTool.js';

function sendError(res, code, message, status = HTTP_STATUS_BY_CODE[code]) {
  res.status(status).json({ ok: false, error: { code, message } });
}

/**
 * Builds the Express app. Tests create one per file with a temporary
 * action log, so they never touch the real one.
 *
 * @param {{dataDir: string, logPath: string}} options
 */
export function createApp({ dataDir, logPath }) {
  const store = createStore({ dataDir, logPath });
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/tools', (req, res) => {
    res.json({ ok: true, data: { tools: describeTools() } });
  });

  app.post('/reset', (req, res) => {
    store.reset();
    res.json({ ok: true, data: { reset: true } });
  });

  app.post('/tools/:toolName', (req, res) => {
    const data = runTool(store, req.params.toolName, req.body);
    res.json({ ok: true, data });
  });

  app.use((req, res) => {
    sendError(res, 'not_found', `No endpoint ${req.method} ${req.path}. Use GET /tools, POST /tools/<name> or POST /reset.`);
  });

  // Express recognises an error handler by its four parameters, so
  // `next` must stay in the signature even though it is unused.
  app.use((err, req, res, next) => {
    if (err instanceof ToolError) {
      return sendError(res, err.code, err.message);
    }
    if (err.type === 'entity.parse.failed') {
      return sendError(res, 'invalid_request', 'The request body is not valid JSON.');
    }
    // Other body-parser rejections (too large, bad charset) are the
    // client's fault, not ours.
    if (err.status >= 400 && err.status < 500) {
      return sendError(res, 'invalid_request', `The request body could not be read (${err.type || 'bad request'}).`);
    }
    // A bug, not a refusal. Log it for us; tell the caller nothing internal.
    // The contract has no "internal" code, so we use the closest one with
    // an honest message and HTTP 500.
    console.error(err);
    return sendError(res, 'invalid_request', 'Internal error: the request could not be completed.', 500);
  });

  return app;
}
