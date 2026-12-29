import './init-presentation-i18n';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { getRedirectTo } from '@/application/session/sign_in';
import MainAppRoutes from '@/components/main/MainAppRoutes';

const workspaceId = '27387b91-1919-4ce6-bba0-a1456d3be718';
const id = '6424a3b8-5300-45a7-8b30-f7b53d19f307';
const artifactId = '37d01578-4109-4604-9358-9342b53f1864';
const jobPath = `/app/${workspaceId}/presentation-jobs/${id}`;
const exportPath = `/app/${workspaceId}/presentation-exports/${id}`;
const api = `/api/presentation/${workspaceId}`;
const job = { id, state: 'succeeded', kind: 'slides', artifactId, resultVersion: 3 };
const mockRequest = jest.fn();
let mockUser: string | undefined;

jest.mock('@/i18n/config', () => ({}));
jest.mock('@/components/ui/sonner', () => ({ Toaster: () => null }));
jest.mock('@/components/main/withAppWrapper', () => {
  const { Suspense } = jest.requireActual<typeof import('react')>('react');

  return {
    __esModule: true,
    default: (Component: React.FC) =>
      function MockAppWrapper() {
        return (
          <Suspense fallback={null}>
            <Component />
          </Suspense>
        );
      },
  };
});
jest.mock('@/components/main/app.hooks', () => ({
  useAuthenticatedUserIdOptional: () => mockUser,
  useIsAuthenticatedOptional: () => Boolean(mockUser),
}));
jest.mock('@/pages/LoginPage', () => ({
  __esModule: true,
  default: function Login() {
    const { useLocation } = jest.requireActual<typeof import('react-router-dom')>('react-router-dom');

    return <div data-testid='login'>{useLocation().search}</div>;
  },
}));
jest.mock('@/components/error/NotFound', () => ({ __esModule: true, default: () => <div data-testid='not-found' /> }));
jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ userId: mockUser }),
  isTokenSessionCurrent: (session: { userId: string }) => session.userId === mockUser,
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MainAppRoutes />
    </MemoryRouter>
  );
}

const response = (data: unknown) => ({ status: 200, data: { code: 0, data } });
const requests = () => mockRequest.mock.calls.map(([config]) => [config.method ?? 'GET', config.url, config.params]);

// Keep the cost of loading the page out of the first test that opens it.
beforeAll(async () => {
  await import('@/pages/PresentationJobPage');
}, 60_000);

beforeEach(() => {
  mockUser = 'current-member';
  mockRequest.mockReset();
});
afterEach(() => {
  jest.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

async function expectLogin(path: string) {
  const login = await screen.findByTestId('login');
  const search = new URLSearchParams(login.textContent ?? '');

  expect(search.get('force')).toBe('true');
  expect(search.get('presentationAuth')).toMatch(/^[a-f0-9]{32}$/);
  expect(search.has('redirectTo')).toBe(false);
  // LoginPage reads the flow ID from the browser URL, outside MemoryRouter.
  window.history.replaceState(null, '', '/login?' + search.toString());
  expect(getRedirectTo()).toBe(path);
}

test.each([jobPath, exportPath])('login resumes only the validated route at %s', async (path) => {
  mockUser = undefined;
  renderAt(path + '?userId=stranger#token');
  await expectLogin(path);
  expect(mockRequest).not.toHaveBeenCalled();
});

test('blocked storage falls back to an ordinary login without passing job IDs', async () => {
  mockUser = undefined;
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  renderAt(exportPath);
  const search = new URLSearchParams((await screen.findByTestId('login')).textContent ?? '');

  expect(search.get('redirectTo')).toBe('/app');
  expect(search.has('presentationAuth')).toBe(false);
  expect(mockRequest).not.toHaveBeenCalled();
});

test('invalid job links make no requests', async () => {
  renderAt(jobPath.replace(id, 'invalid'));
  expect(await screen.findByTestId('not-found')).toBeTruthy();
  expect(mockRequest).not.toHaveBeenCalled();
});

test('a slide job opens its saved version without selecting it in the editor', async () => {
  const slides = [{ id: 'cover', layout: 'title', elements: [], background: 'FFFFFF' }];
  const content = { title: 'Saved version three', slides };

  mockRequest
    .mockResolvedValueOnce(response(job))
    .mockResolvedValueOnce(response({ workspaceId, id: artifactId, version: 3, content }))
    .mockResolvedValueOnce(
      response({
        schemaVersion: 1,
        width: 1280,
        height: 720,
        style: { id: 'paper', version: 1 },
        theme: { id: 'paper', name: 'Paper', palette: [], font: 'Arial', bodyFont: 'Arial' },
        slides,
      })
    );
  renderAt(jobPath);
  expect(await screen.findByText(content.title)).toBeTruthy();
  expect(requests()).toEqual([
    ['GET', `${api}/jobs/${id}`, undefined],
    ['GET', `${api}/artifacts/${artifactId}`, { version: 3 }],
    ['GET', `${api}/artifacts/${artifactId}/scene`, { version: 3 }],
  ]);
});

test.each([jobPath, exportPath])('an export at %s downloads only on request with the current login', async (path) => {
  const blob = new Blob(['PowerPoint']);
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: jest.fn(() => 'blob:file') });
  mockRequest
    .mockResolvedValueOnce(response({ ...job, kind: 'export' }))
    .mockResolvedValueOnce({ data: blob, headers: { 'content-disposition': 'attachment; filename="Company.pptx"' } });
  renderAt(path);
  const download = await screen.findByRole('button', { name: /Download PowerPoint/ });

  expect(mockRequest).toHaveBeenCalledTimes(1);
  expect(click).not.toHaveBeenCalled();
  fireEvent.click(download);
  await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
  expect(click.mock.instances[0]).toMatchObject({ download: 'Company.pptx' });
  expect(requests()).toEqual([
    ['GET', `${api}/jobs/${id}`, undefined],
    ['GET', `${api}/exports/${id}/download`, undefined],
  ]);
});

