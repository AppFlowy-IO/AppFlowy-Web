import { isDashboardOwnedView, isDatabaseLayout, isSpaceView } from '@/application/view-utils';
import { type ChatSourceMode, ViewLayout } from '@/components/chat/types/request';

export { isSpaceView };

export const RAG_SOURCE_OWNERS_METADATA_KEY = 'rag_source_owners';

export interface AIChatRagSource {
  ragId: string;
  ownerViewId?: string;
  ownerDatabaseId?: string;
}

export interface RagSourceOwner {
  view_id?: string;
  database_id?: string;
}

export type RagSourceOwners = Record<string, RagSourceOwner>;

export interface RagScopeView {
  view_id: string;
  layout: number;
  extra?: {
    is_space?: boolean;
    database_id?: string;
    dashboard_owner?: string;
  } | null;
  children: RagScopeView[];
  has_children?: boolean;
  is_space?: boolean;
}

export interface ScopedRagState {
  selectedRagIds: string[];
  preservedRagIds: string[];
  ragIds: string[];
  sourceOwners: RagSourceOwners;
}

/**
 * The server resolves ordinary questions in these chats without the parent's picker tree.
 * A server without source modes says "the whole workspace" with full_workspace, which is false unless chosen.
 */
export function usesAutomaticWorkspaceScope(
  settings: { source_mode?: ChatSourceMode; full_workspace?: boolean } | null
): boolean {
  if (!settings?.source_mode) return settings?.full_workspace === true;
  return settings.source_mode === 'workspace' || settings.source_mode === 'inherited_parent';
}

function visitViews(views: RagScopeView[], visit: (view: RagScopeView) => void) {
  const stack = [...views].reverse();

  while (stack.length > 0) {
    const view = stack.pop();

    if (!view) continue;
    visit(view);

    for (let index = view.children.length - 1; index >= 0; index -= 1) {
      stack.push(view.children[index]);
    }
  }
}

/** Layouts that chat can read as Folder sources. Databases use the mounted view ID. */
export function isChatSourceLayout(layout: number): boolean {
  return layout === ViewLayout.Document || isDatabaseLayout(layout);
}

/** Direct sources in sidebar order for a chat created under this page. The sidebar shows no view of a widget. */
export function inheritedChatSourceIds(parent: RagScopeView): string[] {
  if (isSpaceView(parent)) return [];

  const ids = parent.children
    .filter((child) => child.view_id !== parent.view_id && !isSpaceView(child) && !isDashboardOwnedView(child))
    .filter((child) => isChatSourceLayout(child.layout))
    .map((child) => child.view_id);

  return Array.from(new Set(ids));
}

/** Document IDs only, for a server without source modes: it finds nothing in a database chosen by its view. */
export function collectScopedDocumentIds(views: RagScopeView[]): string[] {
  return collectScopedRagIds(views, (layout) => layout === ViewLayout.Document);
}

/** A mounted database is one source. Documents and spaces can contain more selectable pages. */
export function collectScopedRagIds(views: RagScopeView[], isSource = isChatSourceLayout): string[] {
  const ids: string[] = [];
  const stack = [...views].reverse();

  while (stack.length > 0) {
    const view = stack.pop();

    if (!view || !isSource(view.layout)) continue;

    if (!isSpaceView(view)) {
      ids.push(view.view_id);
    }

    if (view.layout !== ViewLayout.Document) continue;

    for (let index = view.children.length - 1; index >= 0; index -= 1) {
      stack.push(view.children[index]);
    }
  }

  return ids;
}

/** Return every view/database identity that belongs to the raw parent scope. */
export function collectScopedOwnerIds(views: RagScopeView[]): Set<string> {
  const ids = new Set<string>();

  visitViews(views, (view) => {
    ids.add(view.view_id);
    if (view.extra?.database_id) ids.add(view.extra.database_id);
  });

  return ids;
}

export function getRagSourceOwners(metadata: Record<string, unknown> | undefined): RagSourceOwners {
  const value = metadata?.[RAG_SOURCE_OWNERS_METADATA_KEY];

  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};

  return Object.entries(value).reduce<RagSourceOwners>((owners, [ragId, rawOwner]) => {
    if (!rawOwner || typeof rawOwner !== 'object' || Array.isArray(rawOwner)) return owners;

    const owner = rawOwner as Record<string, unknown>;
    const viewId = typeof owner.view_id === 'string' && owner.view_id ? owner.view_id : undefined;
    const databaseId = typeof owner.database_id === 'string' && owner.database_id ? owner.database_id : undefined;

    if (viewId || databaseId) {
      owners[ragId] = {
        ...(viewId ? { view_id: viewId } : {}),
        ...(databaseId ? { database_id: databaseId } : {}),
      };
    }

    return owners;
  }, {});
}

