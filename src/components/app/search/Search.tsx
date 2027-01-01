import { Dialog, InputBase } from '@mui/material';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { View, ViewLayout } from '@/application/types';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as SearchIcon } from '@/assets/icons/search.svg';
import { notify } from '@/components/_shared/notify';
import { buildInitialAIChatSettings } from '@/components/ai-chat/chat-settings';
import { isSpaceView } from '@/components/ai-chat/rag-scope';
import type { AIChatRagSource } from '@/components/ai-chat/rag-scope';
import {
  useAIEnabled,
  useAppOperations,
  useAppOutline,
  useAppRecent,
  useAppViewId,
  useCurrentWorkspaceId,
  useToView,
} from '@/components/app/app.hooks';
import RecentViews from '@/components/app/search/RecentViews';
import ViewList from '@/components/app/search/ViewList';
import { sidebarActionClass, sidebarActionLabelClass } from '@/components/app/sidebarAction';
import { findAncestors } from '@/components/chat/lib/views';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { preventTooltipOnFocus, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getErrorMessage } from '@/utils/errors';
import { createHotkey, createHotKeyLabel, HOT_KEY_NAME } from '@/utils/hotkeys';

const RecentOverviews = lazy(() => import('@/components/app/search/RecentOverviews'));
const BestMatch = lazy(() => import('@/components/app/search/BestMatch'));

function getFallbackAIChatParent(outline: View[] | undefined) {
  if (!outline?.length) return;

  return outline.find(isSpaceView) || outline[0];
}

