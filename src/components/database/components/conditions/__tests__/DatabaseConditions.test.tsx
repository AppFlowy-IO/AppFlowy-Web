import { fireEvent, render, screen } from '@testing-library/react';

import { DatabaseConditions } from '../DatabaseConditions';

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: () => ({}),
  useDatabaseView: () => undefined,
  useFiltersSelector: () => [],
  useSortsSelector: () => [],
}));

jest.mock('../context', () => ({ useConditionsContext: () => ({ expanded: true }) }));
jest.mock('src/components/database/components/filters/Filters', () => ({ Filters: () => null }));
jest.mock('src/components/database/components/sorts/Sorts', () => ({ Sorts: () => null }));
jest.mock('@/components/_shared/scroller', () => {
  const { forwardRef } = jest.requireActual<typeof import('react')>('react');

  return { AFScroller: forwardRef<HTMLDivElement>((_, ref) => <div data-testid='scroller' ref={ref} />) };
});

it('scrolls the rules immediately for keyboard users and honors live motion preferences for pointer clicks', async () => {
  let reduced = false;

  window.matchMedia = jest.fn(() => ({ matches: reduced } as MediaQueryList));
  window.ResizeObserver = class {
    observe = jest.fn();
    unobserve = jest.fn();
    disconnect = jest.fn();
  };
  render(<DatabaseConditions />);
  const scroller = screen.getByTestId('scroller');

  Object.defineProperty(scroller, 'scrollWidth', { value: 500 });
  scroller.scrollBy = jest.fn();

  const right = await screen.findByTestId('conditions-scroll-right');

  fireEvent.click(right, { detail: 1 });
  expect(scroller.scrollBy).toHaveBeenLastCalledWith({ left: 200, behavior: 'smooth' });
  fireEvent.click(right, { detail: 0 });
  expect(scroller.scrollBy).toHaveBeenLastCalledWith({ left: 200, behavior: 'auto' });

  reduced = true;
  fireEvent.click(right, { detail: 1 });
  expect(scroller.scrollBy).toHaveBeenLastCalledWith({ left: 200, behavior: 'auto' });
});
