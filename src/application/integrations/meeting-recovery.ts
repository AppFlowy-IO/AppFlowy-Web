import { Dexie, type Table } from 'dexie';

import { getCloudBaseURL } from '@/utils/cloud-base-url';

import type { MeetingTurn } from './meeting-transcription';

export interface MeetingTarget {
  workspaceId: string;
  viewId: string;
  blockId: string;
  rowId?: string;
  databaseId?: string;
  databaseViewId?: string;
}

interface UnfinishedTurn {
  text: string;
  turn?: MeetingTurn;
  after?: string;
  transcriptId: string;
}

export interface MeetingBackup extends MeetingTarget {
  id: string;
  owner: string;
  createdAt: number;
  updatedAt: number;
  sampleRate: number;
  bytes: number;
  pending?: UnfinishedTurn;
  discarded?: boolean;
  recovered?: boolean;
}

interface AudioChunk {
  session: string;
  sequence: number;
  pcm: Blob;
}

// Keep raw audio out of the shared Yjs document, the sync outbox and the
// generic collab cache. The owner also distinguishes servers on one origin.
class RecoveryDatabase extends Dexie {
  sessions!: Table<MeetingBackup, string>;
  chunks!: Table<AudioChunk, [string, number]>;

  constructor() {
    super('appflowy-meeting-recovery');
    this.version(1).stores({
      sessions: 'id,owner,[owner+workspaceId]',
      chunks: '[session+sequence],session',
    });
  }
}

let database: RecoveryDatabase | undefined;

function storage() {
  return (database ??= new RecoveryDatabase());
}

function ownerKey(userId: string) {
  return JSON.stringify([getCloudBaseURL(), userId]);
}

const lockName = (session: string) => `appflowy-meeting:${session}`;
const live = new Set<string>();
const staleAfterMs = 90_000;

