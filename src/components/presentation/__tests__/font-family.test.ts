import { slideFontFamily } from '../font-family';

test.each([
  // Without quotes a browser drops a name that has a separate number.
  ['Source Serif 4', '"Source Serif 4", serif'],
  ['Source Sans 3', '"Source Sans 3", sans-serif'],
  ['M PLUS 1p', '"M PLUS 1p", sans-serif'],
  ['Aptos', '"Aptos", sans-serif'],
  ['Calibri', '"Calibri", sans-serif'],
  ['Helvetica Neue', '"Helvetica Neue", sans-serif'],
  ['Microsoft Sans Serif', '"Microsoft Sans Serif", sans-serif'],
  ['Century Gothic', '"Century Gothic", sans-serif'],
  ['Alegreya Sans', '"Alegreya Sans", sans-serif'],
  ['Georgia', '"Georgia", serif'],
  ['Times New Roman', '"Times New Roman", serif'],
  ['Book Antiqua', '"Book Antiqua", serif'],
  ['EB Garamond', '"EB Garamond", serif'],
  ['Playfair Display', '"Playfair Display", serif'],
  ['Roboto Slab', '"Roboto Slab", serif'],
  ['Yu Mincho', '"Yu Mincho", serif'],
  ['SimSun', '"SimSun", serif'],
  ['宋体', '"宋体", serif'],
  ['Consolas', '"Consolas", monospace'],
  ['Source Code Pro', '"Source Code Pro", monospace'],
  ['DejaVu Sans Mono', '"DejaVu Sans Mono", monospace'],
  // A script face whose name starts like a fixed-width one.
  ['Monotype Corsiva', '"Monotype Corsiva", sans-serif'],
])('%s is quoted and falls back to the same class of font', (font, css) => {
  expect(slideFontFamily(font)).toBe(css);
});

test('a template font name cannot end the quoted name early', () => {
  expect(slideFontFamily('Brand "A" \\ B')).toBe('"Brand \\"A\\" \\\\ B", sans-serif');
});
