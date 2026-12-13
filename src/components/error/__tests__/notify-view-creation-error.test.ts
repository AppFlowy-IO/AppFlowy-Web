import { waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { toast } from 'sonner';

import { DashboardWidgetCopyError } from '@/application/database-yjs/dashboard-copy-error';
import en from '@/@types/translations/en.json';
import { handleAPIResponseError } from '@/application/services/js-services/http/core';
import { copyTextToClipboard } from '@/utils/copy';

import { notifyViewCreationError } from '../notify-view-creation-error';

jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/utils/copy', () => ({ copyTextToClipboard: jest.fn() }));

/** What the request adapter makes of an answer of the server. */
function serverError(code: number, message: string, user_error?: unknown) {
  return handleAPIResponseError({
    status: 200,
    headers: { 'x-request-id': 'request-1' },
    data: { code, message, user_error },
  });
}

const unexplained = 'A stable view_id or request_id is required for limited operations.';

beforeAll(async () => {
  await i18next.init({ lng: 'en', fallbackLng: 'en', resources: { en: { translation: en } } });
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

const t = () => i18next.t.bind(i18next);

/** The title of the toast, and what came with it. */
function shownToast() {
  expect(toast.error).toHaveBeenCalledTimes(1);
  return jest.mocked(toast.error).mock.calls[0] as [string, { description?: string; action: { label: string; onClick: () => void } }];
}

function shownTitle() {
  return jest.mocked(toast.error).mock.calls[0][0];
}

describe('a dashboard that was not copied because of one of its widgets', () => {
  it('names the widget, and does not call a refusal nobody can act on an invalid request', () => {
    const refusal = serverError(1008, unexplained);

    // What the user used to read.
    expect(refusal.message).toBe("This request isn't valid.");
    notifyViewCreationError(new DashboardWidgetCopyError('Sales by region', refusal), t());

    const [title, { description, action }] = shownToast();

    expect(title).toBe('Could not copy the "Sales by region" widget');
    expect(description).toBe('The server refused the request (error 1008).');
    expect(action.label).toBe('Copy error details');
  });

  it('copies the request reference without the server diagnostic', async () => {
    notifyViewCreationError(new DashboardWidgetCopyError('Chart', serverError(1008, unexplained)), t());
    const [title, { description, action }] = shownToast();

    expect(`${title} ${description}`).not.toContain(unexplained);
    expect(copyTextToClipboard).not.toHaveBeenCalled();
    action.onClick();

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Copied to clipboard'));
    const copied = jest.mocked(copyTextToClipboard).mock.calls[0][0];

    expect(copied).toContain('Code: 1008');
    expect(copied).not.toContain(unexplained);
    expect(copied).toContain('Reference: request-1');
  });

  it('says why, when the server does', () => {
    notifyViewCreationError(
      new DashboardWidgetCopyError(
        'Timeline',
        serverError(1076, 'internal', {
          schema_version: 1,
          reason: 'PLAN_RESTRICTION',
          message: 'Your plan does not include this view.',
          locale: 'en',
        })
      ),
      t()
    );

    expect(shownToast()).toEqual([
      'Could not copy the "Timeline" widget',
      expect.objectContaining({ description: 'Your plan does not include this view.' }),
    ]);
  });

  it('shows the name as the user wrote it', () => {
    notifyViewCreationError(new DashboardWidgetCopyError('Q&A <2026>', serverError(-5, 'busy')), t());

    expect(shownToast()[0]).toBe('Could not copy the "Q&A <2026>" widget');
  });
});

it('reports an unexplained refusal of any other view with its code and details', () => {
  notifyViewCreationError(serverError(1008, unexplained), t());

  expect(shownToast()).toEqual([
    'The server refused the request (error 1008).',
    expect.objectContaining({ description: undefined, action: expect.objectContaining({ label: 'Copy error details' }) }),
  ]);
});

it.each([
  ['its general wording', { reason: 'REQUEST_PROBLEM', message: "This request isn't valid." }, 'The server refused the request (error 1008).'],
  ['a reason of its own', { reason: 'SPACE_OWNER_REQUIRED', message: 'A private space needs an owner.' }, undefined],
])('explains a refusal that the server sends with %s', (_wording, publicError, expected) => {
  notifyViewCreationError(serverError(1008, unexplained, { schema_version: 1, locale: 'en', ...publicError }), t());

  expect(shownTitle()).toBe(expected ?? publicError.message);
});

it('shows any other error as before', () => {
  notifyViewCreationError(serverError(1090, 'internal'), t());

  expect(jest.mocked(toast.error).mock.calls).toEqual([['An upgrade is required for this action.']]);
});

it('keeps the wording of its caller', () => {
  notifyViewCreationError(new Error('internal'), t(), 'Failed to duplicate page');

  expect(jest.mocked(toast.error).mock.calls).toEqual([['Failed to duplicate page']]);
});

it('keeps the cause for recovery while logging only the public details', () => {
  const refusal = serverError(1008, unexplained);
  const error = new DashboardWidgetCopyError('Chart', refusal);

  notifyViewCreationError(error, t());

  expect(console.error).toHaveBeenCalledWith('View creation failed', expect.stringContaining('Reference: request-1'));
  expect(JSON.stringify(jest.mocked(console.error).mock.calls)).not.toContain(unexplained);
  expect(error).toMatchObject({ code: 1008, diagnosticMessage: unexplained, requestId: 'request-1' });
  expect(error.cause).toBe(refusal);
});

it('logs nothing for an error that the toast shows in full', () => {
  notifyViewCreationError(new Error('internal'), t(), 'Failed to duplicate page');

  expect(console.error).not.toHaveBeenCalled();
});
