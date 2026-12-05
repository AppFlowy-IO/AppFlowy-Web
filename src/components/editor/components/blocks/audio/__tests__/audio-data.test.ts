import { audioName, audioTime, parseAudioLink } from '../audio-data';

it.each(['MP3', 'mpga', 'wav', 'ogg', 'flac', 'aac', 'wma', 'alac', 'aiff', 'm4a'])(
  'recognizes Flutter %s audio URLs with query strings and encoded filenames',
  (extension) => {
    expect(parseAudioLink(`https://media.example/Team%20meeting.${extension}?download=1#t=30`)).toMatchObject({
      name: `Team meeting.${extension}`,
      isAudio: true,
    });
  }
);
it.each(['javascript:alert(1)', 'file:///Users/audio.mp3', 'https://user:secret@example.com/audio.mp3', 'not a url'])(
  'rejects unsafe input %s',
  (value) => {
    expect(parseAudioLink(value)).toBeUndefined();
  }
);
it('keeps valid non-audio links available for the bookmark fallback', () => {
  expect(parseAudioLink('https://example.com/page?file=recording.mp3')?.isAudio).toBe(false);
  expect(audioName({ url: 'https://example.com/Team%20meeting.mp3' })).toBe('Team meeting.mp3');
  expect(audioName({ name: 'Renamed', url: 'https://example.com/original.mp3' })).toBe('Renamed');
});
it.each([
  [65.9, '01:05'],
  [3600, '60:00'],
  [NaN, '00:00'],
  [Infinity, '00:00'],
  [-1, '00:00'],
])('formats duration %s like Flutter', (seconds, result) => {
  expect(audioTime(seconds as number)).toBe(result);
});
