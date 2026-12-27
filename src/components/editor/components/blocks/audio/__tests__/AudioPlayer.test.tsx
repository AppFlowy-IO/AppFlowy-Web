import { act, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';

import { AudioPlayer } from '../AudioPlayer';

type Source = { url: string; error: boolean; loading: boolean };
const mockSource = jest.fn<Source, [string, number, boolean]>();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
// Each player render calls this hook once, so its calls also count renders.
jest.mock('../useAudioSource', () => ({
  useAudioSource: (source: string, attempt: number, requested: boolean) => mockSource(source, attempt, requested),
}));

beforeEach(() => {
  mockSource.mockReset();
  mockSource.mockImplementation((source) => ({ url: source, error: false, loading: false }));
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
  expect(screen.getByRole('slider', { name: 'web.audioBlock.seek' }).disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'web.audioBlock.play' }).disabled).toBe(false);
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

it('downloads protected audio on its first Play, then starts it; a blocked autoplay leaves Play available', async () => {
  let ready = false;

  mockSource.mockImplementation((_source, _attempt, requested) =>
    requested && ready
      ? { url: 'blob:audio', error: false, loading: false }
      : { url: '', error: false, loading: requested }
  );
  const play = jest
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockRejectedValue(new DOMException('Needs a gesture', 'NotAllowedError'));
  const { audio, rerender, props } = setup(42);
  const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'web.audioBlock.play' });

  expect(mockSource).toHaveBeenLastCalledWith(props.source, 0, false);
  expect(button().disabled).toBe(false);
  expect(screen.getByText('00:00 / 00:42')).toBeTruthy();
  fireEvent.click(button());
  expect(mockSource).toHaveBeenLastCalledWith(props.source, 0, true);
  expect(button().disabled).toBe(true);
  expect(play).not.toHaveBeenCalled();
  ready = true;
  await act(async () => rerender(<AudioPlayer {...props} />));
  expect(audio.getAttribute('src')).toBe('blob:audio');
  expect(play).toHaveBeenCalledTimes(1);
  expect(button().disabled).toBe(false);
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each([
  { position: 3.2, expected: 0 },
  { position: 3.1, expected: 3.1 },
])('starts playback at $expected during a pending seek to $position', ({ position, expected }) => {
  const { audio } = setup();
  const play = jest.spyOn(audio, 'play').mockResolvedValue(undefined);

  Object.defineProperties(audio, {
    duration: { value: 3.2 },
    currentTime: { value: position, writable: true },
    seeking: { value: true },
    ended: { value: false },
  });
  fireEvent.click(screen.getByRole('button', { name: 'web.audioBlock.play' }));
  expect(play).toHaveBeenCalledTimes(1);
  expect(audio.currentTime).toBe(expected);
});

it("keeps playback progress out of the player's own renders", () => {
  const { audio } = setup(42);
  const renders = mockSource.mock.calls.length;

  for (const time of [1, 2, 3]) {
    Object.defineProperty(audio, 'currentTime', { configurable: true, value: time });
    fireEvent.timeUpdate(audio);
  }

  expect(screen.getByText('00:03 / 00:42')).toBeTruthy();
  expect(mockSource.mock.calls.length).toBe(renders);
});

it('seeks once per key press, ignoring the earlier value MUI commits for a key that changes nothing', () => {
  const { audio } = setup();
  let time = 0;
  const seeks: number[] = [];

  Object.defineProperty(audio, 'duration', { configurable: true, value: 42 });
  fireEvent.loadedMetadata(audio);
  Object.defineProperty(audio, 'currentTime', {
    configurable: true,
    get: () => time,
    set: (value: number) => {
      time = value;
      seeks.push(value);
    },
  });
  const seek = screen.getByRole('slider', { name: 'web.audioBlock.seek' });

  fireEvent.keyDown(seek, { key: 'End' });
  expect(seeks).toEqual([42]);
  time = 0;
  fireEvent.timeUpdate(audio);
  fireEvent.keyDown(seek, { key: 'Home' });
  expect(seeks).toEqual([42]);
  fireEvent.keyDown(seek, { key: 'ArrowRight' });
  expect(seeks).toEqual([42, 0.1]);
});
