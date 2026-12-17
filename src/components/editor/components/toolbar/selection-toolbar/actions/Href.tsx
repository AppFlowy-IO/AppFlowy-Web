import React, { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { type Editor, Range } from 'slate';
import { ReactEditor, useSlateSelector, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { ReactComponent as LinkSvg } from '@/assets/icons/link.svg';
import HrefPopover from '@/components/editor/components/leaf/href/HrefPopover';
import { InsertLinkPopover, LinkSelection } from '@/components/editor/components/leaf/href/InsertLinkPopover';
import { inlineLinkRange } from '@/components/editor/components/leaf/href/inline-link-range';
import { getRangeRect } from '@/components/editor/components/toolbar/selection-toolbar/utils';
import { openLinkPreviewForText } from '@/components/editor/components/leaf/useLinkPreviewPopover';
import { PanelContext } from '@/components/editor/components/panels/PanelsContext';
import { useSelectionToolbarContext } from '@/components/editor/components/toolbar/selection-toolbar/SelectionToolbar.hooks';
import { createHotkey, getModifier, HOT_KEY_NAME } from '@/utils/hotkeys';

import ActionButton from './ActionButton';

export function Href() {
  const { t } = useTranslation();
  const { forceShow, visible } = useSelectionToolbarContext();
  const panels = React.useContext(PanelContext);

  const editor = useSlateStatic() as YjsEditor;
  const [target, setTarget] = React.useState<LinkSelection>();
  const [open, setOpen] = React.useState(false);
  // Marks can change without moving the selection. Read the selected leaves once
  // and subscribe only to the resulting button state while the toolbar is visible.
  const status = useSlateSelector(
    useCallback(
      (current: Editor) => {
        if (!visible || !current.selection || Range.isCollapsed(current.selection)) return 'inactive';
        const leaves = CustomEditor.getTextNodes(current);

        if (leaves.some((leaf) => !leaf.text || leaf.formula || leaf.mention)) return 'disabled';
        return leaves.length && leaves.every((leaf) => leaf.href) ? 'active' : 'inactive';
      },
      [visible]
    )
  );

  const showLink = useCallback(() => {
    const range = editor.selection;

    if (!range || Range.isCollapsed(range) || editor.readOnly) return;
    if (YjsEditor.isYjsEditor(editor)) {
      panels?.closePanel();
      const link = CustomEditor.getTextNodes(editor)[0];

      if (link?.href) {
        const target = inlineLinkRange(editor, link);

        if (target && Range.includes(target, range.anchor) && Range.includes(target, range.focus) &&
          openLinkPreviewForText(editor, link)) return;
      }

      const rect = getRangeRect();

      if (!rect) return;
      setTarget({ range, text: editor.string(range), rect });
    } else {
      setOpen(true);
    }

    forceShow(true);
  }, [editor, forceShow, panels]);

  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    showLink();
  };

  const tooltip = useMemo(() => {
    const modifier = getModifier();

    return (
      <>
        <div>{t('editor.link')}</div>
        <div className={'text-xs text-text-secondary'}>{`${modifier} + K`}</div>
      </>
    );
  }, [t]);

  const disabled = status === 'disabled';

  useEffect(() => {
    if (!visible || disabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (createHotkey(HOT_KEY_NAME.FORMAT_LINK)(e)) {
        e.preventDefault();
        showLink();
      }
    };

    const slateDom = ReactEditor.toDOMNode(editor, editor);

    if (!slateDom) return;

    slateDom.addEventListener('keydown', onKeyDown);
    return () => {
      slateDom.removeEventListener('keydown', onKeyDown);
    };
  }, [visible, editor, showLink, disabled]);

  const handleUpdatedSelection = useCallback(() => {
    forceShow(true);
  }, [forceShow]);

  return (
    <>
      <ActionButton
        aria-label={t('editor.link')}
        disabled={disabled}
        onClick={onClick}
        active={status === 'active'}
        data-inserting-link={!!target}
        tooltip={target ? undefined : tooltip}
        data-testid='link-button'
      >
        <LinkSvg aria-hidden='true' className='h-4 w-4' />
      </ActionButton>

      {target && (
        <InsertLinkPopover
          target={target}
          onClose={() => {
            setTarget(undefined);
            forceShow(false);
          }}
        />
      )}
      <HrefPopover
        open={open}
        updatedSelection={handleUpdatedSelection}
        onClose={() => {
          setOpen(false);
          forceShow(false);
        }}
      />
    </>
  );
}

export default Href;
