import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { notify } from '@/components/_shared/notify';
import { useCurrentWorkspaceIdOptional } from '@/components/app/app.hooks';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { acquireDisplaySizeImage } from '@/utils/display-size-image-cache';

import { IconUpload } from '../IconUpload';
import { recentIcons } from '../recentIcons';

jest.mock('@/components/app/app.hooks', () => ({ useCurrentWorkspaceIdOptional: jest.fn() }));
jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: jest.fn() }));
jest.mock('@/utils/display-size-image-cache', () => ({ acquireDisplaySizeImage: jest.fn() }));
jest.mock('@/utils/runtime-config', () => ({ getConfigValue: () => 'https://api.example.test' }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const prefix = 'https://api.example.test/api/file_storage/ws/v1/blob/';
const kite = { name: 'kite.png', url: prefix + 'page/kite' };
const history = recentIcons('owner', 'ws');
const getPreview = jest.mocked(acquireDisplaySizeImage);
const fetchOriginal = global.fetch;

beforeEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
  jest.mocked(useCurrentWorkspaceIdOptional).mockReturnValue('ws');
  jest.mocked(useAuthenticatedUserIdOptional).mockReturnValue('owner');
  getPreview.mockReturnValue({ url: Promise.resolve('blob:preview'), release: jest.fn() });
});

afterEach(() => {
  global.fetch = fetchOriginal;
  jest.restoreAllMocks();
});

it('remembers a completed upload on this device for just this account and workspace', async () => {
  const done = jest.fn();
  const upload = jest.fn().mockResolvedValue(kite.url);
  const { container, rerender } = render(<IconUpload onDone={done} uploadAction={upload} />);
  const file = new File(['data'], kite.name, { type: 'image/png' });

  fireEvent.change(container.querySelector('input')!, { target: { files: [file] } });
  await waitFor(() => expect(done).toHaveBeenCalledWith(kite.url));
  expect(history.list()).toEqual([kite]);
  expect(recentIcons('member', 'ws').list()).toEqual([]);
  expect(recentIcons('owner', 'other').list()).toEqual([]);
  jest.mocked(useAuthenticatedUserIdOptional).mockReturnValue('member');
  rerender(<IconUpload onDone={done} uploadAction={upload} />);
  expect(getPreview).not.toHaveBeenCalled();
});

it('copies the original to the destination view and keeps one entry for its source', async () => {
  history.remember(kite);
  const release = jest.fn();
  const upload = jest.fn().mockResolvedValue(prefix + 'new/copy');
  const done = jest.fn();

  global.fetch = jest.fn().mockResolvedValue({ blob: async () => new Blob(['original'], { type: 'image/png' }) });
  render(<IconUpload onDone={done} uploadAction={upload} />);
  const button = await screen.findByRole('button', { name: kite.name });

  getPreview.mockReturnValueOnce({ url: Promise.resolve('blob:original'), release });
  fireEvent.click(button);
  await waitFor(() => expect(done).toHaveBeenCalledWith(prefix + 'new/copy'));
  expect(global.fetch).toHaveBeenCalledWith('blob:original');
  expect(release).toHaveBeenCalledTimes(1);
  expect(upload.mock.calls[0][0]).toMatchObject({ name: kite.name, type: 'image/png', size: 8 });
  expect(history.list()).toEqual([kite]);
});

it('ignores a pending selection if the user switches workspaces', async () => {
  history.remember(kite);
  const done = jest.fn();
  const upload = jest.fn();
  const { rerender } = render(<IconUpload onDone={done} uploadAction={upload} />);
  const button = await screen.findByRole('button', { name: kite.name });

  global.fetch = jest.fn().mockResolvedValue({ blob: async () => new Blob(['image']) });
  fireEvent.click(button);
  jest.mocked(useCurrentWorkspaceIdOptional).mockReturnValue('other');
  rerender(<IconUpload onDone={done} uploadAction={upload} />);
  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: kite.name })).toBeNull();
  expect(upload).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});

it('leaves the current icon unchanged when the original is unavailable', async () => {
  history.remember(kite);
  const done = jest.fn();
  const upload = jest.fn();

  render(<IconUpload onDone={done} uploadAction={upload} />);
  const button = await screen.findByRole('button', { name: kite.name });

  getPreview.mockReturnValueOnce({ url: Promise.resolve(null), release: jest.fn() });
  fireEvent.click(button);
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('button.uploadFailed'));
  expect(upload).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
});

it('rejects other origins, workspaces, public files and signed links on both read and write', () => {
  const invalid = [
    kite.url + '?token=secret',
    kite.url + '#fragment',
    kite.url.replace('ws', 'other'),
    kite.url.replace('/v1/', '/public/v1/'),
    kite.url.replace('api.example', 'foreign.example'),
    'blob:tmp',
  ].map((url) => ({ ...kite, url }));

  invalid.forEach(history.remember);
  expect(localStorage.getItem(history.key)).toBeNull();
  localStorage.setItem(history.key, JSON.stringify([null, ...invalid, kite]));
  expect(history.list()).toEqual([kite]);
});

it('limits the list to the 20 most recently selected distinct URLs', () => {
  for (let i = 0; i < 21; i++) history.remember({ ...kite, url: kite.url + i });
  history.remember({ ...kite, url: kite.url + 1 });
  const list = history.list();

  expect(list).toHaveLength(20);
  expect(list.slice(0, 2).map((entry) => entry.url)).toEqual([kite.url + 1, kite.url + 20]);
  expect(list.some((entry) => entry.url === kite.url + 0)).toBe(false);
});

it('allows uploads with corrupt or unavailable storage', () => {
  localStorage.setItem(history.key, '{');
  expect(history.list()).toEqual([]);
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  expect(() => history.remember(kite)).not.toThrow();
});
