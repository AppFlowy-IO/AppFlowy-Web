import type { YDoc } from '@/application/types';

// A page may already be repaired before WebSocket sync starts. Keep the HTTP
// snapshot version separate from doc.version, which belongs to sync.
const loadedVersions = new WeakMap<YDoc, { workspaceId: string; viewId: string; version: string }>();

export function rememberLoadedDocumentVersion(
  doc: YDoc,
  workspaceId: string,
  viewId: string,
  version: string | undefined
): void {
  if (version) loadedVersions.set(doc, { workspaceId, viewId, version });
  else loadedVersions.delete(doc);
}

export function getLoadedDocumentVersion(doc: YDoc, workspaceId: string, viewId: string): string | undefined {
  const loaded = loadedVersions.get(doc);

  return loaded?.workspaceId === workspaceId && loaded.viewId === viewId ? loaded.version : undefined;
}
