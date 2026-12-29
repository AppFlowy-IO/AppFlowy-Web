import { act, renderHook, waitFor } from '@testing-library/react';

import { db } from '@/application/db';
import { WorkspaceService } from '@/application/services/domains';
import { MentionablePerson, MentionPersonRole } from '@/application/types';
import { useCurrentWorkspaceIdOptional } from '@/components/app/app.hooks';
import {
  getMentionableUserIndex,
  loadMentionableUsers,
  peekMentionableUsers,
  useMentionableUsers,
  useMentionableUsersWithAutoFetch,
} from '@/components/database/components/cell/person/useMentionableUsers';
import {
  clearMentionLocalIndex,
  getMentionLocalSnapshot,
  setMentionIndexSources,
} from '@/components/editor/components/panels/mention-panel/mentionLocalIndex';

jest.mock('@/application/db', () => ({
  db: {
    workspace_member_profiles: {
      bulkPut: jest.fn(),
      where: jest.fn(),
    },
  },
}));

jest.mock('@/application/services/domains', () => ({
  WorkspaceService: {
    getMentionableUsers: jest.fn(),
  },
}));

jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceIdOptional: jest.fn(),
}));

const mockWorkspaceService = WorkspaceService as jest.Mocked<typeof WorkspaceService>;
const mockUseCurrentWorkspaceIdOptional = useCurrentWorkspaceIdOptional as jest.MockedFunction<
  typeof useCurrentWorkspaceIdOptional
>;
const mockProfiles = db.workspace_member_profiles as unknown as {
  bulkPut: jest.Mock;
  where: jest.Mock;
};

function person(uid: string | number, name: string): MentionablePerson {
  return {
    uid,
    avatar_url: null,
    cover_image_url: null,
    custom_image_url: null,
    description: null,
    email: `${name.toLowerCase()}@example.com`,
    name,
    role: MentionPersonRole.Member,
    person_id: name.toLowerCase(),
    invited: false,
    last_mentioned_at: null,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });

  return { promise, resolve };
}

describe('getMentionableUserIndex', () => {
  it('indexes exact UIDs once per shared member snapshot', () => {
    const users = [person('9007199254740993', 'Nathan'), person('9007199254740994', 'Eva')];
    const first = getMentionableUserIndex(users);
    const second = getMentionableUserIndex(users);

    expect(second).toBe(first);
    expect(first.get('9007199254740993')?.name).toBe('Nathan');
    expect(first.get('9007199254740994')?.name).toBe('Eva');
  });

  it('omits already-rounded unsafe numeric identifiers', () => {
    const unsafe = person(Number.MAX_SAFE_INTEGER + 1, 'Legacy');

    expect(getMentionableUserIndex([unsafe])).toEqual(new Map());
  });
});

