import { render, screen } from '@testing-library/react';

import { AuthorType, type ChatMessage } from '@/components/chat/types';

import { hasRecordedSyncFailure, SourceFailureMessage } from '../source-failure-message';

const saved: ChatMessage = {
  message_id: 410, content: 'How many employees do we have?',
  author: {
    author_uuid: 'sender', author_type: AuthorType.Human,
    meta: { answer_failure: { reason: 'CHAT_WORKSPACE_SYNC_REQUIRED', activity: ['reading_pages', 'internal detail', 'reading_pages'] } },
  },
};

it('restores the recorded sync error even when an older client supplied malformed activity', () => {
  expect(hasRecordedSyncFailure(saved, new Set())).toBe(true);
  const malformed = { ...saved, author: { ...saved.author, meta: { answer_failure: {
    reason: 'CHAT_WORKSPACE_SYNC_REQUIRED', activity: 'internal detail',
  } } } };

  expect(hasRecordedSyncFailure(malformed as unknown as ChatMessage, new Set())).toBe(true);
});

it('displays no saved failure for legacy history, unknown reasons, or successful and streaming replies', () => {
  const author = saved.author;

  expect(hasRecordedSyncFailure({ ...saved, author: { ...author, meta: undefined } }, new Set())).toBe(false);
  expect(hasRecordedSyncFailure({ ...saved, author: { ...author, meta: { answer_failure: { reason: 'FUTURE_REASON' } } } }, new Set())).toBe(false);
  expect(hasRecordedSyncFailure({ ...saved, author: { ...author, author_type: AuthorType.AI } }, new Set())).toBe(false);
  expect(hasRecordedSyncFailure({ ...saved, reply_message_id: 411 }, new Set())).toBe(false);
  expect(hasRecordedSyncFailure(saved, new Set([410]))).toBe(false);
});

it('shows the shared explanation without a retry control to a reader who cannot retry', () => {
  render(<SourceFailureMessage message='Workspace pages are out of sync.' />);
  expect(screen.getByText('Workspace pages are out of sync.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('log')).toBeNull();
  expect(screen.queryByText('Answer activity')).toBeNull();
});
