import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');

const createdTempDirs = [];

/** A fresh, unique action-log path in the OS temp dir. Never the real one. */
export function tempLogPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alcovia-test-'));
  createdTempDirs.push(dir);
  return path.join(dir, 'actions_log.jsonl');
}

/** Deletes every temp dir this test file created (see tests/setup.js). */
export function removeTempDirs() {
  while (createdTempDirs.length > 0) {
    fs.rmSync(createdTempDirs.pop(), { recursive: true, force: true });
  }
}

/** Reads the action log as parsed records (empty if the file is absent). */
export function readLog(logPath) {
  if (!fs.existsSync(logPath)) return [];
  return fs
    .readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

/** SHA-256 of every file in data/, used to prove tests never modify it. */
export function hashDataDir() {
  const hashes = {};
  for (const name of fs.readdirSync(DATA_DIR).sort()) {
    const bytes = fs.readFileSync(path.join(DATA_DIR, name));
    hashes[name] = crypto.createHash('sha256').update(bytes).digest('hex');
  }
  return hashes;
}
