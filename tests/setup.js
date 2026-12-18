import { afterAll } from 'vitest';
import { removeTempDirs } from './helpers.js';

// Every test file writes its action logs to temp dirs; remove them after.
afterAll(removeTempDirs);
