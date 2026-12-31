/** @jest-environment node */
import 'fake-indexeddb/auto';
import * as Y from 'yjs';

import {
  clearMeetingBackups,
  listMeetingBackups,
  meetingBackupWav,
  MeetingCheckpoint,
} from '@/application/integrations/meeting-recovery';
import type { YjsEditor } from '@/application/slate-yjs';
import { deleteBlock } from '@/application/slate-yjs/utils/yjs';
import { YjsEditorKey } from '@/application/types';

import { readMeetingData, updateMeetingData } from '../ai-meeting.import';
import { MeetingRecorder } from '../meeting-recorder';

import { meetingNote } from './meetingRecorderFixture';

jest.unmock('lodash-es/isEqual');
jest.mock('@/application/integrations/meeting-transcription', () => ({}));
jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => 'https://cloud.test' }));

beforeEach(() => {
  // Exercise the IndexedDB-only fallback. The Chromium scenarios use Web Locks.
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
});

afterEach(() => clearMeetingBackups('alice'));

async function interruptedMeeting() {
  const { doc, note, target, text } = meetingNote();
  const { editor, transcriptId } = note;

  updateMeetingData(editor, target.blockId, {
    recording_state: 'recording',
    transcription_type: 'realtime',
    web_recording_id: 'session',
  });
  const checkpoint = new MeetingCheckpoint('alice', target, 'session', jest.fn());

  await checkpoint.begin();
  checkpoint.audio(new Int16Array([1, 2]).buffer, 48000);
  checkpoint.partial({ transcriptId, text: 'Proposal.' });
  await checkpoint.close(true);

  // Each tab has its own copy before either tab receives the other's edits.
  const mirror = new Y.Doc();

  Y.applyUpdate(mirror, Y.encodeStateAsUpdate(doc));
  const first = new MeetingRecorder('work', 'alice');
  const second = new MeetingRecorder('work', 'alice');

  await Promise.all([first.refresh(), second.refresh()]);
  const [a] = first.getSnapshot().backups;
  const [b] = second.getSnapshot().backups;
  const detach = first.bindBackup(a, note);

  second.bindBackup(b, { editor: { sharedRoot: mirror.getMap(YjsEditorKey.data_section) } as YjsEditor, transcriptId });

  return {
    detach,
    note,
    blockId: target.blockId,
    first: (recover: boolean) => first.resolveBackup(a, recover),
    second: (recover: boolean) => second.resolveBackup(b, recover),
    merge() {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(mirror));
      const summaries = [first, second].filter((r) => r.consumeSummary(target.viewId, target.blockId));

      return { text: text(), summaries: summaries.length };
    },
  };
}

it('clears a crashed recording after sign-out without retaining audio or private text', async () => {
  const { note } = await interruptedMeeting();

  await clearMeetingBackups('alice', { keepSessionMarkers: true });
  const recorder = new MeetingRecorder('work', 'alice');

  await recorder.refresh();
  const [marker] = recorder.getSnapshot().backups;

  expect(marker).toMatchObject({ bytes: 0, discarded: true, id: 'session' });
  expect(marker.pending).toBeUndefined();
  await expect(meetingBackupWav(marker)).rejects.toThrow();
  expect(await listMeetingBackups('bob', 'work')).toEqual([]);
  recorder.bindBackup(marker, note);
  const data = readMeetingData(note.editor, marker.blockId);

  expect(data?.web_recording_id).toBeUndefined();
  expect(data?.recording_state).toBe('idle');
});

it('retains a discarded marker until sync delivers the interrupted recording to a cached note', async () => {
  const { note } = await interruptedMeeting();

  await clearMeetingBackups('alice', { keepSessionMarkers: true });
  const recorder = new MeetingRecorder('work', 'alice');

  await recorder.refresh();
  const [marker] = recorder.getSnapshot().backups;

  updateMeetingData(note.editor, marker.blockId, { web_recording_id: undefined, recording_state: 'idle' });
  recorder.bindBackup(marker, note);
  // Let the fire-and-forget IndexedDB transaction start before reading the marker.
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(await listMeetingBackups('alice', 'work')).toHaveLength(1);

  updateMeetingData(note.editor, marker.blockId, { web_recording_id: marker.id, recording_state: 'recording' });
  recorder.bindBackup(marker, note);
  expect(readMeetingData(note.editor, marker.blockId)?.recording_state).toBe('idle');
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(await listMeetingBackups('alice', 'work')).toEqual([]);
});

it('keeps a marker when the user discards audio before the recording has synced', async () => {
  const tabs = await interruptedMeeting();

  updateMeetingData(tabs.note.editor, tabs.blockId, { web_recording_id: undefined, recording_state: 'idle' });
  await tabs.first(false);
  expect(await listMeetingBackups('alice', 'work')).toEqual([
    expect.objectContaining({ id: 'session', discarded: true, bytes: 0 }),
  ]);
});

it('merges concurrent recoveries into one sentence and one summary', async () => {
  const tabs = await interruptedMeeting();

  await Promise.all([tabs.first(true), tabs.second(true)]);
  expect(tabs.merge()).toEqual({ text: 'Proposal.', summaries: 1 });
});

it('rejects a stale recovery or discard after another tab recovered the audio', async () => {
  const tabs = await interruptedMeeting();

  await tabs.first(true);
  await tabs.second(true);
  await tabs.second(false);
  expect(tabs.merge()).toEqual({ text: 'Proposal.', summaries: 1 });

  const [backup] = await listMeetingBackups('alice', 'work');

  expect(backup.recovered).toBe(true);
  expect((await meetingBackupWav(backup)).size).toBe(48);
});

it('never inserts discarded words from another tab’s stale prompt', async () => {
  const tabs = await interruptedMeeting();

  await tabs.first(false);
  await tabs.second(true);
  expect(tabs.merge()).toEqual({ text: '', summaries: 0 });
  expect(await listMeetingBackups('alice', 'work')).toEqual([]);
});

it('lets another tab recover if the original editor leaves during recovery', async () => {
  const tabs = await interruptedMeeting();
  const attempt = tabs.first(true);

  tabs.detach?.();
  await expect(attempt).rejects.toThrow('The meeting has changed');
  await tabs.second(true);
  expect(tabs.merge()).toEqual({ text: 'Proposal.', summaries: 1 });
});

it('keeps the pending words and audio if the transcript section disappears during recovery', async () => {
  const tabs = await interruptedMeeting();
  const attempt = tabs.first(true);

  deleteBlock(tabs.note.editor.sharedRoot, tabs.note.transcriptId);
  await expect(attempt).rejects.toThrow('The meeting has changed');
  const [backup] = await listMeetingBackups('alice', 'work');

  expect(backup.recovered).toBeFalsy();
  expect(backup.pending?.text).toBe('Proposal.');
  expect((await meetingBackupWav(backup)).size).toBe(48);
});
