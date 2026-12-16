import isEqual from 'lodash-es/isEqual';
import * as Y from 'yjs';

import {
  generateBlockId,
  getBlock,
  getChildrenArray,
  getChildrenMap,
  getPageId,
  getTextMap,
  stripInlineCommentIdsFromDelta,
} from '@/application/slate-yjs/utils/yjs';
import { CollabOrigin, YjsEditorKey as Key, YSharedRoot } from '@/application/types';

import { detachedDocument, documentBlocks } from '../creation/row-template-graph-data';

import { isBlankRowPage, readRowDocumentEmptiness, readTemplateDocumentEmptiness } from './document';

export class ChangedPageError extends Error {}

// Capture the exact body, including deletions (which do not advance a Yjs
// state vector). A remote edit while the picker is open retires this apply.
export function captureTemplateDestination(doc: Y.Doc) {
  if (doc.store.pendingDs || doc.store.pendingStructs || readRowDocumentEmptiness(doc) === undefined)
    throw new ChangedPageError();
  // Only the initial placeholder may be removed without explicit confirmation.
  const empty = isBlankRowPage(doc);
  const original = Y.encodeStateAsUpdate(doc);
  const assertCurrent = () => {
    if (doc.store.pendingDs || doc.store.pendingStructs || !isEqual(original, Y.encodeStateAsUpdate(doc)))
      throw new ChangedPageError();
  };

  return {
    empty,
    assertCurrent,
    commit(source: Y.Doc, replace: boolean) {
      // Prepare against a private replica. Even a broken descendant cannot
      // leave a half-applied tree or erase the destination.
      assertCurrent();
      const draft = detachedDocument(original, doc.guid);

      try {
        const start = Y.encodeStateVector(draft);

        copyBody(source, draft, replace || empty);
        const update = Y.encodeStateAsUpdate(draft, start);

        assertCurrent();
        Y.applyUpdate(doc, update, CollabOrigin.LocalManual);
      } finally {
        draft.destroy();
      }
    },
  };
}

function copyBody(source: Y.Doc, target: Y.Doc, replace: boolean) {
  const from = source.getMap(Key.data_section) as YSharedRoot;
  const to = target.getMap(Key.data_section) as YSharedRoot;
  const blocks = documentBlocks(target);
  const root = getPageId(to);
  const children = getChildrenArray(getBlock(root, to).get(Key.block_children), to);
  const originals = children.toArray();
  const seen = new Set<string>();
  const childIds = (id: string) => {
    const list = getChildrenArray(getBlock(id, from).get(Key.block_children), from);

    return list?.toArray() ?? [];
  };

  function copy(id: string, parent: string): string {
    const block = getBlock(id, from);

    if (!block || seen.has(id) || id === getPageId(from)) throw new Error('Invalid template block tree');
    seen.add(id);
    const next = generateBlockId();
    const value = block.clone() as Y.Map<unknown>;

    if (blocks.has(next)) throw new Error('Block identity already exists');
    value.set(Key.block_id, next);
    value.set(Key.block_parent, parent);
    value.set(Key.block_children, next);
    const externalId = block.get(Key.block_external_id);

    if (externalId) {
      const text = getTextMap(from).get(externalId);
      const copyText = new Y.Text();

      if (!text) throw new Error('Missing template text');
      value.set(Key.block_external_id, next);
      copyText.applyDelta(stripInlineCommentIdsFromDelta(text.toDelta()));
      getTextMap(to).set(next, copyText);
    }

    blocks.set(next, value);
    const list = new Y.Array<string>();

    getChildrenMap(to).set(next, list);
    list.push(childIds(id).map((child) => copy(child, next)));
    return next;
  }

  const ids = childIds(getPageId(from)).map((id) => copy(id, root));

  if (!ids.length || readTemplateDocumentEmptiness(source) !== false) throw new Error('Template content is missing');
  children.push(ids);
  if (replace) {
    // Delete whole subtrees without applying the editor's single-block
    // column reflow. Desktop omits child arrays for some leaf blocks.
    const discard = (id: string) => {
      const block = getBlock(id, to);
      const childKey = block.get(Key.block_children);
      const textKey = block.get(Key.block_external_id);

      blocks.delete(id);
      getChildrenArray(childKey, to)?.toArray().forEach(discard);
      getChildrenMap(to).delete(childKey);
      if (textKey) getTextMap(to).delete(textKey);
    };

    children.delete(0, originals.length);
    originals.forEach(discard);
  }
}
