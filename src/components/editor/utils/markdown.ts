import { Editor, Range, Transforms } from 'slate';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { EditorMarkFormat } from '@/application/slate-yjs/types';
import { getBlockEntry, getSharedRoot } from '@/application/slate-yjs/utils/editor';
import { getBlock, getText } from '@/application/slate-yjs/utils/yjs';
import {
  BlockData,
  BlockType,
  HeadingBlockData,
  NumberedListBlockData,
  TodoListBlockData,
  ToggleListBlockData,
  YjsEditorKey,
} from '@/application/types';

import { applyMathShortcut } from './math-equation';

enum SpecialSymbol {
  EM_DASH = '—',
  RIGHTWARDS_DOUBLE_ARROW = '⇒',
  RIGHTWARDS_SINGLE_ARROW = '→',
}

type TriggerHotKey = {
  [key in BlockType | EditorMarkFormat | SpecialSymbol]?: string[];
};

const defaultTriggerChar: TriggerHotKey = {
  [BlockType.HeadingBlock]: [' '],
  [BlockType.QuoteBlock]: [' '],
  [BlockType.CodeBlock]: ['`'],
  [BlockType.BulletedListBlock]: [' '],
  [BlockType.NumberedListBlock]: [' '],
  [BlockType.TodoListBlock]: [' '],
  [BlockType.ToggleListBlock]: [' '],
  [BlockType.DividerBlock]: ['-', '*'],
  [EditorMarkFormat.Bold]: ['*', '_'],
  [EditorMarkFormat.Italic]: ['*', '_'],
  [EditorMarkFormat.StrikeThrough]: ['~'],
  [EditorMarkFormat.Code]: ['`'],
  [EditorMarkFormat.Formula]: ['$'],
  [EditorMarkFormat.Href]: [')'],
  [SpecialSymbol.EM_DASH]: ['-'],
  [SpecialSymbol.RIGHTWARDS_DOUBLE_ARROW]: ['>'],
};

// create a set of all trigger characters
export const allTriggerChars = new Set(Object.values(defaultTriggerChar).flat());

// Define the rules for markdown shortcuts
type Rule = {
  type: 'block' | 'mark' | 'symbol';
  match: RegExp;
  format: string;
  transform?: (editor: YjsEditor, match: RegExpMatchArray) => void;
  filter?: (editor: YjsEditor, match: RegExpMatchArray) => boolean;
};

function deletePrefix(editor: YjsEditor, offset: number) {
  const entry = getBlockEntry(editor);

  if (!entry) return;
  const [, path] = entry;

  const { selection } = editor;

  if (!selection) return;
  try {
    editor.select({
      anchor: editor.start(path),
      focus: { path: selection.focus.path, offset: offset },
    });
  } catch (error) {
    console.error(error);
  }

  editor.delete();
}

function getNodeType(editor: YjsEditor) {
  const entry = getBlockEntry(editor);

  if (!entry) return;

  const [node] = entry;

  return node.type as BlockType;
}

function getBlockData(editor: YjsEditor) {
  const entry = getBlockEntry(editor);

  if (!entry) return;

  const [node] = entry;

  return node.data as BlockData;
}

function getLineText(editor: YjsEditor) {
  const entry = getBlockEntry(editor);

  if (!entry) return;

  const [node] = entry;

  const sharedRoot = getSharedRoot(editor);
  const block = getBlock(node.blockId as string, sharedRoot);
  const yText = getText(block.get(YjsEditorKey.block_external_id), sharedRoot);

  return yText.toJSON();
}

