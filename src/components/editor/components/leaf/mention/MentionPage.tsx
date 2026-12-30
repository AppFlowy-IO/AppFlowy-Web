import { useContext, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Element, Text } from 'slate';
import { ReactEditor, useSlate } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { getBlocks } from '@/application/slate-yjs/utils/yjs';
import { MentionType, ViewLayout, YjsEditorKey, YSharedRoot } from '@/application/types';
import { ReactComponent as ParagraphIcon } from '@/assets/icons/paragraph.svg';
import { useEditorContext } from '@/components/editor/EditorContext';
import { revealDocumentElement } from '@/components/editor/utils/reveal-document-block';
import { PageVerificationControl } from '@/components/page-verification/PageVerificationControl';

import { blockReferenceText } from './block-reference-text';
import { CellMentionContext } from './CellMentionContext';
import { cellPageMentionClassName, CellPagePreview } from './CellMentionPreviews';
import { MentionPageIcon, pageMentionClassName, PageMentionLabel } from './MentionLabel';
import { PageMentionPreview } from './PageMentionPreview';
import { PageReferenceError } from './PageReferenceError';
import { useMentionParent } from './useMentionParent';
import { usePageReferenceMetadata } from './usePageReferenceMetadata';

function MentionPage({
  pageId,
  blockId,
  type,
}: {
  text: Text | Element;
  pageId: string;
  blockId?: string;
  type?: MentionType;
}) {
  const context = useEditorContext();
  const cellContext = useContext(CellMentionContext);
  const cell = cellContext && !blockId;
  const editor = useSlate();
  const currentViewId = context.viewId;
  const eventEmitter = context.eventEmitter;

  const { navigateToView, loadViewMeta, loadView, onPageMentionNameResolved } = context;
  const {
    view: meta,
    error: metadataError,
    loading,
    accessFenced,
    accessRevision,
    retry,
  } = usePageReferenceMetadata({
    pageId,
    loadViewMeta,
    eventEmitter,
    onPageMentionNameResolved,
  });
  const [externalBlock, setExternalBlock] = useState<{
    pageId: string;
    blockId: string;
    text: string;
  }>();
  const metadataAvailable = Boolean(meta) && metadataError === null;

  const icon = meta?.icon;
  const { t } = useTranslation();
  const currentBlock =
    blockId && currentViewId === pageId ? findSlateEntryByBlockId(editor as YjsEditor, blockId) : undefined;
  const currentBlockText = currentBlock ? blockReferenceText(currentBlock[0]) : undefined;
  // The open editor already owns this block's readable content. A separate
  // metadata failure must not hide it (including in detached editor surfaces).
  const hasCurrentBlockContent = Boolean(currentBlockText);
  const error = hasCurrentBlockContent ? null : metadataError;
  const parent = useMentionParent(meta);
  const pageName = (parent.container ?? meta)?.name?.trim() || t('menuAppHeader.defaultNewPageName');
  const externalBlockText =
    metadataAvailable && externalBlock?.pageId === pageId && externalBlock.blockId === blockId ? externalBlock.text : '';
  const content =
    currentViewId === pageId
      ? currentBlockText || pageName
      : `${pageName}${externalBlockText ? ` - ${externalBlockText}` : ''}`;

  // Recovery reloads the document; renames and unrelated outline updates keep
  // the same availability/revision and retain the existing subscription.
  useEffect(() => {
    if (!blockId || currentViewId === pageId) return;
    setExternalBlock(undefined);
    if (!metadataAvailable) return;
    let current = true;
    let unsubscribe: (() => void) | undefined;

    const loadBlock = async () => {
      try {
        const otherDoc = await loadView?.(pageId);

        if (!current || !otherDoc) return;
        const sharedRoot = otherDoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
        const handleBlockChange = () => {
          if (!current) return;
          const node = getBlocks(sharedRoot).has(blockId) ? traverseBlock(blockId, sharedRoot) : undefined;
          const text = node ? blockReferenceText(node) : '';

          setExternalBlock((previous) =>
            previous?.pageId === pageId && previous.blockId === blockId && previous.text === text
              ? previous
              : { pageId, blockId, text }
          );
        };

        sharedRoot.observeDeep(handleBlockChange);
        unsubscribe = () => sharedRoot.unobserveDeep(handleBlockChange);
        handleBlockChange();
      } catch {
        // The page title remains available if the referenced document cannot load.
        unsubscribe?.();
        unsubscribe = undefined;
      }
    };

    void loadBlock();

    return () => {
      current = false;
      unsubscribe?.();
    };
  }, [accessRevision, blockId, currentViewId, loadView, metadataAvailable, pageId]);

  const mentionIcon = useMemo(() => {
    if (pageId === currentViewId && blockId) {
      return <ParagraphIcon className={'h-[1.25em] w-[1.25em] text-icon-primary opacity-70'} />;
    }

    return (
      <MentionPageIcon
        view={{ icon, layout: meta?.layout || ViewLayout.Document }}
        linked={type === MentionType.PageRef}
        documentLabel={!cell}
      />
    );
  }, [blockId, cell, currentViewId, icon, meta?.layout, pageId, type]);

  const trigger = (
    <span
      onClick={(e) => {
        e.stopPropagation();

        // Same-page block reference: scroll to the target block
        if (hasCurrentBlockContent) {
          if (currentBlock) revealDocumentElement(ReactEditor.toDOMNode(editor, currentBlock[0]));
          return;
        }

        if (error || !meta) return;
        if (pageId === currentViewId) {
          if (currentBlock) revealDocumentElement(ReactEditor.toDOMNode(editor, currentBlock[0]));
          return;
        }

        // Navigate directly to the target view (matches desktop behavior,
        // which always opens mentions in a new tab regardless of layout type).
        // Deferred so Slate's event cycle completes before the route change
        // unmounts the editor.
        setTimeout(() => {
          void navigateToView?.(pageId, blockId);
        }, 0);
      }}
      style={{
        cursor: error || (!meta && !hasCurrentBlockContent) ? 'default' : undefined,
      }}
      className={
        cell
          ? `${cellPageMentionClassName} ${error ? 'text-text-tertiary' : 'text-text-primary'}`
          : `${pageMentionClassName} ${error ? 'mention-reference-status' : 'mention-page-label'} cursor-pointer select-none`
      }
      contentEditable={false}
      data-mention-id={pageId}
      data-cell-copy-label={cellContext && accessFenced && !error ? content : undefined}
    >
      {cell && error !== 'load_failed' ? (
        <>
          <CellPagePreview pageId={pageId} view={meta} error={error} name={content} />
          {!error && (
            // The badge is taller than a line of cell text.
            <span className='-my-1.5 inline-flex align-middle'>
              <PageVerificationControl targetId={pageId} workspaceId={context.workspaceId} badgeOnly />
            </span>
          )}
        </>
      ) : error ? (
        <PageReferenceError
          key={`${pageId}:${error}`}
          pageId={pageId}
          error={error}
          accessFenced={accessFenced}
          loading={loading}
          retry={retry}
          loadTrashViews={context.loadTrashViews}
        />
      ) : (
        <>
          <PageMentionLabel icon={mentionIcon}>{content}</PageMentionLabel>
          <PageVerificationControl targetId={pageId} workspaceId={context.workspaceId} badgeOnly />
        </>
      )}
    </span>
  );

  if (error || !meta) return trigger;

  return <PageMentionPreview key={pageId} view={meta} parent={parent} isBlock={!!blockId}>{trigger}</PageMentionPreview>;
}

export default MentionPage;
