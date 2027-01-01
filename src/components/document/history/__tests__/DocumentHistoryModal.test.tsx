import { expect } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { DocumentHistoryModal } from '../DocumentHistoryModal';

/**
 * Regression test for the "embedded database infinitely loads in Version history" bug.
 *
 * Root cause: the version-history preview rendered an <Editor/> without forwarding
 * `loadView` / `bindViewSync` from the editor context. Embedded databases load their
 * own collab doc via `loadView`; when it was missing, `useDocumentLoader` bailed and
 * the database block spun forever.
 *
 * This test asserts those two functions are passed through to the preview <Editor/>.
 */

// Capture the props the preview Editor is rendered with.
let lastEditorProps: Record<string, unknown> | null = null;

jest.mock('@/components/editor', () => ({
  Editor: (props: Record<string, unknown>) => {
    lastEditorProps = props;
    return null;
  },
}));

jest.mock('@/components/_shared/progress/ComponentLoading', () => () => null);
jest.mock('@/components/app/hooks/useServerInfo', () => ({ useIsOfficialHosted: () => false }));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const loadView = jest.fn();
const bindViewSync = jest.fn();
const loadViewMeta = jest.fn();
const createRow = jest.fn();
const getViewIdFromDatabaseId = jest.fn();
const getMentionUser = jest.fn();
const loadDatabaseRelations = jest.fn();

const getCollabHistory = jest.fn();
const previewCollabVersion = jest.fn();
const revertCollabVersion = jest.fn();

jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({
    loadViewMeta,
    createRow,
    getViewIdFromDatabaseId,
    loadView,
    bindViewSync,
  }),
  useCollabHistory: () => ({ getCollabHistory, previewCollabVersion, revertCollabVersion }),
  useGetSubscriptions: () => jest.fn(),
  useCurrentWorkspaceId: () => 'workspace-1',
  useEventEmitter: () => ({ on: jest.fn(), off: jest.fn() }),
  useGetMentionUser: () => getMentionUser,
  useLoadDatabaseRelations: () => loadDatabaseRelations,
}));

jest.mock('@/components/app/hooks/useSubscriptionPlan', () => ({
  useSubscriptionPlan: () => ({ isPro: false }),
}));

let mockCurrentUid = '1';

jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => ({ uid: mockCurrentUid }),
}));

