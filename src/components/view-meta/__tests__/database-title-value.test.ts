import { MentionType } from '@/application/types';

import { encodeDatabaseTitle, readDatabaseTitle } from '../database-title-value';

const labels = { page: 'Page', person: 'Person' };

describe('database title metadata', () => {
  it('stores identities without private page or person labels in the outline', () => {
    const { name, richText } = encodeDatabaseTitle(
      [
        { insert: 'Launch ' },
        {
          insert: '@',
          attributes: {
            mention: { type: MentionType.Person, person_id: 'p1', person_name: 'Private name', label: 'Private email' },
          },
        },
        { insert: ' · ' },
        {
          insert: '@',
          attributes: { mention: { type: MentionType.PageRef, page_id: 'v1', data: { title: 'Private page' } } },
        },
      ],
      labels
    );

    expect(name).toBe('Launch @Person · @Page');
    expect(richText).not.toContain('Private');
    expect(readDatabaseTitle(name, richText).delta).toMatchObject([
      { insert: 'Launch ' },
      { attributes: { mention: { type: 'person', person_id: 'p1' } } },
      { insert: ' · ' },
      { attributes: { mention: { type: 'page', page_id: 'v1' } } },
    ]);
    expect(readDatabaseTitle('Plain', richText).delta).toEqual([{ insert: 'Plain' }]);
  });

  it('clears the old envelope when the last mention is removed', () => {
    expect(encodeDatabaseTitle([{ insert: 'Now plain' }], labels)).toEqual({ name: 'Now plain', richText: '' });
  });

  it('protects newer representations and falls back safely for malformed data', () => {
    expect(readDatabaseTitle('Name', JSON.stringify({ v: 2, min_v: 2, text: 'Name', delta: [] })).newer).toBe(true);
    expect(readDatabaseTitle('Name', '{').delta).toEqual([{ insert: 'Name' }]);
  });
});
