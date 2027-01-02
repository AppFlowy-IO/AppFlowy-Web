import { type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Editor, Element, Path, Range, Text } from 'slate';
import { ReactEditor } from 'slate-react';
import { toast } from 'sonner';

import type { MeetingChatSource } from '@/application/services/js-services/http/meeting-chat-api';
import type { YjsEditor } from '@/application/slate-yjs';
import { type MentionSearchContext, UIVariant } from '@/application/types';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { useAIEnabled } from '@/components/app/app.hooks';
import { usePageEvaOwner } from '@/components/app/contexts/MeetingChatPeek';
import { useIsTemplateDocument } from '@/components/database/components/template/TemplateParentContext';
import { useEditorContext, useEditorLocalState } from '@/components/editor/EditorContext';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { PortalContainerContext } from '@/components/ui/portal-container';
import { cn } from '@/lib/utils';
import { isMac } from '@/utils/hotkeys';

import { AIMeetingChat, type AIMeetingChatHandle } from './AIMeetingChat';
import { ChatStarters, PageStarters } from './ChatStarters';
import { MeetingSkillActions } from './MeetingSkillActions';
import { EvaButton, MeetingSkills, type PageMeeting, PageMeetings, type RunMeetingSkill } from './MeetingSkills';
import { PageDatabaseProvider } from './PageDatabases';

interface Props {
  workspaceId: string;
  sourceId: string;
  title: string;
  readOnly: boolean;
  database?: boolean;
  /** Only the Meetings home can open an authorized citation in another row. */
  openMeetingSource?: (source: MeetingChatSource, signal: AbortSignal) => Promise<boolean>;
  editor?: YjsEditor;
  selectedBlockIds?: string[];
  meetingContext?: MentionSearchContext;
  meeting?: PageMeeting;
}

// The editor supports both block selections and ordinary highlighted text.
// Send IDs only. A caret by itself leaves the whole current page in scope.
function selectedBlocks(editor?: YjsEditor, ids?: string[]) {
  if (ids?.length) return [...new Set(ids)];
  if (!editor?.selection || Range.isCollapsed(editor.selection) || !ReactEditor.isFocused(editor)) return [];
  const blocks = new Set<string>();
  const [start, end] = Range.edges(editor.selection);

  // A list item can own both highlighted text and another selected item.
  // Walk actual text spans so touching a neighboring block at offset zero doesn't include it.
  for (const [leaf, path] of Editor.nodes<Text>(editor, { at: editor.selection, match: Text.isText })) {
    const from = Path.equals(path, start.path) ? start.offset : 0;
    const to = Path.equals(path, end.path) ? end.offset : leaf.text.length;

    if (from >= to) continue;
    const block = Editor.above<Element>(editor, {
      at: path, match: (node) => Element.isElement(node) && !!node.blockId,
    });

    if (block?.[0].blockId) blocks.add(block[0].blockId);
    if (blocks.size > 64) break;
  }

  return [...blocks];
}

/** Provide one page-level launcher outside Slate. Block Ask AI keeps its private conversation. */
export function EditorEva({ children, editor, title }: {
  children: ReactNode; editor: YjsEditor; title?: string;
}) {
  const { workspaceId, viewId, mentionContext, variant, readSummary, readOnly, canWrite } = useEditorContext();
  const { selectedBlockIds } = useEditorLocalState();
  const template = useIsTemplateDocument(editor.sharedRoot?.doc);
  const [meetings, setMeetings] = useState<Map<string, PageMeeting>>(() => new Map());
  const register = useCallback((meeting: PageMeeting) => {
    setMeetings((items) => new Map(items).set(meeting.id, meeting));
    return () => setMeetings((items) => {
      const next = new Map(items);

      next.delete(meeting.id);
      return next;
    });
  }, []);
  const sourceId = mentionContext?.row_id ?? viewId;

  return (
    <PageDatabaseProvider>
      <PageMeetings.Provider value={register}>
        {children}
        {title !== undefined && !readSummary && variant !== UIVariant.Publish && !template && workspaceId && sourceId && (
          <PageEva
            sourceId={sourceId}
            workspaceId={workspaceId}
            title={title}
            editor={editor}
            selectedBlockIds={selectedBlockIds}
            readOnly={!!readOnly || canWrite === false}
            meetingContext={mentionContext}
            meeting={meetings.size === 1 ? meetings.values().next().value : undefined}
          />
        )}
      </PageMeetings.Provider>
    </PageDatabaseProvider>
  );
}

export function PageEva(props: Props) {
  const userId = useAuthenticatedUserIdOptional();
  const enabled = useAIEnabled();

  if (!userId || !enabled || !props.workspaceId || !props.sourceId) return null;
  return <PageHost key={JSON.stringify([userId, props.workspaceId, props.sourceId, props.database, !!props.openMeetingSource])} {...props} />;
}

function PageHost(props: Props) {
  const { scope, showLauncher } = usePageEvaOwner(props.meetingContext?.row_id ? 2 : props.database ? 0 : 1);

  return (
    <PortalContainerContext.Provider value={scope}>
      <PageChat {...props} showLauncher={showLauncher} />
    </PortalContainerContext.Provider>
  );
}

