import {
  type ReactElement,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { createEditor, Editor, Transforms } from 'slate';
import { HistoryEditor, withHistory } from 'slate-history';
import { Editable, ReactEditor, RenderLeafProps, Slate, useSlateStatic, withReact } from 'slate-react';

import { richTextDeltaKey } from '@/application/database-yjs/fields/text/rich-text';
import {
  Mention,
  MentionTargetKind,
  MentionType,
  TimeFormat,
  ViewComponentProps,
  ViewMetaProps,
} from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { notify } from '@/components/_shared/notify';
import {
  richTextToSlateValue,
  slateValueToRichText,
  withRichTextCell,
} from '@/components/database/components/cell/text/rich-text/rich-text-slate';
import { MentionLeaf } from '@/components/editor/components/leaf/mention/MentionLeaf';
import { MentionPanel } from '@/components/editor/components/panels/mention-panel/MentionPanel';
import { usePanelContext } from '@/components/editor/components/panels/Panels.hooks';
import { PanelProvider, PanelType } from '@/components/editor/components/panels/PanelsContext';
import { EditorContextProvider } from '@/components/editor/EditorContext';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getTimeFormat, renderDate } from '@/utils/time';

import { encodeDatabaseTitle, readDatabaseTitle } from './database-title-value';

const triggers = [PanelType.Mention];
const kinds = [MentionTargetKind.Date, MentionTargetKind.Reminder, MentionTargetKind.Person, MentionTargetKind.Page];

type TitleProps = Pick<ViewMetaProps, 'extra' | 'updatePage' | 'updatePageName' | 'onFocus'> & {
  icon?: ViewMetaProps['icon'] | null;
  viewId: string;
  name: string;
  context: ViewComponentProps;
  autoFocus: boolean;
  readOnly: boolean;
};

/** The date's picker opens in a portal, but React still passes its events on to the date. */
function ignorePicker(event: SyntheticEvent) {
  if (!event.currentTarget.contains(event.target as Node)) event.preventDefault();
}

/** Adds the weekday to the short date in the heading, and the time only when the mention has one. */
function TitleDateTooltip({
  date,
  includeTime,
  children,
}: {
  date: string;
  includeTime?: boolean;
  children: ReactElement;
}) {
  const timeFormat = useCurrentUserOptional()?.metadata?.[MetadataKey.TimeFormat] as TimeFormat | undefined;
  const day = new Date(date).toLocaleDateString(undefined, { dateStyle: 'full' });

  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild onPointerMove={ignorePicker} onFocus={ignorePicker}>
        {children}
      </TooltipTrigger>
      <TooltipContent sideOffset={4} className='max-w-xs break-words'>
        {includeTime ? `${day} ${renderDate(date, getTimeFormat(timeFormat))}` : day}
      </TooltipContent>
    </Tooltip>
  );
}

function renderLeaf({ attributes, leaf, text, children }: RenderLeafProps) {
  const mention = leaf.mention as Mention | undefined;

  if (!mention) return <span {...attributes}>{children}</span>;
  const date = mention.type === MentionType.Date ? mention.date : undefined;
  const overdue = date && mention.reminder_id && new Date(date).getTime() < Date.now();
  const chip = (
    <span
      {...attributes}
      className='relative inline-block'
      style={overdue ? ({ '--text-primary': 'var(--text-error)' } as React.CSSProperties) : undefined}
    >
      <MentionLeaf text={text} mention={mention}>
        {children}
      </MentionLeaf>
    </span>
  );

  if (!date) return chip;
  return (
    <TitleDateTooltip date={date} includeTime={mention.include_time}>
      {chip}
    </TitleDateTooltip>
  );
}

function TitleInput({
  viewId,
  readOnly,
  autoFocus,
  onFocus,
  flush,
  onSearchChange,
}: Pick<TitleProps, 'viewId' | 'readOnly' | 'autoFocus' | 'onFocus'> & {
  flush: () => Promise<void>;
  onSearchChange: (active: boolean) => void;
}) {
  const { t } = useTranslation();
  const { activePanel } = usePanelContext();
  const editor = useSlateStatic();

  useEffect(() => {
    if (!autoFocus || readOnly) return;
    const title = ReactEditor.toDOMNode(editor, editor);

    // Focus may still be on the body or the opening dialog's container.
    // Leave it alone if a cell editor or restore control already has it.
    if (document.activeElement?.contains(title)) title.focus({ preventScroll: true });
  }, [autoFocus, editor, readOnly]);

  useLayoutEffect(() => {
    onSearchChange(activePanel === PanelType.Mention);
  }, [activePanel, onSearchChange]);

  return (
    <>
      <Editable
        id={`editor-title-${viewId}`}
        data-testid='page-title-input'
        className='relative min-w-0 flex-1 whitespace-pre-wrap break-words outline-none'
        placeholder={t('menuAppHeader.defaultNewPageName')}
        onFocus={onFocus}
        readOnly={readOnly}
        renderLeaf={renderLeaf}
        onBlur={() => {
          // Returning the save promise makes Slate skip its own blur handler and keep the title focused.
          void flush();
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || activePanel !== undefined) return true;
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            event.currentTarget.blur();
            return true;
          }
        }}
      />
      {!readOnly && (
        <MentionPanel include={kinds} notifyOnInsert={false} canCreatePages={false} hideNotificationToggle />
      )}
    </>
  );
}

