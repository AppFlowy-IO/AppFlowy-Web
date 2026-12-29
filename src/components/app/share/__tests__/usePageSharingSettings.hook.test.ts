import { act, renderHook, waitFor } from '@testing-library/react';

import { usePageSharingSettings } from '../PagePermissions';

const mockGetSettings = jest.fn();

jest.mock('@/application/services/domains', () => ({
  AccessService: { getPageSharingSettings: (...args: unknown[]) => mockGetSettings(...args) },
}));

describe('Page sharing policy reads', () => {
  beforeEach(() => {
    mockGetSettings.mockReset();
  });

  it.each([404, 405])('keeps legacy General access for a missing route (%i)', async (httpStatus) => {
    mockGetSettings.mockRejectedValueOnce({ httpStatus });
    const { result } = renderHook(() => usePageSharingSettings('workspace', 'audit', false));

    expect(result.current.showGeneralAccess).toBe(false);
    await waitFor(() => expect(result.current.showGeneralAccess).toBe(true));
    expect(result.current.failed).toBe(false);
    expect(result.current.settings).toBeUndefined();
  });

  it.each([{ httpStatus: 503 }, { httpStatus: 404, code: 1000 }, new Error('timeout')])(
    'hides the audience on an unverified read and permits retry (%#)',
    async (error) => {
      const policy = { mode: 'restricted', space_defaults_blocked: true };

      mockGetSettings.mockResolvedValueOnce(policy).mockRejectedValueOnce(error).mockResolvedValueOnce(policy);
      const { result } = renderHook(() => usePageSharingSettings('workspace', 'audit', false));

      await waitFor(() => expect(result.current.settings).toEqual(policy));
      act(() => result.current.refresh());
      expect(result.current.showGeneralAccess).toBe(false);
      await waitFor(() => expect(result.current.failed).toBe(true));
      expect(result.current.settings).toBeUndefined();
      expect(result.current.showGeneralAccess).toBe(false);
      act(() => result.current.refresh());
      await waitFor(() => expect(result.current.settings).toEqual(policy));
      expect(result.current.failed).toBe(false);
    }
  );

  it('loads the policy during the initial roster request and refreshes when it settles', async () => {
    const policy = { mode: 'inherit', version: 'before', direct_grants: { emails: [], group_ids: [] } };

    mockGetSettings.mockResolvedValueOnce(policy).mockResolvedValueOnce({ ...policy, version: 'after' });
    const { result, rerender } = renderHook((loading) => usePageSharingSettings('workspace', 'audit', loading), {
      initialProps: true,
    });

    await waitFor(() => expect(result.current.settings?.version).toBe('before'));
    rerender(false);
    await waitFor(() => expect(result.current.settings?.version).toBe('after'));
    expect(mockGetSettings).toHaveBeenCalledTimes(2);
  });

  it('never carries a previous page audience into a pending page', async () => {
    mockGetSettings
      .mockResolvedValueOnce({ mode: 'inherit', space_defaults_blocked: false })
      .mockReturnValueOnce(new Promise(() => undefined));
    const { result, rerender } = renderHook(({ page, loading }) => usePageSharingSettings('workspace', page, loading), {
      initialProps: { page: 'public', loading: false },
    });

    await waitFor(() => expect(result.current.showGeneralAccess).toBe(true));
    rerender({ page: 'audit', loading: true });
    expect(result.current.settings).toBeUndefined();
    expect(result.current.showGeneralAccess).toBe(false);
  });
});