export function isRagSourceOwnerInScope(owner: RagSourceOwner, scopedOwnerIds: Set<string>): boolean {
  return Boolean(
    (owner.view_id && scopedOwnerIds.has(owner.view_id)) || (owner.database_id && scopedOwnerIds.has(owner.database_id))
  );
}

export function createRagSourceOwners(sources: AIChatRagSource[]): RagSourceOwners {
  return sources.reduce<RagSourceOwners>((owners, source) => {
    if (!source.ragId || (!source.ownerViewId && !source.ownerDatabaseId)) return owners;

    owners[source.ragId] = {
      ...(source.ownerViewId ? { view_id: source.ownerViewId } : {}),
      ...(source.ownerDatabaseId ? { database_id: source.ownerDatabaseId } : {}),
    };
    return owners;
  }, {});
}

export function resolveScopedRagState(
  views: RagScopeView[],
  settings: { source_mode?: ChatSourceMode; full_workspace?: boolean; rag_ids?: string[]; metadata?: Record<string, unknown> } | null,
  knownOutsideViewIds: ReadonlySet<string> = new Set()
): ScopedRagState {
  if (settings?.source_mode === 'inherited_parent') {
    const allowed = new Set(settings.rag_ids);
    const inherited = views.flatMap(inheritedChatSourceIds).filter((id) => allowed.has(id));

    return { selectedRagIds: inherited, preservedRagIds: [], ragIds: inherited, sourceOwners: {} };
  }

  const hasSelectedSources = settings?.source_mode ? settings.source_mode === 'selected' : !settings?.full_workspace;

  if (!settings || !hasSelectedSources) {
    return { selectedRagIds: [], preservedRagIds: [], ragIds: [], sourceOwners: {} };
  }

  const selectableIds = settings.source_mode ? collectScopedRagIds(views) : collectScopedDocumentIds(views);

  const savedIds = Array.from(new Set((settings.rag_ids || []).filter(Boolean)));
  const savedIdSet = new Set(savedIds);
  const selectableIdSet = new Set(selectableIds);
  const scopedOwnerIds = collectScopedOwnerIds(views);
  const owners = getRagSourceOwners(settings.metadata);
  const selectedRagIds = selectableIds.filter((id) => savedIdSet.has(id));
  const preservedRagIds: string[] = [];

  for (const id of savedIds) {
    if (selectableIdSet.has(id)) continue;

    const owner = owners[id];

    if (owner) {
      if (isRagSourceOwnerInScope(owner, scopedOwnerIds)) preservedRagIds.push(id);
      continue;
    }

    // A known view inside the raw tree is non-selectable (for example, a
    // chat page). Known out-of-scope view IDs are supplied by navigation
    // lookups. Unknown IDs are opaque legacy sources and must not be erased.
    if (!scopedOwnerIds.has(id) && !knownOutsideViewIds.has(id)) {
      preservedRagIds.push(id);
    }
  }

  const ragIds = [...selectedRagIds, ...preservedRagIds];
  const ragIdSet = new Set(ragIds);
  const sourceOwners = Object.entries(owners).reduce<RagSourceOwners>((next, [ragId, owner]) => {
    if (ragIdSet.has(ragId)) next[ragId] = owner;
    return next;
  }, {});

  return { selectedRagIds, preservedRagIds, ragIds, sourceOwners };
}

export function resolveScopedRagIds(
  views: RagScopeView[],
  settings: { source_mode?: ChatSourceMode; full_workspace?: boolean; rag_ids?: string[]; metadata?: Record<string, unknown> } | null
): string[] {
  return resolveScopedRagState(views, settings).selectedRagIds;
}

export function areSameRagIds(left: string[], right: string[]): boolean {
  if (left.length !== right.length) return false;

  const leftIds = new Set(left);
  const rightIds = new Set(right);

  if (leftIds.size !== left.length || rightIds.size !== right.length) return false;

  return left.every((id) => rightIds.has(id));
}

export function areSameRagSourceOwners(left: RagSourceOwners, right: RagSourceOwners): boolean {
  const leftEntries = Object.entries(left);
  const rightEntries = Object.entries(right);

  if (leftEntries.length !== rightEntries.length) return false;

  return leftEntries.every(([ragId, owner]) => {
    const other = right[ragId];

    return other?.view_id === owner.view_id && other?.database_id === owner.database_id;
  });
}
