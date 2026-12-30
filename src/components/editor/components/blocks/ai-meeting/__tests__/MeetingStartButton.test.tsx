import { fireEvent, render, screen } from '@testing-library/react';

import { getPlatform } from '@/utils/platform';

import { MeetingStartButton } from '../MeetingStartButton';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUserOptional: () => ({ email: 'alex+notes@example.test' }),
}));
jest.mock('@/utils/platform', () => ({ getPlatform: jest.fn() }));

const target = { workspaceId: 'workspace', viewId: 'row-document', blockId: 'meeting', rowId: 'row' };

beforeEach(() => {
  jest.mocked(getPlatform).mockReturnValue({ isMobile: false });
});

afterEach(() => jest.restoreAllMocks());

it('opens the database row in Desktop without starting browser capture', () => {
  const open = jest.spyOn(window, 'open').mockReturnValue(null);
  const start = jest.fn();

  render(
    <MeetingStartButton
      target={{ ...target, databaseViewId: 'grid' }}
      inToolbar={false}
      disabled={false}
      onStartInBrowser={start}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'document.aiMeeting.openInAppFlowy' }));
  expect(open).toHaveBeenCalledWith(
    'appflowy-flutter://open-page?workspace_id=workspace&view_id=grid&email=alex%2Bnotes%40example.test&row_id=row',
    '_self'
  );
  expect(start).not.toHaveBeenCalled();
});

it.each([
  { reason: 'an unresolved database view', isMobile: false, databaseViewId: undefined },
  { reason: 'a mobile browser', isMobile: true, databaseViewId: 'grid' },
])('keeps the microphone button for $reason', ({ isMobile, databaseViewId }) => {
  jest.mocked(getPlatform).mockReturnValue({ isMobile });
  const start = jest.fn();

  render(<MeetingStartButton target={{ ...target, databaseViewId }} inToolbar disabled={false} onStartInBrowser={start} />);
  expect(screen.queryByRole('button', { name: 'document.aiMeeting.openInAppFlowy' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'document.aiMeeting.startTranscribing' }));
  expect(start).toHaveBeenCalledTimes(1);
});
