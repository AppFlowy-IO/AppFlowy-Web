import { fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from 'react-error-boundary';

import { ElementFallbackRender } from '../ElementFallbackRender';
import SomethingError from '../SomethingError';

const exception = 'Minified React error #321; visit https://react.dev/errors/321 for the full message.';

function BrokenView(): JSX.Element {
  throw new Error(exception);
}

it.each([['page', SomethingError], ['view', ElementFallbackRender]] as const)(
  'the %s boundary copies only the React error number from the exception', (surface, Fallback) => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const writeText = jest.fn(async () => undefined);
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(<ErrorBoundary FallbackComponent={Fallback}><BrokenView /></ErrorBoundary>);
      if (surface === 'page') expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeTruthy();
      expect(screen.getByText('React #321')).toBeTruthy();
      expect(screen.queryByText(exception)).toBeNull();
      expect(writeText).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: /copy error/i }));
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('React #321'));
      expect(writeText).not.toHaveBeenCalledWith(expect.stringContaining('https://react.dev'));
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
      jest.restoreAllMocks();
    }
  }
);

it('keeps the error details usable when the decorative image is unavailable', () => {
  const { container } = render(<SomethingError error={new Error('Offline')} />);
  const illustration = container.querySelector('img')!;

  expect(illustration.alt).toBe('');
  fireEvent.error(illustration);
  expect(illustration.hidden).toBe(true);
  expect(screen.getByRole('button', { name: /copy error/i })).toBeTruthy();
});
