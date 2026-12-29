import { motion } from 'framer-motion';
import type { TFunction } from 'i18next';
import debounce from 'lodash-es/debounce';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as DocIcon } from '@/assets/icons/page.svg';
import { ReactComponent as ChevronDown } from '@/assets/icons/triangle_down.svg';
import { collectScopedRagIds, resolveScopedRagIds } from '@/components/ai-chat/rag-scope';
import LoadingDots from '@/components/chat/components/ui/loading-dots';
import { SearchInput } from '@/components/chat/components/ui/search-input';
import { useCheckboxTree } from '@/components/chat/hooks/use-checkbox-tree';
import { MESSAGE_VARIANTS } from '@/components/chat/lib/animations';
import {
  type SerializedQuestion,
  type SourcesChipCounts,
  sourcesChipCounts,
  sourcesChipLabel,
} from '@/components/chat/lib/mentions';
import { EMPTY_QUESTION, messageMentions } from '@/components/chat/lib/question-draft';
import { filterChatSourceViews, filterDocumentViews, searchViewTree } from '@/components/chat/lib/views';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { ChatSettings, ChatSourceMode, View } from '@/components/chat/types';
import type { ChatMentionTarget } from '@/components/chat/types/mention';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';

import { MessageMentions } from './message-mentions';
import { Spaces } from './spaces';

/** A chat without mentions passes nothing. One with mentions passes the message and how to change it. */
type RelatedViewsProps =
  | { message?: undefined; onRemoveMention?: undefined }
  | {
      /**
       * The message that is being written, as it would be sent: with the pages and people it
       * mentions, and the pages it carries from the last question.
       */
      message: SerializedQuestion;
      /** Takes a page or person out of that message: its pills in the box, and a page it carries. */
      onRemoveMention: (target: ChatMentionTarget) => void;
    };

/** What a screen reader calls the sources that the chat reads as saved. */
function savedSourcesName(mode: ChatSourceMode, saved: number, t: TFunction): string {
  switch (mode) {
    case 'workspace':
      return t('chat.sourcesChip.wholeWorkspace');
    case 'none':
      return t('chat.sourcesChip.noSources');
    case 'selected':
    case 'inherited_parent':
      return t('chat.sourcesChip.sources', { count: saved });
  }
}

/** The chip in words, as "3 sources and 2 mentioned pages". Its text, "3 + 2", says too little read aloud. */
function sourcesChipWords(mode: ChatSourceMode, { saved, mentioned }: SourcesChipCounts, t: TFunction): string {
  const sources = savedSourcesName(mode, saved, t);

  if (mentioned === 0) return sources;
  // `sources` is translated text already. Escaped a second time, an apostrophe in it would read "&#39;".
  return t('chat.sourcesChip.withMentionedPages', { sources, count: mentioned, interpolation: { escapeValue: false } });
}

export function RelatedViews({ message = EMPTY_QUESTION, onRemoveMention }: RelatedViewsProps) {
  const { t } = useTranslation();
  const [searchValue, setSearchValue] = useState('');
  const [open, setOpen] = useState(false);
  const chipWordsId = useId();
  // The latest choice until its own save ends. The save of an earlier choice must not undo it.
  const [unsavedChoice, setUnsavedChoice] = useState<Partial<ChatSettings> | null>(null);
  const openGenerationRef = useRef(0);
  // What is to happen once the popover is closed and has handed the keyboard back to the chip.
  const afterCloseRef = useRef<() => void>();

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

  // A server without source modes says "the whole workspace" with full_workspace.
  const mode: ChatSourceMode = sourceMode ?? (fullWorkspace ? 'workspace' : 'selected');
  const chip = { mode, savedSourceIds: [...selected, ...preservedRagIds], mentions: message.mentions };
  const chipLabel = sourcesChipLabel({
    ...chip,
    words: { all: t('chat.sourcesChip.all'), off: t('chat.sourcesChip.off') },
  });
  const mentioned = messageMentions(message);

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

  const closeThen = useCallback(
    (action: () => void) => {
      afterCloseRef.current = action;
      handleOpenChange(false);
    },
    [handleOpenChange]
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
          aria-describedby={chipWordsId}
        >
          <DocIcon className='h-5 w-5 text-icon-secondary' />
          {chipLabel}
          {viewsLoading ? <LoadingDots size={12} /> : <ChevronDown className='h-5 w-3' />}
        </Button>
      </PopoverTrigger>
      {/* The chip is named by the text it shows, which is what a voice user says to press it. */}
      <span id={chipWordsId} hidden>
        {sourcesChipWords(mode, sourcesChipCounts(chip), t)}
      </span>
      <PopoverContent
        asChild
        onCloseAutoFocus={() => {
          const action = afterCloseRef.current;

          afterCloseRef.current = undefined;
          action?.();
        }}
      >
        <motion.div
          variants={MESSAGE_VARIANTS.getSelectorVariants()}
          initial='hidden'
          animate={open ? 'visible' : 'exit'}
          className={'flex h-fit max-h-[360px] min-h-[200px] w-[300px] flex-col'}
          data-testid='chat-related-views-popover'
        >
          {onRemoveMention && mentioned.length > 0 && (
            <MessageMentions mentions={mentioned} onRemove={onRemoveMention} onLeave={closeThen} />
          )}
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
