import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';

import { visibleResponse } from '@/application/database-yjs/form-conditions';
import {
  requestPublicFormUploadUrl,
  submitPublicForm,
  type PublicFormAPIError,
  uploadFormFileToPresignedUrl,
} from '@/application/services/js-services/http/form-api';
import { beginPublicFormAuthentication } from '@/application/session/public_form_auth';
import {
  FormAnswerValue,
  FormFileAttachment,
  FormSubmissionPayload,
  FormSubmitResponse,
  PUBLIC_FORM_MAX_ANSWER_STRING_AND_KEY_BYTES,
  PUBLIC_FORM_MAX_BYTES_PER_FILE,
  PUBLIC_FORM_MAX_EMAIL_ANSWER_BYTES,
  PUBLIC_FORM_MAX_FILES_PER_QUESTION,
  PUBLIC_FORM_MAX_FILES_PER_SUBMISSION,
  PUBLIC_FORM_MAX_PHONE_ANSWER_BYTES,
  PUBLIC_FORM_MAX_TEXT_ANSWER_BYTES,
  PUBLIC_FORM_MAX_URL_ANSWER_BYTES,
  PUBLIC_FORM_SUBMIT_MAX_BODY_BYTES,
  PublicFormSchema,
  PublicQuestion,
  resolveFormDisplayTitle,
} from '@/application/types/form';
import { ReactComponent as AppFlowyLogo } from '@/assets/icons/appflowy.svg';
import { Button } from '@/components/ui/button';

import { FormQuestion } from './FormQuestion';
import { FormRespondentStatus } from './FormRespondentStatus';

export { preloadFormQuestionInputs } from './FormQuestion';

function BranchAnnouncements({ visible }: { visible: PublicQuestion[] }) {
  const previous = useRef(visible);
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    const before = new Set(previous.current.map((question) => question.id));

    previous.current = visible;
    setAnnouncement(visible.filter((q) => q.show_when && !before.has(q.id)).map((q) => q.label).join(', '));
  }, [visible]);

  return (
    <span className='sr-only' role='status' aria-live='polite' aria-atomic='true'>
      {announcement}
    </span>
  );
}

/**
 * Renders the actual form (title + question stack + submit button) plus
 * the post-submit confirmation. Owns the answer-map state and the submit
 * round-trip; the per-question input components are dumb and bubble up
 * `(questionId, value)` pairs.
 *
 * Idempotency: a key is bound to the exact uploaded payload sent to the
 * cloud. An ambiguous network retry of that payload reuses the key, while
 * an edited response receives a fresh key so a replay cannot silently drop
 * the new answers.
 */
