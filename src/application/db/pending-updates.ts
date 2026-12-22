import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';

/** Yjs update events contain integrated writes only. A map replacement can
 * emit its deletion while its insertion is still waiting for another update. */
export function persistPendingUpdates(doc: Y.Doc, store: (bytes: Uint8Array, origin: unknown) => void) {
  let lastStructs: Uint8Array | undefined;
  let lastDeletes: Uint8Array | null;
  const onTransaction = (transaction: Y.Transaction) => {
    const structs = doc.store.pendingStructs?.update;
    const deletes = doc.store.pendingDs;
    const changed = structs !== lastStructs || deletes !== lastDeletes;

    lastStructs = structs;
    lastDeletes = deletes;
    if (changed && (structs || deletes)) {
      // Store the transaction with its pending bytes before the provider
      // appends the ordinary (possibly deletion-only) update event.
      store(Y.encodeStateAsUpdate(doc, Y.encodeStateVector(transaction.beforeState)), transaction.origin);
    }
  };

  doc.on('afterTransaction', onTransaction);
  return () => doc.off('afterTransaction', onTransaction);
}

export class CollabIndexeddbPersistence extends IndexeddbPersistence {
  private readonly stopPersistingPending: () => void;

  constructor(name: string, doc: Y.Doc) {
    super(name, doc);
    this.stopPersistingPending = persistPendingUpdates(doc, this._storeUpdate);
  }

  override destroy() {
    this.stopPersistingPending();
    return super.destroy();
  }
}
