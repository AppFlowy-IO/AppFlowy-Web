import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

import type { YjsEditor } from '@/application/slate-yjs';
import { ViewPermissionPendingContext } from '@/components/app/contexts/AppNavigationContext';
import { useEditorPreviewId } from '@/components/editor/EditorPreviewContext';

import type { MeetingRecorder } from './meeting-recorder';

export const MeetingRecorderContext = createContext<MeetingRecorder | null>(null);
const noop = () => () => undefined;

export function useMeetingRecording(
  editor: YjsEditor,
  viewId: string | undefined,
  blockId: string,
  transcriptId: string | undefined,
  recordingId: string | undefined,
  editable: boolean,
  hasTranscript: boolean,
  onFinished: () => void,
  enabled = true
) {
  // Feed and history previews can have the same view and block IDs as the live note.
  const workspaceRecorder = useContext(MeetingRecorderContext);
  const permissionPending = useContext(ViewPermissionPendingContext);
  const canEdit = enabled && editable && !permissionPending;
  const recorder = useEditorPreviewId() ? null : workspaceRecorder;
  const subscribe = recorder?.subscribe ?? noop;
  const capturing = useSyncExternalStore(subscribe, () => {
    const target = recorder?.getSnapshot().active;

    return !!target && target.viewId === viewId && target.blockId === blockId;
  });
  const backup = useSyncExternalStore(subscribe, () => {
    const backups = recorder?.getSnapshot().backups;
    const marker = recordingId && backups?.find((entry) => entry.discarded && entry.id === recordingId);
    const backup = marker || backups?.find((entry) => !entry.discarded);

    return backup && backup.viewId === viewId && backup.blockId === blockId ? backup : undefined;
  });

  useEffect(() => {
    if (capturing && !editable && !permissionPending) recorder?.revoke({ viewId });
  }, [capturing, editable, permissionPending, recorder, viewId]);

  useEffect(() => {
    if (backup && canEdit && transcriptId) return recorder?.bindBackup(backup, { editor, transcriptId });
  }, [backup, canEdit, transcriptId, recorder, editor, recordingId]);

  useEffect(() => {
    if (canEdit && viewId && hasTranscript && !capturing && recorder?.consumeSummary(viewId, blockId))
      onFinished();
  }, [canEdit, viewId, blockId, hasTranscript, capturing, recordingId, recorder, onFinished]);

  return { capturing, recovering: canEdit && !!backup && backup.id === recordingId };
}
