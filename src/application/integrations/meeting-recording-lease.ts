import { v4 as uuid } from 'uuid';

import { ERROR_CODE } from '@/application/constants';
import { coordinateMeeting, type MeetingDecision } from '@/application/services/js-services/http/meeting-api';
import { isAPIErrorCode } from '@/utils/errors';

const renewAfterMs = 25_000;
const retryAfterMs = 5_000;
const safetyMarginMs = 5_000;

/** A pause keeps ownership. A failed renewal may retry only within the last confirmed grant. */
export class MeetingRecordingLease {
  readonly id = uuid();
  private deadline = 0;
  private monotonicDeadline = 0;
  private renewBeforeExpiryMs = 0;
  private expiry?: ReturnType<typeof setTimeout>;
  private renewal?: ReturnType<typeof setTimeout>;
  private released = false;

  constructor(private readonly workspaceId: string, private readonly onLost: () => void) {}

  async acquire() {
    const started = Date.now();
    const tick = performance.now();
    // Let the bounded request finish after cancellation so a late grant can be returned.
    const decision = await coordinateMeeting(this.workspaceId, this.id, { action: 'acquire' }).catch((error) => {
      // The server may have granted the lease even if the response was lost.
      this.releaseRemote();
      throw error;
    });

    if (this.released) {
      if (decision.status === 'granted') this.releaseRemote();
      throw new DOMException('Recording cancelled', 'AbortError');
    }

    if (decision.status === 'busy') return decision;
    if (!this.accept(decision, started, tick)) throw new Error('Missing recording grant');
    return decision;
  }

  private get remainingMs() {
    return Math.min(this.deadline - Date.now(), this.monotonicDeadline - performance.now());
  }

  get valid() {
    return !this.released && this.remainingMs > 0;
  }

  // Never renew indefinitely while a microphone permission prompt is unattended.
  startRenewing() {
    if (!this.valid) return;
    // Permission and network waits count against the grant's renewal interval.
    this.renewal = setTimeout(this.renew, Math.max(0, this.remainingMs - this.renewBeforeExpiryMs));
  }

  private accept(decision: MeetingDecision, started: number, tick: number) {
    if (decision.status !== 'granted' || !decision.ttl_seconds || !Number.isFinite(decision.ttl_seconds)) return false;
    const duration = Math.min(decision.ttl_seconds, 90) * 1000 - safetyMarginMs;

    this.deadline = started + duration;
    this.monotonicDeadline = tick + duration;
    if (!this.valid) return false;
    this.renewBeforeExpiryMs = duration - Math.min(renewAfterMs, duration / 2);
    clearTimeout(this.expiry);
    this.expiry = setTimeout(this.onLost, this.remainingMs);
    return true;
  }

  private renew = async () => {
    if (this.released) return;
    if (!this.valid) return this.onLost();
    const started = Date.now();
    const tick = performance.now();
    let decision: MeetingDecision;

    try {
      decision = await coordinateMeeting(this.workspaceId, this.id, { action: 'renew' });
    } catch (error) {
      if (this.released) return;
      const failure = error as { httpStatus?: number; response?: { status?: number } } | undefined;
      const status = failure?.httpStatus ?? failure?.response?.status;
      const denied =
        status === 401 ||
        status === 403 ||
        [ERROR_CODE.NOT_LOGGED_IN, ERROR_CODE.USER_UNAUTHORIZED, ERROR_CODE.NOT_HAS_PERMISSION].some((code) =>
          isAPIErrorCode(error, code)
        );

      if (!this.valid || denied) return this.onLost();
      this.renewal = setTimeout(this.renew, retryAfterMs);
      return;
    }

    if (this.released) return;
    if (!this.valid || !this.accept(decision, started, tick)) return this.onLost();
    this.startRenewing();
  };

  release() {
    if (this.released) return;
    this.released = true;
    clearTimeout(this.expiry);
    clearTimeout(this.renewal);
    if (this.deadline) this.releaseRemote();
  }

  private releaseRemote() {
    // Expiration is the fallback when a page closes or connectivity is lost.
    void coordinateMeeting(this.workspaceId, this.id, { action: 'release' }).catch(() => undefined);
  }
}
