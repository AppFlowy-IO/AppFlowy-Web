import * as Y from 'yjs';

import { writeValues } from '../value-writes';
import { setYMapBigInt } from '../yjs-bigint';

describe('writing values into a shared map', () => {
  function rootWith(entries: Record<string, unknown> = {}) {
    const root = new Y.Doc().getMap<unknown>('root');

    Object.entries(entries).forEach(([key, value]) => root.set(key, value));
    return root;
  }

  it('makes shared maps and arrays of objects and lists, with everything in them', () => {
    const root = rootWith();

    writeValues(root, [{ path: ['a'], value: { size: 1, parts: [{ name: 'x' }, 'y', [true]], none: null } }]);
    const map = root.get('a') as Y.Map<Y.Array<unknown>>;

    expect(map).toBeInstanceOf(Y.Map);
    expect(map.get('parts')!.get(0)).toBeInstanceOf(Y.Map);
    expect(map.get('parts')!.get(2)).toBeInstanceOf(Y.Array);
    expect(root.toJSON()).toEqual({ a: { size: 1, parts: [{ name: 'x' }, 'y', [true]], none: null } });
  });

  it('changes only the value at the end of the path, and one after the other', () => {
    const inner = new Y.Map<unknown>([['kept', 1]]);
    const root = rootWith({ a: inner });

    writeValues(root, [
      { path: ['a', 'text'], value: 'first' },
      { path: ['a', 'text'], value: 'second' },
      { path: ['b'], value: {} },
      { path: ['b', 'c'], value: 2 },
    ]);
    expect(root.get('a')).toBe(inner);
    expect(root.toJSON()).toEqual({ a: { kept: 1, text: 'second' }, b: { c: 2 } });
  });

  it('stores null and keeps the key', () => {
    const root = rootWith({ a: new Y.Map([['b', 1]]) });

    writeValues(root, [
      { path: ['a', 'b'], value: null },
      { path: ['a'], value: null },
      { path: ['new'], value: null },
    ]);
    expect(root.has('a')).toBe(true);
    expect(root.toJSON()).toEqual({ a: null, new: null });
  });

  it('leaves out what has no place any more', () => {
    const entries = { gone: null, text: 'text', list: Y.Array.from([1]), bytes: new Uint8Array([1]), plain: [1] };
    const root = rootWith(entries);
    const before = root.toJSON();

    writeValues(root, [
      ...[...Object.keys(entries), 'missing'].map((key) => ({ path: [key, 'b'], value: 1 })),
      { path: ['missing', 'b', 'c'], value: 1 },
      { path: [], value: 1 },
    ]);
    expect(root.toJSON()).toEqual(before);
  });

  it('replaces a plain object on the way by a shared map with the same content', () => {
    const root = rootWith({ a: { kept: [1, { b: 2 }], inner: { c: 3 } } });

    writeValues(root, [
      { path: ['a', 'd'], value: 4 },
      { path: ['a', 'inner', 'c'], value: 5 },
    ]);
    expect(root.get('a')).toBeInstanceOf(Y.Map);
    expect((root.get('a') as Y.Map<unknown>).get('inner')).toBeInstanceOf(Y.Map);
    expect(root.toJSON()).toEqual({ a: { kept: [1, { b: 2 }], inner: { c: 5 }, d: 4 } });
  });

  it('keeps large integers of other apps beside the value', () => {
    const inner = new Y.Map<unknown>();
    const root = rootWith({ a: inner });

    setYMapBigInt(inner, 'integer', 2n ** 60n);
    writeValues(root, [{ path: ['a', 'b'], value: 1 }]);
    expect(root.toJSON()).toEqual({ a: { integer: 2n ** 60n, b: 1 } });
  });
});
