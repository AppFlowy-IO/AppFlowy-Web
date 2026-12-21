/** @jest-environment node */
import 'fake-indexeddb/auto';

import { getCloudBaseURL } from '@/utils/cloud-base-url';

import {
  clearMeetingBackups,
  deleteMeetingBackup,
  listMeetingBackups,
  resolveMeetingBackup,
  meetingBackupWav,
  MeetingCheckpoint,
} from '../meeting-recovery';

jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: jest.fn(() => 'https://cloud.test') }));

const target = { workspaceId: 'work', viewId: 'page', blockId: 'meeting' };
const pending = {
  transcriptId: 'transcript',
  text: 'Final thought',
  turn: { start: 2, speaker: 'A' },
  after: 'previous',
};
const frame = (...values: number[]) => new Int16Array(values).buffer;
const mine = () => listMeetingBackups('alice', 'work');
const onFailure = jest.fn();

beforeEach(() => {
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
  jest.mocked(getCloudBaseURL).mockReturnValue('https://cloud.test');
  onFailure.mockClear();
});

afterEach(async () => {
  await clearMeetingBackups('alice');
  await clearMeetingBackups('bob');
  expect(onFailure).not.toHaveBeenCalled();
});

it('stores mono PCM in order, includes the final short batch, and restores the last partial turn', async () => {
  const capture = new MeetingCheckpoint('alice', target, 'capture', onFailure);

  await capture.begin();
  capture.audio(frame(2310, -70), 48000);
  capture.partial({ text: 'Final' });
  capture.partial(pending);
  capture.audio(frame(42), 48000);
  await capture.flush();
  expect(await mine()).toEqual([]);
  capture.audio(frame(-110), 48000);
  await capture.close(true);
  const [backup] = await mine();

  expect(backup).toMatchObject({ ...target, pending, bytes: 8, sampleRate: 48000 });
  expect(await listMeetingBackups('bob', 'work')).toEqual([]);
  expect(await listMeetingBackups('alice', 'other')).toEqual([]);
  jest.mocked(getCloudBaseURL).mockReturnValue('https://another.test');
  expect(await mine()).toEqual([]);
  jest.mocked(getCloudBaseURL).mockReturnValue('https://cloud.test');

  const wav = await meetingBackupWav(backup);
  const body = Buffer.from(await wav.arrayBuffer());

  expect(wav.type).toBe('audio/wav');
  expect(body.toString('ascii', 0, 4)).toBe('RIFF');
  expect(body.toString('ascii', 8, 12)).toBe('WAVE');
  expect(body.readUInt16LE(22)).toBe(1);
  expect(body.readUInt32LE(24)).toBe(48000);
  expect(body.readUInt16LE(34)).toBe(16);
  expect(body.readUInt32LE(40)).toBe(8);
  expect(body.subarray(44)).toEqual(Buffer.from(frame(2310, -70, 42, -110)));
  await resolveMeetingBackup('alice', backup, true, () => true);
  expect((await mine())[0].pending).toBeUndefined();
  expect((await meetingBackupWav(backup)).size).toBe(52);
  await deleteMeetingBackup(backup);
  expect(await mine()).toEqual([]);
  await expect(meetingBackupWav(backup)).rejects.toThrow();
});

it('hides an active recording in another tab and removes successful recordings', async () => {
  const capture = new MeetingCheckpoint('alice', target, 'other-tab', onFailure);

  await capture.begin();
  capture.partial(pending);
  await capture.close(true);
  const query = jest.fn().mockResolvedValue({ held: [{ name: 'appflowy-meeting:other-tab' }] });

  Object.assign(navigator, { locks: { query } });
  expect(await mine()).toEqual([]);
  query.mockResolvedValue({ held: [] });
  const [backup] = await mine();

  await resolveMeetingBackup('alice', backup, false, () => false);
  expect(await mine()).toMatchObject([{ discarded: true, bytes: 0 }]);
  expect((await mine())[0].pending).toBeUndefined();
  await deleteMeetingBackup(backup);
  const stopped = new MeetingCheckpoint('alice', target, 'normal', onFailure);

  await stopped.begin();
  stopped.audio(frame(82), 44100);
  await stopped.close(false);
  expect(await mine()).toEqual([]);
});

