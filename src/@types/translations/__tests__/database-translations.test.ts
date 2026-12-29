import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

import en from '../en.json';

type Texts = { [name: string]: string | Texts };

const FOLDER = join(__dirname, '..');
const languages = readdirSync(FOLDER).filter((file) => file.endsWith('.json'));

const keysOf = (group: 'conditionalColor' | 'rollup') => Object.keys(en.grid[group]).map((name) => `grid.${group}.${name}`);

const textOf = (texts: Texts, key: string) =>
  key
    .split('.')
    .reduce<string | Texts | undefined>((node, name) => (typeof node === 'object' ? node[name] : undefined), texts);

// A missing text shows in English, without an error.
describe.each(languages)('%s', (file) => {
  const texts = JSON.parse(readFileSync(join(FOLDER, file), 'utf8')) as Texts;
  const missing = (keys: string[]) => keys.filter((key) => !/\S/.test(String(textOf(texts, key) ?? '')));

  it('translates the hints and page titles of the color settings', () => {
    const keys = [...keysOf('conditionalColor'), 'grid.filter.selectProperty', 'presentationErrors.general'];

    expect(missing(keys)).toEqual([]);
  });

  it('translates all texts about the mode of a rollup filter, or none', () => {
    const keys = keysOf('rollup').filter((key) => key.startsWith('grid.rollup.filterMode'));
    const lacks = missing(keys);

    expect(lacks).toEqual(lacks.length === keys.length ? keys : []);
  });
});
