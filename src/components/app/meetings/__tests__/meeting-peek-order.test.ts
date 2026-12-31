import { MeetingPeekOrder } from '../meeting-peek-order';

function note(databaseId: string, rowId: string) {
  return {
    databaseId, viewId: databaseId + '-tab', rowId, title: rowId, attendees: [],
    createdTime: 0, filedIn: databaseId, canTrash: false,
  };
}

const first = note('Product', 'a');
const second = note('Cloud', 'c');
const groups = [
  { id: 'one', label: 'March', rank: 3, rows: [first] },
  { id: 'two', label: 'February', rank: 2, rows: [note('Product', 'b')] },
  { id: 'three', label: 'January', rank: 1, rows: [second, note('Cloud', 'd')] },
];

it('uses displayed rows across databases, skipping collapsed groups and the unrevealed tail', () => {
  const open = jest.fn();
  const order = new MeetingPeekOrder(groups, (id) => id === 'two', 2, open);

  expect(order.actions('a')?.previous).toBeUndefined();
  order.actions('a')?.next?.();
  expect(open).toHaveBeenLastCalledWith(second);
  expect(order.actions('c')?.next).toBeUndefined();
  order.actions('c')?.previous?.();
  expect(open).toHaveBeenLastCalledWith(first);
  expect(order.actions('b')).toBeUndefined();
  expect(order.actions('d')).toBeUndefined();
  expect(order.actions('unrelated')).toBeUndefined();
});

it('keeps both ends disabled for a single search result', () => {
  const order = new MeetingPeekOrder([groups[0]], () => false, Infinity, jest.fn());

  expect(order.actions('a')).toEqual({ previous: undefined, next: undefined });
});