const rules: Rule[] = [
  // Blocks
  {
    type: 'block',
    match: /^(#{1,6})\s/,
    format: BlockType.HeadingBlock,
    filter: (editor, match) => {
      const level = match[1].length;
      const blockType = getNodeType(editor);
      const blockData = getBlockData(editor);

      return blockType === BlockType.HeadingBlock && (blockData as HeadingBlockData).level === level;
    },
    transform: (editor, match) => {
      const level = match[1].length;
      const entry = getBlockEntry(editor);

      if (!entry) return;

      const [node] = entry;

      const blockType = getNodeType(editor);

      // If the current block is a toggle list block, we don't need to change the block type
      if (blockType === BlockType.ToggleListBlock) {
        CustomEditor.setBlockData(editor, node.blockId as string, { level });
        deletePrefix(editor, level);
        return;
      }

      CustomEditor.turnToBlock<HeadingBlockData>(editor, node.blockId as string, BlockType.HeadingBlock, { level });
      deletePrefix(editor, level);
    },
  },
  {
    type: 'block',
    match: /^>\s/,
    format: BlockType.ToggleListBlock,
    filter: (editor) => {
      return getNodeType(editor) === BlockType.ToggleListBlock;
    },
    transform: (editor) => {
      const type = getNodeType(editor);
      let level: number | undefined;

      // If the current block is a heading block, we need to get the level of the heading block
      if (type === BlockType.HeadingBlock) {
        level = (getBlockData(editor) as HeadingBlockData).level;
      }

      const entry = getBlockEntry(editor);

      if (!entry) return;

      const [node] = entry;

      if (!node) return;
      CustomEditor.turnToBlock<ToggleListBlockData>(editor, node.blockId as string, BlockType.ToggleListBlock, {
        collapsed: false,
        level,
      });
      deletePrefix(editor, 1);
    },
  },
  {
    type: 'block',
    match: /^"\s/,
    format: BlockType.QuoteBlock,
    filter: (editor) => {
      return getNodeType(editor) === BlockType.QuoteBlock;
    },
    transform: (editor) => {
      const entry = getBlockEntry(editor);

      if (!entry) return;

      const [node] = entry;

      if (!node) return;
      CustomEditor.turnToBlock(editor, node.blockId as string, BlockType.QuoteBlock, {});
      deletePrefix(editor, 1);
    },
  },
  {
    type: 'block',
    match: /^(-)?\[(x| )?\]\s/,
    format: BlockType.TodoListBlock,
    filter: (editor, match) => {
      const checked = match[2] === 'x';
      const blockType = getNodeType(editor);
      const blockData = getBlockData(editor);

      return blockType === BlockType.TodoListBlock && (blockData as TodoListBlockData).checked === checked;
    },
    transform: (editor, match) => {
      const checked = match[2] === 'x';

      const entry = getBlockEntry(editor);

      if (!entry) return;

      const [node] = entry;

      if (!node) return;
      CustomEditor.turnToBlock<TodoListBlockData>(editor, node.blockId as string, BlockType.TodoListBlock, { checked });
      deletePrefix(editor, match[0].length - 1);
    },
  },

  {
    type: 'block',
    match: /^(`){3,}$/,
    format: BlockType.CodeBlock,
    filter: (editor) => {
      const text = getLineText(editor);

      return text !== '``' || getNodeType(editor) === BlockType.CodeBlock;
    },
    transform: (editor) => {
      const entry = getBlockEntry(editor);

      if (!entry) return;

      const [node] = entry;

      if (!node) return;
      CustomEditor.turnToBlock(editor, node.blockId as string, BlockType.CodeBlock, {});
      deletePrefix(editor, 2);
    },
  },
  {
    type: 'block',
    match: /^(-|\*|\+)\s/,
    format: BlockType.BulletedListBlock,
    filter: (editor) => {
      return getNodeType(editor) === BlockType.BulletedListBlock;
    },
    transform: (editor) => {
      const entry = getBlockEntry(editor);

      if (!entry) return;

      const [node] = entry;

      if (!node) return;
      CustomEditor.turnToBlock(editor, node.blockId as string, BlockType.BulletedListBlock, {});
      deletePrefix(editor, 1);
    },
  },
  {
    type: 'block',
    match: /^(\d+)\.\s/,
    format: BlockType.NumberedListBlock,
    filter: (editor, match) => {
      const start = parseInt(match[1]);
      const blockType = getNodeType(editor);
      const blockData = getBlockData(editor);

      return (
        (blockData && 'level' in blockData && (blockData as HeadingBlockData).level > 0) ||
        (blockType === BlockType.NumberedListBlock && (blockData as NumberedListBlockData).number === start)
      );
    },
    transform: (editor, match) => {
      const start = parseInt(match[1]);

      const entry = getBlockEntry(editor);

      if (!entry) return;

      const [node] = entry;

      if (!node) return;
      CustomEditor.turnToBlock<NumberedListBlockData>(editor, node.blockId as string, BlockType.NumberedListBlock, {
        number: start,
      });
      deletePrefix(editor, String(start).length + 1);
    },
  },

  {
    type: 'block',
    match: /^([-*_]){3,}|(—-+)$/,
    format: BlockType.DividerBlock,
    filter: (editor) => {
      const text = getLineText(editor);

      return ['--', '**', '__', '—'].every((t) => t !== text) || getNodeType(editor) === BlockType.DividerBlock;
    },
    transform: (editor) => {
      const entry = getBlockEntry(editor);

      if (!entry) return;

      const [node] = entry;

      if (!node) return;
      const newBlockId = CustomEditor.turnToBlock(editor, node.blockId as string, BlockType.DividerBlock, {});

      if (!newBlockId) {
        Transforms.move(editor, { distance: 1, reverse: true });
      } else {
        CustomEditor.addBelowBlock(editor, newBlockId, BlockType.Paragraph, {});
      }
    },
  },

  // marks
  {
    type: 'mark',
    match: /\*\*(.*?)\*\*|__(.*?)__/,
    format: EditorMarkFormat.Bold,
  },
  {
    type: 'mark',
    match: /\*(.*?)\*|_(.*?)_/,
    format: EditorMarkFormat.Italic,
    filter: (_editor, match) => {
      const key = match[0];

      if (key === '**') return true;
      const text = match[1] || match[2];

      return !text || text.length === 0;
    },
  },
  {
    type: 'mark',
    match: /~~(.*?)~~/,
    format: EditorMarkFormat.StrikeThrough,
  },
  {
    type: 'mark',
    match: /`(.*?)`/,
    format: EditorMarkFormat.Code,
    filter: (_editor, match) => {
      const text = match[1];

      return text.length === 0;
    },
  },
  {
    type: 'mark',
    match: /\[(.*?)\]\((.*?)\)/,
    format: EditorMarkFormat.Href,
    filter: (_editor, match) => {
      const href = match[2];

      return href.length === 0;
    },
    transform: (editor, match) => {
      const href = match[2];
      const text = match[1];
      const { selection } = editor;

      if (!selection) return;
      const path = selection.anchor.path;
      const start = match.index!;

      editor.insertText(text);
      Transforms.select(editor, {
        anchor: { path, offset: start },
        focus: { path, offset: start + text.length },
      });

      CustomEditor.addMark(editor, { key: EditorMarkFormat.Href, value: href });
    },
  },
  {
    type: 'symbol',
    match: /--/,
    format: SpecialSymbol.EM_DASH,
    transform: (editor) => {
      editor.delete({
        unit: 'character',
        reverse: true,
      });
      editor.insertText('—');
    },
  },
  {
    type: 'symbol',
    match: /=>/,
    format: SpecialSymbol.RIGHTWARDS_DOUBLE_ARROW,
    transform: (editor) => {
      editor.delete({
        unit: 'character',
        reverse: true,
      });
      editor.insertText('⇒');
    },
  },
  {
    type: 'symbol',
    match: /->/,
    format: SpecialSymbol.RIGHTWARDS_SINGLE_ARROW,
    transform: (editor) => {
      editor.delete({
        unit: 'character',
        reverse: true,
      });
      editor.insertText('→');
    },
  },
];

function closeHistoryGroup(editor: YjsEditor) {
  if (!YHistoryEditor.isYHistoryEditor(editor)) return;

  editor.flushLocalChanges();
  editor.undoManager.stopCapturing();
}

export const applyMarkdown = (editor: YjsEditor, insertText: string): boolean => {
  if (insertText === '$') return applyMathShortcut(editor);
  const { selection } = editor;

  if (!selection || !Range.isCollapsed(selection)) return false;

  const entry = getBlockEntry(editor);

  if (!entry) return false;

  const [, path] = entry;

  const start = Editor.start(editor, path);
  const text =
    editor.string({
      anchor: start,
      focus: selection.focus,
    }) + insertText;

  for (const rule of rules) {
    if (rule.type === 'block') {
      const match = text.match(rule.match);

      if (match && !rule.filter?.(editor, match)) {
        if (rule.transform) {
          rule.transform(editor, match);
        }

        return true;
      }
    } else if (rule.type === 'mark') {
      const path = selection.anchor.path;
      const text =
        editor.string({
          anchor: {
            path,
            offset: 0,
          },
          focus: selection.focus,
        }) + insertText;

      const matches = [...text.matchAll(new RegExp(rule.match, 'g'))];

      const last = matches[matches.length - 1];

      if (last && last.index! + last[0].length === text.length && matches.every((match) => !rule.filter?.(editor, match))) {
        // Undo should restore the literal source, including the closing key.
        // Flush both boundaries so fast typing cannot merge with conversion.
        Transforms.insertText(editor, insertText);
        closeHistoryGroup(editor);
        for (const match of matches.reverse()) {
          const start = match.index!;
          const end = start + match[0].length;
          const matchRange = {
            anchor: { path, offset: start },
            focus: { path, offset: end },
          };

          Transforms.select(editor, matchRange);
          editor.delete();

          if (rule.transform) {
            rule.transform(editor, match);
          } else {
            const formatText = match[1] || match[2];

            editor.insertText(formatText);
            Transforms.select(editor, {
              anchor: { path, offset: start },
              focus: { path, offset: start + formatText.length },
            });
            CustomEditor.toggleMark(editor, { key: rule.format as EditorMarkFormat, value: true });
          }

          Transforms.collapse(editor, { edge: 'end' });
          // A closing delimiter ends this mark. Keep unrelated active marks.
          if (!rule.transform) editor.removeMark(rule.format);
        }

        closeHistoryGroup(editor);
        return true;
      }
    } else if (rule.type === 'symbol') {
      const entry = getBlockEntry(editor);

      if (!entry) return false;

      const [block] = entry;

      if (!block) return false;

      if (block.type === BlockType.CodeBlock) return false;
      const path = selection.anchor.path;
      const text =
        editor.string({
          anchor: {
            path,
            offset: 0,
          },
          focus: selection.focus,
        }) + insertText;
      const match = text.match(rule.match);

      if (match) {
        if (rule.transform) {
          rule.transform(editor, match);
        }

        return true;
      }
    }
  }

  return false;
};