// A long page may have tables and notes far from its meeting. Keep tracking the block
// while chat is open so restoring focus doesn't briefly swap the launcher underneath it.
function useMeetingInView(anchor?: HTMLElement) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!anchor || typeof IntersectionObserver === 'undefined') return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (active) setVisible(!!entries[entries.length - 1]?.isIntersecting);
    });

    observer.observe(anchor);
    return () => {
      active = false;
      observer.disconnect();
      setVisible(false);
    };
  }, [anchor]);

  return typeof IntersectionObserver === 'undefined' || visible;
}

function PageChat({
  workspaceId, sourceId, editor, title, meeting, meetingContext, selectedBlockIds, readOnly, database, openMeetingSource, showLauncher,
}: Props & { showLauncher: boolean }) {
  const { t } = useTranslation();
  const portal = useContext(PortalContainerContext);
  const chat = useRef<AIMeetingChatHandle>(null);
  const launcher = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLElement | null>(null);
  const pointerSelection = useRef<string[]>();
  const [selection, setSelection] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const hidden = !showLauncher || open;
  const inView = useMeetingInView(meeting?.anchor);
  const ask = useLatest((fromPointer: boolean) => {
    const blocks = fromPointer && pointerSelection.current
      ? pointerSelection.current : selectedBlocks(editor, selectedBlockIds);

    pointerSelection.current = undefined;
    if (blocks.length > 64) {
      toast.error(t('document.aiMeeting.chat.selectionLimit'));
      return;
    }

    if (editor) content.current = ReactEditor.toDOMNode(editor, editor);
    setSelection(blocks);
    chat.current?.open();
  });

  useEffect(() => {
    if (hidden) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey ||
        event.key.toLowerCase() !== 'j' || !(isMac() ? event.metaKey : event.ctrlKey)) return;
      if (launcher.current?.closest('[inert], [aria-hidden="true"]')) return;
      event.preventDefault();
      ask.current(false);
    };

    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [ask, hidden]);

  const onAsk = () => ask.current(true);
  const runSkill: RunMeetingSkill = (prompt, skill) => {
    if (skill !== 'tasks') {
      meeting?.run(prompt, skill);
      return;
    }

    // Follow-ups may be checkboxes below the meeting. The other skills
    // target a specific meeting and stay with its private conversation.
    if (editor) content.current = ReactEditor.toDOMNode(editor, editor);
    setSelection([]);
    chat.current?.runSkill(prompt, skill);
  };

  function restoreFocus() {
    const button = launcher.current?.querySelector<HTMLButtonElement>('[aria-keyshortcuts]');

    if (!button) return;
    // Returning from a dismissed panel should not expand the skills or tooltip.
    button.dataset.returnFocus = '';
    button.focus({ preventScroll: true });
    delete button.dataset.returnFocus;
  }

  return (
    <>
      {!hidden && createPortal(
        <div
          ref={launcher}
          data-eva-launcher=''
          className={cn(
            'fixed bottom-6 right-6 max-w-xs max-sm:inset-x-3 max-sm:bottom-3 max-sm:ml-auto max-sm:w-fit',
            // The row launcher follows the peek in the DOM. Match the center dialog's layer.
            meetingContext?.row_id ? 'z-50' : 'z-20'
          )}
          onPointerDownCapture={() => { pointerSelection.current = selectedBlocks(editor, selectedBlockIds); }}
          onPointerCancel={() => { pointerSelection.current = undefined; }}
          onKeyDownCapture={() => { pointerSelection.current = undefined; }}
        >
          {meeting ? (
            <MeetingSkills
              key={meeting.id}
              workspaceId={workspaceId}
              docked
              inView={inView}
              onAsk={onAsk}
              onRun={runSkill}
            />
          ) : <EvaButton onAsk={onAsk} meetings={!!openMeetingSource} />}
        </div>,
        portal?.container ?? document.body
      )}
      <AIMeetingChat
        ref={chat}
        workspaceId={workspaceId}
        sourceId={sourceId}
        title={title || t('untitled')}
        database={database}
        openMeetingSource={openMeetingSource}
        selectedBlockIds={selection}
        contentRef={content}
        onOpenChange={setOpen}
        onRestoreFocus={restoreFocus}
        renderStarters={(choose, drafting) => {
          if (openMeetingSource) return null;
          const source = { workspaceId, sourceId, context: database ? 'database' as const : 'page' as const };

          if (database) return <ChatStarters choose={choose} drafting={drafting} source={source} />;
          return editor && (
            <PageStarters
              editor={editor} title={title} selection={selection} choose={choose} drafting={drafting} source={source}
            />
          );
        }}
        renderSkillActions={database || openMeetingSource ? undefined : (skill, reply, requestId, authorize, question) => (
          <MeetingSkillActions
            key={requestId}
            requestId={requestId}
            question={question}
            meetingTitle={title}
            meetingContext={meetingContext}
            workspaceId={workspaceId}
            sourceId={sourceId}
            skill={skill}
            reply={reply}
            readOnly={readOnly}
            authorize={authorize}
          />
        )}
      />
    </>
  );
}
