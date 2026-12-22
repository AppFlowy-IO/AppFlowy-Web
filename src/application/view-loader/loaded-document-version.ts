import type { getCachedCollabProvider } from '@/application/db';
import type { YDoc } from '@/application/types';

// A page may already be repaired before WebSocket sync starts. Keep the HTTP
// snapshot version separate from doc.version, which belongs to sync.
const loadedVersions = new WeakMap<YDoc, { workspaceId: string; viewId: string; version?: string }>();

type Provider = ReturnType<typeof getCachedCollabProvider>;

function snapshotKey(workspaceId: string, viewId: string) {
  return `page-snapshot:v1:${workspaceId}:${viewId}`;
}

export function rememberLoadedDocumentVersion(
  doc: YDoc,
  workspaceId: string,
  viewId: string,
  version: string | undefined,
  provider?: Provider
): void {
  loadedVersions.set(doc, { workspaceId, viewId, version });
  if (!provider) return;

  // Store the hint with the page bytes so a cache reset also removes it.
  // Failure to save a notification must not retry an already applied snapshot.
  const key = snapshotKey(workspaceId, viewId);

  void (version ? provider.set(key, version) : provider.del(key)).catch(() => undefined);
}

export async function restoreLoadedDocumentVersion(
  doc: YDoc,
  workspaceId: string,
  viewId: string,
  provider: Provider
): Promise<void> {
  if (!provider || loadedVersions.has(doc)) return;

  const version: unknown = await provider.get(snapshotKey(workspaceId, viewId)).catch(() => undefined);

  // A concurrent HTTP read may have already applied a newer snapshot.
  if (!loadedVersions.has(doc)) {
    loadedVersions.set(doc, { workspaceId, viewId, version: typeof version === 'string' ? version : undefined });
  }
}

export function getLoadedDocumentVersion(doc: YDoc, workspaceId: string, viewId: string): string | undefined {
  const loaded = loadedVersions.get(doc);

  return loaded?.workspaceId === workspaceId && loaded.viewId === viewId ? loaded.version : undefined;
}