export async function listMeetingBackups(userId: string, workspaceId: string) {
  const records = await storage()
    .sessions.where('[owner+workspaceId]')
    .equals([ownerKey(userId), workspaceId])
    .toArray();
  const locks = await navigator.locks?.query?.().catch(() => undefined);
  const held = new Set(locks?.held?.filter((lock) => lock.mode !== 'shared').map((lock) => lock.name));

  return records
    .filter((record) => {
      if (live.has(record.id) || held.has(lockName(record.id))) return false;
      // Older browsers without Web Locks rely on the recorder's heartbeat.
      return !record.updatedAt || !!locks || Date.now() - record.updatedAt > staleAfterMs;
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

// A tab can still have an old prompt after another tab has acted on it.
// Commit the decision before touching Yjs. IndexedDB serializes read/write
// transactions on these tables even in browsers without Web Locks.
export async function resolveMeetingBackup(
  userId: string,
  expected: MeetingBackup,
  recover: boolean,
  apply: (saved: MeetingBackup) => boolean
) {
  const db = storage();
  const resolve = async (locked: boolean) => {
    const saved = await db.transaction('rw', db.sessions, db.chunks, async () => {
      const record = await db.sessions.get(expected.id);

      if (
        !record ||
        record.owner !== ownerKey(userId) ||
        record.owner !== expected.owner ||
        record.workspaceId !== expected.workspaceId ||
        record.viewId !== expected.viewId ||
        record.blockId !== expected.blockId ||
        record.discarded ||
        record.recovered !== expected.recovered ||
        (recover && record.recovered) ||
        live.has(record.id) ||
        (!locked && record.updatedAt && Date.now() - record.updatedAt <= staleAfterMs)
      )
        return;

      if (recover) {
        await db.sessions.update(record.id, { recovered: true, pending: undefined });
      } else {
        await db.chunks.where('session').equals(record.id).delete();
        // Keep a marker until an editable note clears the stale recording flag.
        await db.sessions.update(record.id, { discarded: true, pending: undefined, bytes: 0, updatedAt: 0 });
      }

      return record;
    });

    if (!saved) return;
    let applied = false;

    try {
      applied = apply(saved);
      if (recover && !applied) throw new Error('The meeting has changed');
    } finally {
      // A detached or invalid document can reject the write or throw. Restore
      // the pending turn unless sign-out or a later discard has won.
      if (recover && !applied) {
        await db.transaction('rw', db.sessions, async () => {
          const current = await db.sessions.get(saved.id);

          if (current?.recovered && !current.discarded) await db.sessions.put(saved);
        });
      }
    }

    if (recover ? !saved.bytes : applied || saved.recovered) await deleteMeetingBackup(saved);
  };

  if (!navigator.locks?.request) return resolve(false);
  // Capture takes the exclusive lock. Let concurrent recovery attempts reach
  // the serialized IndexedDB transaction, so a losing tab can refresh the WAV
  // after the winner commits instead of mistaking recovery for live capture.
  await navigator.locks.request(lockName(expected.id), { ifAvailable: true, mode: 'shared' }, async (lock) => {
    if (lock) await resolve(true);
  });
}

export async function deleteMeetingBackup(record: MeetingBackup) {
  const db = storage();

  await db.transaction('rw', db.sessions, db.chunks, async () => {
    const saved = await db.sessions.get(record.id);

    if (!saved || saved.owner !== record.owner || saved.workspaceId !== record.workspaceId) return;
    await db.chunks.where('session').equals(record.id).delete();
    await db.sessions.delete(record.id);
  });
}

export async function clearMeetingBackups(userId: string, options?: { keepSessionMarkers: boolean }) {
  const db = storage();

  await db.transaction('rw', db.sessions, db.chunks, async () => {
    const records = await db.sessions.where('owner').equals(ownerKey(userId)).toArray();
    const ids = records.map(({ id }) => id);

    await db.chunks.where('session').anyOf(ids).delete();
    await db.sessions.bulkDelete(ids);
    if (options?.keepSessionMarkers) {
      // Sign-out destroys the audio and unfinished text. Retain only the
      // identity needed to clear this exact interrupted session on next open.
      // The existing Web Lock / heartbeat check still excludes live captures.
      const markers = records.filter((record) => !record.recovered).map(
        ({ id, owner, workspaceId, viewId, blockId, updatedAt }) => ({
          id, owner, workspaceId, viewId, blockId, updatedAt,
          discarded: true, createdAt: 0, bytes: 0, sampleRate: 0,
        })
      );

      await db.sessions.bulkPut(markers);
    }
  });
}

export class MeetingCheckpoint {
  private readonly record: MeetingBackup;
  private frames: ArrayBuffer[] = [];
  private sequence = 0;
  private pendingWrites = 0;
  private writing = Promise.resolve();
  private heartbeat?: ReturnType<typeof setInterval>;
  private unlock?: () => void;
  private closing = false;
  private failed = false;

  constructor(userId: string, target: MeetingTarget, id: string, private readonly onFailure: () => void) {
    this.record = {
      ...target,
      id,
      owner: ownerKey(userId),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      sampleRate: 0,
      bytes: 0,
    };
  }

  async begin() {
    const { id } = this.record;

    live.add(id);
    try {
      if (navigator.locks?.request) {
        const done = new Promise<void>((resolve) => {
          this.unlock = resolve;
        });

        await new Promise<void>((ready, reject) => {
          void navigator.locks
            .request(lockName(id), () => {
              ready();
              return done;
            })
            .catch(reject);
        });
      }

      await storage().sessions.add(this.record);
      this.heartbeat = setInterval(() => this.flush(), 20_000);
    } catch (error) {
      this.release();
      throw error;
    }
  }

  audio(frame: ArrayBuffer, sampleRate: number) {
    if (this.failed || this.closing) return;
    this.record.sampleRate = sampleRate;
    this.frames.push(frame);
    // Commit the first 100 ms immediately, then batch at most one second.
    if (!this.record.bytes || this.frames.length === 10) void this.flush();
  }

  partial(pending?: UnfinishedTurn) {
    if (this.closing || this.failed) return;
    const hadPartial = Boolean(this.record.pending);

    this.record.pending = pending;
    if (hadPartial !== Boolean(pending)) void this.flush();
  }

  flush() {
    if (this.failed || this.closing) return this.writing;
    if (this.pendingWrites >= 12) {
      this.fail();
      return this.writing;
    }

    const db = storage();
    const pcm = this.frames.length ? new Blob(this.frames) : undefined;
    const sequence = this.sequence++;

    this.frames = [];
    this.record.bytes += pcm?.size ?? 0;
    this.record.updatedAt = Date.now();
    const snapshot = { ...this.record };

    this.pendingWrites++;
    this.writing = this.writing
      .then(async () => {
        if (this.failed) return;
        await db.transaction('rw', db.sessions, db.chunks, async () => {
          // A write queued before sign-out must never restore discarded data.
          const current = await db.sessions.get(snapshot.id);

          if (!current || current.discarded || current.recovered) return;
          await db.sessions.put(snapshot);
          if (pcm) await db.chunks.add({ session: snapshot.id, sequence, pcm });
        });
      })
      .catch(() => this.fail())
      .finally(() => {
        this.pendingWrites--;
      });
    return this.writing;
  }

  private fail() {
    this.frames = [];
    this.failed = true;
    this.onFailure();
  }

  private release() {
    clearInterval(this.heartbeat);
    this.unlock?.();
    live.delete(this.record.id);
  }

  async close(keep: boolean) {
    if (this.closing) return;
    const drained = this.flush();

    this.closing = true;
    try {
      await drained;
      if (keep) await storage().sessions.update(this.record.id, { updatedAt: 0 });
      else await deleteMeetingBackup(this.record);
    } finally {
      this.release();
    }
  }
}

// The worklet emits mono little-endian PCM16. Blob parts keep long recordings
// off the JS heap while constructing a standard playable WAV download.
export async function meetingBackupWav(record: MeetingBackup) {
  const db = storage();
  const parts = await db.transaction('r', db.sessions, db.chunks, async () => {
    const saved = await db.sessions.get(record.id);

    if (!saved || saved.owner !== record.owner || saved.workspaceId !== record.workspaceId || saved.discarded)
      throw new Error('Meeting backup unavailable');
    return db.chunks.where('[session+sequence]').between([record.id, 0], [record.id, Infinity]).toArray();
  });
  const size = parts.reduce((bytes, chunk) => bytes + chunk.pcm.size, 0);

  if (!size || size !== record.bytes || !record.sampleRate || size > 0xffffffff - 36)
    throw new Error('Incomplete meeting audio');
  const header = new DataView(new ArrayBuffer(44));

  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, size + 36, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, record.sampleRate, true);
  header.setUint32(28, record.sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, size, true);
  return new Blob([header, ...parts.map(({ pcm }) => pcm)], { type: 'audio/wav' });
}
