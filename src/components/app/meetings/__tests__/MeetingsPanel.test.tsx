import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { fileCalendarMeeting } from '@/application/integrations/meeting-page';
import { notify } from '@/components/_shared/notify';

import MeetingsPanel from '../MeetingsPanel';

const mockToView = jest.fn();
const mockPrepare = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
jest.mock('@/components/app/app.hooks', () => ({ useAppOperations: () => ({ toView: mockToView }) }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => undefined }));
jest.mock('@/components/_shared/notify', () => ({ notify: { warning: jest.fn(), error: jest.fn() } }));
jest.mock('@/components/database/row-peek/RowPeekLayout', () => ({
  useRowPeekLayout: () => ({ owner: null, prepareNavigation: mockPrepare }),
}));
jest.mock('@/application/integrations/google-calendar', () => ({
  loadUpcomingMeetings: async () => ({ connected: true, incomplete: false, events: [] }),
}));
jest.mock('@/application/integrations/meeting-page', () => ({
  calendarMeetingPage: jest.fn(),
  fileCalendarMeeting: jest.fn(),
}));
jest.mock('../MeetingNotes', () => ({
  MeetingNotes: ({ onCreate }: { onCreate: () => void }) => <button onClick={onCreate}>New meeting</button>,
}));

it.each(['before', 'during', 'never'])('guards a draft that blocks navigation %s creation', async (veto) => {
  jest.clearAllMocks();
  mockPrepare.mockResolvedValueOnce(veto !== 'before').mockResolvedValue(veto !== 'during');
  jest.mocked(fileCalendarMeeting).mockResolvedValue({ viewId: 'database', rowId: 'row', documentId: 'note' });
  render(
    <MemoryRouter>
      <MeetingsPanel workspaceId='work' userId='user' canCreate onSavingChange={jest.fn()} />
    </MemoryRouter>
  );

  await act(async () => { fireEvent.click(screen.getByText('New meeting')); });
  expect(mockPrepare).toHaveBeenCalledTimes(veto === 'before' ? 1 : 2);
  expect(fileCalendarMeeting).toHaveBeenCalledTimes(veto === 'before' ? 0 : 1);
  expect(notify.error).not.toHaveBeenCalled();
  if (veto === 'during') expect(notify.warning).toHaveBeenCalledWith('meetings.savedWithoutOpening');
  if (veto === 'never') expect(mockToView).toHaveBeenCalledWith('database', 'row');
  else expect(mockToView).not.toHaveBeenCalled();
});
