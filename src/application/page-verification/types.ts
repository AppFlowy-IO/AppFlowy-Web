import { verificationTimestampMicros } from '@/application/database-yjs/fields/verification';

export type VerificationStatus = 'unverified' | 'verified' | 'expired';

export interface VerificationProperty {
  id: string;
  database_id: string;
}

export interface VerificationRecord {
  id: string;
  verified_by: { uid: number | string; name: string };
  verified_at: string;
  expires_at: string | null;
}

export interface PageVerification {
  target_id: string;
  database_id: string | null;
  property: VerificationProperty | null;
  verification: VerificationRecord | null;
  status: VerificationStatus;
  can_edit: boolean;
  eligible: boolean;
}

export type VerificationExpiration =
  | { kind: 'thirty_days' | 'ninety_days' | 'indefinitely' }
  | { kind: 'custom'; expires_at: string };

export interface VerificationPropertyState {
  views?: Record<string, VerificationViewSettings>;
  property: VerificationProperty | null;
  can_edit: boolean;
  eligible: boolean;
}

/** Status never depends on a document or cell modification timestamp. */
export function verificationStatus(record: VerificationRecord | null | undefined, now = Date.now()): VerificationStatus {
  if (!record) return 'unverified';
  const expires = record.expires_at ? verificationTimestampMicros(record.expires_at) : undefined;

  return expires !== undefined && expires <= BigInt(Math.trunc(now)) * 1000n ? 'expired' : 'verified';
}

/** Text projection shared by formulas and Filled/Empty calculations. */
export function verificationCellValue(record: VerificationRecord | null | undefined, now = Date.now()): string {
  const status = verificationStatus(record, now);

  return status === 'verified' ? 'Verified' : status === 'expired' ? 'Expired' : '';
}

type Translate = (key: string, options: Record<string, unknown>) => string;

export function verificationTooltip(
  record: VerificationRecord,
  t: Translate,
  formatDay: (date: Date) => string,
  now = Date.now()
): string {
  const date = (value: string) => formatDay(new Date(value));
  const name = record.verified_by.name || t('grid.person.unknownUser', { defaultValue: 'Unknown user' });
  // React shows a text as it is, so that an escaped O'Brien would read O&#39;Brien. Dates have slashes.
  const values = { name, start: date(record.verified_at), interpolation: { escapeValue: false } };

  if (!record.expires_at)
    return t('grid.verification.verifiedIndefinitelyTooltip', {
      ...values,
      defaultValue: 'Verified by {{name}} from {{start}} indefinitely',
    });
  return verificationStatus(record, now) === 'expired'
    ? t('grid.verification.expiredTooltip', {
        ...values,
        end: date(record.expires_at),
        defaultValue: 'Expired — Verified by {{name}} from {{start}} to {{end}}',
      })
    : t('grid.verification.verifiedUntilTooltip', {
        ...values,
        end: date(record.expires_at),
        defaultValue: 'Verified by {{name}} from {{start}} to {{end}}',
      });
}

export interface VerificationViewSettings {
  grouping?: VerificationGroupSettings | null;
  calculation?:
    | 'count'
    | 'count_empty'
    | 'count_non_empty'
    | 'count_unique'
    | 'percent_empty'
    | 'percent_not_empty'
    | null;

}

export interface VerificationGroupSettings {
  order?: VerificationStatus[];
  hidden?: VerificationStatus[];
  collapsed?: VerificationStatus[];
  hide_empty?: boolean;
}
