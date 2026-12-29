import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { BlockType, GalleryLayout, ImageType } from '@/application/types';
import { GalleryBlockNode } from '@/components/editor/editor.type';
import { acquireDisplaySizeImage } from '@/utils/display-size-image-cache';
import { downloadFile } from '@/utils/download';

import GalleryBlock from '../GalleryBlock';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('slate-react', () => ({
  useReadOnly: () => false,
  useSlateStatic: () => ({ isElementReadOnly: () => false }),
}));
jest.mock('@/components/_shared/gallery-preview', () => ({ GalleryPreview: () => null }));
jest.mock('@/components/_shared/notify', () => ({ notify: { success: jest.fn() } }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => ({ workspaceId: 'ws', viewId: 'view' }) }));
jest.mock('@/components/editor/components/block-popover/BlockPopoverContext', () => ({ usePopoverContext: () => ({}) }));
jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => 'owner' }));
jest.mock('@/utils/display-size-image-cache', () => ({
  acquireDisplaySizeImage: jest.fn(() => ({ url: Promise.resolve('blob:photo'), release: jest.fn() })),
}));
jest.mock('@/utils/download', () => ({ downloadFile: jest.fn() }));
jest.mock('@/utils/runtime-config', () => ({ getConfigValue: () => 'https://api.test' }));

const gallery = (layout: GalleryLayout, urls: string[]): GalleryBlockNode => ({
  type: BlockType.GalleryBlock,
  blockId: 'gallery',
  data: { layout, images: urls.map((url) => ({ url, type: ImageType.Internal })) },
  children: [{ text: '' }],
});

function renderGallery(...urls: string[]) {
  render(<GalleryBlock node={gallery(GalleryLayout.Grid, urls)} />);
  fireEvent.mouseEnter(screen.getByRole('img'));
}

describe('gallery toolbar', () => {
  const path = '/api/file_storage/ws/v1/blob/view/Photo%201.jpg';
  const upload = `https://api.test${path}`;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(window, 'open').mockReturnValue(null);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([path, upload])('shows and downloads an upload with the session at %s', async (url) => {
    renderGallery(url);
    await waitFor(() => expect(screen.getByRole('img').getAttribute('src')).toBe('blob:photo'));
    expect(acquireDisplaySizeImage).toHaveBeenCalledWith(upload, expect.any(Object), 'contain');
    fireEvent.click(screen.getByRole('button', { name: 'gallery.download' }));
    expect(downloadFile).toHaveBeenCalledWith(upload, 'Photo 1.jpg');
    expect(window.open).not.toHaveBeenCalled();
  });

  it('opens external photos directly', () => {
    const url = 'https://example.org/photo.jpg';

    renderGallery(url);
    fireEvent.click(screen.getByRole('button', { name: 'gallery.download' }));
    expect(window.open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer');
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it('skips malformed links without losing the remaining uploads', async () => {
    renderGallery('http://localhost:broken/photo.jpg', path, 'example.com/photo.jpg');
    await waitFor(() => expect(screen.getByRole('img').getAttribute('src')).toBe('blob:photo'));
    fireEvent.click(screen.getByRole('button', { name: 'gallery.download' }));
    expect(downloadFile).toHaveBeenCalledWith(upload, 'Photo 1.jpg');
  });
});

describe('gallery carousel', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    // The viewer logs a notice when it starts.
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('stays at the photo it opened with', async () => {
    const urls = [1, 2, 3, 4, 5].map((id) => `https://example.org/${id}.jpg`);

    render(<GalleryBlock node={gallery(GalleryLayout.Carousel, urls)} />);
    // The block loads the carousel first, then the carousel opens.
    await act(async () => { await import('../Carousel'); });
    const shown = new Set<unknown>();

    for (let second = 1; second <= 60; second++) {
      await act(async () => { jest.advanceTimersByTime(1000); });
      shown.add(document.querySelector('.lg-thumb-item.active')?.getAttribute('data-lg-item-id'));
    }

    expect([...shown]).toEqual(['2']);
  });
});