export function FormBody({
  token,
  schema,
  previewMode = false,
  renderQuestionTitle,
  onPreviewSubmit,
  refreshSchema,
}: {
  token: string;
  schema: PublicFormSchema;
  /**
   * When true, the submit handler runs client-side validation and then
   * lands on the confirmation screen WITHOUT hitting the cloud submit
   * endpoint. Used by the form-builder Preview dialog where the
   * caller passes a synthetic schema and a sentinel `token='preview'`
   * — the cloud has no such token and would 404 (user-reported in
   * Image #67). Mirrors the desktop preview's `_onSubmit` no-op that
   * just shows a "Submission valid — looks good!" toast.
   */
  previewMode?: boolean;
  renderQuestionTitle?: (question: PublicQuestion) => React.ReactNode;
  onPreviewSubmit?: () => void;
  refreshSchema?: () => Promise<PublicFormSchema | undefined>;
}) {
  const [draft, setAnswers] = useState<Record<string, FormAnswerValue>>({});
  const { visible, answers } = useMemo(
    () => visibleResponse(schema.questions, draft, defaultAnswer),
    [schema.questions, draft]
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const questionsRef = useRef<HTMLFieldSetElement>(null);
  const pendingInvalidQuestionRef = useRef<string>();
  const fieldErrorCount = visible.filter((question) => fieldErrors[question.id]).length;
  const [submitState, setSubmitState] = useState<
    | { kind: 'idle' }
    | { kind: 'submitting' }
    | { kind: 'submitted' }
    | { kind: 'error'; message: string; loginUrl?: string }
  >({ kind: 'idle' });
  const [retryBlocked, setRetryBlocked] = useState(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Native controls inside the fieldset are disabled while a submission is
  // in flight, but popover content (for example the date picker calendar) is
  // rendered in a portal outside that fieldset. Keep a synchronous guard as
  // the source of truth so those controls cannot mutate the captured answer
  // set before uploads finish. A ref also closes the same-tick window before
  // React commits the disabled state and prevents duplicate submissions.
  const submittingRef = useRef(false);

  useEffect(
    () => () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    },
    []
  );

  // The server deduplicates solely by `(token, idempotency_key)`. Keep the
  // key in a ref together with the exact uploaded payload it represents:
  // retries after an ambiguous response reuse it, but edits cannot replay a
  // success for different answers. This state does not affect rendering.
  const idempotencyAttemptRef = useRef<{ key: string; payloadFingerprint: string } | null>(null);

  const handleChange = useCallback((questionId: string, value: FormAnswerValue) => {
    if (submittingRef.current) return;

    setAnswers((prev) => visibleResponse(schema.questions, { ...prev, [questionId]: value }, defaultAnswer).answers);
    // Clear any inline error as the user starts editing the field —
    // standard form pattern; avoids the "red ink lingers while typing"
    // anti-pattern.
    setFieldErrors((prev) => {
      if (!(questionId in prev)) return prev;
      const next = { ...prev };

      delete next[questionId];
      return next;
    });
  }, [schema.questions]);

  // A hidden branch discards its answers. Its validation errors belong to
  // those discarded answers and must not return if the branch reopens.
  useEffect(() => {
    if (fieldErrorCount === Object.keys(fieldErrors).length) return;
    setFieldErrors((errors) => Object.fromEntries(Object.entries(errors).filter(([id]) => id in answers)));
  }, [answers, fieldErrorCount, fieldErrors]);

  const reportFieldErrors = useCallback(
    (errors: Record<string, string>) => {
      // Focus once per rejected submission, in authored question order. Editing
      // an answer clears its error without jumping to another question.
      pendingInvalidQuestionRef.current = schema.questions.find((question) => errors[question.id])?.id;
      setFieldErrors(errors);
    },
    [schema.questions]
  );

  useEffect(() => {
    const questionId = pendingInvalidQuestionRef.current;

    pendingInvalidQuestionRef.current = undefined;
    if (!questionId) return;

    const question = Array.from(questionsRef.current?.querySelectorAll<HTMLElement>('[data-question-id]') ?? []).find(
      (element) => element.dataset.questionId === questionId
    );

    if (!question) return;

    // Long forms scroll inside the app shell, so window.scrollTo cannot reveal
    // an error above the submit button. Reveal the question in its own scroller.
    const input = question.querySelector<HTMLElement>(
      'input:not(:disabled), textarea:not(:disabled), button:not(:disabled), [contenteditable="true"], [role="checkbox"]'
    );

    (input ?? question).focus({ preventScroll: true });
    question.scrollIntoView?.({ block: 'center' });
  }, [fieldErrors]);

  const handleSubmit = useCallback(async () => {
    if (submittingRef.current || retryBlocked) return;

    // Client-side required check — runs before the network round-trip so
    // the user sees "Required" instantly. The server re-validates and is
    // the authority; we treat its `field_errors` as the source of truth
    // when it disagrees.
    const localErrors = collectLocalErrors(visible, answers);

    if (Object.keys(localErrors).length > 0) {
      reportFieldErrors(localErrors);
      return;
    }

    // Check the aggregate JSON ceiling before minting any upload
    // capabilities. The API repeats this check on the final, uploaded shape,
    // but waiting until then would leave needless pending objects behind.
    if (new Blob([JSON.stringify({ answers })]).size > PUBLIC_FORM_SUBMIT_MAX_BODY_BYTES) {
      setSubmitState({
        kind: 'error',
        message: 'This response is too large. Shorten one or more answers and try again.',
      });
      return;
    }

    if (formAnswerStringAndKeyBytes(answers) > PUBLIC_FORM_MAX_ANSWER_STRING_AND_KEY_BYTES) {
      setSubmitState({
        kind: 'error',
        message: 'This response contains too much text. Shorten one or more answers and try again.',
      });
      return;
    }

    // Preview short-circuit: validation passed, jump straight to the
    // confirmation screen. The token in preview mode is the sentinel
    // string `'preview'` which has no cloud row and would 404 on the
    // submit endpoint — see the prop docstring for the bug report
    // this guards against.
    if (previewMode) {
      if (onPreviewSubmit) {
        onPreviewSubmit();
        return;
      }

      submittingRef.current = true;
      setSubmitState({ kind: 'submitted' });
      return;
    }

    submittingRef.current = true;
    setSubmitState({ kind: 'submitting' });

    // A respondent may be working from an older schema. Keep compatible
    // answers but require review before a second submission.
    const reviewNewSchema = async () => {
      const latest = await refreshSchema?.().catch(() => undefined);

      if (!latest) return false;
      // Use the state after the upload queue settled, including successful
      // siblings of a rejected attachment. Reusing the initial draft uploads twice.
      setAnswers((current) => visibleResponse(latest.questions, current, defaultAnswer).answers);
      setFieldErrors({});
      submittingRef.current = false;
      setSubmitState({ kind: 'error', message: 'The form changed. Review the updated questions before submitting again.' });
      return true;
    };

    try {
      const uploadResult = await uploadPendingFileAnswers(token, answers);
      const uploadedAnswers = uploadResult.answers;

      // Cache every successful upload before handling a sibling failure. A
      // retry then skips files whose object-storage PUT already completed,
      // instead of minting duplicate file IDs and uploading the same bytes
      // again. The bounded runner waits for every in-flight upload to settle,
      // so a quick retry cannot race an upload left behind by this attempt.
      setAnswers(uploadedAnswers);

      if (!uploadResult.ok) {
        throw uploadResult.error;
      }

      const payload: FormSubmissionPayload = { answers: uploadedAnswers };
      const payloadFingerprint = JSON.stringify(payload);
      const previousAttempt = idempotencyAttemptRef.current;
      const idempotencyKey = previousAttempt?.payloadFingerprint === payloadFingerprint ? previousAttempt.key : uuid();

      idempotencyAttemptRef.current = { key: idempotencyKey, payloadFingerprint };
      const res: FormSubmitResponse = await submitPublicForm(token, payload, idempotencyKey);

      if (res.kind === 'invalid') {
        if (await reviewNewSchema()) return;
        submittingRef.current = false;
        reportFieldErrors(res.field_errors);
        setSubmitState({ kind: 'idle' });
        return;
      }

      if (res.status === 'failed') {
        // This idempotency key now points at a terminal failed reservation;
        // retrying it can only replay the same status. Require a fresh page
        // attempt instead of presenting a false confirmation or spinning.
        submittingRef.current = false;
        setRetryBlocked(true);
        setSubmitState({
          kind: 'error',
          message: 'This response could not be processed. Reload the form to start a new response.',
        });
        return;
      }

      setSubmitState({ kind: 'submitted' });
    } catch (err) {
      const publicError = err as Partial<PublicFormAPIError>;

      if (publicError.publicCode === 'invalid_answers' && await reviewNewSchema()) return;
      const retryAfterSecs = publicError.retryAfterSecs;
      const hasRetryDelay = typeof retryAfterSecs === 'number' && Number.isFinite(retryAfterSecs) && retryAfterSecs > 0;
      const showRetryCountdown = hasRetryDelay && publicError.publicCode !== 'user_rate_limited';
      const message = `${publicError.message ?? 'Submission failed'}${
        showRetryCountdown ? ` Try again in ${Math.ceil(retryAfterSecs)} seconds.` : ''
      }`;

      if (hasRetryDelay) {
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        setRetryBlocked(true);
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          setRetryBlocked(false);
        }, Math.min(retryAfterSecs, 86_400) * 1000);
      }

      submittingRef.current = false;
      setSubmitState({ kind: 'error', message, loginUrl: publicError.loginUrl });
    }
  }, [answers, onPreviewSubmit, previewMode, reportFieldErrors, retryBlocked, visible, token, refreshSchema]);

  const handleSubmitAnother = useCallback(() => {
    submittingRef.current = false;
    setAnswers({});
    setFieldErrors({});
    setSubmitState({ kind: 'idle' });
    setRetryBlocked(false);
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    idempotencyAttemptRef.current = null;
  }, []);

  if (submitState.kind === 'submitted') {
    return (
      <ConfirmationScreen
        title={schema.confirmation_title}
        body={schema.confirmation_body}
        allowAnother={schema.allow_another_response}
        onSubmitAnother={handleSubmitAnother}
        redirectUrl={schema.redirect_url}
      />
    );
  }

  return (
    <div
      data-testid='public-form-body'
      className={
        previewMode
          ? 'mx-auto flex w-full max-w-[632px] flex-col gap-3 px-4 py-6'
          : 'mx-auto flex max-w-2xl flex-col gap-6 px-6 py-10'
      }
    >
      <header className='flex flex-col gap-2'>
        {schema.icon && (
          <div className='text-3xl' aria-hidden>
            {schema.icon}
          </div>
        )}
        <h1
          className={previewMode ? 'whitespace-pre-wrap break-words text-2xl font-bold leading-9' : 'text-3xl font-bold'}
        >
          {resolveFormDisplayTitle(schema.title)}
        </h1>
        {schema.description && <p className='whitespace-pre-wrap break-words text-text-caption'>{schema.description}</p>}
      </header>

      {!previewMode ? <FormRespondentStatus anonymous={schema.anonymous} /> : null}

      <fieldset
        ref={questionsRef}
        data-testid='public-form-questions'
        disabled={submitState.kind === 'submitting'}
        aria-busy={submitState.kind === 'submitting'}
        className='m-0 min-w-0 border-0 p-0'
      >
        <div className={previewMode ? 'flex flex-col gap-3' : 'flex flex-col gap-6'}>
          {schema.questions.some((question) => question.show_when) && (
            <BranchAnnouncements visible={visible} />
          )}
          {visible.map((q) => (
            <FormQuestion
              renderTitle={renderQuestionTitle}
              key={q.id}
              question={q}
              value={answers[q.id]}
              error={fieldErrors[q.id]}
              onChange={handleChange}
            />
          ))}
        </div>
      </fieldset>

      <div className='flex flex-col items-start gap-2'>
        {fieldErrorCount > 0 && (
          <p role='alert' className='text-sm text-fill-default'>
            Please review {fieldErrorCount} {fieldErrorCount === 1 ? 'answer' : 'answers'} before submitting.
          </p>
        )}
        {submitState.kind === 'error' && <p className='text-sm text-fill-default'>{submitState.message}</p>}
        {submitState.kind === 'error' && submitState.loginUrl ? (
          <Button data-testid='public-form-login' onClick={() => beginPublicFormAuthentication(token, 'login')}>
            Log in
          </Button>
        ) : (
          <Button
            data-testid='public-form-submit'
            onClick={handleSubmit}
            disabled={
              submitState.kind === 'submitting' || retryBlocked || (previewMode && schema.questions.length === 0)
            }
          >
            {submitState.kind === 'submitting' ? 'Submitting…' : schema.submit_label}
          </Button>
        )}
      </div>

      <p className={previewMode ? 'text-sm leading-5 text-text-tertiary' : 'pt-6 text-xs text-text-caption'}>
        Never submit sensitive personal information, like passwords, through AppFlowy Forms.
        {previewMode && (
          <>
            {' '}
            <a href='https://appflowy.com/report-abuse' target='_blank' rel='noopener noreferrer' className='underline'>
              Report abuse
            </a>
          </>
        )}
      </p>

      {!previewMode && !schema.hide_branding ? (
        <footer data-testid='public-form-branding' className='flex justify-center pt-2'>
          <a
            href='https://appflowy.com'
            target='_blank'
            rel='noopener noreferrer'
            aria-label='AppFlowy'
            className='text-text-caption opacity-50 transition-opacity hover:opacity-75'
          >
            <AppFlowyLogo className='w-[88px]' aria-hidden />
          </a>
        </footer>
      ) : null}
    </div>
  );
}