export function Search() {
  const [open, setOpen] = useState<boolean>(false);
  const { t } = useTranslation();
  const [searchValue, setSearchValue] = useState<string>('');
  const [queryStartedAt, setQueryStartedAt] = useState<number>();
  const hasRecentTopics = useRef(false);
  const setHasRecentTopics = useCallback((available: boolean) => {
    hasRecentTopics.current = available;
  }, []);
  const [composing, setComposing] = useState(false);
  const [submittedWorkspace, setSubmittedWorkspace] = useState<string>();
  const [askingAI, setAskingAI] = useState<boolean>(false);
  const [askError, setAskError] = useState<string>();
  const activeAsk = useRef<symbol>();
  const outline = useAppOutline();
  const currentViewId = useAppViewId();
  const accountId = useAuthenticatedUserIdOptional();
  const currentWorkspaceId = useCurrentWorkspaceId();
  const aiEnabled = useAIEnabled();
  const { addPage } = useAppOperations();
  const toView = useToView();
  const handleClose = useCallback(() => {
    setOpen(false);
    setSearchValue('');
    setSubmittedWorkspace(undefined);
    setComposing(false);
  }, []);

  useLayoutEffect(() => {
    setSubmittedWorkspace(undefined);
  }, [accountId, currentWorkspaceId, aiEnabled]);

  // A late failure belongs to the query that started it, even if the dialog has since reopened.
  useLayoutEffect(() => {
    activeAsk.current = undefined;
    setAskError(undefined);
  }, [accountId, currentWorkspaceId, aiEnabled, open, searchValue]);

  const handleOverviewFailure = useCallback(() => setSubmittedWorkspace(undefined), []);

  const handleAskAI = useCallback(
    async (query: string, sources?: AIChatRagSource[]) => {
      if (!aiEnabled || !currentWorkspaceId) return;
      const attempt = Symbol();
      const showError = (message: string) => {
        if (activeAsk.current === attempt) setAskError(message);
      };

      activeAsk.current = attempt;
      setAskError(undefined);

      setAskingAI(true);
      try {
        const [{ ChatRequest }, { getAxiosInstance }] = await Promise.all([
          import('@/components/chat/request'),
          import('@/application/services/js-services/http'),
        ]);
        const axiosInstance = getAxiosInstance();

        if (!axiosInstance) {
          throw new Error('Missing axios instance');
        }

        const scopeRequest = new ChatRequest(currentWorkspaceId, currentViewId, axiosInstance);
        let parentViewId: string | undefined;

        if (currentViewId) {
          const navigation = await scopeRequest.getViewNavigation(currentViewId);
          const currentPath = findAncestors([navigation], currentViewId);

          // Shared/private navigation can intentionally omit inaccessible space
          // ancestors. In that case the visible navigation root is the only
          // authoritative scope we can attach the new chat beneath.
          parentViewId = currentPath?.find(isSpaceView)?.view_id || currentPath?.[0]?.view_id;
        } else {
          parentViewId = getFallbackAIChatParent(outline)?.view_id;
        }

        if (!parentViewId || !addPage) {
          showError(t('search.createAIChatFailed', { defaultValue: 'Unable to create an AI chat here' }));
          return;
        }

        const scopedParent = await scopeRequest.fetchCompleteView(parentViewId, true);
        const created = await addPage(scopedParent.view_id, {
          layout: ViewLayout.AIChat,
          name: query || t('chat.newChat', { defaultValue: 'New chat' }),
          prev_view_id: scopedParent.children?.[scopedParent.children.length - 1]?.view_id,
        });
        let settingsError: unknown;

        try {
          const request = new ChatRequest(currentWorkspaceId, created.view_id, axiosInstance);
          const initialSettings = buildInitialAIChatSettings({ parent: scopedParent, query, sources });

          if (Object.keys(initialSettings).length > 0) {
            await request.initializeChatSettings(initialSettings);
          }
        } catch (error) {
          settingsError = error;
        }

        if (settingsError) {
          notify.error(
            t('search.updateAIChatSettingsFailed', {
              defaultValue: 'AI chat was created, but the context could not be attached',
            })
          );
        }

        await toView(created.view_id);
        handleClose();
      } catch (error) {
        showError(getErrorMessage(error));
      } finally {
        setAskingAI(false);
      }
    },
    [addPage, aiEnabled, currentViewId, currentWorkspaceId, handleClose, outline, t, toView]
  );

  const onKeyDown = useCallback((e: KeyboardEvent) => {
    switch (true) {
      case createHotkey(HOT_KEY_NAME.SEARCH)(e):
        e.preventDefault();
        setOpen(true);
        break;
      default:
        break;
    }
  }, []);

  useEffect(() => {
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [onKeyDown]);

  const { recentViews, loadRecentViews } = useAppRecent();
  const [loadingRecentViews, setLoadingRecentViews] = useState<boolean>(false);

  useEffect(() => {
    if (!open) return;
    void (async () => {
      setLoadingRecentViews(true);
      await loadRecentViews?.();
      setLoadingRecentViews(false);
    })();
  }, [loadRecentViews, open]);

  return (
    <>
      <Tooltip delayDuration={500} disableHoverableContent>
        <TooltipTrigger asChild onFocus={preventTooltipOnFocus}>
          <Button
            type='button'
            variant='ghost'
            aria-label={t('search.sidebarSearchIcon')}
            aria-haspopup='dialog'
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className={sidebarActionClass}
          >
            <SearchIcon aria-hidden='true' className='opacity-70' />
            <span className={sidebarActionLabelClass}>{t('button.search')}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side='right'>
          <div className={'flex flex-col gap-1'}>
            <span>{t('search.sidebarSearchIcon')}</span>
            <div className={'text-text-secondary'}>{createHotKeyLabel(HOT_KEY_NAME.SEARCH)}</div>
          </div>
        </TooltipContent>
      </Tooltip>

      <Dialog
        open={open}
        onClose={handleClose}
        transitionDuration={0}
        PaperProps={{ 'aria-label': t('searchLabel') }}
        classes={{
          container: 'items-start px-3 pb-3 pt-[min(12vh,6rem)]',
          paper: 'm-0 max-h-full w-full max-w-[600px] overflow-y-auto scroll-pt-16 rounded-500',
        }}
      >
        <form
          className='sticky top-0 z-[1] flex w-full shrink-0 border-b border-border-primary bg-surface-primary p-3 sm:p-4'
          onSubmit={(event) => {
            event.preventDefault();
            if (!composing && searchValue.trim()) setSubmittedWorkspace(currentWorkspaceId);
          }}
          onCompositionStart={() => {
            setComposing(true);
            setSubmittedWorkspace(undefined);
          }}
          onCompositionEnd={() => {
            setComposing(false);
            setQueryStartedAt(performance.now());
          }}
          onKeyDown={(event) => {
            // Keep the ranked topic buttons reachable before Recent's document-level Tab shortcut.
            if (event.key === 'Tab' && hasRecentTopics.current && !searchValue.trim()) event.stopPropagation();
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing) {
              event.stopPropagation();
              // Some IMEs end composition just before dispatching their confirmation key.
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault();
            }
          }}
        >
          <div className='flex min-w-0 flex-1 items-center gap-2 sm:gap-3'>
            <SearchIcon className='h-5 w-5 shrink-0 text-icon-secondary' />

            <InputBase
              value={searchValue}
              onChange={(e) => {
                setQueryStartedAt(performance.now());
                setSubmittedWorkspace(undefined);
                setSearchValue(e.target.value);
              }}
              autoFocus={true}
              className='min-w-0 flex-1'
              inputProps={{ 'aria-label': t('searchLabel') }}
              fullWidth={true}
              placeholder={t('searchLabel')}
            />
            <button
              type='button'
              aria-label={t('search.clear')}
              style={{
                visibility: searchValue ? 'visible' : 'hidden',
              }}
              className={'cursor-pointer rounded-full bg-fill-content-hover p-0.5 opacity-60 hover:opacity-100'}
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                e.preventDefault();
                setSubmittedWorkspace(undefined);
                setSearchValue('');
              }}
            >
              <CloseIcon className={'h-3 w-3'} />
            </button>
            <Button type='submit' size='sm' disabled={!searchValue.trim() || composing}>
              {t('button.search')}
            </Button>
          </div>
        </form>
        {askError && (
          <div role='alert' className='break-words px-5 pt-2 text-sm text-text-error'>
            {askError}
          </div>
        )}
        {composing ? null : !searchValue.trim() ? (
          <>
            {open && aiEnabled && accountId && currentWorkspaceId && (
              <Suspense fallback={null}>
                <RecentOverviews
                  key={`${accountId}:${currentWorkspaceId}`}
                  workspaceId={currentWorkspaceId}
                  onAvailabilityChange={setHasRecentTopics}
                  onClose={handleClose}
                />
              </Suspense>
            )}
            <RecentViews loading={loadingRecentViews} recentViews={recentViews} onClose={handleClose} />
          </>
        ) : (
          <Suspense fallback={<ViewList loading title={t('commandPalette.bestMatches')} onClose={handleClose} />}>
            <BestMatch
              key={accountId}
              askingAI={askingAI}
              queryStartedAt={queryStartedAt}
              searchValue={searchValue}
              submitted={Boolean(currentWorkspaceId && currentWorkspaceId === submittedWorkspace)}
              onOverviewFailure={handleOverviewFailure}
              onAskAI={handleAskAI}
              onClose={handleClose}
            />
          </Suspense>
        )}
      </Dialog>
    </>
  );
}

export default Search;
