import { videoName, videoTime, parseVideoLink, videoRatio, videoWidth } from '../video-data';

it.each(['MP4', 'mov', 'avi', 'webm', 'flv', 'm4v', 'mpeg', 'h264'])(
  'recognizes Flutter %s video URLs with query strings and encoded filenames',
  (extension) => {
    expect(parseVideoLink(`https://media.example/Team%20meeting.${extension}?download=1#t=30`)).toMatchObject({
      name: `Team meeting.${extension}`,
      isVideo: true,
    });
  }
);
it.each(['javascript:alert(1)', 'file:///Users/video.mp4', 'https://user:secret@example.com/video.mp4', 'not a url'])(
  'rejects unsafe input %s',
  (value) => {
    expect(parseVideoLink(value)).toBeUndefined();
  }
);
it('keeps valid non-video links available for the bookmark fallback', () => {
  expect(parseVideoLink('https://example.com/page?file=recording.mp4')?.isVideo).toBe(false);
  expect(videoName({ url: 'https://example.com/Team%20meeting.mp4' })).toBe('Team meeting.mp4');
  expect(videoName({ name: 'Renamed', url: 'https://example.com/original.mp4' })).toBe('Renamed');
});
it.each([
  [65.9, '01:05'],
  [3600, '60:00'],
  [NaN, '00:00'],
  [Infinity, '00:00'],
  [-1, '00:00'],
])('formats duration %s like Flutter', (seconds, result) => {
  expect(videoTime(seconds as number)).toBe(result);
});

it('preserves existing protocol normalization without accepting malformed pasted punctuation', () => {
  expect(parseVideoLink('youtube.com/watch?v=123456')?.url).toBe('https://youtube.com/watch?v=123456');
  expect(parseVideoLink('HTTPS://example.com/video.mp4')?.isVideo).toBe(true);
  expect(parseVideoLink('(https://example.com/video.mp4')).toBeUndefined();
});
it('interprets Flutter intrinsic dimensions and legacy Web pixel widths without overflowing the document', () => {
  expect(videoRatio(1920, 1080)).toBeCloseTo(16 / 9);
  expect(videoRatio(1080, 1920)).toBeCloseTo(9 / 16);
  for (const invalid of [0, -1, NaN, Infinity]) expect(videoRatio(invalid, 360)).toBeCloseTo(16 / 9);
  expect(videoWidth({ width: 1920, height: 1080, size_factor: 0.5 }, 800)).toBe(400);
  expect(videoWidth({ width: 300 }, 800)).toBe(300);
  expect(videoWidth({ width: 1920 }, 800)).toBe(800);
  expect(videoWidth({ size_factor: 0.01 }, 80)).toBe(80);
  expect(videoWidth({ size_factor: 1 }, 0)).toBe(0);
});
