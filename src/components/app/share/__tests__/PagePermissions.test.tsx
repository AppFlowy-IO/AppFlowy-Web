import { act, fireEvent, render, screen, within } from '@testing-library/react';

import {
  AccessLevel,
  IPeopleWithAccessType,
  PageSharingSettings,
  Role,
  WorkspaceGroupViewPermission,
} from '@/application/types';

import SharePanel from '../SharePanel';
import { ShareSectionType } from '../shareSectionType';

import type { ComponentProps } from 'react';

const PAGE = ['workspace', 'audit'];
const PARENT = "R&D / Tom's notes";
const FAILED = 'Sharing could not be updated. Reopen the Share menu to review the latest permissions.';
const LOAD_FAILED = 'Unable to load page permissions.';

const mockRead = jest.fn<Promise<PageSharingSettings>, unknown[]>();
const mockUpdate = jest.fn<Promise<void>, unknown[]>();
const mockSharePerson = jest.fn<Promise<void>, unknown[]>();
const mockRevokePerson = jest.fn<Promise<void>, unknown[]>();
const mockShareGroup = jest.fn<Promise<void>, unknown[]>();
const mockRevokeGroup = jest.fn<Promise<void>, unknown[]>();
const mockNotifyError = jest.fn();
const mockLoadMentionable = jest.fn(async () => []);
const mockGetSubscriptions = jest.fn(async () => []);

// Real i18next over en.json, so a page or person name is checked as people read it.
jest.mock('react-i18next', () => {
  const { mcpTestT } = jest.requireActual('@/components/mcp/__tests__/mcpTestI18n');

  return { useTranslation: () => ({ t: mcpTestT }) };
});
jest.mock('@/application/services/domains', () => ({
  AccessService: {
    getPageSharingSettings: (...args: unknown[]) => mockRead(...args),
    updatePageSharingSettings: (...args: unknown[]) => mockUpdate(...args),
    sharePageTo: (...args: unknown[]) => mockSharePerson(...args),
    revokeAccess: (...args: unknown[]) => mockRevokePerson(...args),
    sharePageToGroup: (...args: unknown[]) => mockShareGroup(...args),
    revokeGroupAccess: (...args: unknown[]) => mockRevokeGroup(...args),
  },
}));
jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceId: () => 'workspace',
  useEventEmitter: () => undefined,
  useGetSubscriptions: () => mockGetSubscriptions,
  useLoadMentionableUsers: () => mockLoadMentionable,
  useUserWorkspaceInfo: () => ({ selectedWorkspace: { id: 'workspace', name: 'Acme', role: 1, owner: { uid: '1' } } }),
}));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useIsOfficialHosted: () => false,
  useServerHostingMode: () => 'self-hosted',
  useServerInfoState: () => ({ status: 'available' }),
}));
jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => ({ uid: '1', email: 'olivia@example.com' }),
  useAuthenticatedUserIdOptional: () => undefined,
}));
jest.mock('@/components/_shared/notify', () => ({
  notify: { error: (...args: unknown[]) => mockNotifyError(...args), success: jest.fn() },
}));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('../InviteGuest', () => ({
  InviteGuest: ({ onInviteSuccess }: { onInviteSuccess: () => Promise<void> }) => (
    <button onClick={() => void onInviteSuccess()}>Invite Eva</button>
  ),
}));
jest.mock('../CopyLink', () => ({ CopyLink: () => null }));

const linked: PageSharingSettings = {
  mode: 'inherit',
  parent_name: PARENT,
  version: 'v1',
  can_manage: true,
  has_exceptions: false,
  space_defaults_blocked: false,
  direct_grants: { emails: [], group_ids: [] },
};
const unlinked: PageSharingSettings = {
  ...linked,
  mode: 'restricted',
  version: 'v2',
  space_defaults_blocked: true,
  direct_grants: undefined,
};

const person = (overrides: Partial<IPeopleWithAccessType> = {}): IPeopleWithAccessType => ({
  name: 'Ben Hall',
  email: 'Ben@example.com',
  access_level: AccessLevel.ReadAndWrite,
  role: Role.Member,
  avatar_url: '',
  pending_invitation: false,
  ...overrides,
});
const group: WorkspaceGroupViewPermission = {
  group_id: 'support',
  name: 'Sales & Support',
  access_level: AccessLevel.ReadOnly,
  member_count: 3,
  source: 'space',
};

