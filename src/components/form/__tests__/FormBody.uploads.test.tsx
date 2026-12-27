import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import {
  requestPublicFormUploadUrl,
  submitPublicForm,
  uploadFormFileToPresignedUrl,
} from '@/application/services/js-services/http/form-api';
import { beginPublicFormAuthentication } from '@/application/session/public_form_auth';
import { FormAnswerValue, PublicFormSchema, PublicQuestion } from '@/application/types/form';
import { FormBody } from '@/components/form/FormBody';

jest.mock('@/application/services/js-services/http/form-api', () => ({
  requestPublicFormUploadUrl: jest.fn(),
  submitPublicForm: jest.fn(),
  uploadFormFileToPresignedUrl: jest.fn(),
}));

jest.mock('@/application/session/public_form_auth', () => ({
  beginPublicFormAuthentication: jest.fn(),
}));

jest.mock('@/components/form/FormQuestion', () => ({
  FormQuestion: ({
    question,
    value,
    onChange,
  }: {
    question: PublicQuestion;
    value: FormAnswerValue | undefined;
    onChange: (questionId: string, value: FormAnswerValue) => void;
  }) => {
    if (question.kind === 'date') {
      const portaledDateButton = jest.requireActual<typeof import('react-dom')>('react-dom').createPortal(
        <button
          data-testid={`portaled-select-${question.id}`}
          onClick={() => onChange(question.id, { kind: 'date', iso: '2026-02-02' })}
        >
          Select a new date from the open calendar
        </button>,
        document.body
      );

      return (
        <div>
          <button
            data-testid={`select-${question.id}`}
            onClick={() => onChange(question.id, { kind: 'date', iso: '2026-01-01' })}
          >
            Select {question.id}
          </button>
          <output data-testid={`answer-${question.id}`}>{value?.kind === 'date' ? value.iso : ''}</output>
          {portaledDateButton}
        </div>
      );
    }

    const fileNames = question.id === 'files-a' ? ['a-1.txt', 'a-2.txt'] : ['b.txt'];

    return (
      <div>
        <button
          data-testid={`select-${question.id}`}
          onClick={() => {
            onChange(question.id, {
              kind: 'files',
              files: fileNames.map((name) => {
                // Exercise the browser's MIME-less-file path for b.txt. The
                // upload must use the server-returned signed fallback, not a
                // client-side guess.
                const file = new File([name], name, {
                  type: name === 'b.txt' ? '' : 'text/plain',
                });

                return {
                  local_id: `local-${name}`,
                  name,
                  size: file.size,
                  content_type: file.type,
                  file,
                };
              }),
            });
          }}
        >
          Select {question.id}
        </button>
        <output data-testid={`answer-${question.id}`}>
          {value?.kind === 'files'
            ? value.files
                .map((file: { file_id?: string; name: string }) => file.file_id ?? `local:${file.name}`)
                .join(',')
            : ''}
        </output>
      </div>
    );
  },
}));

