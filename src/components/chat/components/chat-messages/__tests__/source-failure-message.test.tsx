import { render, screen } from '@testing-library/react';

import { AuthorType, type ChatMessage } from '@/components/chat/types';

import { recordedSyncFailure, SourceFailureMessage } from '../source-failure-message';

const saved: ChatMessage = {
  message_id: 410, content: 'How many employees do we have?',
  author: {
    author_uuid: 'sender', author_type: AuthorType.Human,
    meta: { answer_failure: { reason: 'CHAT_WORKSPACE_SYNC_REQUIRED', activity: ['reading_pages', 'internal detail', 'reading_pages'] } },
  },
};

it('restores only recognized public activity from a saved failure', () => {
  expect(recordedSyncFailure(saved, new Set())).toEqual({ steps: ['Reading pages for your question'] });
  const malformed = { ...saved, author: { ...saved.author, meta: { answer_failure: {
    reason: 'CHAT_WORKSPACE_SYNC_REQUIRED', activity: 'internal detail',
  } } } };

  expect(recordedSyncFailure(malformed as unknown as ChatMessage, new Set())).toEqual({ steps: [] });
});

it('displays no saved failure for legacy history, unknown reasons, or successful and streaming replies', () => {
  const author = saved.author;

  expect(recordedSyncFailure({ ...saved, author: { ...author, meta: undefined } }, new Set())).toBeUndefined();
  expect(recordedSyncFailure({ ...saved, author: { ...author, meta: { answer_failure: { reason: 'FUTURE_REASON' } } } }, new Set())).toBeUndefined();
  expect(recordedSyncFailure({ ...saved, author: { ...author, author_type: AuthorType.AI } }, new Set())).toBeUndefined();
  expect(recordedSyncFailure({ ...saved, reply_message_id: 411 }, new Set())).toBeUndefined();
  expect(recordedSyncFailure(saved, new Set([410]))).toBeUndefined();
});

it('shows the shared explanation without a retry control to a reader who cannot retry', () => {
  render(<SourceFailureMessage steps={[]} message='Workspace pages are out of sync.' />);
  expect(screen.getByText('Workspace pages are out of sync.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});