async function uploadPendingFileAnswers(
  token: string,
  answers: Record<string, FormAnswerValue>
): Promise<UploadPendingFileAnswersResult> {
  const out: Record<string, FormAnswerValue> = {};
  const tasks: Array<() => Promise<void>> = [];

  for (const [questionId, answer] of Object.entries(answers)) {
    if (answer.kind !== 'files') {
      out[questionId] = answer;
      continue;
    }

    const uploadedFiles = [...answer.files];

    out[questionId] = { kind: 'files', files: uploadedFiles };

    answer.files.forEach((attachment, index) => {
      if (attachment.file_id) {
        uploadedFiles[index] = submittedFileAttachment(attachment);
        return;
      }

      tasks.push(async () => {
        uploadedFiles[index] = await uploadPendingFile(token, attachment);
      });
    });
  }

  const results = await settleWithConcurrency(tasks, MAX_CONCURRENT_FILE_UPLOADS);
  const firstFailure = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');

  if (firstFailure) {
    return { ok: false, answers: out, error: firstFailure.reason };
  }

  return { ok: true, answers: out };
}

const MAX_CONCURRENT_FILE_UPLOADS = 4;

type UploadPendingFileAnswersResult =
  | { ok: true; answers: Record<string, FormAnswerValue> }
  | { ok: false; answers: Record<string, FormAnswerValue>; error: unknown };

