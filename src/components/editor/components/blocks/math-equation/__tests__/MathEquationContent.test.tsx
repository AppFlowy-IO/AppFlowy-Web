import { render, screen } from '@testing-library/react';

import { MathEquationContent } from '../MathEquationContent';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it('reserves the equation line without flashing TeX while the renderer loads', async () => {
  const formula = String.raw`A = \text{length} \times \text{width}`;
  const { container } = render(<MathEquationContent formula={formula} />);

  expect(screen.queryByText(formula)).toBeNull();
  expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();

  await screen.findByTestId('react-katex');
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();
  expect(container.querySelector('.katex-html')?.textContent).toContain('length×width');
});
