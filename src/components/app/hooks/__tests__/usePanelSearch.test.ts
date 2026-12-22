import { act, renderHook } from '@testing-library/react';

import type { PagePreviewOptions } from '@/components/app/contexts/AppNavigationContext';

import { usePanelSearch } from '../usePanelSearch';

const cited = (rowId?: string): PagePreviewOptions => ({ placement: 'side', rowId });

function renderPanelSearch(options?: PagePreviewOptions) {
  return renderHook((current: PagePreviewOptions | undefined) => usePanelSearch(current), { initialProps: options });
}

describe('usePanelSearch', () => {
  it('starts at the cited row and keeps what the reader opens next', () => {
    const options = cited('row-a');
    const { result, rerender } = renderPanelSearch(options);

    expect(result.current[0].toString()).toBe('r=row-a');
    act(() =>
      result.current[1]((search) => {
        search.set('v', 'board');
        return search;
      })
    );
    rerender(options);
    expect(result.current[0].toString()).toBe('r=row-a&v=board');
  });

  it('gives each update the result of the one before it, without changing it', () => {
    const { result } = renderPanelSearch(cited());
    const before = result.current[0];

    act(() => {
      result.current[1]((search) => {
        search.set('v', 'board');
        return search;
      });
      result.current[1]((search) => {
        search.set('r', 'row-b');
        return search;
      });
    });
    expect(result.current[0].toString()).toBe('v=board&r=row-b');
    expect(before.toString()).toBe('');
  });

  it('returns to what a citation names each time it is chosen', () => {
    const { result, rerender } = renderPanelSearch(cited('row-a'));
    const setSearch = result.current[1];

    act(() =>
      setSearch((search) => {
        search.set('v', 'board');
        search.delete('r');
        return search;
      })
    );
    rerender(cited('row-a'));
    expect(result.current[0].toString()).toBe('r=row-a');
    rerender(cited('row-b'));
    expect(result.current[0].toString()).toBe('r=row-b');
    rerender(undefined);
    expect(result.current[0].toString()).toBe('');
    expect(result.current[1]).toBe(setSearch);
  });
});
