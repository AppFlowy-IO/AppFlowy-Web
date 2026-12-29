import { fireEvent, render, screen } from '@testing-library/react';

import { meetingDestinationForView } from '@/application/integrations/meeting-filing';
import { useAppOutline } from '@/components/app/app.hooks';
import { useWorkspaceDatabases } from '@/components/database/dashboard/hooks/useWorkspaceDatabases';

import { MeetingDestinationPicker } from '../MeetingDestinationPicker';

const mockTab = { kind: 'database' as const, id: 'tab', databaseId: 'db', name: 'Planning' };

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ loadViewMeta: jest.fn() }),
  useCurrentWorkspaceId: () => 'work',
  useAppOutline: jest.fn(() => [{ view_id: 'container', name: 'Planning' }]),
}));
jest.mock('@/application/integrations/meeting-filing', () => ({
  meetingDestinationForView: jest.fn(() => mockTab),
  sameMeetingDestination: () => false,
}));
jest.mock('@/application/services/domains/view', () => ({ getDatabaseContainerEntries: () => [] }));
jest.mock('@/application/view-utils', () => ({ isDatabaseContainer: () => true }));
jest.mock('@/components/database/dashboard/hooks/useWorkspaceDatabases', () => ({
  useWorkspaceDatabases: jest.fn(() => ({ databases: [], loading: false })),
}));

it('defers outline and catalog work until opened and keeps a saved container selected', async () => {
  const onChange = jest.fn();
  const props = { value: { ...mockTab, id: 'container' }, container: null, disabled: false, onChange };
  const view = render(<MeetingDestinationPicker {...props} />);

  view.rerender(<MeetingDestinationPicker {...props} />);
  expect(useAppOutline).not.toHaveBeenCalled();
  expect(useWorkspaceDatabases).not.toHaveBeenCalled();
  expect(meetingDestinationForView).not.toHaveBeenCalled();
  const trigger = screen.getByRole('button');

  expect(trigger.textContent).toContain('Planning');
  fireEvent.click(trigger);
  const selected = await screen.findByRole('button', { pressed: true });

  expect(selected.textContent).toContain('Planning');
  expect(meetingDestinationForView).toHaveBeenCalled();
  fireEvent.click(selected);
  expect(onChange).toHaveBeenCalledWith(mockTab);
  jest.mocked(meetingDestinationForView).mockClear();
  view.rerender(<MeetingDestinationPicker {...props} />);
  expect(meetingDestinationForView).not.toHaveBeenCalled();
});

it('explains the existing database requirement without replacing a saved page in an empty workspace', async () => {
  jest.mocked(useAppOutline).mockReturnValue([]);
  const onChange = jest.fn();

  render(
    <MeetingDestinationPicker
      value={{ kind: 'page', id: 'legacy', name: 'Legacy page' }}
      container={null}
      disabled={false}
      onChange={onChange}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /Legacy page/ }));
  expect((await screen.findByRole('status')).textContent).toBe('settings.meetingNotes.noDatabases');
  expect(onChange).not.toHaveBeenCalled();
});
