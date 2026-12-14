import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';

import { VideoPlayer } from '../VideoPlayer';

jest.mock('../useVideoSource', () => ({ useVideoSource: (source: string) => ({ url: source, error: false }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));

let load: jest.SpyInstance;
let pause: jest.SpyInstance;

beforeEach(() => {
  load = jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  pause = jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
});

function metadata(element: HTMLVideoElement, width: number, height: number) {
  Object.defineProperties(element, {
    videoWidth: { value: width, configurable: true },
    videoHeight: { value: height, configurable: true },
    duration: { value: 10, configurable: true },
  });
  fireEvent.loadedMetadata(element);
}

it('accepts delayed dimensions, retains valid metadata through incomplete snapshots, and releases the decoder', () => {
  const onMetadata = jest.fn();
  const { container, unmount } = render(
    <VideoPlayer source='https://media.example/sample.mp4' name='Sample' onMetadata={onMetadata} />
  );
  const video = container.querySelector('video')!;

  metadata(video, 0, 0);
  expect(container.querySelector('.video-player')?.getAttribute('data-ready')).toBe('false');
  metadata(video, 640, 360);
  expect(onMetadata).toHaveBeenLastCalledWith(640, 360, 10);
  expect(container.querySelector('.video-player')?.getAttribute('data-ready')).toBe('true');
  for (const [width, height] of [
    [0, 360],
    [640, 0],
    [-1, 360],
    [640, -1],
  ])
    metadata(video, width, height);
  expect(onMetadata).toHaveBeenCalledTimes(1);
  expect(container.querySelector('.video-player')?.getAttribute('data-ready')).toBe('true');
  unmount();
  expect(video.getAttribute('src')).toBeNull();
  expect(pause).toHaveBeenCalled();
  expect(load).toHaveBeenCalled();
});

it('reads cached metadata at mount without waiting for a new metadata event', () => {
  jest.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
  jest.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(360);
  jest.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(10);
  const onMetadata = jest.fn();
  const { container } = render(
    <VideoPlayer source='https://media.example/sample.mp4' name='Sample' onMetadata={onMetadata} />
  );

  expect(container.querySelector('.video-player')?.getAttribute('data-ready')).toBe('true');
  expect(onMetadata).toHaveBeenCalledWith(640, 360, 10);
});

it('shows a retry for a decoder error and preserves the saved source', () => {
  const { container } = render(
    <VideoPlayer source='https://media.example/sample.mp4' name='Sample' onMetadata={jest.fn()} />
  );

  const failedVideo = container.querySelector('video')!;

  fireEvent.error(failedVideo);
  expect(screen.getByRole('alert')).not.toBeNull();
  expect(failedVideo.getAttribute('src')).toBeNull();
  expect(pause).toHaveBeenCalled();
  expect(load).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'web.fileBlock.retry' }));
  expect(container.querySelector('video')?.getAttribute('src')).toBe('https://media.example/sample.mp4');
});

it('does not reload on a parent update or window focus/visibility change', () => {
  const props = { source: 'https://media.example/sample.mp4', name: 'Sample', onMetadata: jest.fn() };
  const view = render(<VideoPlayer {...props} />);
  const video = view.container.querySelector('video');

  view.rerender(<VideoPlayer {...props} name='Changed caption' />);
  fireEvent(window, new Event('focus'));
  fireEvent(document, new Event('visibilitychange'));
  expect(view.container.querySelector('video')).toBe(video);
  expect(load).not.toHaveBeenCalled();
});

it('retains its resource under Strict Mode effect replay', () => {
  const { container } = render(
    <StrictMode>
      <VideoPlayer source='https://media.example/sample.mp4' name='Sample' onMetadata={jest.fn()} />
    </StrictMode>
  );

  // Replaying effects must restore the same committed resource after cleanup.
  expect(container.querySelector('video')?.getAttribute('src')).toBe('https://media.example/sample.mp4');
});

it('reports a stalled initial load without retrying forever', () => {
  jest.useFakeTimers();
  const view = render(<VideoPlayer source='https://media.example/sample.mp4' name='Sample' onMetadata={jest.fn()} />);
  const stalledVideo = view.container.querySelector('video')!;

  act(() => {
    jest.advanceTimersByTime(30_001);
  });
  expect(screen.getByRole('alert')).not.toBeNull();
  expect(stalledVideo.getAttribute('src')).toBeNull();
  view.unmount();
  jest.useRealTimers();
});
