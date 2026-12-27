import { Element } from 'slate';

import { BlockType } from '@/application/types';

import { blockReferenceText } from '../block-reference-text';

const text = (value: string) => ({ type: 'text', children: [{ text: value }] });
const node = (type: BlockType, data = {}, children = [text('')]) => ({ type, data, children } as Element);

it.each([BlockType.FileBlock, BlockType.VideoBlock, BlockType.AudioBlock])(
  'uses Flutter saved file identity for %s',
  (type) => {
    expect(blockReferenceText(node(type, { name: 'Presentation recording.mp4', url: 'https://example.com/id' }))).toBe(
      'Presentation recording.mp4'
    );
    expect(blockReferenceText(node(type, { url: 'https://example.com/Recording%20one.mp4?token=secret' }))).toBe(
      'Recording one.mp4'
    );
    expect(blockReferenceText(node(type, { url: 'invalid' }))).toBe(
      type === BlockType.FileBlock ? '' : type === BlockType.AudioBlock ? 'Audio' : 'Video'
    );
  }
);

it('uses Flutter’s first populated table cell and leaves an empty table to the page-title fallback', () => {
  const table = node(BlockType.SimpleTableBlock, {}, [text('')]);

  expect(blockReferenceText(table)).toBe('');
  table.children.push(
    node(BlockType.SimpleTableRowBlock, {}, [
      text(''),
      node(BlockType.SimpleTableCellBlock, {}, [
        text(''),
        node(BlockType.Paragraph, {}, [text('First populated cell')]),
      ]) as never,
    ])
  );
  expect(blockReferenceText(table)).toBe('First populated cell');
});

it('uses the AI meeting title and flattens a text block’s line breaks for the chip', () => {
  expect(blockReferenceText(node(BlockType.AIMeetingBlock, { title: 'Weekly sync' }))).toBe('Weekly sync');
  expect(blockReferenceText(node(BlockType.Paragraph, {}, [text('one\ntwo')]))).toBe('one two');
});

it('preserves bookmark names and derives a safe fallback for unnamed links', () => {
  const url = 'https://example.com/calendar?token=secret';

  expect(blockReferenceText(node(BlockType.LinkPreview, { url, link_name: 'Calendar' }))).toBe('Calendar');
  expect(blockReferenceText(node(BlockType.LinkPreview, { url }))).toBe('example.com/calendar');
  expect(blockReferenceText(node(BlockType.LinkPreview))).toBe('');
});
