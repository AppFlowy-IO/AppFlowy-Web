import { View, ViewLayout } from '@/application/types';
import {
  isWidgetViewInOutline,
  resolveSidebarHighlightedViewIds,
  resolveSidebarSelectedViewId,
} from '@/components/app/hooks/resolveSidebarSelectedViewId';

describe('resolveSidebarSelectedViewId', () => {
  const containerViewId = 'container-view-id';
  const gridViewId = 'grid-view-id';
  const boardViewId = 'board-view-id';
  const docViewId = 'doc-view-id';

  const gridView: View = {
    view_id: gridViewId,
    name: 'Grid',
    icon: null,
    layout: ViewLayout.Grid,
    extra: { is_space: false },
    children: [],
    is_published: false,
    is_private: false,
    parent_view_id: containerViewId,
  };

  const boardView: View = {
    view_id: boardViewId,
    name: 'Board',
    icon: null,
    layout: ViewLayout.Board,
    extra: { is_space: false },
    children: [],
    is_published: false,
    is_private: false,
    parent_view_id: containerViewId,
  };

  const containerView: View = {
    view_id: containerViewId,
    name: 'Database',
    icon: null,
    layout: ViewLayout.Grid,
    extra: { is_space: false, is_database_container: true },
    children: [gridView, boardView],
    is_published: false,
    is_private: false,
  };

  const documentView: View = {
    view_id: docViewId,
    name: 'Doc',
    icon: null,
    layout: ViewLayout.Document,
    extra: { is_space: false },
    children: [],
    is_published: false,
    is_private: false,
  };

  const outline: View[] = [
    {
      view_id: 'space',
      name: 'Space',
      icon: null,
      layout: ViewLayout.Document,
      extra: { is_space: true },
      children: [containerView, documentView],
      is_published: false,
      is_private: false,
    },
  ];

  it('falls back to routeViewId when no tabViewId provided', () => {
    expect(resolveSidebarSelectedViewId({ routeViewId: gridViewId, tabViewId: null, outline })).toBe(gridViewId);
  });

  it('selects the first database view when the route is a container', () => {
    expect(resolveSidebarSelectedViewId({ routeViewId: containerViewId, tabViewId: null, outline })).toBe(gridViewId);
  });

  it('falls back to routeViewId when tabViewId is unknown', () => {
    expect(resolveSidebarSelectedViewId({ routeViewId: gridViewId, tabViewId: 'missing', outline })).toBe(gridViewId);
  });

  it('uses tabViewId when both views are in same database container', () => {
    expect(resolveSidebarSelectedViewId({ routeViewId: gridViewId, tabViewId: boardViewId, outline })).toBe(boardViewId);
  });

  it('uses the selected tab from the outline tree when published children omit parent ids', () => {
    const gridWithoutParent = { ...gridView, parent_view_id: undefined };
    const boardWithoutParent = { ...boardView, parent_view_id: undefined };
    const containerWithoutChildParentIds = {
      ...containerView,
      children: [gridWithoutParent, boardWithoutParent],
    };
    const outlineWithoutChildParentIds: View[] = [
      {
        ...outline[0],
        children: [containerWithoutChildParentIds, documentView],
      },
    ];

    expect(
      resolveSidebarSelectedViewId({
        routeViewId: containerViewId,
        tabViewId: boardViewId,
        outline: outlineWithoutChildParentIds,
      })
    ).toBe(boardViewId);
  });

  it('ignores tabViewId when route view is not a database view', () => {
    expect(resolveSidebarSelectedViewId({ routeViewId: docViewId, tabViewId: boardViewId, outline })).toBe(docViewId);
  });

  it('ignores tabViewId when it points to a view in another database container', () => {
    const otherContainerId = 'other-container';
    const otherBoardId = 'other-board';

    const otherBoard: View = {
      view_id: otherBoardId,
      name: 'OtherBoard',
      icon: null,
      layout: ViewLayout.Board,
      extra: { is_space: false },
      children: [],
      is_published: false,
      is_private: false,
      parent_view_id: otherContainerId,
    };

    const otherContainer: View = {
      view_id: otherContainerId,
      name: 'OtherDB',
      icon: null,
      layout: ViewLayout.Grid,
      extra: { is_space: false, is_database_container: true },
      children: [otherBoard],
      is_published: false,
      is_private: false,
    };

    const outlineWithOther: View[] = [
      {
        ...outline[0],
        children: [...(outline[0].children || []), otherContainer],
      },
    ];

    expect(resolveSidebarSelectedViewId({ routeViewId: gridViewId, tabViewId: otherBoardId, outline: outlineWithOther })).toBe(
      gridViewId
    );
  });

  describe('resolveSidebarHighlightedViewIds', () => {
    it('highlights the first database view and its container on a container route', () => {
      expect(
        resolveSidebarHighlightedViewIds({ routeViewId: containerViewId, tabViewId: null, outline })
      ).toEqual([gridViewId, containerViewId]);
    });

    it('highlights the active child and database container when the active route view is a loaded child', () => {
      expect(resolveSidebarHighlightedViewIds({ routeViewId: gridViewId, tabViewId: null, outline })).toEqual([
        gridViewId,
        containerViewId,
      ]);
    });

    it('highlights the active child and database container from breadcrumbs when the outline is shallow', () => {
      const shallowContainer: View = {
        ...containerView,
        children: [],
        has_children: true,
      };

      const shallowOutline: View[] = [
        {
          ...outline[0],
          children: [shallowContainer, documentView],
        },
      ];

      expect(
        resolveSidebarHighlightedViewIds({
          routeViewId: gridViewId,
          tabViewId: null,
          outline: shallowOutline,
          breadcrumbs: [outline[0], shallowContainer, gridView],
        })
      ).toEqual([gridViewId, containerViewId]);
    });

    it('highlights the selected tab view and database container', () => {
      expect(resolveSidebarHighlightedViewIds({ routeViewId: gridViewId, tabViewId: boardViewId, outline })).toEqual([
        boardViewId,
        containerViewId,
      ]);
    });

    it('finds the selected tab parent structurally when parent ids are absent', () => {
      const boardWithoutParent = { ...boardView, parent_view_id: undefined };
      const outlineWithoutChildParentIds: View[] = [
        {
          ...outline[0],
          children: [{ ...containerView, children: [{ ...gridView, parent_view_id: undefined }, boardWithoutParent] }],
        },
      ];

      expect(
        resolveSidebarHighlightedViewIds({
          routeViewId: containerViewId,
          tabViewId: boardViewId,
          outline: outlineWithoutChildParentIds,
        })
      ).toEqual([boardViewId, containerViewId]);
    });

    it('keeps non-database child views selected normally', () => {
      const childDocument: View = {
        ...documentView,
        view_id: 'child-doc-id',
        parent_view_id: 'space',
      };

      expect(
        resolveSidebarHighlightedViewIds({
          routeViewId: childDocument.view_id,
          tabViewId: null,
          outline: [{ ...outline[0], children: [childDocument] }],
          breadcrumbs: [outline[0], childDocument],
        })
      ).toEqual([childDocument.view_id]);
    });
  });

  it('knows the views of dashboard widgets from the loaded pages alone', () => {
    const widgetView = { ...boardView, view_id: 'widget-view', extra: { is_space: false, dashboard_owner: 'dash' } };
    const pages = [{ ...outline[0], children: [{ ...containerView, children: [gridView, widgetView] }] }];

    expect(isWidgetViewInOutline(pages, 'widget-view')).toBe(true);
    expect(isWidgetViewInOutline(pages, gridViewId)).toBe(false);
    expect(isWidgetViewInOutline(pages, 'not-loaded')).toBe(false);
    expect(isWidgetViewInOutline(undefined, 'widget-view')).toBe(false);
  });
});
