/**
 * The data layer: loads and cleans the JSON dataset, records actions,
 * and resets.
 *
 * Design: the files in data/ are treated as read-only. The only thing we
 * write is actions_log.jsonl. A rescheduled session is a log record, and
 * the current state is always "original data + every logged action,
 * replayed in order". This gives us three properties cheaply:
 *   - persistence: after a restart the log is replayed, so changes survive;
 *   - a trivial, safe reset: truncate the log and reload the originals;
 *   - no risk of a half-written sessions.json corrupting the dataset.
 *
 * All file I/O here is synchronous on purpose. Node runs one request
 * handler at a time, so a check followed by a synchronous write cannot be
 * interleaved with another request (e.g. two reschedules racing past the
 * monthly limit). The dataset is tiny, so blocking costs nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseInstant, formatInTimeZone, normalizeLogDate } from './time.js';
import { normalizeId } from './access.js';

function readJson(dataDir, fileName) {
  return JSON.parse(fs.readFileSync(path.join(dataDir, fileName), 'utf8'));
}

function cleanStudents(rawStudents) {
  return rawStudents.map((student) => ({
    ...student,
    student_id: normalizeId(student.student_id),
    // ST011's name is stored as " aarav khanna"; stray spaces break matching.
    name: String(student.name).trim(),
    coach_id: normalizeId(student.coach_id),
    parent_ids: (student.parent_ids || []).map(normalizeId),
  }));
}

function cleanLinks(records, idField) {
  return records.map((record) => ({
    ...record,
    [idField]: normalizeId(record[idField]),
    student_ids: (record.student_ids || []).map(normalizeId),
  }));
}

/**
 * Removes duplicate sessions and gives each one a parsed start time.
 *
 * sessions.json lists S057 twice. We keep the first copy; a second copy
 * would otherwise appear twice in list_sessions and double-count.
 * Start times are stored in mixed formats ("...+05:30" and "...Z"), so we
 * keep the instant (startMs) for comparisons and an IST string for output.
 */
function cleanSessions(rawSessions, timeZone) {
  const byId = new Map();
  for (const raw of rawSessions) {
    if (byId.has(raw.session_id)) {
      console.warn(`[data] duplicate session ${raw.session_id} ignored`);
      continue;
    }
    const startMs = parseInstant(raw.start, timeZone);
    if (startMs === null) {
      console.warn(`[data] session ${raw.session_id} has an unreadable start time and was skipped`);
      continue;
    }
    byId.set(raw.session_id, {
      ...raw,
      student_id: normalizeId(raw.student_id),
      startMs,
      start: formatInTimeZone(startMs, timeZone),
    });
  }
  return [...byId.values()];
}

/**
 * Normalises progress log ids and dates. Entries whose date cannot be read
 * keep date: null; get_progress then leaves them out of date-range queries
 * rather than guessing where they belong.
 */
function cleanProgressLogs(rawLogs) {
  return rawLogs.map((log) => {
    const date = normalizeLogDate(log.date);
    if (date === null) console.warn(`[data] progress log ${log.log_id} has an unreadable date`);
    return { ...log, student_id: normalizeId(log.student_id), date };
  });
}

/**
 * Reads every dataset file and returns cleaned, in-memory copies.
 *
 * @param {string} dataDir
 * @returns {object} The dataset.
 * @throws {Error} if meta.json has no usable "now"; without it no time
 *   rule can be applied, so the service refuses to start.
 */
export function loadDataset(dataDir) {
  const meta = readJson(dataDir, 'meta.json');
  const timeZone = meta.timezone;
  const nowMs = parseInstant(meta.now, timeZone);
  if (nowMs === null) throw new Error('meta.json must contain a valid "now" timestamp');

  return {
    meta,
    timeZone,
    nowMs,
    students: cleanStudents(readJson(dataDir, 'students.json')),
    parents: cleanLinks(readJson(dataDir, 'parents.json'), 'parent_id'),
    coaches: cleanLinks(readJson(dataDir, 'coaches.json'), 'coach_id'),
    roadmaps: readJson(dataDir, 'roadmaps.json').map((r) => ({ ...r, student_id: normalizeId(r.student_id) })),
    sessions: cleanSessions(readJson(dataDir, 'sessions.json'), timeZone),
    progressLogs: cleanProgressLogs(readJson(dataDir, 'progress_logs.json')),
    faqs: readJson(dataDir, 'faqs.json'),
  };
}

/** Reads the action log, skipping (and reporting) lines that are not JSON. */
function readLogFile(logPath) {
  if (!fs.existsSync(logPath)) return [];
  const records = [];
  const lines = fs.readFileSync(logPath, 'utf8').split('\n');
  lines.forEach((line, index) => {
    if (line.trim() === '') return;
    try {
      records.push(JSON.parse(line));
    } catch {
      // Most likely a line cut short by a crash mid-write. Losing that one
      // record is better than refusing to start the service.
      console.warn(`[actions] ignoring unreadable line ${index + 1} in ${logPath}`);
    }
  });
  return records;
}

/**
 * Creates the store used by the app.
 *
 * @param {{dataDir: string, logPath: string}} options
 */
export function createStore({ dataDir, logPath }) {
  let data;
  let actionRecords;

  // The only action that changes data the tools read back.
  function applyAction(record) {
    if (record.tool !== 'reschedule_session') return;
    const session = data.sessions.find((s) => s.session_id === record.session_id);
    const startMs = parseInstant(record.new_start, data.timeZone);
    if (!session || startMs === null) {
      console.warn(`[actions] could not replay reschedule of ${record.session_id}`);
      return;
    }
    session.startMs = startMs;
    session.start = formatInTimeZone(startMs, data.timeZone);
  }

  function load() {
    data = loadDataset(dataDir);
    actionRecords = [];
    for (const record of readLogFile(logPath)) {
      applyAction(record);
      actionRecords.push(record);
    }
  }

  load();

  return {
    /** The current dataset (replaced wholesale on reset). */
    get data() {
      return data;
    },
    get nowMs() {
      return data.nowMs;
    },
    get timeZone() {
      return data.timeZone;
    },

    getSession(sessionId) {
      return data.sessions.find((s) => s.session_id === sessionId);
    },

    /** Logged actions, optionally only those of one tool. */
    actions(tool) {
      return tool ? actionRecords.filter((r) => r.tool === tool) : [...actionRecords];
    },

    /**
     * Persists an action, then applies it in memory.
     *
     * The write happens first: if it throws, nothing in memory has changed
     * and the caller gets an error, so we never report an action that was
     * not recorded.
     *
     * @param {object} fields - Tool-specific fields of the record.
     * @returns {object} The stored record.
     */
    recordAction(fields) {
      const record = { recorded_at: data.meta.now, ...fields };
      fs.appendFileSync(logPath, JSON.stringify(record) + '\n');
      applyAction(record);
      actionRecords.push(record);
      return record;
    },

    /** Clears the action log and reloads the original dataset. */
    reset() {
      fs.writeFileSync(logPath, '');
      load();
    },
  };
}