/** Shows the real Share panel. The first reads answer with `policies` in turn, later ones with the last. */
async function openShareMenu(
  policies: Array<PageSharingSettings | Error | { httpStatus?: number; code?: number }>,
  props: Partial<ComponentProps<typeof SharePanel>> = {}
) {
  let reads = 0;

  mockRead.mockImplementation(async (_workspace, _page, preview) => {
    if (preview) throw new Error('No preview expected');
    const answer = policies[Math.min(reads++, policies.length - 1)];

    if (!('mode' in answer)) throw answer;
    return answer;
  });
  const onPeopleChange = jest.fn(async () => undefined);

  render(
    <SharePanel
      viewId='audit'
      people={[person()]}
      groups={[group]}
      editableGroupIds={new Set()}
      isLoadingPeople={false}
      onPeopleChange={onPeopleChange}
      onPersonRemoved={jest.fn()}
      updateGroupInAccessList={jest.fn()}
      hasFullAccess
      canManageFullAccess
      canManageGroupAccess
      disablePersonAccessChanges={false}
      currentUserAccessLevel={AccessLevel.FullAccess}
      generalAccessLevel={AccessLevel.ReadAndComment}
      sectionType={ShareSectionType.Public}
      {...props}
    />
  );
  await act(async () => undefined);

  return { onPeopleChange };
}

const personRow = () => within(screen.getByTestId('share-person-row'));
const groupRow = () => within(screen.getByTestId('share-group-row-support'));
const generalAccess = () => screen.queryByTestId('general-access-menu');

async function choose(trigger: HTMLElement, item: string | RegExp) {
  fireEvent.keyDown(trigger, { key: 'Enter' });
  await act(async () => {
    fireEvent.click(screen.getByRole('menuitem', { name: item }));
  });
}

const dialog = () => within(screen.getByRole('alertdialog'));

async function press(name: string) {
  await act(async () => {
    fireEvent.click(dialog().getByRole('button', { name }));
  });
}