/**
 * Runs independent upload jobs with one shared cap across all questions.
 * Result slots match task order, so callers can surface the first question's
 * failure deterministically even though network work happens concurrently.
 */
async function settleWithConcurrency(
  tasks: Array<() => Promise<void>>,
  concurrency: number
): Promise<PromiseSettledResult<void>[]> {
  const results: PromiseSettledResult<void>[] = new Array(tasks.length);
  let nextTaskIndex = 0;

  const worker = async () => {
    while (nextTaskIndex < tasks.length) {
      const taskIndex = nextTaskIndex;

      nextTaskIndex += 1;

      try {
        await tasks[taskIndex]();
        results[taskIndex] = { status: 'fulfilled', value: undefined };
      } catch (reason) {
        results[taskIndex] = { status: 'rejected', reason };
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), tasks.length);

  await Promise.all(Array.from({ length: workerCount }, worker));

  return results;
}

async function uploadPendingFile(token: string, attachment: FormFileAttachment): Promise<FormFileAttachment> {
  if (attachment.file_id) {
    return submittedFileAttachment(attachment);
  }

  if (!attachment.file) {
    throw new Error(`Attachment "${attachment.name}" is missing local file data`);
  }

  const mint = await requestPublicFormUploadUrl(token, {
    file_name: attachment.name,
    content_length: attachment.file.size,
    content_type: attachment.file.type || undefined,
  });

  await uploadFormFileToPresignedUrl(
    mint.upload_url,
    attachment.file,
    mint.upload_content_type,
    mint.upload_if_none_match
  );

  return {
    file_id: mint.file_id,
    name: attachment.name,
    size: attachment.file.size,
  };
}

function submittedFileAttachment(attachment: FormFileAttachment): FormFileAttachment {
  if (!attachment.file_id) {
    throw new Error(`Attachment "${attachment.name}" was not uploaded`);
  }

  return {
    file_id: attachment.file_id,
    name: attachment.name,
    size: attachment.size,
  };
}

function defaultAnswer(q: PublicQuestion): FormAnswerValue {
  switch (q.kind) {
    case 'number':
      return { kind: 'number', value: null };
    case 'checkbox':
      return { kind: 'checkbox', value: false };
    case 'single_select':
      return { kind: 'single_select', option_id: null };
    case 'multi_select':
      return { kind: 'multi_select', option_ids: [] };
    case 'date':
      return { kind: 'date', iso: null };
    case 'files':
      return { kind: 'files', files: [] };
    case 'person':
    case 'relation':
      // Still-unsupported respondent kinds — render disabled inputs; the
      // seeded value is a typed text-empty so the answer map always has a
      // value for every question id (simpler than `undefined`).
      return { kind: 'text', value: '' };
    case 'text':
    case 'url':
    case 'email':
    case 'phone':
    default:
      return { kind: 'text', value: '' };
  }
}

function collectLocalErrors(
  questions: PublicQuestion[],
  answers: Record<string, FormAnswerValue>
): Record<string, string> {
  const out: Record<string, string> = {};
  let totalFiles = 0;

  for (const q of questions) {
    const v = answers[q.id];

    if (q.required && isEmpty(v)) {
      out[q.id] = 'Required';
    }

    if (v?.kind === 'text') {
      const maxBytes = maxTextAnswerBytes(q.kind);

      if (maxBytes !== undefined && new Blob([v.value]).size > maxBytes) {
        out[q.id] = `Keep this answer under ${formatAnswerLimit(maxBytes)}.`;
      } else {
        const formatError = textAnswerFormatError(q.kind, v.value);

        if (formatError) out[q.id] = formatError;
      }
    }

    if (q.kind !== 'files' || v?.kind !== 'files') continue;

    const maxFiles = Math.min(q.max_files ?? PUBLIC_FORM_MAX_FILES_PER_QUESTION, PUBLIC_FORM_MAX_FILES_PER_QUESTION);
    const maxBytes = Math.min(q.max_bytes_per_file ?? PUBLIC_FORM_MAX_BYTES_PER_FILE, PUBLIC_FORM_MAX_BYTES_PER_FILE);

    totalFiles += v.files.length;
    if (v.files.length > maxFiles) {
      out[q.id] = `Attach no more than ${maxFiles} files.`;
    } else if (v.files.some((file) => file.size <= 0 || file.size > maxBytes)) {
      out[q.id] = 'Remove empty or oversized files before submitting.';
    }
  }

  if (totalFiles > PUBLIC_FORM_MAX_FILES_PER_SUBMISSION) {
    for (const q of questions) {
      if (q.kind === 'files' && answers[q.id]?.kind === 'files') {
        out[q.id] = `Attach no more than ${PUBLIC_FORM_MAX_FILES_PER_SUBMISSION} files per response.`;
      }
    }
  }

  return out;
}

const EMAIL_USER_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const EMAIL_DOMAIN_LABEL_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const PHONE_PATTERN = /^[0-9 +\-().#*xX]+$/;

function textAnswerFormatError(kind: PublicQuestion['kind'], value: string): string | undefined {
  // The cloud treats whitespace-only typed answers as empty. Required-field
  // validation above remains responsible for deciding whether empty is valid.
  if (value.trim().length === 0) return undefined;

  switch (kind) {
    case 'url':
      return validHttpUrl(value) ? undefined : 'Enter a valid URL that starts with http:// or https://.';
    case 'email':
      return validEmail(value) ? undefined : 'Enter a valid email address.';
    case 'phone':
      return validPhone(value) ? undefined : 'Enter a valid phone number.';
    default:
      return undefined;
  }
}

function validHttpUrl(value: string): boolean {
  if (value.trim() !== value || containsControlCharacter(value)) return false;

  try {
    const parsed = new URL(value);

    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.length > 0 &&
      parsed.username.length === 0 &&
      parsed.password.length === 0
    );
  } catch {
    return false;
  }
}

/** Mirrors validator 0.19's HTML5-style email rules used by the cloud. */
function validEmail(value: string): boolean {
  if (value.trim() !== value || containsControlCharacter(value)) return false;

  const separator = value.lastIndexOf('@');

  if (separator < 1) return false;

  const user = value.slice(0, separator);
  const domain = value.slice(separator + 1);

  if (unicodeLength(user) > 64 || unicodeLength(domain) > 255 || !EMAIL_USER_PATTERN.test(user)) return false;

  return validEmailDomain(domain);
}

function validEmailDomain(domain: string): boolean {
  if (domain.startsWith('[') && domain.endsWith(']')) {
    return validIpLiteral(domain.slice(1, -1));
  }

  if (validAsciiDomain(domain)) return true;
  if (containsDisallowedAsciiDomainCharacter(domain)) return false;

  try {
    // Browser URL parsing uses the same IDNA-to-ASCII step as the server's
    // validator. Re-validate the resulting labels instead of accepting URL
    // parser normalizations as an email-domain decision.
    return validAsciiDomain(new URL(`http://${domain}`).hostname);
  } catch {
    return false;
  }
}

function validAsciiDomain(domain: string): boolean {
  return domain.length > 0 && domain.split('.').every((label) => EMAIL_DOMAIN_LABEL_PATTERN.test(label));
}

function validIpLiteral(value: string): boolean {
  if (!/^[A-Fa-f0-9:.]+$/.test(value)) return false;

  if (!value.includes(':')) {
    const segments = value.split('.');

    return (
      segments.length === 4 &&
      segments.every((segment) => /^(?:0|[1-9]\d{0,2})$/.test(segment) && Number(segment) <= 255)
    );
  }

  try {
    new URL(`http://[${value}]`);
    return true;
  } catch {
    return false;
  }
}

function validPhone(value: string): boolean {
  return value.trim() === value && /[0-9]/.test(value) && PHONE_PATTERN.test(value);
}

function unicodeLength(value: string): number {
  return Array.from(value).length;
}

function containsControlCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;

    if (codePoint <= 31 || (codePoint >= 127 && codePoint <= 159)) return true;
  }

  return false;
}