describe('DocumentHistoryModal version preview', () => {
  const version = {
    versionId: 'version-1',
    parentId: null,
    name: 'Version 1',
    createdAt: new Date('2026-05-21T09:38:06Z'),
    deletedAt: null,
    editors: [1],
  };

  beforeEach(() => {
    mockCurrentUid = '1';
    lastEditorProps = null;
    jest.clearAllMocks();

    getCollabHistory.mockResolvedValue([version]);
    previewCollabVersion.mockResolvedValue(new Y.Doc());
  });

  it.each(['1', '123456789012345664'])('shows only versions edited by the current user %s', async (uid) => {
    mockCurrentUid = uid;
    getCollabHistory.mockResolvedValue([
      { ...version, versionId: 'solo', editors: [Number(uid)] },
      { ...version, versionId: 'joint', editors: [2, Number(uid)] },
      { ...version, versionId: 'other', editors: [2] },
      { ...version, versionId: 'unknown', editors: [] },
    ]);
    render(<DocumentHistoryModal open onOpenChange={jest.fn()} viewId='view-1' />);

    await screen.findByTestId('version-history-item-other');
    fireEvent.keyDown(screen.getByRole('button', { name: 'versionHistory.filter' }), { key: 'ArrowDown' });

    const onlyYours = await screen.findByRole('menuitem', { name: 'versionHistory.onlyYours' });

    fireEvent.click(onlyYours);
    expect(screen.getByTestId('version-history-item-solo')).toBeTruthy();
    expect(screen.getByTestId('version-history-item-joint')).toBeTruthy();
    expect(screen.queryByTestId('version-history-item-other')).toBeNull();
    expect(screen.queryByTestId('version-history-item-unknown')).toBeNull();

    fireEvent.click(onlyYours);
    expect(screen.getByTestId('version-history-item-other')).toBeTruthy();
    expect(screen.getByTestId('version-history-item-unknown')).toBeTruthy();
  });

  it('shows a public preview error and only enables Restore after retrying the selected version', async () => {
    previewCollabVersion.mockRejectedValueOnce({ code: -2, message: 'missing collab' });
    render(<DocumentHistoryModal open onOpenChange={jest.fn()} viewId='view-1' />);

    const restore = screen.getByTestId<HTMLButtonElement>('version-history-restore-button');
    const alert = await screen.findByRole('alert');

    expect(alert.textContent).toContain("We couldn't find this content.");
    expect(alert.textContent).not.toContain('missing collab');
    expect(restore.disabled).toBe(true);
    fireEvent.click(restore);
    expect(revertCollabVersion).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'button.retry' }));
    await waitFor(() => expect(restore.disabled).toBe(false));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(previewCollabVersion).toHaveBeenCalledTimes(2);
    expect(previewCollabVersion.mock.calls[1]).toEqual(previewCollabVersion.mock.calls[0]);
    expect(getCollabHistory).toHaveBeenCalledTimes(1);
    expect(lastEditorProps?.readOnly).toBe(true);
  });

  it('disables Restore while switching versions and ignores a late failure after returning to a cached version', async () => {
    let rejectPreview!: (error: Error) => void;
    const pending = new Promise<Y.Doc>((_, reject) => { rejectPreview = reject; });

    getCollabHistory.mockResolvedValueOnce([version, { ...version, versionId: 'version-2', name: 'Version 2' }]);
    previewCollabVersion.mockResolvedValueOnce(new Y.Doc()).mockReturnValueOnce(pending);
    render(<DocumentHistoryModal open onOpenChange={jest.fn()} viewId='view-1' />);

    const restore = screen.getByTestId<HTMLButtonElement>('version-history-restore-button');

    await waitFor(() => expect(restore.disabled).toBe(false));
    fireEvent.click(screen.getByText('Version 2'));
    expect(restore.disabled).toBe(true);
    fireEvent.click(screen.getByText('Version 1'));
    await act(async () => { rejectPreview(new Error('stale preview')); });
    expect(restore.disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(previewCollabVersion).toHaveBeenCalledTimes(2);
  });

  it('only shows the empty state once history finishes loading and keeps Restore disabled', async () => {
    let finish!: () => void;

    getCollabHistory.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve([]); }));
    render(<DocumentHistoryModal open onOpenChange={jest.fn()} viewId='view-1' />);
    expect(screen.queryByText('versionHistory.noVersions')).toBeNull();
    finish();
    expect(await screen.findByText('versionHistory.noVersions')).toBeTruthy();
    expect(previewCollabVersion).not.toHaveBeenCalled();
    expect(screen.getByTestId<HTMLButtonElement>('version-history-restore-button').disabled).toBe(true);
  });

  it('treats an empty preview response as a recoverable error', async () => {
    previewCollabVersion.mockResolvedValueOnce(undefined);
    render(<DocumentHistoryModal open onOpenChange={jest.fn()} viewId='view-1' />);

    await screen.findByRole('alert');
    expect(screen.getByTestId<HTMLButtonElement>('version-history-restore-button').disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'button.retry' })).toBeTruthy();
  });

  it('shows public guidance when loading history rejects with an API error object', async () => {
    getCollabHistory.mockRejectedValueOnce({ code: 1054, message: 'internal history diagnostic' });

    render(<DocumentHistoryModal open onOpenChange={jest.fn()} viewId='view-1' />);

    await screen.findByText("AppFlowy isn't available right now. Try again later.");
    expect(screen.queryByText('[object Object]')).toBeNull();
    expect(screen.queryByText('internal history diagnostic')).toBeNull();
  });

  it('leaves the selected version open on cancel and restores only after confirmation', async () => {
    const onOpenChange = jest.fn();

    render(<DocumentHistoryModal open onOpenChange={onOpenChange} viewId='view-1' />);

    const restore = screen.getByTestId<HTMLButtonElement>('version-history-restore-button');

    await waitFor(() => expect(restore.disabled).toBe(false));
    fireEvent.click(restore);
    expect(revertCollabVersion).not.toHaveBeenCalled();
    expect(screen.getByText('versionHistory.confirmRestoreTitle')).toBeTruthy();
    expect(screen.getByText('versionHistory.confirmRestoreDescription')).toBeTruthy();
    fireEvent.click(screen.getByText('button.cancel'));
    await waitFor(() => expect(screen.queryByTestId('version-history-confirm-restore')).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(revertCollabVersion).not.toHaveBeenCalled();

    fireEvent.click(restore);
    fireEvent.click(screen.getByTestId('version-history-confirm-restore'));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(revertCollabVersion).toHaveBeenCalledTimes(1);
    expect(revertCollabVersion).toHaveBeenCalledWith('view-1', 'version-1');
  });

  it('dismisses the pending confirmation if the open history changes pages', async () => {
    const onOpenChange = jest.fn();
    const { rerender } = render(<DocumentHistoryModal open onOpenChange={onOpenChange} viewId='view-1' />);
    const restore = screen.getByTestId<HTMLButtonElement>('version-history-restore-button');

    await waitFor(() => expect(restore.disabled).toBe(false));
    fireEvent.click(restore);
    expect(screen.getByTestId('version-history-confirm-restore')).toBeTruthy();

    rerender(<DocumentHistoryModal open onOpenChange={onOpenChange} viewId='view-2' />);
    await waitFor(() => expect(previewCollabVersion).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('version-history-confirm-restore')).toBeNull());
    expect(revertCollabVersion).not.toHaveBeenCalled();
  });

  it('keeps the dialog open and shows public guidance when restoring fails', async () => {
    const onOpenChange = jest.fn();

    revertCollabVersion.mockRejectedValueOnce({ code: 1020, message: 'internal restore diagnostic' });
    render(<DocumentHistoryModal open onOpenChange={onOpenChange} viewId='view-1' />);

    const restore = screen.getByTestId<HTMLButtonElement>('version-history-restore-button');

    await waitFor(() => expect(restore.disabled).toBe(false));
    fireEvent.click(restore);
    fireEvent.click(screen.getByTestId('version-history-confirm-restore'));

    await screen.findByText('There was a problem processing data.');
    expect(revertCollabVersion).toHaveBeenCalledWith('view-1', 'version-1');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('forwards loadView and bindViewSync to the preview Editor so embedded databases can load', async () => {
    render(
      <DocumentHistoryModal
        open
        onOpenChange={jest.fn()}
        viewId="view-1"
        view={{ name: 'Project Tracker 2', icon: null }}
      />
    );

    await waitFor(() => {
      expect(lastEditorProps).not.toBeNull();
    });

    // The regression: these were previously omitted, leaving embedded databases
    // stuck on an infinite loading spinner.
    expect(lastEditorProps?.loadView).toBe(loadView);
    expect(lastEditorProps?.bindViewSync).toBe(bindViewSync);

    // The rest of the editor context should still be forwarded.
    expect(lastEditorProps?.loadViewMeta).toBe(loadViewMeta);
    expect(lastEditorProps?.createRow).toBe(createRow);
    expect(lastEditorProps?.getViewIdFromDatabaseId).toBe(getViewIdFromDatabaseId);
    expect(lastEditorProps?.loadDatabaseRelations).toBe(loadDatabaseRelations);
    expect(lastEditorProps?.readOnly).toBe(true);
    expect(lastEditorProps?.preview).toBe(true);
  });
});