describe('useMentionableUsersWithAutoFetch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  it('updates an already mounted search when an attribution cell refreshes the roster', async () => {
    const workspaceId = 'already-mounted-search';
    const nathan = person('101', 'Nathan');
    const users = [nathan, person('102', 'Eva')];
    const toArray = jest.fn().mockResolvedValue([nathan]);
    const equals = jest.fn(() => ({ delete: jest.fn().mockResolvedValue(undefined), toArray }));

    localStorage.setItem(`af_mentionable_users_synced_at:${workspaceId}`, String(Date.now()));
    mockUseCurrentWorkspaceIdOptional.mockReturnValue(workspaceId);
    mockProfiles.where.mockReturnValue({ equals });
    mockProfiles.bulkPut.mockResolvedValue(undefined);
    mockWorkspaceService.getMentionableUsers.mockResolvedValue(users);

    const search = renderHook(() => useMentionableUsersWithAutoFetch(true));

    await waitFor(() => expect(search.result.current.usersByUid.has('101')).toBe(true));
    const cell = renderHook(() => useMentionableUsersWithAutoFetch(true, '102'));

    await waitFor(() => expect(cell.result.current.usersByUid.has('102')).toBe(true));
    expect(search.result.current.users).toBe(users);
    expect(search.result.current.usersByUid).toBe(cell.result.current.usersByUid);
    expect(mockWorkspaceService.getMentionableUsers).toHaveBeenCalledTimes(1);
  });

  it('keeps a late disk read from overwriting a newer forced refresh', async () => {
    const workspaceId = 'slow-disk';
    const disk = createDeferred<MentionablePerson[]>();
    const equals = jest.fn(() => ({ delete: jest.fn().mockResolvedValue(undefined), toArray: () => disk.promise }));
    const users = [person('102', 'Eva')];

    localStorage.setItem(`af_mentionable_users_synced_at:${workspaceId}`, String(Date.now()));
    mockUseCurrentWorkspaceIdOptional.mockReturnValue(workspaceId);
    mockProfiles.where.mockReturnValue({ equals });
    mockProfiles.bulkPut.mockResolvedValue(undefined);
    mockWorkspaceService.getMentionableUsers.mockResolvedValue(users);

    const search = renderHook(() => useMentionableUsersWithAutoFetch(true));
    const names = loadMentionableUsers(workspaceId);
    const picker = renderHook(() => useMentionableUsers());

    await act(async () => { await picker.result.current.fetchUsers(true); });
    await act(async () => {
      disk.resolve([person('101', 'Nathan')]);
      await names;
    });
    expect(search.result.current.users).toBe(users);
    expect(peekMentionableUsers(workspaceId)).toBe(users);
    await expect(names).resolves.toBe(users);
    expect(mockWorkspaceService.getMentionableUsers).toHaveBeenCalledTimes(1);
  });

  it('does not refresh repeatedly for a missing actor or wake disabled readers', async () => {
    const workspaceId = 'missing-author';
    const equals = jest.fn(() => ({ delete: jest.fn().mockResolvedValue(undefined), toArray: async () => [] }));
    const users = [person('101', 'Nathan')];

    mockUseCurrentWorkspaceIdOptional.mockReturnValue(workspaceId);
    mockProfiles.where.mockReturnValue({ equals });
    mockProfiles.bulkPut.mockResolvedValue(undefined);
    mockWorkspaceService.getMentionableUsers.mockResolvedValue(users);

    const disabled = renderHook(() => useMentionableUsersWithAutoFetch(false));
    const initial = disabled.result.current;

    expect(mockProfiles.where).not.toHaveBeenCalled();
    const reader = renderHook(() => useMentionableUsersWithAutoFetch(true, '102'));

    await waitFor(() => expect(reader.result.current.users).toBe(users));
    reader.rerender();
    expect(mockWorkspaceService.getMentionableUsers).toHaveBeenCalledTimes(1);
    expect(disabled.result.current).toBe(initial);
  });

  it('keeps partial profiles visible to concurrent readers after an offline refresh', async () => {
    const workspaceId = 'offline-profiles';
    const profile = person('101', 'Nathan');
    const toArray = jest.fn().mockResolvedValue([profile]);
    const equals = jest.fn(() => ({ toArray }));
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    mockUseCurrentWorkspaceIdOptional.mockReturnValue(workspaceId);
    mockProfiles.where.mockReturnValue({ equals });
    mockWorkspaceService.getMentionableUsers.mockRejectedValue(new Error('offline'));
    try {
      const search = renderHook(() => useMentionableUsersWithAutoFetch(true));
      const picker = renderHook(() => useMentionableUsersWithAutoFetch(true));

      await waitFor(() => {
        expect(search.result.current.loading).toBe(false);
        expect(picker.result.current.loading).toBe(false);
      });
      expect(search.result.current.users).toEqual([profile]);
      expect(picker.result.current.users).toBe(search.result.current.users);
      expect(peekMentionableUsers(workspaceId)).toEqual([]);
      expect(toArray).toHaveBeenCalledTimes(1);
      expect(mockWorkspaceService.getMentionableUsers).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it('switches workspaces without exposing the previous roster, even for one render', async () => {
    const equals = jest.fn(() => ({ delete: jest.fn().mockResolvedValue(undefined), toArray: async () => [] }));
    const first = [person('101', 'Nathan')];
    const second = [person('102', 'Eva')];
    const refresh = createDeferred<MentionablePerson[]>();

    mockProfiles.where.mockReturnValue({ equals });
    mockProfiles.bulkPut.mockResolvedValue(undefined);
    mockWorkspaceService.getMentionableUsers
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
      .mockReturnValueOnce(refresh.promise);
    await loadMentionableUsers('workspace-a');
    await loadMentionableUsers('workspace-b');
    mockUseCurrentWorkspaceIdOptional.mockReturnValue('workspace-a');
    const rendered: MentionablePerson[][] = [];
    const reader = renderHook(() => {
      const { users } = useMentionableUsersWithAutoFetch(true);

      rendered.push(users);
    });

    expect(rendered.pop()).toBe(first);
    const picker = renderHook(() => useMentionableUsers());

    act(() => { void picker.result.current.fetchUsers(true); });
    mockUseCurrentWorkspaceIdOptional.mockReturnValue('workspace-b');
    reader.rerender();
    await act(async () => {
      refresh.resolve([person('103', 'Bob')]);
      await refresh.promise;
    });
    expect(rendered).toEqual([second]);
  });

  it('shares a pending refresh with a picker opened after loading an incomplete disk roster', async () => {
    // The viewer's own profile is hydrated into the table at workspace load,
    // before the member list was ever fetched: that is not a member list.
    const workspaceId = 'partial-workspace';
    const nathan = person('9007199254740993', 'Nathan');
    const users = [nathan, person('9007199254740994', 'Eva')];
    const apiRefresh = createDeferred<MentionablePerson[]>();
    const toArray = jest
      .fn()
      .mockResolvedValue([{ ...nathan, workspace_id: workspaceId, user_uuid: nathan.person_id, updated_at: Date.now() }]);
    const equals = jest.fn(() => ({ delete: jest.fn().mockResolvedValue(undefined), toArray }));

    mockUseCurrentWorkspaceIdOptional.mockReturnValue(workspaceId);
    mockProfiles.where.mockReturnValue({ equals });
    mockProfiles.bulkPut.mockResolvedValue(undefined);
    mockWorkspaceService.getMentionableUsers.mockReturnValue(apiRefresh.promise);

    const first = renderHook(() => useMentionableUsersWithAutoFetch(true));

    await waitFor(() => {
      expect(mockWorkspaceService.getMentionableUsers).toHaveBeenCalledTimes(1);
      expect(first.result.current.users.map((user) => user.name)).toEqual(['Nathan']);
    });
    const picker = renderHook(() => useMentionableUsersWithAutoFetch(true));
    const names = loadMentionableUsers(workspaceId);

    expect(picker.result.current.loading).toBe(true);
    expect(peekMentionableUsers(workspaceId)).toEqual([]);
    await act(async () => {
      apiRefresh.resolve(users);
      await apiRefresh.promise;
    });
    await expect(names).resolves.toBe(users);
    expect(first.result.current.users).toBe(users);
    expect(picker.result.current.usersByUid.get('9007199254740994')?.name).toBe('Eva');
    expect(picker.result.current.loading).toBe(false);
    expect(toArray).toHaveBeenCalledTimes(1);
    expect(mockWorkspaceService.getMentionableUsers).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(localStorage.getItem(`af_mentionable_users_synced_at:${workspaceId}`)).not.toBeNull();
    });
  });

  it('trusts the table while the full list was fetched within the TTL', async () => {
    const workspaceId = 'synced-workspace';
    const nathan = person('9007199254740993', 'Nathan');
    const toArray = jest
      .fn()
      .mockResolvedValue([{ ...nathan, workspace_id: workspaceId, user_uuid: nathan.person_id, updated_at: 0 }]);
    const equals = jest.fn(() => ({ delete: jest.fn().mockResolvedValue(undefined), toArray }));

    localStorage.setItem(`af_mentionable_users_synced_at:${workspaceId}`, String(Date.now()));
    mockUseCurrentWorkspaceIdOptional.mockReturnValue(workspaceId);
    mockProfiles.where.mockReturnValue({ equals });

    const { result } = renderHook(() => useMentionableUsersWithAutoFetch(true));

    await waitFor(() => {
      expect(result.current.users.map((user) => user.name)).toEqual(['Nathan']);
      expect(result.current.loading).toBe(false);
    });
    expect(mockWorkspaceService.getMentionableUsers).not.toHaveBeenCalled();
  });

  it('shares concurrent disk and API refreshes across consumers', async () => {
    const diskLoad = createDeferred<never[]>();
    const apiRefresh = createDeferred<MentionablePerson[]>();
    const toArray = jest.fn().mockReturnValue(diskLoad.promise);
    const deleteProfiles = jest.fn().mockResolvedValue(undefined);
    const equals = jest.fn(() => ({ delete: deleteProfiles, toArray }));
    const users = [person('9007199254740993', 'Nathan')];

    mockUseCurrentWorkspaceIdOptional.mockReturnValue('concurrent-workspace');
    mockProfiles.where.mockReturnValue({ equals });
    mockProfiles.bulkPut.mockResolvedValue(undefined);
    mockWorkspaceService.getMentionableUsers.mockReturnValue(apiRefresh.promise);

    const first = renderHook(() => useMentionableUsersWithAutoFetch(true));
    const second = renderHook(() => useMentionableUsersWithAutoFetch(true));

    await waitFor(() => {
      expect(toArray).toHaveBeenCalledTimes(1);
      expect(first.result.current.loading).toBe(true);
    });

    await act(async () => {
      diskLoad.resolve([]);
      await diskLoad.promise;
    });

    await waitFor(() => {
      expect(mockWorkspaceService.getMentionableUsers).toHaveBeenCalledTimes(1);
      expect(first.result.current.loading).toBe(true);
    });

    await act(async () => {
      apiRefresh.resolve(users);
      await apiRefresh.promise;
    });

    await waitFor(() => {
      expect(first.result.current.users).toBe(users);
      expect(first.result.current.loading).toBe(false);
      expect(second.result.current.users).toBe(users);
      expect(deleteProfiles).toHaveBeenCalledTimes(1);
      expect(mockProfiles.bulkPut).toHaveBeenCalledTimes(1);
    });
  });
});

