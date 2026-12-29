import './init-presentation-i18n';
import { fireEvent, render, screen } from '@testing-library/react';

import MindMapNodePopover from '../MindMapNodePopover';
import { sourceToSnapshot } from '../server-adapter';
import { describeSlideSources } from '../slide-sources';

import { cellId, databaseSource } from './fixtures/database-source';

import type { MapNode } from '../types';

jest.mock('react-zoom-pan-pinch', () => ({ useTransformEffect: jest.fn() }));
const node: MapNode = {
  id: 'topic',
  parentId: 'root',
  label: 'Accepted label',
  summary: 'Accepted summary',
  sourceIds: ['canonical-source'],
};

function Details({ value = node }: { value?: MapNode }) {
  return (
    <MindMapNodePopover
      container={null}
      node={value}
      sourceNumbers={new Map([['canonical-source', 1]])}
      drillDisabledReason='This node has no child nodes'
      canParent={false}
      modifierLabel='Ctrl'
      modifierKey='Control'
      onClose={() => undefined}
      onDrill={() => undefined}
      onParent={() => undefined}
      onSource={() => undefined}
    />
  );
}

test('shows node details and sources without editing controls', () => {
  const view = render(<Details />);

  expect(screen.getByText('Accepted summary')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Edit node' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  view.rerender(<Details value={{ ...node, summary: 'Updated source summary' }} />);
  expect(screen.getByText('Updated source summary')).toBeTruthy();
});

test('a node without a summary keeps its sources and makes no claim about page structure', () => {
  render(<Details value={{ ...node, summary: '' }} />);

  expect(screen.getByRole('dialog').textContent).not.toMatch(/page structure/i);
  expect(screen.getByRole('button', { name: /Open source 1/ })).toBeTruthy();
});

test('explains why a leaf cannot be drilled into on hover', async () => {
  render(<Details />);
  const drill = screen.getByRole<HTMLButtonElement>('button', { name: 'Drill down' });

  expect(drill.disabled).toBe(true);
  fireEvent.mouseOver(drill.parentElement!);
  expect((await screen.findByRole('tooltip')).textContent).toBe('This node has no child nodes');
});

test('shows readable database evidence on hover and passes the canonical citation on click', async () => {
  const onSource = jest.fn();

  render(<MindMapNodePopover
    container={null} node={{ ...node, sourceIds: [cellId] }} sourceNumbers={new Map([[cellId, 28]])}
    sourceDetails={describeSlideSources(sourceToSnapshot(databaseSource))}
    drillDisabledReason='This node has no child nodes' canParent={false} modifierLabel='Ctrl' modifierKey='Control'
    onClose={jest.fn()} onDrill={jest.fn()} onParent={jest.fn()} onSource={onSource}
  />);
  const button = screen.getByRole('button', { name: 'Open source 28: LLM Experiments · v4 Hard examples › Passing answers' });

  fireEvent.mouseOver(button);
  const tooltip = await screen.findByRole('tooltip');

  expect(tooltip.textContent).toContain('LLM Experiments');
  expect(tooltip.textContent).toContain('v4 Hard examples');
  expect(tooltip.textContent).toContain('88');
  expect(tooltip.textContent).not.toContain(cellId);
  expect(screen.getByRole('button', { name: 'Open source 28: LLM Experiments · v4 Hard examples › Passing answers' })).toBe(button);
  fireEvent.click(button);
  expect(onSource).toHaveBeenCalledWith(cellId);
});
