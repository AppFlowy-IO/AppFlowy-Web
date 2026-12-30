import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { Popover, PopoverTrigger } from '@/components/ui/popover';

import { CalendarEventPopover } from '../CalendarEventPopover';

describe('CalendarEventPopover', () => {
  beforeAll(() => {
    window.ResizeObserver = jest.fn(() => ({ observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn() }));
  });

  it.each(['Escape', 'a press outside'])('lets the cell being edited save before %s closes it', async (dismiss) => {
    const calls: string[] = [];

    render(
      <Popover open modal onOpenChange={() => calls.push('closed')}>
        <PopoverTrigger />
        <CalendarEventPopover>
          <textarea onBlur={() => calls.push('saved')} />
        </CalendarEventPopover>
      </Popover>
    );
    const cell = screen.getByRole('textbox');

    cell.focus();
    await waitFor(() => {
      if (dismiss === 'Escape') fireEvent.keyDown(cell, { key: 'Escape' });
      else fireEvent.pointerDown(document.body, { pointerType: 'mouse' });
      expect(calls).toContain('closed');
    });
    expect(calls.slice(0, 2)).toEqual(['saved', 'closed']);
  });
});
