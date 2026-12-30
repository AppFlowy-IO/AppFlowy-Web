import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { APP_EVENTS } from '@/application/constants';
import { Role, View } from '@/application/types';
import { isSpaceView } from '@/application/view-utils';
import { useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';
import { useEditorContext } from '@/components/editor/EditorContext';

type AccessEvent = { viewId?: string | null };
type Props = {
  view: View;
  // Direct database links already have a permission-aware parent lookup.
  // null means unavailable, undefined means the path should load the parent.
  parent?: View | null;
  revision: number;
  rowTitle?: string;
  bookmark: boolean;
};

// One set of listeners per path, independent of the depth of the document.
function PagePath({ view, parent, revision, rowTitle, bookmark, guest, workspace }: Props & {
  guest: boolean;
  workspace?: string;
}) {
  const { workspaceId, eventEmitter, loadViewMeta } = useEditorContext();
  const { t } = useTranslation();
  const [path, setPath] = useState<View[]>([]);
  const revoked = useRef(new Set<string>());
  const start = parent === undefined ? view.parent_view_id : parent?.view_id;

  useEffect(() => {
    if (!start || !loadViewMeta) return;
    let version = 0;
    const watched = new Set<string>();
    const known = new Map<string, View>();

    const refresh = async (authoritative = false) => {
      const request = ++version;
      const seen = new Set([workspaceId, view.view_id]);
      const next: View[] = [];
      let id: string | undefined = start;

      watched.clear();
      while (id && !seen.has(id)) {
        watched.add(id);
        if (revoked.current.has(id)) break;
        seen.add(id);
        const item: View | null = id === parent?.view_id ? parent : known.get(id) ??
          await loadViewMeta(id, undefined, { metadataOnly: true, authoritative }).catch(() => null);

        if (request !== version) return;
        if (!item || item.view_id !== id || item.extra?.is_hidden_space || (guest && isSpaceView(item))) break;
        known.set(id, item);
        next.unshift(item);
        id = item.parent_view_id;
      }

      setPath(next);
    };

    const revoke = ({ viewId }: AccessEvent = {}) => {
      if (!viewId) return;
      revoked.current.add(viewId);
      // The previous path can still be visible while Reload reads its first parent.
      setPath(previous => {
        const index = previous.findIndex(item => item.view_id === viewId);

        return index < 0 ? previous : previous.slice(index + 1);
      });
      if (!watched.has(viewId) && !known.has(viewId)) return;
      known.delete(viewId);
      void refresh();
    };

    const restore = ({ viewId }: AccessEvent = {}) => {
      if (!viewId || !revoked.current.delete(viewId) || !watched.has(viewId)) return;
      void refresh(true);
    };

    const update = (item: View) => {
      if (!watched.has(item.view_id) || revoked.current.has(item.view_id)) return;
      known.set(item.view_id, item);
      void refresh();
    };

    const outline = (views: View[]) => {
      // Visit the outline at most once, even for deeply nested paths.
      const pending = new Set(watched);
      const stack = [...views];
      let changed = false;

      while (stack.length && pending.size) {
        const item = stack.pop()!;

        if (pending.delete(item.view_id) && !revoked.current.has(item.view_id) && item !== known.get(item.view_id)) {
          known.set(item.view_id, item);
          changed = true;
        }

        if (item.children) stack.push(...item.children);
      }

      if (changed) void refresh();
    };

    eventEmitter?.on(APP_EVENTS.VIEW_ACCESS_REVOKED, revoke);
    eventEmitter?.on(APP_EVENTS.VIEW_ACCESS_RESTORED, restore);
    eventEmitter?.on(APP_EVENTS.VIEW_META_CHANGED, update);
    eventEmitter?.on(APP_EVENTS.OUTLINE_LOADED, outline);
    void refresh(revision > 0);
    return () => {
      version++;
      eventEmitter?.off(APP_EVENTS.VIEW_ACCESS_REVOKED, revoke);
      eventEmitter?.off(APP_EVENTS.VIEW_ACCESS_RESTORED, restore);
      eventEmitter?.off(APP_EVENTS.VIEW_META_CHANGED, update);
      eventEmitter?.off(APP_EVENTS.OUTLINE_LOADED, outline);
    };
  }, [start, workspaceId, view.view_id, parent, revision, guest, eventEmitter, loadViewMeta]);

  const names = [...path, view].map(item => item.name?.trim() || t('menuAppHeader.defaultNewPageName'));

  if (workspace) names.unshift(workspace);
  if (rowTitle) names.push(rowTitle);
  if (bookmark) return <BookmarkPath names={names} />;
  return <div className='embed-page-breadcrumb'>{names.join(' / ')}</div>;
}

function BookmarkPath({ names }: { names: string[] }) {
  const line = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [compact, setCompact] = useState(false);
  const full = names.join(' / ');
  const collapsible = names.length > 2;

  useLayoutEffect(() => {
    const box = line.current;
    const content = measure.current;

    if (!box || !content || !collapsible) return;
    const update = () => setCompact(content.offsetWidth > box.clientWidth);
    const observer = new ResizeObserver(update);

    update();
    observer.observe(box);
    observer.observe(content);
    return () => observer.disconnect();
  }, [collapsible, full]);

  return (
    <div className='bookmark-breadcrumb' ref={line}>
      {collapsible && <span ref={measure} aria-hidden='true' data-path={full} />}
      {collapsible && compact ? [names[0], '...', ...names.slice(Math.max(2, names.length - 3))].join(' / ') : full}
    </div>
  );
}

export function PageLinkBreadcrumb(props: Props) {
  const { view, parent } = props;
  const { workspaceId } = useEditorContext();
  const workspace = useUserWorkspaceInfoOptional()?.selectedWorkspace;
  const current = workspace?.id === workspaceId ? workspace : undefined;
  const guest = current?.role === Role.Guest;
  const start = parent === undefined ? view.parent_view_id : parent?.view_id;

  return (
    <PagePath
      key={JSON.stringify([workspaceId, view.view_id, start, guest])}
      {...props}
      guest={guest}
      workspace={current?.name}
    />
  );
}
