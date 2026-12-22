import { exportFileName } from '../export-file-name';

const issued = 'presentation-3f0c.pptx';
const base = (title: string) => exportFileName(title, issued).replace(/\.pptx$/, '');

test.each([
  ['Q1 roadmap', 'Q1 roadmap'],
  ['Q3/Q4 plan: what’s next?', 'Q3-Q4 plan what’s next'],
  ['..\\..\\Startup\\run', '-..-Startup-run'],
  ['"Move fast" <draft> | v2*', 'Move fast draft - v2'],
  ['  Budget\n\t2027.  ', 'Budget 2027'],
  ['.NET migration', 'NET migration'],
  ['季度回顾：华北区', '季度回顾：华北区'],
  ['Résumé 👩‍💻', 'Résumé 👩‍💻'],
  // A direction override can make the end of a name look like another file type.
  ['Report \u202Exslx.exe', 'Report xslx.exe'],
])('%j is saved as %j', (title, expected) => expect(base(title)).toBe(expected));

test.each(['', '   ', '...', '???', 'CON', 'nul.v2', 'Com1'])('%j keeps the name that the server gave', (title) => {
  expect(exportFileName(title, issued)).toBe(issued);
});

test.each([['a', 200], ['é', 100], ['会', 66], ['😀', 50]])('a long title of %s ends after whole characters', (char, count) => {
  // File systems allow 255 bytes, and a browser adds a number or its own ending while it saves.
  expect(base(char.repeat(300))).toBe(char.repeat(count));
});
