// The app shell imports the recorder, so anything it reaches is downloaded on every page.
jest.mock('@/components/editor/parsers/markdown-parser', () => {
  throw new Error('The recorder must not load the Markdown parser');
});

it('loads the recorder without the Markdown parser', async () => {
  await expect(import('../meeting-recorder')).resolves.toBeDefined();
});
