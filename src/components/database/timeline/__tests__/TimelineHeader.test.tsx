import { render, screen } from '@testing-library/react';

import { HeaderColumn } from '../scale/geometry';
import { TimelineHeader } from '../TimelineHeader';

const originalObserver = global.IntersectionObserver;

type Notify = (entries: Pick<IntersectionObserverEntry, 'target' | 'intersectionRatio'>[]) => void;

function column(index: number): HeaderColumn {
  return {
    index,
    start: new Date(2026, 11, index),
    x: index * 60,
    width: 60,
    label: String(index),
    isWeekend: false,
    isToday: false,
    gridLine: true,
  };
}

describe('timeline date label visibility', () => {
  const scroller = document.createElement('div');
  const props = { scroller, stickyOffset: 120, segments: [], canvasWidth: 1200 };
  const observe = jest.fn();
  const unobserve = jest.fn();
  const disconnect = jest.fn();
  const createObserver = jest.fn((_callback: Notify, _options: IntersectionObserverInit) => ({
    observe,
    unobserve,
    disconnect,
  }));

  beforeEach(() => {
    jest.clearAllMocks();
    global.IntersectionObserver = createObserver as unknown as typeof IntersectionObserver;
  });

  afterEach(() => {
    global.IntersectionObserver = originalObserver;
  });

  it('only changes subscriptions for the labels entering and leaving the window', () => {
    const { rerender, unmount } = render(<TimelineHeader {...props} mode='cells' columns={[column(14), column(15)]} />);
    const previous = screen.getByText('14');
    const retained = screen.getByText('15');
    const [notify, options] = createObserver.mock.calls[0];

    expect(options).toEqual({ root: scroller, rootMargin: '0px 0px 0px -120px', threshold: 1 });
    expect(observe.mock.calls).toEqual([[previous], [retained]]);
    const updateVisibility = (intersectionRatio: number) => {
      notify([{ target: retained, intersectionRatio }]);
    };

    updateVisibility(0.5);
    expect(retained.classList.contains('opacity-0')).toBe(true);
    rerender(<TimelineHeader {...props} mode='cells' columns={[column(15), column(16)]} />);
    expect(createObserver).toHaveBeenCalledTimes(1);
    expect(disconnect).not.toHaveBeenCalled();
    expect(unobserve.mock.calls).toEqual([[previous]]);
    expect(observe.mock.calls).toEqual([[previous], [retained], [screen.getByText('16')]]);
    expect(screen.getByText('15').classList.contains('opacity-0')).toBe(true);
    updateVisibility(1);
    expect(retained.classList.contains('opacity-0')).toBe(false);
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('reobserves existing labels when the sidebar resizes and excludes sticky segments', () => {
    const columns = [column(15)];
    const { rerender } = render(<TimelineHeader {...props} mode='cells' columns={columns} />);

    rerender(<TimelineHeader {...props} mode='cells' columns={columns} stickyOffset={240} />);
    expect(createObserver).toHaveBeenCalledTimes(2);
    expect(createObserver.mock.calls[1][1].rootMargin).toBe('0px 0px 0px -240px');
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(observe).toHaveBeenCalledTimes(2);

    const segments = [{ start: new Date(2026, 11, 1), x: 0, width: 300, label: 'December' }];

    rerender(<TimelineHeader {...props} mode='segments' columns={[]} segments={segments} />);
    expect(screen.getByText('December').classList.contains('opacity-0')).toBe(false);
    expect(disconnect).toHaveBeenCalledTimes(2);
    expect(observe).toHaveBeenCalledTimes(2);
  });
});