test('an export link refuses a slide job', async () => {
  mockRequest.mockResolvedValueOnce(response(job));
  renderAt(exportPath);
  expect(await screen.findByText('Couldn’t open the presentation')).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test.each([
  { path: jobPath, kind: 'slides', state: 'failed', errorReason: 'JOB_ATTEMPTS_EXHAUSTED', reason: /several attempts/ },
  { path: exportPath, kind: 'export', state: 'canceled', errorReason: null, reason: /was canceled/ },
])('a $state $kind job requires a new request', async ({ path, kind, state, errorReason, reason }) => {
  mockRequest.mockResolvedValueOnce(response({ id, kind, state, errorReason }));
  renderAt(path);
  expect(await screen.findByText(/Send a new request in AI Chat or your MCP client/)).toBeTruthy();
  expect(screen.getByText(reason)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Back to page' })).toBeTruthy();
  expect(requests()).toEqual([['GET', `${api}/jobs/${id}`, undefined]]);
});

test('retry after an interrupted status read only reopens the existing job', async () => {
  mockRequest.mockRejectedValueOnce({ isAxiosError: true }).mockResolvedValueOnce(response({ ...job, kind: 'export' }));
  renderAt(exportPath);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: /Download PowerPoint/ })).toBeTruthy();
  expect(requests()).toEqual([
    ['GET', `${api}/jobs/${id}`, undefined],
    ['GET', `${api}/jobs/${id}`, undefined],
  ]);
});

test('retry after an interrupted download waits for a new download click', async () => {
  mockRequest
    .mockResolvedValueOnce(response({ ...job, kind: 'export' }))
    .mockRejectedValueOnce({ isAxiosError: true })
    .mockResolvedValueOnce(response({ ...job, kind: 'export' }));
  renderAt(exportPath);
  fireEvent.click(await screen.findByRole('button', { name: /Download PowerPoint/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: /Download PowerPoint/ })).toBeTruthy();
  expect(requests()).toEqual([
    ['GET', `${api}/jobs/${id}`, undefined],
    ['GET', `${api}/exports/${id}/download`, undefined],
    ['GET', `${api}/jobs/${id}`, undefined],
  ]);
});

test('an expired login can sign in again without resuming a stale session', async () => {
  mockRequest.mockRejectedValueOnce({
    isAxiosError: true,
    response: { status: 401, data: { reason: 'AUTHENTICATION_REQUIRED' } },
  });
  renderAt(jobPath);
  fireEvent.click(await screen.findByRole('button', { name: 'Sign In' }));
  await expectLogin(jobPath);
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test.each(['text/html', 'application/json'])('a %s error never becomes a PowerPoint file', async (type) => {
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

  mockRequest
    .mockResolvedValueOnce(response({ ...job, kind: 'export' }))
    .mockResolvedValueOnce({ data: new Blob(['unexpected response'], { type }), headers: {} });
  renderAt(exportPath);
  fireEvent.click(await screen.findByRole('button', { name: /Download PowerPoint/ }));
  expect(await screen.findByText('Couldn’t open the presentation')).toBeTruthy();
  expect(click).not.toHaveBeenCalled();
});

test('access errors leave server diagnostics private and never read a file', async () => {
  mockRequest.mockRejectedValueOnce({
    isAxiosError: true,
    response: { status: 403, data: { reason: 'SOURCE_ACCESS_DENIED', message: 'private diagnostic' } },
  });
  renderAt(exportPath);
  expect(await screen.findByText(/no longer have permission/)).toBeTruthy();
  expect(screen.queryByText('private diagnostic')).toBeNull();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});

test('the page drops results after the account changes', async () => {
  mockRequest.mockImplementationOnce(async () => {
    mockUser = 'another-account';
    return response(job);
  });
  renderAt(jobPath);
  expect(await screen.findByText('Couldn’t open the presentation')).toBeTruthy();
  expect(mockRequest).toHaveBeenCalledTimes(1);
});
