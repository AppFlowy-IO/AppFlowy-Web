import { renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';
import { toast } from 'sonner';

import { useViewLoader, ViewLoaderProvider } from '../view-loader-provider';

jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

it('keeps an optional citation lookup quiet and reports a user-requested view error', async () => {
  const getView = jest.fn().mockRejectedValue(new Error('View unavailable'));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ViewLoaderProvider getView={getView} fetchViews={jest.fn()}>{children}</ViewLoaderProvider>
  );
  const { result } = renderHook(useViewLoader, { wrapper });

  await expect(result.current.getView('view', false, 'silent')).resolves.toBeUndefined();
  expect(toast.error).not.toHaveBeenCalled();
  await expect(result.current.getView('view')).resolves.toBeUndefined();
  expect(toast.error).toHaveBeenCalledWith('View unavailable');
});
