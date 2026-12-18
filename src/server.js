import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const dataDir = process.env.DATA_DIR || path.join(projectRoot, 'data');
const logPath = process.env.ACTIONS_LOG_PATH || path.join(projectRoot, 'actions_log.jsonl');
const port = Number(process.env.PORT) || 3000;

const app = createApp({ dataDir, logPath });

app.listen(port, () => {
  console.log(`Alcovia tool service listening on http://localhost:${port}`);
  console.log(`Action log: ${logPath}`);
});
