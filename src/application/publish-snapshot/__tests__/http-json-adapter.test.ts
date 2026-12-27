import { ViewLayout } from '@/application/types';
import { executeAPIRequest, getAxios } from '@/application/services/js-services/http/core';
import {
  createHttpJsonPublishSnapshotDataSource,
  fetchPublishedPageSnapshot,
  getPublishedPageSnapshotEndpoint,
} from '@/application/publish-snapshot/http-json-adapter';
import { publishedDocumentPayload } from '@/application/publish-snapshot/__fixtures__/published-page-snapshots';

jest.mock('@/application/services/js-services/http/core', () => ({
  executeAPIRequest: jest.fn(),
  getAxios: jest.fn(),
}));

const mockExecuteAPIRequest = executeAPIRequest as unknown as jest.Mock;
const mockGetAxios = getAxios as unknown as jest.Mock;
const mockGet = jest.fn();

describe('http JSON publish snapshot adapter', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGet.mockResolvedValue({
      data: {
        code: 0,
        message: '',
        data: publishedDocumentPayload,
      },
    });
    mockGetAxios.mockReturnValue({ get: mockGet });
    mockExecuteAPIRequest.mockImplementation(async (request: () => Promise<{ data: { data: unknown } }>) => {
      const response = await request();

      return response.data.data;
    });
  });

  it('builds the future JSON snapshot endpoint with encoded path segments', () => {
    expect(getPublishedPageSnapshotEndpoint('team space', 'document/page')).toBe(
      '/api/workspace/v2/published/team%20space/document%2Fpage/snapshot'
    );
  });

  it('fetches a publish snapshot payload through the standard API envelope', async () => {
    await expect(fetchPublishedPageSnapshot('team space', 'document/page')).resolves.toBe(publishedDocumentPayload);

    expect(mockExecuteAPIRequest).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith('/api/workspace/v2/published/team%20space/document%2Fpage/snapshot', {
      transformResponse: [expect.any(Function)],
    });
  });

  it('keeps all digits of the people who made or edited a row', async () => {
    await fetchPublishedPageSnapshot('namespace', 'table');
    const [, { transformResponse }] = mockGet.mock.calls[0] as [
      string,
      { transformResponse: ((data: unknown) => unknown)[] }
    ];
    const parse = transformResponse[0];

    expect(
      parse('{"data":{"rows":[{"created_by":612839201736192001,"last_edited_by": 612839201736192002, "height":60}]}}')
    ).toEqual({
      data: { rows: [{ created_by: '612839201736192001', last_edited_by: '612839201736192002', height: 60 }] },
    });
    // Text that only looks like it, and an id that a number holds.
    expect(parse('{"name":"{\\"created_by\\":612839201736192001}","created_by":7}')).toEqual({
      name: '{"created_by":612839201736192001}',
      created_by: 7,
    });
    expect(parse('<html>Bad Gateway</html>')).toBe('<html>Bad Gateway</html>');
    expect(parse('')).toBe('');
  });

  it('creates a data source that normalizes sparse JSON payloads', async () => {
    const dataSource = createHttpJsonPublishSnapshotDataSource(async () => ({
      schemaVersion: 1,
      kind: 'document',
      namespace: 'namespace',
      publishName: 'publish-name',
      view: {
        viewId: 'view-id',
        name: 'Document',
        icon: null,
        extra: null,
        layout: ViewLayout.Document,
      },
    }));

    await expect(dataSource.getPage('namespace', 'publish-name')).resolves.toMatchObject({
      view: {
        childViews: [],
        ancestorViews: [],
        visibleViewIds: [],
        databaseRelations: {},
      },
      document: {
        children: [],
      },
    });
  });
});
