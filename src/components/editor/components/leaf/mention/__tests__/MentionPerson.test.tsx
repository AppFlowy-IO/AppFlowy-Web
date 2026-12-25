import EventEmitter from 'events';

import { act, render, screen } from '@testing-library/react';

import { APP_EVENTS } from '@/application/constants';
import { type MentionablePerson, MentionType } from '@/application/types';

import { MentionPerson } from '../MentionPerson';

let mockWorkspaceId = 'first';
const mockEmitter = new EventEmitter();
const mockLookup = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/editor/EditorContext', () => ({
  useEditorContext: () => ({ workspaceId: mockWorkspaceId, eventEmitter: mockEmitter, getMentionUser: mockLookup }),
}));
jest.mock('@/components/_shared/profile/ProfileHoverCard', () => ({
  ProfileHoverCard: ({ children, person }: { children: React.ReactNode; person?: MentionablePerson | null }) => (
    <div data-testid='profile' data-email={person?.email} data-deleted={person === null}>
      {children}
    </div>
  ),
}));
jest.mock('../MentionLabel', () => ({
  PersonMentionLabel: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

const mention = () => <MentionPerson type={MentionType.Person} personId='person' person_name='Saved name' />;

describe('person mention profile resolution', () => {
  beforeEach(() => {
    mockWorkspaceId = 'first';
    mockLookup.mockReset();
  });

  it('drops the old profile on workspace change even when the resolver and person id stay the same', async () => {
    mockLookup
      .mockResolvedValueOnce({ name: 'First', email: 'first@example.org' })
      .mockRejectedValueOnce(new Error('offline'));
    const view = render(mention());

    await screen.findByText('First');
    expect(screen.getByTestId('profile').dataset.email).toBe('first@example.org');
    mockWorkspaceId = 'second';
    view.rerender(mention());
    expect(screen.getByText('Saved name')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('profile').dataset.email).toBeUndefined();
    expect(screen.getByTestId('profile').dataset.deleted).toBe('false');
  });

  it('ignores a delayed response after switching workspaces', async () => {
    let finish!: (person: Partial<MentionablePerson>) => void;

    mockLookup
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      )
      .mockResolvedValueOnce({
        name: 'Second',
        email: 'second@example.org',
      });
    const view = render(mention());

    mockWorkspaceId = 'second';
    view.rerender(mention());
    await screen.findByText('Second');
    await act(async () => finish({ name: 'First', email: 'first@example.org' }));
    expect(screen.getByTestId('profile').dataset.email).toBe('second@example.org');
  });

  it('refreshes mounted profiles and ignores a late lookup after removal', async () => {
    let finish!: (person: Partial<MentionablePerson>) => void;

    mockLookup
      .mockResolvedValueOnce({ name: 'First' })
      .mockResolvedValueOnce({ name: 'Updated', email: 'new@example.org' })
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        })
      )
      .mockResolvedValueOnce({ name: 'Rejoined' });
    const view = render(mention());
    const roster = APP_EVENTS.MENTIONABLE_PERSON_LIST_CHANGED;
    const profile = APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED;

    await screen.findByText('First');
    act(() => {
      mockEmitter.emit(profile, { userUuid: 'other' });
      mockEmitter.emit(roster, { pageMention: {} });
    });
    expect(mockLookup).toHaveBeenCalledTimes(1);
    act(() => void mockEmitter.emit(profile, { userUuid: 'person' }));
    await screen.findByText('Updated');
    expect(screen.getByTestId('profile').dataset.email).toBe('new@example.org');
    act(() => void mockEmitter.emit(roster, { updateMemberRole: { userUuid: 'person' } }));
    expect(screen.getByTestId('profile').dataset.email).toBeUndefined();
    act(() => void mockEmitter.emit(roster, { removedMember: { userUuid: 'person' } }));
    await act(async () => finish({ name: 'Old' }));
    expect(screen.getByTestId('profile').dataset.deleted).toBe('true');
    act(() => void mockEmitter.emit(roster, { newMember: { userUuid: 'person' } }));
    await screen.findByText('Rejoined');
    view.unmount();
    expect(mockEmitter.listenerCount(profile)).toBe(0);
    expect(mockEmitter.listenerCount(roster)).toBe(0);
  });

  it('shares workspace listeners until the last mention unmounts', async () => {
    mockLookup.mockResolvedValue({ name: 'First' });
    const first = render(mention());
    const second = render(mention());
    const profile = APP_EVENTS.WORKSPACE_MEMBER_PROFILE_CHANGED;

    expect(await screen.findAllByText('First')).toHaveLength(2);
    expect(mockEmitter.listenerCount(profile)).toBe(1);
    first.unmount();
    mockLookup.mockResolvedValue({ name: 'Changed' });
    act(() => void mockEmitter.emit(profile, { userUuid: 'person' }));
    await screen.findByText('Changed');
    expect(mockLookup).toHaveBeenCalledTimes(3);
    second.unmount();
    expect(mockEmitter.listenerCount(profile)).toBe(0);
  });
});
