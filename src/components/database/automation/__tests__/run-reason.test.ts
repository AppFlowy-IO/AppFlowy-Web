import { createInstance } from 'i18next';

import english from '@/@types/translations/en.json';

import { reasonText } from '../run-reason';

// Every code that Cloud Premium stores as the `reason` of a run or as the `disabled_reason` of an automation, and so
// also every `failure_code` of a notice. They come from libs/automation-engine/src/labels.rs (the labels that end a
// run, not those of `last_error_code`), MAX_ATTEMPTS_EXHAUSTED, CancelReason, AutomationDisabledReason and
// services/appflowy-backup/src/transient_state.rs. Left out are automation_deleted and workspace_unavailable: the
// history of a deleted automation or workspace cannot be opened.
const codes = `
  event_expired conditions_not_met rate_limited no_recipients row_unavailable database_unavailable view_unavailable
  definition_invalid notification_rejected attempts_abandoned max_attempts_exhausted
  formula_evaluation_failed formula_input_unavailable invalid_notification_message source_permission_denied
  workflow_source_changed target_permission_denied target_database_unavailable target_field_changed target_changed
  target_row_limit target_restored target_value_invalid property_reference_denied row_edit_too_large
  target_rows_left_out row_creation_failed document_too_large
  invalid_outbound_message invalid_slack_message invalid_webhook_properties invalid_email_subject
  invalid_email_sender_name invalid_email_recipient invalid_email_recipient_count mail_recipient_unavailable
  mail_recipient_cannot_read outbound_disabled webhook_blocked_by_workspace webhook_unavailable webhook_gone
  slack_grant_unavailable gmail_grant_unavailable outbound_target_invalid outbound_rejected slack_rejected
  smtp_refused smtp_unavailable outbound_rate_limited delivery_uncertain
  automation_changed automation_disabled restored
  user owner_access_lost owner_not_member owner_is_guest repeated_failures database_deleted
`
  .trim()
  .split(/\s+/);
const app = createInstance();

beforeAll(() => app.init({ lng: 'en', resources: { en: { translation: english } } }));

test.each(codes)('%s has a text of its own that ends with one full stop', (code) => {
  const text = reasonText(code, app.t);

  expect(text).not.toBe(english.databaseAutomation.runStopped);
  expect(text).toMatch(/^[A-Z][^_]*[^_.]\.$/);
});

test('a code that is unknown here is never shown', () => {
  expect(reasonText('reason_of_a_newer_server', app.t)).toBe(english.databaseAutomation.runStopped);
});

test('the banner of a paused automation adds no full stop to that of the reason', () => {
  expect(app.t('databaseAutomation.pausedReason', { reason: 'It stopped.' })).not.toContain('..');
});
