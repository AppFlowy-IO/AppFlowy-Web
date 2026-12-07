import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';

import { AudioPlayer } from '../AudioPlayer';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../useAudioSource', () => ({ useAudioSource: (source: string) => ({ url: source, error: false }) }));

beforeEach(() => {
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

function setup(duration?: number) {
  const onDuration = jest.fn();
  const props = { source: 'https://example.com/audio.mp3', name: 'Audio', duration, onDuration, toolbar: null };
  const view = render(<AudioPlayer {...props} />);
  const audio = view.container.querySelector('audio')!;

  return { ...view, audio, onDuration, props };
}

it('Flutter immediate duration metadata updates the display and saves whole seconds', () => {
  const { audio, onDuration } = setup();

  Object.defineProperty(audio, 'duration', { configurable: true, value: 42.8 });
  fireEvent.loadedMetadata(audio);
  expect(screen.getByText('00:00 / 00:42')).toBeTruthy();
  expect(onDuration).toHaveBeenCalledWith(42);
});

it('Flutter delayed duration replaces the fallback without replacing the player', () => {
  const { audio, props, rerender, container } = setup(42);

  expect(screen.getByText('00:00 / 00:42')).toBeTruthy();
  Object.defineProperty(audio, 'duration', { configurable: true, value: 65 });
  fireEvent.durationChange(audio);
  rerender(<AudioPlayer {...props} name='Renamed audio' />);
  expect(screen.getByText('00:00 / 01:05')).toBeTruthy();
  expect(container.querySelector('audio')).toBe(audio);
});

it('Flutter missing duration remains unknown, without saving invalid values or blocking Play', () => {
  const { audio, onDuration } = setup();

  Object.defineProperty(audio, 'duration', { configurable: true, value: NaN });
  fireEvent.loadedMetadata(audio);
  expect(onDuration).not.toHaveBeenCalled();
  expect(screen.getByText('00:00 / 00:00')).toBeTruthy();
  expect((screen.getByRole('slider', { name: 'web.audioBlock.seek' })).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'web.audioBlock.play' })).disabled).toBe(false);
});

it('releases the captured native element on unmount and restores its resource during StrictMode replay', () => {
  const source = 'https://example.com/audio.mp3';
  const { container, unmount } = render(
    <StrictMode>
      <AudioPlayer source={source} name='Audio' onDuration={jest.fn()} toolbar={null} />
    </StrictMode>
  );
  const audio = container.querySelector('audio')!;

  expect(audio.getAttribute('src')).toBe(source);
  jest.mocked(audio.pause).mockClear();
  jest.mocked(audio.load).mockClear();
  unmount();
  expect(audio.pause).toHaveBeenCalledTimes(1);
  expect(audio.getAttribute('src')).toBeNull();
  expect(audio.load).toHaveBeenCalledTimes(1);
});
