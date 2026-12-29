import { openUrl, parseAppFlowyPageLink, parseAppFlowyPageRoute, workspaceIdFromAppPathname } from '@/utils/url';

const workspaceId = '3df0c6bb-417f-4f81-939a-c6114f160f9a';
const viewId = '5d62b705-fee1-43c5-bd20-75a40aef254d';
const rowId = '439bd5d7-6b22-4117-8465-539dcc6c55d9';
const databaseViewId = 'b709de16-f480-43cb-a175-03b1808449cf';

describe('parseAppFlowyPageRoute', () => {
  it.each([
    [workspaceId.replace(/-/g, ''), viewId.replace(/-/g, '')],
    [`%7B${workspaceId}%7D`, `urn:uuid:${viewId}`],
    [workspaceId.toUpperCase(), viewId.toUpperCase()],
  ])('recognizes alternate workspace and view IDs accepted by the router (%s, %s)', (workspace, view) => {
    const url = `https://app.example.com/app/${workspace}/${view}?v=${databaseViewId}`;

    expect(parseAppFlowyPageRoute(url, 'app.example.com')).toMatchObject({ workspaceId, viewId });
    expect(parseAppFlowyPageLink(url, 'app.example.com')).toBeUndefined();
  });

  it.each(['%zz', 'not-a-view', 'a%2Fb'])('ignores invalid view IDs (%s)', (view) => {
    expect(
      parseAppFlowyPageRoute(`https://app.example.com/app/${workspaceId}/${view}`, 'app.example.com')
    ).toBeUndefined();
  });

  it.each([`v=${databaseViewId}`, 'custom=target', 'r=invalid'])('keeps a local page private with query %s', (query) => {
    const url = `https://app.example.com/app/${workspaceId}/${viewId}?${query}`;
    const route = parseAppFlowyPageRoute(url, 'app.example.com');

    expect(route).toMatchObject({ workspaceId, viewId });
    expect(route?.searchParams.toString()).toBe(query);
    expect(parseAppFlowyPageLink(url, 'app.example.com')).toBeUndefined();
    expect(parseAppFlowyPageRoute(url, 'other.example.com')).toBeUndefined();
  });
});

describe('parseAppFlowyPageLink', () => {
  it('resolves a database page on the current AppFlowy host', () => {
    expect(parseAppFlowyPageLink(`http://localhost:3000/app/${workspaceId}/${viewId}`, 'localhost')).toEqual({
      workspaceId,
      viewId,
    });
  });

  it('preserves a block target on an internal page link', () => {
    expect(
      parseAppFlowyPageLink(
        `https://beta.appflowy.cloud/app/${workspaceId}/${viewId}?blockId=paragraph-1`,
        'beta.appflowy.cloud'
      )
    ).toEqual({
      workspaceId,
      viewId,
      blockId: 'paragraph-1',
    });
  });

  it('does not treat another AppFlowy installation as a local page mention', () => {
    expect(
      parseAppFlowyPageLink(`https://other.appflowy.cloud/app/${workspaceId}/${viewId}`, 'beta.appflowy.cloud')
    ).toBeUndefined();
  });

  it('preserves a database row target for a row-page mention', () => {
    expect(
      parseAppFlowyPageLink(
        `http://localhost:3000/app/${workspaceId}/${viewId}?v=${databaseViewId}&r=${rowId}`,
        'localhost'
      )
    ).toEqual({
      workspaceId,
      viewId,
      databaseViewId,
      rowId,
    });
  });

  it('resolves a selected tab for Button page navigation', () => {
    const page = `http://localhost:3000/app/${workspaceId}/${viewId}`;
    expect(parseAppFlowyPageLink(`${page}?v=${databaseViewId}`, 'localhost', true)).toEqual({
      workspaceId,
      viewId,
      databaseViewId,
    });
    expect(parseAppFlowyPageLink(`${page}?v=invalid`, 'localhost', true)).toBeUndefined();
  });

  it('rejects a link with a database tab selection that a page mention cannot represent', () => {
    expect(
      parseAppFlowyPageLink(`http://localhost:3000/app/${workspaceId}/${viewId}?v=${viewId}`, 'localhost')
    ).toBeUndefined();
  });
});

describe('workspaceIdFromAppPathname', () => {
  it('extracts the workspace id from a page route', () => {
    expect(workspaceIdFromAppPathname(`/app/${workspaceId}/${viewId}`)).toBe(workspaceId);
  });

  it('extracts the workspace id from a workspace root route', () => {
    expect(workspaceIdFromAppPathname(`/app/${workspaceId}`)).toBe(workspaceId);
  });

  it('returns undefined for non-workspace app routes', () => {
    expect(workspaceIdFromAppPathname('/app/trash')).toBeUndefined();
    expect(workspaceIdFromAppPathname('/')).toBeUndefined();
  });
});

it('severs the opener when a document link opens an external tab', async () => {
  const open = jest.spyOn(window, 'open').mockReturnValue(null);

  try {
    await openUrl('https://example.com/page', '_blank');
    expect(open).toHaveBeenCalledWith('https://example.com/page', '_blank', 'noopener,noreferrer');
  } finally {
    open.mockRestore();
  }
});

it('navigates the current tab when the caller omits a target', async () => {
  const open = jest.spyOn(window, 'open').mockReturnValue(null);

  try {
    await openUrl('example.com/page');
    expect(open).toHaveBeenCalledWith('https://example.com/page', '_self', undefined);
  } finally {
    open.mockRestore();
  }
});
