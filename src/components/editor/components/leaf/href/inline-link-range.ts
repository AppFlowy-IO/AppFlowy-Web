import { Editor, Path, Range, Text, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

/** Formatting and comment marks can split one hyperlink into several sibling leaves. */
export function inlineLinkRange(editor: ReactEditor, text: Text): Range | undefined {
  let path: Path;

  try {
    path = ReactEditor.findPath(editor, text);
  } catch {
    return;
  }

  // A collaborator may have replaced the original leaf while the menu was open.
  if (!Editor.hasPath(editor, path) || Editor.node(editor, path)[0] !== text) return;
  if (text.mention) return Editor.range(editor, path);
  if (!text.href) return;

  const [{ children }, parentPath] = Editor.parent(editor, path);
  const matches = (index: number) => {
    const leaf = children[index];

    return (
      Text.isText(leaf) &&
      !leaf.mention &&
      !leaf.formula &&
      leaf.href === text.href &&
      leaf.link_name === text.link_name &&
      leaf.is_page_link === text.is_page_link
    );
  };
  let start = path[path.length - 1];
  let end = start;

  while (start > 0 && matches(start - 1)) start--;
  while (end + 1 < children.length && matches(end + 1)) end++;
  return Editor.range(editor, [...parentPath, start], [...parentPath, end]);
}

export function removeInlineLink(editor: Editor, range: Range) {
  Transforms.unsetNodes(editor, ['href', 'link_name', 'is_page_link'], { at: range, match: Text.isText });
}
