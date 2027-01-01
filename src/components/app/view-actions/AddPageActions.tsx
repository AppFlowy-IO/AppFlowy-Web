import { ReactNode, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { View, ViewLayout } from '@/application/types';
import { isDatabaseLayout } from '@/application/view-utils';
import { ReactComponent as MeetingNoteSvg } from '@/assets/icons/meeting_note.svg';
import { ReactComponent as UploadIcon } from '@/assets/icons/upload.svg';
import { DatabaseViewCreationItem } from '@/components/_shared/DatabaseViewCreationItem';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { ViewIcon } from '@/components/_shared/view-icon';
import { buildInitialAIChatSettings } from '@/components/ai-chat/chat-settings';
import { isSpaceView } from '@/components/ai-chat/rag-scope';
import {
  useAIEnabled,
  useAppOperations,
  useCurrentWorkspaceId,
  useOpenPageModal,
  useToView,
} from '@/components/app/app.hooks';
import { useDashboardCreationGate } from '@/components/app/hooks/useDashboardCreationGate';
import { useDatabaseViewCreation } from '@/components/app/hooks/useDatabaseViewCreation';
import { useMeetingDatabaseCreation } from '@/components/app/hooks/useMeetingDatabaseCreation';
import { useAnchoredViewPrompt } from '@/components/feature-prompts/anchored-view-prompt';
import { DropdownMenuGroup } from '@/components/ui/dropdown-menu';
import { getErrorMessage } from '@/utils/errors';

function AddPageActions({
  view,
  onImportClick,
  onClose,
}: {
  view: View;
  onImportClick?: (view: View) => void;
  onClose?: () => void;
}) {
  const { t } = useTranslation();
  const { addPage, getSubscriptions } = useAppOperations();
  const openPageModal = useOpenPageModal();
  const toView = useToView();
  const aiEnabled = useAIEnabled();
  const { available: canCreateDashboard } = useDashboardCreationGate();
  const currentWorkspaceId = useCurrentWorkspaceId();
  const { create: createMeeting, canCreateIn } = useMeetingDatabaseCreation();
  const confirmViewCreation = useAnchoredViewPrompt();
  const { getAction, checkCreation } = useDatabaseViewCreation({
    getSubscriptions,
    workspaceId: currentWorkspaceId,
  });
  const checkCreationRef = useLatest(checkCreation);
  const lastChildViewId = view.children?.[view.children.length - 1]?.view_id;
  const allowCreation = useCallback(
    async (layout: ViewLayout) => {
      if (!checkCreationRef.current(layout, onClose)) return false;
      if (!isDatabaseLayout(layout)) return true;
      const confirmation = confirmViewCreation();

      // The reminder can outlive the menu and the connection that allowed the click.
      if (typeof confirmation === 'boolean') return confirmation;
      return (await confirmation) && checkCreationRef.current(layout);
    },
    [checkCreationRef, confirmViewCreation, onClose]
  );
  const handleAddPage = useCallback(
    async (layout: ViewLayout, name?: string) => {
      if (!addPage) return;
      if (layout === ViewLayout.AIChat && !aiEnabled) return;
      if (!(await allowCreation(layout))) return;

      const loadingToastId = toast.loading(t('document.creating'));

      try {
        // Append after the last child so the new page appears at the bottom.
        // When prev_view_id is omitted the backend prepends (inserts at index 0).
        const response = await addPage(view.view_id, {
          layout,
          name,
          prev_view_id: lastChildViewId,
          // A sidebar child is a full page even when the parent is a document.
          ...(layout === ViewLayout.Dashboard ? { is_embedded: false } : {}),
        });

        if (layout === ViewLayout.AIChat && currentWorkspaceId) {
          try {
            const [{ ChatRequest }, { getAxiosInstance }] = await Promise.all([
              import('@/components/chat/request'),
              import('@/application/services/js-services/http'),
            ]);
            const axiosInstance = getAxiosInstance();

            if (!axiosInstance) {
              throw new Error('Missing axios instance');
            }

            const request = new ChatRequest(currentWorkspaceId, response.view_id, axiosInstance);
            const scopedParent = isSpaceView(view) ? view : await request.getView(view.view_id);
            const initialSettings = buildInitialAIChatSettings({ parent: scopedParent });

            if (Object.keys(initialSettings).length > 0) {
              await request.initializeChatSettings(initialSettings);
            }
          } catch {
            toast.error(
              t('search.updateAIChatSettingsFailed', {
                defaultValue: 'AI chat was created, but the context could not be attached',
              })
            );
          }
        }

        if (layout === ViewLayout.Document) {
          void openPageModal?.(response.view_id);
        } else {
          void toView(response.view_id);
        }

        toast.dismiss(loadingToastId);
      } catch (e: unknown) {
        toast.dismiss(loadingToastId);
        toast.error(getErrorMessage(e, 'Failed to create page'));
      }
    },
    [addPage, allowCreation, aiEnabled, currentWorkspaceId, lastChildViewId, openPageModal, t, toView, view]
  );

  const actions: {
    label: string;
    icon: ReactNode;
    testId?: string;
    layout?: ViewLayout;
    onSelect: () => void | Promise<void>;
  }[] = useMemo(
    () => [
      {
        label: t('document.menuName'),
        icon: <ViewIcon layout={ViewLayout.Document} size={'small'} />,
        testId: 'add-document-button',
        onSelect: () => {
          void handleAddPage(ViewLayout.Document, t('menuAppHeader.defaultNewPageName'));
        },
      },
      {
        label: t('grid.menuName'),
        icon: <ViewIcon layout={ViewLayout.Grid} size={'small'} />,
        testId: 'add-grid-button',
        onSelect: () => {
          void handleAddPage(ViewLayout.Grid, t('document.plugins.database.newDatabase'));
        },
      },
      {
        label: t('board.menuName'),
        icon: <ViewIcon layout={ViewLayout.Board} size={'small'} />,
        onSelect: () => {
          void handleAddPage(ViewLayout.Board, t('document.plugins.database.newDatabase'));
        },
      },
      {
        label: t('calendar.menuName'),
        icon: <ViewIcon layout={ViewLayout.Calendar} size={'medium'} />,
        onSelect: () => {
          void handleAddPage(ViewLayout.Calendar, t('document.plugins.database.newDatabase'));
        },
      },
      {
        label: t('timeline.menuName', { defaultValue: 'Timeline' }),
        icon: <ViewIcon layout={ViewLayout.Timeline} size={'medium'} />,
        testId: 'add-timeline-page-button',
        layout: ViewLayout.Timeline,
        onSelect: () => {
          void handleAddPage(ViewLayout.Timeline, t('document.plugins.database.newDatabase'));
        },
      },
      ...(canCreateDashboard
        ? [
            {
              label: t('dashboard.menuName', { defaultValue: 'Dashboard' }),
              icon: <ViewIcon layout={ViewLayout.Dashboard} size={'medium'} />,
              testId: 'add-dashboard-page-button',
              layout: ViewLayout.Dashboard,
              onSelect: () => handleAddPage(ViewLayout.Dashboard, t('document.plugins.database.newDatabase')),
            },
          ]
        : []),
      ...(aiEnabled
        ? [
            {
              label: t('chat.newChat'),
              icon: <ViewIcon layout={ViewLayout.AIChat} size={'small'} />,
              testId: 'add-ai-chat-button',
              onSelect: () => {
                void handleAddPage(ViewLayout.AIChat, t('menuAppHeader.defaultNewPageName'));
              },
            },
          ]
        : []),
      {
        label: t('chart.menuName'),
        icon: <ViewIcon layout={ViewLayout.Chart} size={'small'} />,
        testId: 'add-chart-button',
        layout: ViewLayout.Chart,
        onSelect: () => {
          void handleAddPage(ViewLayout.Chart, t('document.plugins.database.newDatabase'));
        },
      },
      {
        label: t('form.menuName'),
        icon: <ViewIcon layout={ViewLayout.Form} size={'small'} />,
        testId: 'add-form-button',
        layout: ViewLayout.Form,
        onSelect: () => handleAddPage(ViewLayout.Form, t('document.plugins.database.newDatabase')),
      },
      {
        label: t('list.menuName'),
        icon: <ViewIcon layout={ViewLayout.List} size={'small'} />,
        testId: 'add-list-button',
        onSelect: () => {
          void handleAddPage(ViewLayout.List, t('document.plugins.database.newDatabase'));
        },
      },
      {
        label: t('gallery.menuName'),
        icon: <ViewIcon layout={ViewLayout.Gallery} size={'small'} />,
        testId: 'add-gallery-button',
        onSelect: () => {
          void handleAddPage(ViewLayout.Gallery, t('document.plugins.database.newDatabase'));
        },
      },
      {
        label: t('feed.menuName'),
        icon: <ViewIcon layout={ViewLayout.Feed} size={'small'} />,
        testId: 'add-feed-button',
        onSelect: () => {
          void handleAddPage(ViewLayout.Feed, t('document.plugins.database.newDatabase'));
        },
      },
      ...(canCreateIn(view)
        ? [
            {
              label: t('meetings.meetingNoteDatabase'),
              icon: (
                <MeetingNoteSvg
                  aria-hidden='true'
                  data-testid='meeting-note-database-icon'
                  className='h-5 w-5 text-icon-primary'
                />
              ),
              testId: 'add-meeting-database-button',
              layout: ViewLayout.Grid,
              onSelect: async () => {
                if (!(await allowCreation(ViewLayout.Grid))) return;
                const loading = toast.loading(t('document.creating'));
                let created = false;

                try {
                  const source = await createMeeting(view, t('meetings.meetingNoteDatabase'));

                  if (!source) return;
                  created = true;
                  await toView(source.id);
                } catch (error) {
                  toast.error(
                    created
                      ? t('meetings.actionError')
                      : getErrorMessage(error, t('settings.meetingNotes.creationFailed'))
                  );
                } finally {
                  toast.dismiss(loading);
                }
              },
            },
          ]
        : []),
      {
        label: t('moreAction.import'),
        icon: <UploadIcon className='h-5 w-5 text-icon-primary' />,
        testId: 'add-import-button',
        onSelect: () => {
          onImportClick?.(view);
        },
      },
    ],
    [aiEnabled, canCreateDashboard, handleAddPage, t, onImportClick, view, canCreateIn, allowCreation, createMeeting, toView]
  );

  return (
    <DropdownMenuGroup>
      {actions.map((action) => (
        <DatabaseViewCreationItem
          key={action.label}
          layout={action.layout}
          action={getAction(action.layout)}
          data-testid={action.testId}
          onSelect={() => void action.onSelect()}
        >
          {action.icon}
          {action.label}
        </DatabaseViewCreationItem>
      ))}
    </DropdownMenuGroup>
  );
}

export default AddPageActions;