describe('FormBody file uploads', () => {
  const mockRequestUploadUrl = requestPublicFormUploadUrl as jest.MockedFunction<typeof requestPublicFormUploadUrl>;
  const mockUploadFile = uploadFormFileToPresignedUrl as jest.MockedFunction<typeof uploadFormFileToPresignedUrl>;
  const mockSubmit = submitPublicForm as jest.MockedFunction<typeof submitPublicForm>;
  const mockBeginPublicFormAuthentication = beginPublicFormAuthentication as jest.MockedFunction<
    typeof beginPublicFormAuthentication
  >;

  beforeEach(() => {
    jest.clearAllMocks();

    mockRequestUploadUrl.mockImplementation(async (_token, request) => ({
      file_id: `uploaded-${request.file_name}`,
      upload_url: `https://uploads.example.com/${request.file_name}`,
      upload_content_type: request.content_type ?? 'application/zip',
      upload_protocol: 'create_only_v2',
      upload_if_none_match: '*',
      expires_in_secs: 300,
    }));
    mockUploadFile.mockResolvedValue();
    mockSubmit.mockResolvedValue({ kind: 'submitted', submission_id: 'submission-1', status: 'accepted' });
  });

  it('retains successful uploads after an invalid_answers schema refresh', async () => {
    const latest = { ...schema, questions: schema.questions.map((q) => ({ ...q, label: q.label + ' revised' })) };

    mockSubmit.mockRejectedValueOnce({ publicCode: 'invalid_answers' });
    const { rerender } = render(<FormBody token='form-token' schema={schema} refreshSchema={async () => latest} />);

    fireEvent.click(screen.getByTestId('select-files-a'));
    fireEvent.click(screen.getByTestId('select-files-b'));
    fireEvent.click(screen.getByTestId('public-form-submit'));
    await screen.findByText(/The form changed/);
    expect(mockUploadFile).toHaveBeenCalledTimes(3);
    rerender(<FormBody token='form-token' schema={latest} />);
    fireEvent.click(screen.getByTestId('public-form-submit'));
    await screen.findByTestId('public-form-confirmation');
    expect(mockUploadFile).toHaveBeenCalledTimes(3);
  });

  it('uploads across questions concurrently and retains successful file IDs after a sibling fails', async () => {
    let failSecondQuestion = true;

    mockUploadFile.mockImplementation(async (url) => {
      if (failSecondQuestion && url.endsWith('/b.txt')) {
        throw new Error('b upload failed');
      }
    });

    render(<FormBody token='form-token' schema={schema} />);

    fireEvent.click(screen.getByTestId('select-files-a'));
    fireEvent.click(screen.getByTestId('select-files-b'));
    fireEvent.click(screen.getByTestId('public-form-submit'));

    // Both question groups start before any mint promise settles. The prior
    // question-by-question loop would only have started the two files in A.
    expect(mockRequestUploadUrl).toHaveBeenCalledTimes(3);

    await waitFor(() => expect(screen.getByText('b upload failed')).toBeTruthy());

    expect(screen.getByTestId('answer-files-a').textContent).toBe('uploaded-a-1.txt,uploaded-a-2.txt');
    expect(screen.getByTestId('answer-files-b').textContent).toBe('local:b.txt');
    expect(mockSubmit).not.toHaveBeenCalled();

    failSecondQuestion = false;
    fireEvent.click(screen.getByTestId('public-form-submit'));

    await waitFor(() => expect(screen.getByTestId('public-form-confirmation')).toBeTruthy());

    const mintedNames = mockRequestUploadUrl.mock.calls.map(([, request]) => request.file_name);

    expect(mintedNames.filter((name) => name === 'a-1.txt')).toHaveLength(1);
    expect(mintedNames.filter((name) => name === 'a-2.txt')).toHaveLength(1);
    expect(mintedNames.filter((name) => name === 'b.txt')).toHaveLength(2);
    expect(mockUploadFile).toHaveBeenCalledWith(
      'https://uploads.example.com/b.txt',
      expect.any(File),
      'application/zip',
      '*'
    );
    expect(mockSubmit).toHaveBeenCalledTimes(1);

    const payload = mockSubmit.mock.calls[0][1];

    expect(Object.keys(payload.answers)).toEqual(['files-a', 'files-b']);
    expect(payload.answers['files-a']).toEqual({
      kind: 'files',
      files: [
        { file_id: 'uploaded-a-1.txt', name: 'a-1.txt', size: 7 },
        { file_id: 'uploaded-a-2.txt', name: 'a-2.txt', size: 7 },
      ],
    });
    expect(payload.answers['files-b']).toEqual({
      kind: 'files',
      files: [{ file_id: 'uploaded-b.txt', name: 'b.txt', size: 5 }],
    });
  });

  it('locks every answer while the captured submission is uploading', async () => {
    let finishUpload!: () => void;
    const uploadPending = new Promise<void>((resolve) => {
      finishUpload = resolve;
    });

    mockUploadFile.mockReturnValue(uploadPending);
    render(<FormBody token='form-token' schema={schema} />);

    fireEvent.click(screen.getByTestId('select-files-a'));
    fireEvent.click(screen.getByTestId('select-files-b'));
    fireEvent.click(screen.getByTestId('public-form-submit'));

    const questions = screen.getByTestId('public-form-questions');

    expect(questions.disabled).toBe(true);
    expect(questions.getAttribute('aria-busy')).toBe('true');

    finishUpload();
    await waitFor(() => expect(screen.getByTestId('public-form-confirmation')).toBeTruthy());
  });

  it('ignores changes from a portaled date picker while uploading the captured answers', async () => {
    let finishUpload!: () => void;
    const uploadPending = new Promise<void>((resolve) => {
      finishUpload = resolve;
    });

    mockUploadFile.mockReturnValue(uploadPending);
    render(<FormBody token='form-token' schema={schemaWithDate} />);

    fireEvent.click(screen.getByTestId('select-files-a'));
    fireEvent.click(screen.getByTestId('select-date'));
    fireEvent.click(screen.getByTestId('public-form-submit'));

    expect(screen.getByTestId('public-form-questions').disabled).toBe(true);

    // FormDateInput's calendar lives in a Radix portal, so its controls are
    // not disabled by the questions fieldset. This models selecting a date
    // from an already-open calendar after submission has started.
    fireEvent.click(screen.getByTestId('portaled-select-date'));
    expect(screen.getByTestId('answer-date').textContent).toBe('2026-01-01');

    finishUpload();
    await waitFor(() => expect(screen.getByTestId('public-form-confirmation')).toBeTruthy());

    expect(mockSubmit.mock.calls[0][1].answers.date).toEqual({ kind: 'date', iso: '2026-01-01' });
  });

  it('does not show a success confirmation for a terminal failed replay', async () => {
    mockSubmit.mockResolvedValue({
      kind: 'submitted',
      submission_id: 'submission-1',
      status: 'failed',
    });

    render(<FormBody token='form-token' schema={schema} />);

    fireEvent.click(screen.getByTestId('select-files-a'));
    fireEvent.click(screen.getByTestId('select-files-b'));
    fireEvent.click(screen.getByTestId('public-form-submit'));

    await waitFor(() => expect(screen.getByText(/could not be processed/i)).toBeTruthy());
    expect(screen.queryByTestId('public-form-confirmation')).toBeNull();
    expect(screen.getByTestId('public-form-submit').disabled).toBe(true);
  });

  it('preserves the Form continuation when authentication expires during submission', async () => {
    mockSubmit.mockRejectedValue({ message: 'Log in to continue.', loginUrl: '/login' });

    render(<FormBody token='form-token' schema={{ ...schema, questions: [] }} />);

    fireEvent.click(screen.getByTestId('public-form-submit'));
    fireEvent.click(await screen.findByTestId('public-form-login'));

    expect(mockBeginPublicFormAuthentication).toHaveBeenCalledWith('form-token', 'login');
  });

  it('shows the exact owner quota message while honoring the retry delay', async () => {
    const message = 'This form has reached its submission limit. Please try again later.';

    mockSubmit.mockRejectedValue({
      code: 429,
      publicCode: 'user_rate_limited',
      retryAfterSecs: 3600,
      message,
    });

    render(<FormBody token='form-token' schema={{ ...schema, questions: [] }} />);

    fireEvent.click(screen.getByTestId('public-form-submit'));

    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText(/Try again in/)).toBeNull();
    expect(screen.getByTestId('public-form-submit').disabled).toBe(true);

    fireEvent.click(screen.getByTestId('public-form-submit'));
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it('reuses the idempotency key when an ambiguous retry keeps the same payload', async () => {
    mockSubmit
      .mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({ kind: 'submitted', submission_id: 'submission-1', status: 'accepted' });

    render(<FormBody token='form-token' schema={schemaWithDate} />);

    fireEvent.click(screen.getByTestId('select-files-a'));
    fireEvent.click(screen.getByTestId('select-date'));
    fireEvent.click(screen.getByTestId('public-form-submit'));
    await waitFor(() => expect(screen.getByText('response lost')).toBeTruthy());

    fireEvent.click(screen.getByTestId('public-form-submit'));
    await waitFor(() => expect(screen.getByTestId('public-form-confirmation')).toBeTruthy());

    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockSubmit.mock.calls[1][2]).toBe(mockSubmit.mock.calls[0][2]);
  });

  it('mints a fresh idempotency key when answers change after an ambiguous failure', async () => {
    mockSubmit
      .mockRejectedValueOnce(new Error('response lost'))
      .mockResolvedValueOnce({ kind: 'submitted', submission_id: 'submission-2', status: 'accepted' });

    render(<FormBody token='form-token' schema={schemaWithDate} />);

    fireEvent.click(screen.getByTestId('select-files-a'));
    fireEvent.click(screen.getByTestId('select-date'));
    fireEvent.click(screen.getByTestId('public-form-submit'));
    await waitFor(() => expect(screen.getByText('response lost')).toBeTruthy());

    fireEvent.click(screen.getByTestId('portaled-select-date'));
    fireEvent.click(screen.getByTestId('public-form-submit'));
    await waitFor(() => expect(screen.getByTestId('public-form-confirmation')).toBeTruthy());

    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockSubmit.mock.calls[1][2]).not.toBe(mockSubmit.mock.calls[0][2]);
    expect(mockSubmit.mock.calls[1][1].answers.date).toEqual({ kind: 'date', iso: '2026-02-02' });
  });
});

const schema: PublicFormSchema = {
  form_id: 'form-token',
  tier: 'public',
  anonymous: true,
  title: 'Upload form',
  questions: [fileQuestion('files-a'), fileQuestion('files-b')],
  submit_label: 'Submit',
  submit_color: '#00bcf0',
  confirmation_title: 'Thanks',
  allow_another_response: false,
  hide_branding: false,
};

const schemaWithDate: PublicFormSchema = {
  ...schema,
  questions: [fileQuestion('files-a'), dateQuestion('date')],
};

function fileQuestion(id: string): PublicQuestion {
  return {
    id,
    label: id,
    kind: 'files',
    required: true,
    long_answer: false,
    input_style: 'auto',
  };
}

function dateQuestion(id: string): PublicQuestion {
  return {
    id,
    label: id,
    kind: 'date',
    required: true,
    long_answer: false,
    input_style: 'auto',
  };
}
