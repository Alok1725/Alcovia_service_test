import fs from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createStore } from '../../src/services/store.js';
import { DATA_DIR, tempLogPath, readLog, hashDataDir } from '../helpers.js';

const rescheduleRecord = {
  tool: 'reschedule_session',
  caller_id: 'P014',
  role: 'parent',
  student_id: 'ST014',
  session_id: 'S005',
  previous_start: '2026-12-29T16:30:00+05:30',
  new_start: '2026-12-28T17:30:00+05:30',
};

describe('store: loading and cleaning the dataset', () => {
  const store = createStore({ dataDir: DATA_DIR, logPath: tempLogPath() });

  it('should_take_now_and_timezone_from_meta_json', () => {
    expect(store.timeZone).toBe('Asia/Kolkata');
    expect(new Date(store.nowMs).toISOString()).toBe('2026-12-21T04:30:00.000Z');
  });

  it('should_drop_the_duplicate_S057_session', () => {
    const ids = store.data.sessions.map((s) => s.session_id);
    expect(ids.filter((id) => id === 'S057')).toHaveLength(1);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('should_express_utc_session_times_in_ist', () => {
    expect(store.getSession('S007').start).toBe('2026-12-21T11:30:00+05:30');
  });

  it('should_normalise_lowercase_student_ids_in_progress_logs', () => {
    const entry = store.data.progressLogs.find((log) => log.log_id === 'L010');
    expect(entry.student_id).toBe('ST003');
  });

  it('should_normalise_day_first_progress_dates', () => {
    const entry = store.data.progressLogs.find((log) => log.log_id === 'L006');
    expect(entry.date).toBe('2026-12-17');
  });

  it('should_trim_whitespace_around_student_names', () => {
    expect(store.data.students.find((s) => s.student_id === 'ST011').name).toBe('aarav khanna');
  });
});

describe('store: action log persistence', () => {
  let logPath;
  let store;

  beforeEach(() => {
    logPath = tempLogPath();
    store = createStore({ dataDir: DATA_DIR, logPath });
  });

  it('should_append_exactly_one_json_line_per_action', () => {
    store.recordAction(rescheduleRecord);
    store.recordAction({ tool: 'log_feedback', student_id: 'ST010', feedback_id: 'FB-0001', text: 'x' });

    const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    lines.forEach((line) => expect(() => JSON.parse(line)).not.toThrow());
  });

  it('should_stamp_each_record_with_the_meta_now_time', () => {
    store.recordAction(rescheduleRecord);
    expect(readLog(logPath)[0].recorded_at).toBe('2026-12-21T10:00:00+05:30');
  });

  it('should_apply_a_reschedule_to_the_in_memory_session', () => {
    store.recordAction(rescheduleRecord);
    expect(store.getSession('S005').start).toBe('2026-12-28T17:30:00+05:30');
  });

  it('should_rebuild_rescheduled_times_after_a_restart_by_replaying_the_log', () => {
    store.recordAction(rescheduleRecord);
    const restarted = createStore({ dataDir: DATA_DIR, logPath });
    expect(restarted.getSession('S005').start).toBe('2026-12-28T17:30:00+05:30');
  });

  it('should_skip_a_corrupt_log_line_and_warn_instead_of_crashing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.writeFileSync(logPath, `{"tool": "resched\n${JSON.stringify(rescheduleRecord)}\n`);

    const restarted = createStore({ dataDir: DATA_DIR, logPath });

    expect(restarted.getSession('S005').start).toBe('2026-12-28T17:30:00+05:30');
    expect(warn).toHaveBeenCalled();
  });

  it('should_leave_state_unchanged_when_the_log_cannot_be_written', () => {
    // Simulate a full or read-only disk at the moment of writing.
    vi.spyOn(fs, 'appendFileSync').mockImplementation(() => {
      throw new Error('ENOSPC: no space left on device');
    });

    expect(() => store.recordAction(rescheduleRecord)).toThrow('ENOSPC');
    expect(store.getSession('S005').start).toBe('2026-12-29T16:30:00+05:30');
    expect(store.actions()).toEqual([]);
  });

  it('should_filter_actions_by_tool', () => {
    store.recordAction(rescheduleRecord);
    store.recordAction({ tool: 'log_feedback', student_id: 'ST010', feedback_id: 'FB-0001', text: 'x' });
    expect(store.actions('reschedule_session')).toHaveLength(1);
    expect(store.actions()).toHaveLength(2);
  });
});

describe('store: reset', () => {
  it('should_restore_original_data_after_reset', () => {
    const logPath = tempLogPath();
    const store = createStore({ dataDir: DATA_DIR, logPath });
    store.recordAction(rescheduleRecord);

    store.reset();

    expect(store.getSession('S005').start).toBe('2026-12-29T16:30:00+05:30');
    expect(readLog(logPath)).toEqual([]);
    expect(store.actions()).toEqual([]);
  });

  it('should_never_modify_the_files_in_data', () => {
    const before = hashDataDir();
    const store = createStore({ dataDir: DATA_DIR, logPath: tempLogPath() });
    store.recordAction(rescheduleRecord);
    store.reset();
    expect(hashDataDir()).toEqual(before);
  });
});