describe('mentionable users in the mention picker’s local candidates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    clearMentionLocalIndex();
  });

  it('gives every roster it caches, from the API or a fresh disk copy, to the local index', async () => {
    const workspaceId = 'roster-workspace';
    const users = [person('9007199254740993', 'Nathan'), person('9007199254740994', 'Eva')];
    const equals = jest.fn(() => ({ delete: jest.fn().mockResolvedValue(undefined), toArray: jest.fn().mockResolvedValue([]) }));

    mockProfiles.where.mockReturnValue({ equals });
    mockProfiles.bulkPut.mockResolvedValue(undefined);
    mockWorkspaceService.getMentionableUsers.mockResolvedValue(users);
    setMentionIndexSources(workspaceId, { outline: [] });

    await expect(loadMentionableUsers(workspaceId)).resolves.toBe(users);
    expect(getMentionLocalSnapshot(workspaceId).people).toBe(users);

    const diskWorkspaceId = 'roster-disk-workspace';
    const nathan = person('9007199254740993', 'Nathan');
    const diskEquals = jest.fn(() => ({
      delete: jest.fn().mockResolvedValue(undefined),
      toArray: jest
        .fn()
        .mockResolvedValue([{ ...nathan, workspace_id: diskWorkspaceId, user_uuid: nathan.person_id, updated_at: 0 }]),
    }));

    localStorage.setItem(`af_mentionable_users_synced_at:${diskWorkspaceId}`, String(Date.now()));
    mockProfiles.where.mockReturnValue({ equals: diskEquals });

    // Loaded before the app gives the workspace's outline: kept until it does.
    await loadMentionableUsers(diskWorkspaceId);
    setMentionIndexSources(diskWorkspaceId, { outline: [] });
    expect(getMentionLocalSnapshot(diskWorkspaceId).people.map((user) => user.name)).toEqual(['Nathan']);
  });
});