export default function DatabaseTitle(props: TitleProps) {
  const { context, name, viewId, extra } = props;
  const { t } = useTranslation();
  const incoming = useMemo(() => readDatabaseTitle(name, extra?.title_rich_text), [name, extra?.title_rich_text]);
  const readOnly = props.readOnly || incoming.newer;
  const current = useRef({ ...props, readOnly, t });
  const [editor] = useState(() => {
    const value = withRichTextCell(withReact(withHistory(createEditor())), {
      singleLine: true,
      inlineMarkdown: false,
      plainTextOf: (delta) => encodeDatabaseTitle(delta, {
        page: current.current.t('editor.page'),
        person: current.current.t('grid.field.personFieldName'),
      }).name,
    });

    // The title only accepts plain clipboard text. Other editors can put
    // equations, links and unrelated formatting in an AppFlowy fragment.
    value.insertData = (data) => value.insertText(data.getData('text/plain'));

    // The shared picker flushes the document editor before insertion. This
    // editor commits the whole heading and has no Yjs document to flush.
    return Object.assign(value, { flushLocalChanges: () => undefined });
  });
  const [initial] = useState(() => richTextToSlateValue(incoming.delta));
  const searching = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const dirty = useRef(false);
  const pending = useRef<string[]>([]);
  const saving = useRef(false);
  const hasRichText = useRef(Boolean(extra?.title_rich_text));

  current.current = { ...props, readOnly, t };

  // Keep writes in order even on a slow connection. A rename from the
  // sidebar or a different client invalidates stale formatting on read.
  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (searching.current || saving.current || !dirty.current) return;
    const { updatePage, updatePageName, viewId, readOnly, extra, icon, t } = current.current;

    if (readOnly || !updatePage) return;
    const delta = slateValueToRichText(editor.children);
    const value = encodeDatabaseTitle(delta, {
      page: t('editor.page'),
      person: t('grid.field.personFieldName'),
    });
    const key = JSON.stringify([value.name, value.richText]);

    dirty.current = false;
    saving.current = true;
    pending.current = [...pending.current.slice(-15), key];
    try {
      if (!value.richText && !hasRichText.current && updatePageName) {
        await updatePageName(viewId, value.name);
      } else {
        await updatePage(viewId, {
          name: value.name,
          icon: icon ?? undefined,
          extra: { ...extra, title_rich_text: value.richText },
        });
        hasRichText.current = Boolean(value.richText);
      }
    } catch {
      pending.current = pending.current.filter((item) => item !== key);
      notify.error(t('grid.row.textSaveFailed'));
      // A newer draft may already have blurred or unmounted. Only that
      // draft gets an immediate attempt. Otherwise wait for the next edit.
      if (!dirty.current) {
        dirty.current = true;
        return;
      }
    } finally {
      saving.current = false;
    }

    if (dirty.current) void flush();
  }, [editor]);

  const scheduleSave = useCallback(() => {
    clearTimeout(timer.current);
    if (dirty.current && !searching.current) timer.current = setTimeout(() => void flush(), 650);
  }, [flush]);

  // The picker inserts its search into Slate temporarily. The shared
  // outline must never receive the query during debounce, blur or unmount.
  const onSearchChange = useCallback((active: boolean) => {
    searching.current = active;
    scheduleSave();
  }, [scheduleSave]);

  useEffect(
    () => () => {
      void flush();
    },
    [flush]
  );

  useEffect(() => {
    const acknowledged = pending.current.lastIndexOf(JSON.stringify([name, extra?.title_rich_text || '']));

    if (acknowledged >= 0 && !readOnly) {
      pending.current.splice(0, acknowledged + 1);
      return;
    }

    if (dirty.current && !readOnly) return;
    dirty.current = false;
    hasRichText.current = Boolean(extra?.title_rich_text);
    pending.current = [];
    if (richTextDeltaKey(slateValueToRichText(editor.children)) === richTextDeltaKey(incoming.delta)) return;

    editor.history = { undos: [], redos: [] };
    HistoryEditor.withoutSaving(editor, () => {
      Editor.withoutNormalizing(editor, () => {
        Transforms.deselect(editor);
        Transforms.removeNodes(editor, { at: [0] });
        Transforms.insertNodes(editor, richTextToSlateValue(incoming.delta), { at: [0] });
      });
    });
  }, [editor, incoming, readOnly, name, extra?.title_rich_text]);

  return (
    <EditorContextProvider
      workspaceId={context.workspaceId}
      viewId={viewId}
      readOnly={readOnly}
      navigateToView={context.navigateToView}
      loadViewMeta={context.loadViewMeta}
      loadView={context.loadView}
      loadViews={context.loadViews}
      openPageModal={context.openPageModal}
      searchMentions={context.searchMentions}
      getMentionUser={context.getMentionUser}
      getSubscriptions={context.getSubscriptions}
      eventEmitter={context.eventEmitter}
      mentionContext={{ ...context.mentionContext, view_id: viewId }}
    >
      <Slate
        editor={editor}
        initialValue={initial}
        onValueChange={(nodes) => {
          if (readOnly || !editor.operations.some((op) => op.type !== 'set_selection')) return;
          dirty.current =
            richTextDeltaKey(slateValueToRichText(nodes)) !== richTextDeltaKey(incoming.delta) ||
            pending.current.length > 0;
          scheduleSave();
        }}
      >
        <PanelProvider editor={editor} triggers={triggers} triggerAtWordStart transientMentionSearch inlineEquations={false}>
          <TitleInput
            viewId={viewId}
            readOnly={readOnly}
            autoFocus={props.autoFocus}
            onFocus={props.onFocus}
            flush={flush}
            onSearchChange={onSearchChange}
          />
        </PanelProvider>
      </Slate>
    </EditorContextProvider>
  );
}