function containsDisallowedAsciiDomainCharacter(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0) ?? 0;

    if (codePoint > 127) continue;

    const allowed =
      codePoint === 45 ||
      codePoint === 46 ||
      (codePoint >= 48 && codePoint <= 57) ||
      (codePoint >= 65 && codePoint <= 90) ||
      (codePoint >= 97 && codePoint <= 122);

    if (!allowed) return true;
  }

  return false;
}

function maxTextAnswerBytes(kind: PublicQuestion['kind']): number | undefined {
  switch (kind) {
    case 'text':
      return PUBLIC_FORM_MAX_TEXT_ANSWER_BYTES;
    case 'url':
      return PUBLIC_FORM_MAX_URL_ANSWER_BYTES;
    case 'email':
      return PUBLIC_FORM_MAX_EMAIL_ANSWER_BYTES;
    case 'phone':
      return PUBLIC_FORM_MAX_PHONE_ANSWER_BYTES;
    default:
      return undefined;
  }
}

function formatAnswerLimit(bytes: number): string {
  return bytes >= 1024 ? `${bytes / 1024} KB` : `${bytes} bytes`;
}

function formAnswerStringAndKeyBytes(answers: Record<string, FormAnswerValue>): number {
  let total = 0;

  for (const [questionId, answer] of Object.entries(answers)) {
    total += utf8Bytes(questionId) + nestedStringAndKeyBytes(answer);
  }

  return total;
}

