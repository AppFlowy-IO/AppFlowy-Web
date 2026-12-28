import { YDoc } from '@/application/types';

import {
  add,
  change,
  deliver,
  openCopy,
  openForSomebodyElse,
  pick,
  recordChanges,
  remove,
  showOther,
  sync,
  viewIds,
} from './dashboard-view-copies-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

function openThreeTimes(own: number, ...others: [number, number]) {
  const doc = openCopy(own, ['1', '2', '3']);
  const apps = [doc, ...others.map((clientId) => openForSomebodyElse(doc, clientId))];

  return { apps, changes: apps.map(recordChanges) };
}

function expectForAll(apps: YDoc[], expected: string[]) {
  for (let round = 0; round < 5; round += 1) apps.slice(1).forEach((other) => sync(apps[0], other));
  expect(apps.map(viewIds)).toEqual([expected, expected, expected]);
}

/** Each copy arrives on its own. */
function showTwoCopies(app: YDoc) {
  showOther(app, '2', 'third-2');
  showOther(app, '3', 'third-3');
}

describe('a third app stores rows on top of ours', () => {
  it.each<[string, (app: YDoc) => void, string[]]>([
    ['its copy: the removal counts', (app) => showOther(app, '2', 'third-2'), ['picked', 'theirs-3']],
    ['two of its copies: the removal counts', showTwoCopies, ['picked', 'third-3']],
    ['a new widget: this change counts', (app) => change(app, add('new')), ['picked', 'theirs-2', 'theirs-3', 'new']],
  ])('and somebody removed a widget before, but that arrives after %s', (_, store, expected) => {
    const { apps: [doc, person, third], changes: [ours, theirs, more] } = openThreeTimes(3, 1, 4);

    showOther(doc, '1', 'own-1');
    change(person, remove('w2'));
    deliver(third, ours);
    store(third);
    deliver(doc, more);
    deliver(doc, theirs);
    change(third, pick('w1', 'picked'));
    expectForAll([doc, person, third], expected);
  });

  it('and somebody changes ours twice: only the third app stores that again, so the second change stays', () => {
    const { apps: [doc, person, third], changes: [ours, theirs, more] } = openThreeTimes(1, 2, 4);

    showOther(doc, '1', 'own-1');
    [person, third].forEach((other) => deliver(other, [...ours]));
    change(person, remove('w1'));
    change(person, add('new'));
    showTwoCopies(third);
    deliver(doc, more);
    deliver(doc, theirs.slice(0, 1));
    deliver(third, theirs, 1);
    deliver(doc, more);
    deliver(third, theirs);
    deliver(third, ours);
    expectForAll([doc, person, third], ['third-2', 'third-3', 'new']);
  });

  it('and its copy does not take the place of a view that somebody picked at the same moment', () => {
    const { apps: [doc, person, third], changes: [ours, theirs, more] } = openThreeTimes(2, 3, 1);

    showOther(doc, '1', 'own-1');
    [person, third].forEach((other) => deliver(other, [...ours]));
    change(person, pick('w2', 'picked'));
    showOther(third, '2', 'third-2');
    deliver(doc, more);
    deliver(doc, theirs);
    expectForAll([doc, person, third], ['own-1', 'picked', 'theirs-3']);
  });
});
