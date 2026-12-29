import type { TFunction } from 'i18next';

/** Codes that say the same as another code and use its text. */
const sameReason: Record<string, string> = {
  max_attempts_exhausted: 'attempts_abandoned',
  property_reference_denied: 'formula_input_unavailable',
  invalid_outbound_message: 'invalid_notification_message',
  invalid_slack_message: 'invalid_notification_message',
  target_changed: 'target_field_changed',
  document_too_large: 'row_edit_too_large',
  invalid_email_sender_name: 'invalid_email_subject',
  invalid_email_recipient_count: 'invalid_email_recipient',
  webhook_gone: 'webhook_unavailable',
  slack_rejected: 'outbound_rejected',
  smtp_refused: 'outbound_rejected',
};

/** Why a run ended early or its automation was turned off. A code of a newer server is never shown. */
export function reasonText(code: string, t: TFunction): string {
  return t(`databaseAutomation.reasons.${sameReason[code] ?? code}`, {
    defaultValue: t('databaseAutomation.runStopped'),
  });
}