describe('Share menu of a page with inherited access', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    [mockUpdate, mockSharePerson, mockRevokePerson, mockShareGroup, mockRevokeGroup].forEach((request) =>
      request.mockReset().mockResolvedValue(undefined)
    );
  });

  it('closes a page to everyone who was not invited, after a confirmation', async () => {
    const { onPeopleChange } = await openShareMenu([linked, unlinked]);

    expect(screen.queryByTestId('page-sharing-policy')).toBeNull();
    expect(screen.getByRole('button', { name: 'General access: Can view and comment' })).toBe(generalAccess());
    [
      personRow().getByRole('button', { name: 'Can edit' }),
      groupRow().getByRole('button', { name: 'Can view' }),
    ].forEach((level) => expect(level.title).toBe(`Inherited from ${PARENT}`));
    await choose(generalAccess()!, 'Only people invited');
    expect(dialog().getByText(new RegExp(`stop inheriting permissions from ${PARENT}\\.`))).toBeTruthy();
    await press('Cancel');
    expect(mockUpdate).not.toHaveBeenCalled();

    await choose(generalAccess()!, 'Only people invited');
    await press('Change and unlink');
    expect(mockUpdate.mock.calls).toEqual([[...PAGE, 'restricted', 'v1', undefined]]);
    expect(onPeopleChange).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText(`Share settings on this page are unlinked from ${PARENT}.`)).toBeTruthy();
    expect(screen.getByText('Restricted')).toBeTruthy();
    expect(generalAccess()).toBeNull();
  });

  it('shows who gains and loses access before it restores the inherited permissions', async () => {
    const { onPeopleChange } = await openShareMenu([unlinked, linked]);

    mockRead.mockResolvedValueOnce({
      ...unlinked,
      version: 'reviewed',
      changes: [
        { name: 'Ann Lee', email: 'ann@example.com', before: null, after: AccessLevel.ReadOnly },
        { name: '', email: 'guest@example.com', before: AccessLevel.ReadAndWrite, after: null },
        { name: 'Cy Moss', email: 'cy@example.com', before: AccessLevel.ReadAndComment, after: AccessLevel.FullAccess },
      ],
    });
    await choose(screen.getByRole('button', { name: 'More options' }), 'Restore inherited permissions');
    await screen.findByRole('alertdialog');
    expect(mockRead).toHaveBeenLastCalledWith(...PAGE, true);
    expect([...screen.getByTestId('page-sharing-preview').children].map((row) => row.textContent)).toEqual([
      'Ann LeeGains access · No access → Can view',
      'guest@example.comLoses access · Can edit → No access',
      'Cy MossAccess changes · Can view and comment → Full access',
    ]);
    // A long list must scroll with the keyboard, too.
    expect(screen.getByTestId('page-sharing-preview').tabIndex).toBe(0);
    expect(mockUpdate).not.toHaveBeenCalled();

    await press('Restore permissions');
    expect(mockUpdate.mock.calls).toEqual([[...PAGE, 'inherit', 'reviewed', undefined]]);
    expect(onPeopleChange).toHaveBeenCalledWith(true);
    expect(screen.queryByTestId('page-sharing-policy')).toBeNull();
    expect(generalAccess()).toBeTruthy();
  });

  it.each([
    ['fails', () => mockRead.mockRejectedValueOnce(new Error('offline'))],
    ['does not say who is affected', () => mockRead.mockResolvedValueOnce(unlinked)],
  ])('restores nothing when the preview %s', async (_name, answerPreview) => {
    await openShareMenu([unlinked]);
    answerPreview();
    await choose(screen.getByRole('button', { name: 'More options' }), 'Restore inherited permissions');

    expect(mockNotifyError.mock.calls).toEqual([[LOAD_FAILED]]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('reports a refused change and confirms the next one against the settings read afterwards', async () => {
    const { onPeopleChange } = await openShareMenu([linked, { ...linked, version: 'v2' }]);

    mockUpdate.mockRejectedValueOnce({ code: 1008, message: 'Sharing changed.' });
    await choose(generalAccess()!, 'Only people invited');
    await press('Change and unlink');
    expect(mockNotifyError).toHaveBeenCalledWith(FAILED);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onPeopleChange).toHaveBeenCalledWith(true);

    await choose(generalAccess()!, 'Only people invited');
    await press('Change and unlink');
    expect(mockUpdate).toHaveBeenLastCalledWith(...PAGE, 'restricted', 'v2', undefined);
  });

  it('confirms against the settings read after an invitation', async () => {
    await openShareMenu([linked, { ...linked, version: 'v2' }]);
    await act(async () => {
      fireEvent.click(screen.getByText('Invite Eva'));
    });
    await choose(generalAccess()!, 'Only people invited');
    await press('Change and unlink');
    expect(mockUpdate).toHaveBeenLastCalledWith(...PAGE, 'restricted', 'v2', undefined);
  });

  it.each([
    ['unlinked', { ...unlinked, can_manage: false }, `Share settings on this page are unlinked from ${PARENT}.`],
    [
      'linked with exceptions',
      { ...linked, can_manage: false, has_exceptions: true, direct_grants: undefined },
      'Some inherited groups are excluded here.',
    ],
  ])(
    'explains a page that is %s to people who cannot manage it, without any controls',
    async (_name, settings, notice) => {
      await openShareMenu([settings], { hasFullAccess: false, canManageGroupAccess: false });

      expect(within(screen.getByTestId('page-sharing-policy')).getByText(notice)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
      expect(generalAccess()).toBeNull();
      expect(personRow().queryByRole('button')).toBeNull();
    }
  );

  it('keeps inherited access read-only for a manager who cannot unlink the page', async () => {
    await openShareMenu([{ ...linked, can_manage: false, direct_grants: undefined }], {
      canManageFullAccess: false,
      groups: [{ ...group, inherited_space_id: 'qa' }],
    });

    expect(generalAccess()).toBeNull();
    expect(personRow().queryByRole('button')).toBeNull();
    expect(groupRow().queryByRole('button', { name: 'Can view' })).toBeNull();
  });

  it('changes the people and groups of an unlinked page at once', async () => {
    await openShareMenu([unlinked], { editableGroupIds: new Set(['support']) });
    await choose(personRow().getByRole('button', { name: 'Can edit' }), /^Can view/);
    await choose(groupRow().getByRole('button', { name: 'Can view' }), /^Can edit/);

    expect(mockSharePerson).toHaveBeenCalledWith(...PAGE, ['Ben@example.com'], AccessLevel.ReadOnly);
    expect(mockShareGroup).toHaveBeenCalledWith(...PAGE, 'support', AccessLevel.ReadAndWrite);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('offers to restore a linked page that excludes some inherited groups', async () => {
    await openShareMenu([{ ...linked, has_exceptions: true }]);
    mockRead.mockResolvedValueOnce({ ...linked, has_exceptions: true, version: 'reviewed', changes: [] });
    await choose(screen.getByRole('button', { name: 'More options' }), 'Restore inherited permissions');

    expect(await screen.findByText('No current member or guest changes access.')).toBeTruthy();
    await press('Restore permissions');
    expect(mockUpdate).toHaveBeenCalledWith(...PAGE, 'inherit', 'reviewed', undefined);
  });

  it('locks every row while the settings cannot be read and unlocks them with Retry', async () => {
    const { onPeopleChange } = await openShareMenu([{ code: 1000 }, linked], {
      sectionType: ShareSectionType.Shared,
      editableGroupIds: new Set(['support']),
    });

    expect(screen.getByRole('alert').textContent).toContain(LOAD_FAILED);
    expect(screen.queryByText('General access')).toBeNull();
    expect(personRow().queryByRole('button', { name: 'Can edit' })).toBeNull();
    expect(groupRow().queryByRole('button', { name: 'Can view' })).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    });
    // The same failure can have emptied the list of people.
    expect(onPeopleChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(generalAccess()).toBeTruthy();
    expect(personRow().getByRole('button', { name: 'Can edit' })).toBeTruthy();
    expect(groupRow().getByRole('button', { name: 'Can view' })).toBeTruthy();
  });

  it.each([
    ['on a server without page inheritance', { httpStatus: 404 }],
    ['for a space, which has no parent page', { httpStatus: 200, code: 1008 }],
  ])('keeps the earlier Share menu %s', async (_name, refusal) => {
    await openShareMenu([refusal], { sectionType: ShareSectionType.Shared });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('General access')).toBeTruthy();
    expect(generalAccess()).toBeNull();
    await choose(personRow().getByRole('button', { name: 'Can edit' }), 'Remove access');
    expect(mockRevokePerson).toHaveBeenCalledWith(...PAGE, ['Ben@example.com']);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('keeps members of a public space read-only on a server without page inheritance', async () => {
    await openShareMenu([{ httpStatus: 404 }]);
    expect(personRow().getByText('Can edit')).toBeTruthy();
    expect(personRow().queryByRole('button')).toBeNull();
  });

  it('never lets a single database row change the sharing of its database', async () => {
    await openShareMenu([linked], { disablePersonAccessChanges: true });

    expect(screen.getByText('General access')).toBeTruthy();
    expect(generalAccess()).toBeNull();
    expect(personRow().queryByRole('button')).toBeNull();
    expect(groupRow().queryByRole('button', { name: 'Can view' })).toBeNull();
  });

  it.each([
    [/^Can view/, AccessLevel.ReadOnly],
    [/^Can comment/, AccessLevel.ReadAndComment],
    [/^Full access/, AccessLevel.FullAccess],
    ['No access', null],
  ])('asks before it changes the inherited access of a person to %s', async (item, level) => {
    await openShareMenu([linked]);
    await choose(personRow().getByRole('button', { name: 'Can edit' }), item);

    expect(
      dialog().getByText(`${level === null ? 'Remove' : 'Change'} access for Ben Hall and unlink this page?`)
    ).toBeTruthy();
    await press('Change and unlink');
    expect(mockUpdate.mock.calls).toEqual([
      [...PAGE, 'change', 'v1', { target: { email: 'Ben@example.com' }, access_level: level }],
    ]);
    expect(mockSharePerson).not.toHaveBeenCalled();
    expect(mockRevokePerson).not.toHaveBeenCalled();
  });

  it.each([
    [/^Can edit/, AccessLevel.ReadAndWrite],
    ['No access', null],
  ])('asks before it changes the inherited access of a group to %s', async (item, level) => {
    await openShareMenu([linked]);
    await choose(groupRow().getByRole('button', { name: 'Can view' }), item);

    expect(
      dialog().getByText(`${level === null ? 'Remove' : 'Change'} access for Sales & Support and unlink this page?`)
    ).toBeTruthy();
    await press('Change and unlink');
    expect(mockUpdate.mock.calls).toEqual([
      [...PAGE, 'change', 'v1', { target: { group_id: 'support' }, access_level: level }],
    ]);
    expect(mockShareGroup).not.toHaveBeenCalled();
    expect(mockRevokeGroup).not.toHaveBeenCalled();
  });

  it('does not unlink a page when somebody keeps the access they have', async () => {
    await openShareMenu([linked]);
    await choose(personRow().getByRole('button', { name: 'Can edit' }), /^Can edit/);
    await choose(groupRow().getByRole('button', { name: 'Can view' }), /^Can view/);

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockSharePerson).not.toHaveBeenCalled();
    expect(mockShareGroup).not.toHaveBeenCalled();
  });

  it.each([
    ['a person who was invited to this page', { email: 'BEN@Example.com' }, ['ben@example.com']],
    ['an open invitation', { pending_invitation: true }, []],
  ])('changes %s at once and leaves the page linked', async (_name, overrides, emails) => {
    await openShareMenu([{ ...linked, direct_grants: { emails, group_ids: [] } }], { people: [person(overrides)] });
    const { email } = person(overrides);

    await choose(personRow().getByRole('button', { name: 'Can edit' }), /^Can view/);
    expect(mockSharePerson).toHaveBeenCalledWith(...PAGE, [email], AccessLevel.ReadOnly);
    await choose(personRow().getByRole('button', { name: 'Can edit' }), 'Remove access');
    expect(mockRevokePerson).toHaveBeenCalledWith(...PAGE, [email]);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
