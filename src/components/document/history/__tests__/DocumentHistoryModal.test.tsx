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
    return <div data-testid='history-preview'>{(props.doc as Y.Doc).guid}</div>;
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

jest.mock('@/components/main/app.hooks', () => ({
  useCurrentUser: () => ({ uid: '1' }),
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
    lastEditorProps = null;
    jest.clearAllMocks();

    getCollabHistory.mockResolvedValue([version]);
    previewCollabVersion.mockResolvedValue(new Y.Doc());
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

  it('keeps the preview visible after a failed restore and clears the error when selecting another version', async () => {
    const onOpenChange = jest.fn();

    getCollabHistory.mockResolvedValueOnce([version, { ...version, versionId: 'version-2', name: 'Version 2' }]);
    previewCollabVersion
      .mockResolvedValueOnce(new Y.Doc({ guid: 'first' }))
      .mockResolvedValueOnce(new Y.Doc({ guid: 'second' }));
    revertCollabVersion.mockRejectedValueOnce({ code: 1020, message: 'internal restore diagnostic' });
    render(<DocumentHistoryModal open onOpenChange={onOpenChange} viewId='view-1' />);

    const restore = screen.getByTestId<HTMLButtonElement>('version-history-restore-button');

    await waitFor(() => expect(restore.disabled).toBe(false));
    fireEvent.click(restore);

    await screen.findByText('There was a problem processing data.');
    expect(revertCollabVersion).toHaveBeenCalledWith('view-1', 'version-1');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('history-preview').textContent).toBe('first');
    expect(restore.disabled).toBe(false);

    fireEvent.click(screen.getByText('Version 2'));
    expect(restore.disabled).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
    await screen.findByText('second');
    expect(restore.disabled).toBe(false);
    fireEvent.click(restore);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(revertCollabVersion).toHaveBeenLastCalledWith('view-1', 'version-2');
  });

  it('ignores a late restore error when another preview has replaced the original', async () => {
    let rejectRestore!: (error: Error) => void;

    getCollabHistory.mockResolvedValueOnce([version, { ...version, versionId: 'version-2', name: 'Version 2' }]);
    previewCollabVersion
      .mockResolvedValueOnce(new Y.Doc({ guid: 'first' }))
      .mockResolvedValueOnce(new Y.Doc({ guid: 'second' }));
    revertCollabVersion.mockReturnValueOnce(new Promise<void>((_, reject) => { rejectRestore = reject; }));
    render(<DocumentHistoryModal open onOpenChange={jest.fn()} viewId='view-1' />);

    const restore = screen.getByTestId<HTMLButtonElement>('version-history-restore-button');

    await screen.findByText('first');
    fireEvent.click(restore);
    fireEvent.click(screen.getByText('Version 2'));
    await screen.findByText('second');
    expect(restore.disabled).toBe(true);
    await act(async () => { rejectRestore(new Error('late restore failure')); });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('history-preview').textContent).toBe('second');
    expect(restore.disabled).toBe(false);
  });

  it('leaves the new document open when a restore finishes in the previous document', async () => {
    const onOpenChange = jest.fn();
    let finishRestore!: () => void;

    revertCollabVersion.mockReturnValueOnce(new Promise<void>((resolve) => { finishRestore = resolve; }));
    previewCollabVersion
      .mockResolvedValueOnce(new Y.Doc({ guid: 'first' }))
      .mockResolvedValueOnce(new Y.Doc({ guid: 'second' }));
    const { rerender } = render(<DocumentHistoryModal open onOpenChange={onOpenChange} viewId='view-1' />);

    await screen.findByText('first');
    fireEvent.click(screen.getByTestId('version-history-restore-button'));
    rerender(<DocumentHistoryModal open onOpenChange={onOpenChange} viewId='view-2' />);
    await screen.findByText('second');
    await act(async () => { finishRestore(); });

    expect(getCollabHistory.mock.calls).toEqual([['view-1'], ['view-2']]);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('history-preview').textContent).toBe('second');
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
  });
});
