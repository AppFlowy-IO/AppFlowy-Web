import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import LegacyPopover from '@/components/_shared/popover/Popover';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { usePopupActivation } from '@/components/ui/popup-motion';

function Fixture({ backdrop = false }: { backdrop?: boolean }) {
  usePopupActivation();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);

  return (
    <>
      <button onClick={() => setOpen(true)}>From cell</button>
      <button onMouseEnter={() => setOpen(true)}>On hover</button>
      <Popover modal={backdrop ? 'backdrop' : false} onOpenChange={setOpen} open={open}>
        <PopoverTrigger>Filter</PopoverTrigger>
        <PopoverContent ref={() => undefined}>
          <button onClick={() => setCount(count + 1)}>Edit {count}</button>
        </PopoverContent>
      </Popover>
    </>
  );
}

const entry = () => screen.getByRole('dialog').dataset.afEntry;

describe('Popup entrance', () => {
  it.each([false, true])('samples the opening input only once (backdrop %s)', (backdrop) => {
    render(<Fixture backdrop={backdrop} />);
    fireEvent.click(screen.getByText('Filter'), { detail: 1 });
    expect(entry()).toBe('pointer');

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    // Keyboard and assistive technology clicks carry a detail of zero.
    fireEvent.click(screen.getByText('Filter'), { detail: 0 });
    expect(entry()).toBe('instant');

    fireEvent.click(screen.getByText('Edit 0'), { detail: 1 });
    expect(screen.getByText('Edit 1')).toBeTruthy();
    expect(entry()).toBe('instant');
  });

  it('resamples a kept-mounted Material UI popover and preserves its lifecycle callbacks', () => {
    const onEntering = jest.fn();
    const onExit = jest.fn();

    function LegacyMenu() {
      usePopupActivation();
      const [open, setOpen] = useState(false);

      return (
        <>
          <button onClick={() => setOpen(true)}>Page actions</button>
          <LegacyPopover
            keepMounted
            open={open}
            anchorReference='anchorPosition'
            anchorPosition={{ top: 100, left: 100 }}
            TransitionProps={{ onEntering, onExit }}
          >
            <button onClick={() => setOpen(false)}>Close</button>
          </LegacyPopover>
        </>
      );
    }

    render(<LegacyMenu />);
    const trigger = screen.getByText('Page actions');
    const paper = screen.getByText('Close').parentElement!;

    fireEvent.click(trigger, { detail: 1 });
    expect(paper.dataset.afEntry).toBe('pointer');
    fireEvent.click(screen.getByText('Close'), { detail: 1 });
    expect(paper.dataset.afEntry).toBeUndefined();
    fireEvent.click(trigger, { detail: 0 });
    expect(paper.dataset.afEntry).toBe('instant');
    expect(onEntering).toHaveBeenCalledTimes(2);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('recognizes an external control that opens a cell editor', () => {
    render(<Fixture />);
    fireEvent.click(screen.getByText('From cell'), { detail: 1 });
    expect(entry()).toBe('pointer');
  });

  it('does not animate a later hover after a pointer press', async () => {
    render(<Fixture />);
    fireEvent.pointerDown(screen.getByText('From cell'));
    await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    fireEvent.mouseEnter(screen.getByText('On hover'));
    expect(entry()).toBe('instant');
  });

  it('keeps hover immediate even when entering a different trigger within the same frame', () => {
    render(<Fixture />);
    fireEvent.pointerDown(document.body);
    fireEvent.pointerOver(screen.getByText('On hover'));
    fireEvent.mouseEnter(screen.getByText('On hover'));
    expect(entry()).toBe('instant');
  });

  it('cancels a pending pointer entrance on interrupted gestures', () => {
    render(<Fixture />);
    fireEvent.pointerDown(document.body);
    fireEvent.pointerCancel(document.body);
    fireEvent.mouseEnter(screen.getByText('On hover'));
    expect(entry()).toBe('instant');
  });
});