function nestedStringAndKeyBytes(value: unknown): number {
  if (typeof value === 'string') return utf8Bytes(value);
  if (Array.isArray(value)) {
    return value.reduce((total, item) => total + nestedStringAndKeyBytes(item), 0);
  }

  if (!value || typeof value !== 'object') return 0;

  return Object.entries(value).reduce(
    (total, [key, nested]) => total + utf8Bytes(key) + nestedStringAndKeyBytes(nested),
    0
  );
}

function utf8Bytes(value: string): number {
  return new Blob([value]).size;
}

function isEmpty(v: FormAnswerValue | undefined): boolean {
  if (!v) return true;
  switch (v.kind) {
    case 'text':
      return v.value.trim().length === 0;
    case 'number':
      return v.value === null || Number.isNaN(v.value);
    case 'checkbox':
      // A checkbox is allowed to be unchecked — `required` on a checkbox
      // typically means the consent-box pattern, where unchecked counts as
      // missing. Notion treats unchecked as missing for required boxes.
      return v.value === false;
    case 'single_select':
      return v.option_id === null;
    case 'multi_select':
      return v.option_ids.length === 0;
    case 'date':
      return v.iso === null;
    case 'files':
      return v.files.length === 0;
  }
}

function ConfirmationScreen({
  title,
  body,
  allowAnother,
  onSubmitAnother,
  redirectUrl,
}: {
  title: string;
  body?: string;
  allowAnother: boolean;
  onSubmitAnother: () => void;
  redirectUrl?: string;
}) {
  return (
    <div
      data-testid='public-form-confirmation'
      className='mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-20 text-center'
    >
      <h2 className='text-2xl font-semibold'>{title}</h2>
      {body && <p className='text-text-caption'>{body}</p>}
      <div className='flex gap-2'>
        {allowAnother && (
          <Button variant='outline' onClick={onSubmitAnother}>
            Submit another response
          </Button>
        )}
        {redirectUrl && validHttpUrl(redirectUrl) && (
          <Button
            onClick={() => {
              window.location.href = redirectUrl;
            }}
          >
            Continue
          </Button>
        )}
      </div>
    </div>
  );
}
