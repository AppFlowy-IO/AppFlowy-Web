import { motion } from 'framer-motion';
import debounce from 'lodash-es/debounce';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as DocIcon } from '@/assets/icons/page.svg';
import { ReactComponent as ChevronDown } from '@/assets/icons/triangle_down.svg';
import { collectScopedRagIds, resolveScopedRagIds } from '@/components/ai-chat/rag-scope';
import LoadingDots from '@/components/chat/components/ui/loading-dots';
import { SearchInput } from '@/components/chat/components/ui/search-input';
import { useCheckboxTree } from '@/components/chat/hooks/use-checkbox-tree';
import { MESSAGE_VARIANTS } from '@/components/chat/lib/animations';
import { filterChatSourceViews, filterDocumentViews, searchViewTree } from '@/components/chat/lib/views';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { ChatSettings, View } from '@/components/chat/types';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';

import { Spaces } from './spaces';

export function RelatedViews() {
  const { t } = useTranslation();
  const [searchValue, setSearchValue] = useState('');
  const [open, setOpen] = useState(false);
  // The latest choice until its own save ends. The save of an earlier choice must not undo it.
  const [unsavedChoice, setUnsavedChoice] = useState<Partial<ChatSettings> | null>(null);
  const openGenerationRef = useRef(0);

  const {
    chatSettings,
    updateChatSettings,
    registerChatSettingsFlush,
    questionSending,
    ragScopeState,
    refreshRagScope,
  } = useMessagesHandlerContext();
  const parentView = ragScopeState.parentView;
  const viewsLoading = ragScopeState.status === 'loading';

  const { rag_ids: ragIds, full_workspace: fullWorkspace, source_mode: sourceMode }: Partial<ChatSettings> = {
    ...chatSettings,
    ...unsavedChoice,
  };

  const scopedRoots = useMemo(() => {
    if (!parentView) return [];
    // A server without source modes finds nothing in a database chosen here.
    return sourceMode ? filterChatSourceViews([parentView]) : filterDocumentViews([parentView]);
  }, [parentView, sourceMode]);

  const selectableIds = useMemo(() => new Set(collectScopedRagIds(scopedRoots)), [scopedRoots]);
  const viewIds = useMemo(
    () => resolveScopedRagIds(scopedRoots, { source_mode: sourceMode, full_workspace: fullWorkspace, rag_ids: ragIds }),
    [sourceMode, fullWorkspace, ragIds, scopedRoots]
  );
  const preservedRagIds = useMemo(() => {
    if (sourceMode ? sourceMode !== 'selected' : fullWorkspace) return [];

    return Array.from(new Set(ragIds || [])).filter((id) => !selectableIds.has(id));
  }, [sourceMode, fullWorkspace, ragIds, selectableIds]);

  const filteredSpaces = useMemo(() => {
    return searchViewTree(scopedRoots, searchValue);
  }, [scopedRoots, searchValue]);

  const { selected, getCheckStatus, toggleNode, getInitialExpand } = useCheckboxTree(viewIds, scopedRoots);

  const sourceCount = selected.size + preservedRagIds.length;

  const saveChoice = useMemo(
    () =>
      debounce(async (choice: Partial<ChatSettings>) => {
        await updateChatSettings(choice);
        setUnsavedChoice((latest) => (latest === choice ? null : latest));
      }, 500),
    [updateChatSettings]
  );

  const chooseSources = (sources: string[]) => {
    const choice: Partial<ChatSettings> = {
      rag_ids: sources,
      ...(sourceMode && { source_mode: sources.length ? 'selected' : 'workspace' }),
      full_workspace: sources.length === 0,
    };

    setUnsavedChoice(choice);
    void saveChoice(choice);
  };

  const flushPendingToggle = useCallback(async () => {
    await saveChoice.flush();
  }, [saveChoice]);

  useEffect(() => {
    return () => {
      openGenerationRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const unregister = registerChatSettingsFlush(flushPendingToggle);

    return () => {
      unregister();
      void flushPendingToggle();
      saveChoice.cancel();
    };
  }, [flushPendingToggle, saveChoice, registerChatSettingsFlush]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      const generation = openGenerationRef.current + 1;

      openGenerationRef.current = generation;
      setOpen(nextOpen);

      if (!nextOpen) {
        void flushPendingToggle();
        return;
      }

      if (ragScopeState.status !== 'loading') {
        void (async () => {
          await flushPendingToggle();
          if (openGenerationRef.current === generation) refreshRagScope();
        })();
      }
    },
    [flushPendingToggle, ragScopeState.status, refreshRagScope]
  );

  return (
    <Popover open={open} onOpenChange={handleOpenChange} modal>
      <PopoverTrigger asChild={true}>
        <Button
          disabled={viewsLoading || questionSending}
          size='sm'
          className='gap-0.5 px-1.5 text-sm text-text-secondary'
          variant={'ghost'}
          data-testid='chat-input-related-views'
        >
          <DocIcon className='h-5 w-5 text-icon-secondary' />
          {sourceCount}
          {viewsLoading ? <LoadingDots size={12} /> : <ChevronDown className='h-5 w-3' />}
        </Button>
      </PopoverTrigger>
      <PopoverContent asChild>
        <motion.div
          variants={MESSAGE_VARIANTS.getSelectorVariants()}
          initial='hidden'
          animate={open ? 'visible' : 'exit'}
          className={'flex h-fit max-h-[360px] min-h-[200px] w-[300px] flex-col'}
          data-testid='chat-related-views-popover'
        >
          <SearchInput className='m-2' value={searchValue} onChange={setSearchValue} />
          <Separator />
          {preservedRagIds.length > 0 && (
            <Button
              variant='ghost'
              size='sm'
              disabled={viewsLoading || questionSending}
              className='m-1 justify-start'
              onClick={() => {
                chooseSources([]);
                handleOpenChange(false);
              }}
            >
              {t('chat.sourceReferences.searchWorkspace')}
            </Button>
          )}
          <div className={'appflowy-scrollbar flex-1 overflow-y-auto overflow-x-hidden p-2'}>
            <Spaces
              getInitialExpand={getInitialExpand}
              spaces={filteredSpaces}
              viewsLoading={viewsLoading}
              getCheckStatus={getCheckStatus}
              onToggle={(view: View) => {
                if (questionSending) return;

                const ids = Array.from(toggleNode(view)).filter((id) => selectableIds.has(id));

                chooseSources([...ids, ...preservedRagIds]);
              }}
            />
          </div>
        </motion.div>
      </PopoverContent>
    </Popover>
  );
}
