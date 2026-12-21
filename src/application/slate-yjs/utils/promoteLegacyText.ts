import { v5 as uuidv5 } from 'uuid';
import * as Y from 'yjs';

import { BlockData, YjsEditorKey, YSharedRoot } from '@/application/types';

import { serializeBlockData } from './serialize-block-data';
import { getBlock, getTextMap } from './yjs';

export const LEGACY_TEXT_PROMOTION = 'promoteLegacyText';

// Concurrent first edits must refer to the same Y.Text items. Merely using
// the same map key would discard the edits inside the losing Y.Text.
export function promoteLegacyText(root: YSharedRoot, blockId: string, original: BlockData) {
  const doc = root.doc;
  const block = getBlock(blockId, root);
  const texts = getTextMap(root);
  const { delta, ...data } = original;

  if (!doc || !block || !Array.isArray(delta) || texts.has(blockId)) return;
  const text = new Y.Text();

  text.applyDelta(delta);

  // As in board-initialization, replay immutable defaults built in an isolated
  // document. Older Yrs readers require 32-bit client IDs.
  const reserved = new Set([doc.clientID]);
  const defaults = (parent: Y.Map<unknown>, values: Record<string, unknown>, content: unknown) => {
    const slots = Object.keys(values).map((key) => [key, parent._map.get(key)?.lastId]);
    const identity = JSON.stringify(['legacy-text-v1', parent._item?.id, slots, content]);
    const seed = new Y.Doc();

    try {
      let client = parseInt(uuidv5(identity, uuidv5.URL).slice(0, 8), 16);

      while (reserved.has(client) || doc.store.clients.has(client)) client = (client + 1) >>> 0;
      reserved.add(client);
      seed.clientID = client;
      const map = seed.getMap('defaults');

      for (const [key, value] of Object.entries(values)) {
        map.set(key, value);
        const item = map._map.get(key)!;

        item.parent = parent;
        item.origin = parent._map.get(key)?.lastId ?? null;
      }

      return Y.encodeStateAsUpdate(seed);
    } finally {
      seed.destroy();
    }
  };

  // A change to another property (e.g. code language) must not change the
  // identity of the text. Publish both parts together outside the undo stack.
  const metadata = {
    [YjsEditorKey.block_external_id]: blockId,
    [YjsEditorKey.block_external_type]: YjsEditorKey.text,
    [YjsEditorKey.block_data]: serializeBlockData(block.get(YjsEditorKey.block_type), data),
  };
  const update = Y.mergeUpdates([defaults(texts, { [blockId]: text }, delta), defaults(block, metadata, metadata)]);

  Y.applyUpdate(doc, update, LEGACY_TEXT_PROMOTION);
}