it('clears every workspace for the signed-out account even when captures have queued writes', async () => {
  const a = new MeetingCheckpoint('alice', target, 'a', onFailure);
  const b = new MeetingCheckpoint('alice', { ...target, workspaceId: 'second' }, 'b', onFailure);
  const c = new MeetingCheckpoint('bob', target, 'c', onFailure);

  for (const checkpoint of [a, b, c]) {
    await checkpoint.begin();
    checkpoint.partial(pending);
    checkpoint.audio(frame(15), 48000);
  }

  await clearMeetingBackups('alice');
  await Promise.all([a.close(true), b.close(true), c.close(true)]);
  expect(await mine()).toEqual([]);
  expect(await listMeetingBackups('alice', 'second')).toEqual([]);
  expect(await listMeetingBackups('bob', 'work')).toMatchObject([{ id: 'c' }]);
});

it('keeps the WAV visible while another tab finishes a recovery', async () => {
  const capture = new MeetingCheckpoint('alice', target, 'recovery', onFailure);

  await capture.begin();
  capture.audio(frame(1, 2), 48000);
  capture.partial(pending);
  await capture.close(true);
  const [backup] = await mine();
  const apply = jest.fn(() => true);

  Object.assign(navigator, {
    locks: {
      request: (_name: string, _options: LockOptions, run: LockGrantedCallback) => run({} as Lock),
      query: async () => ({ held: [{ name: 'appflowy-meeting:recovery', mode: 'shared' }] }),
    },
  });
  await Promise.all([
    resolveMeetingBackup('alice', backup, true, apply),
    resolveMeetingBackup('alice', backup, true, apply),
  ]);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(await mine()).toMatchObject([{ recovered: true, bytes: 4 }]);
});

it('allows recovery to be retried if writing the final turn throws', async () => {
  const capture = new MeetingCheckpoint('alice', target, 'write-failure', onFailure);

  await capture.begin();
  capture.partial(pending);
  await capture.close(true);
  const [backup] = await mine();

  await expect(
    resolveMeetingBackup('alice', backup, true, () => {
      throw new Error('Document unavailable');
    })
  ).rejects.toThrow('Document unavailable');
  expect(await mine()).toEqual([backup]);
  const retry = jest.fn(() => true);

  await resolveMeetingBackup('alice', backup, true, retry);
  expect(retry).toHaveBeenCalledWith(expect.objectContaining({ pending }));
  expect(await mine()).toEqual([]);
});

it('checks the live lock, account, workspace, block and saved turn before modifying a document', async () => {
  const capture = new MeetingCheckpoint('alice', target, 'interrupted', onFailure);

  await capture.begin();
  capture.partial(pending);
  await capture.close(true);
  const [backup] = await mine();
  const apply = jest.fn(() => true);
  const request = jest.fn((_name, _options, run) => run(null));

  Object.assign(navigator, { locks: { request } });
  await resolveMeetingBackup('alice', backup, true, apply);
  expect(request).toHaveBeenCalledWith(
    'appflowy-meeting:interrupted',
    { ifAvailable: true, mode: 'shared' },
    expect.any(Function)
  );
  request.mockImplementation((_name, _options, run) => run({}));
  await resolveMeetingBackup('bob', backup, true, apply);
  await resolveMeetingBackup('alice', { ...backup, workspaceId: 'other' }, true, apply);
  await resolveMeetingBackup('alice', { ...backup, blockId: 'other' }, true, apply);
  await resolveMeetingBackup('alice', { ...backup, viewId: 'other' }, false, apply);
  expect(apply).not.toHaveBeenCalled();
  await resolveMeetingBackup('alice', { ...backup, pending: undefined }, true, apply);
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ pending }));
  expect(await mine()).toEqual([]);
});
