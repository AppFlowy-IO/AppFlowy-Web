import { render } from '@testing-library/react';

import type { GroupColumn, Row } from '@/application/database-yjs';

import { useColumnsDrag } from '../useColumnsDrag';

const mockMove = jest.fn();
const mockMonitor = jest.fn();

jest.mock('@atlaskit/pragmatic-drag-and-drop/element/adapter', () => ({
  monitorForElements: (monitor: unknown) => {
    mockMonitor(monitor);
    return () => undefined;
  },
}));
jest.mock('@/components/_shared/reorder/sharedAutoScroll', () => ({ registerSharedAutoScroll: () => () => undefined }));
jest.mock('@/application/database-yjs', () => ({ useReadOnly: () => false }));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useMoveCardDispatch: () => mockMove,
  useReorderRowDispatch: () => jest.fn(),
  useReorderGroupColumnDispatch: () => jest.fn(),
}));

function Board({ sorted }: { sorted: boolean }) {
  const visible: GroupColumn[] = [{ id: 'queued', visible: true, visibleExplicit: true }];
  const all: GroupColumn[] = [...visible, { id: 'done', visible: false, visibleExplicit: true }];
  const rows = (id: string) => [{ id: id === 'queued' ? 'sample' : 'earlier' }] as Row[];
  const { scrollableRef } = useColumnsDrag('board', visible, rows, 'status', sorted, all);

  return <div ref={scrollableRef} />;
}

it.each([false, true])('moves a card to a hidden group with sorted = %s', (sorted) => {
  mockMove.mockClear();
  render(<Board sorted={sorted} />);
  const { onDrop } = mockMonitor.mock.calls.at(-1)![0];

  onDrop({
    source: { data: { type: 'card', columnId: 'queued', itemId: 'sample' } },
    location: { initial: { dropTargets: [] }, current: { dropTargets: [{ data: { columnId: 'done' } }] } },
  });

  expect(mockMove).toHaveBeenCalledTimes(1);
  expect(mockMove).toHaveBeenCalledWith({
    rowId: 'sample',
    fieldId: 'status',
    startColumnId: 'queued',
    finishColumnId: 'done',
    beforeRowId: sorted ? undefined : 'earlier',
  });
});
