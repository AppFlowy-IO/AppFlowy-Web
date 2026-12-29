import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { useHoverCard } from '../useHoverCard';

// The repository's lodash mock runs a debounced function at once. The pauses are what is tested here.
jest.unmock('lodash-es');

const SHOW_MS = 120;
const HIDE_MS = 240;

/** A trigger and its card, wired to the hook the way a hover card is. */
function Harness({ actions = true }: { actions?: boolean }) {
  const card = useHoverCard(SHOW_MS, HIDE_MS);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);

  return (
    <>
      <button
        ref={setTrigger}
        onMouseEnter={() => {
          card.hide.cancel();
          card.show();
        }}
        onMouseLeave={() => {
          card.show.cancel();
          card.hide();
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') card.openFromKeyboard();
        }}
      >
        trigger
      </button>
      <button>elsewhere</button>
      <output data-testid='state'>{card.open ? (card.keyboard ? 'keyboard' : 'hover') : 'closed'}</output>
      {card.open && (
        <div
          ref={card.panelRef}
          role='dialog'
          tabIndex={-1}
          onMouseEnter={() => card.hide.cancel()}
          onMouseLeave={() => card.hide()}
        >
          {actions && (
            <>
              <button onClick={() => card.close(trigger)}>close and return</button>
              <button onClick={() => card.close()}>close</button>
            </>
          )}
        </div>
      )}
    </>
  );
}

const state = () => screen.getByTestId('state').textContent;
const trigger = () => screen.getByRole('button', { name: 'trigger' });
const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

/** Rests the pointer on the trigger until the card is open. */
function hoverOpen() {
  fireEvent.mouseEnter(trigger());
  wait(SHOW_MS);
  expect(state()).toBe('hover');
}

beforeEach(() => jest.useFakeTimers());

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('a card opened by the pointer', () => {
  it('opens once the pointer has rested on the trigger for the show delay', () => {
    render(<Harness />);

    fireEvent.mouseEnter(trigger());
    wait(SHOW_MS - 1);
    expect(state()).toBe('closed');
    wait(1);
    expect(state()).toBe('hover');
  });

  it('stays closed when the pointer leaves before the show delay has passed', () => {
    render(<Harness />);

    fireEvent.mouseEnter(trigger());
    wait(SHOW_MS - 1);
    fireEvent.mouseLeave(trigger());
    wait(SHOW_MS + HIDE_MS);

    expect(state()).toBe('closed');
  });

  it('closes once the pointer has been away for the hide delay', () => {
    render(<Harness />);
    hoverOpen();

    fireEvent.mouseLeave(trigger());
    wait(HIDE_MS - 1);
    expect(state()).toBe('hover');
    wait(1);
    expect(state()).toBe('closed');
  });

  it('stays open while the pointer is on the card, and closes after it leaves the card', () => {
    render(<Harness />);
    hoverOpen();

    fireEvent.mouseLeave(trigger());
    wait(HIDE_MS - 1);
    fireEvent.mouseEnter(screen.getByRole('dialog'));
    wait(10 * HIDE_MS);
    expect(state()).toBe('hover');

    fireEvent.mouseLeave(screen.getByRole('dialog'));
    wait(HIDE_MS);
    expect(state()).toBe('closed');
  });

  it('stays open when the pointer returns to the trigger within the hide delay', () => {
    render(<Harness />);
    hoverOpen();

    fireEvent.mouseLeave(trigger());
    wait(HIDE_MS - 1);
    fireEvent.mouseEnter(trigger());
    wait(10 * HIDE_MS);

    expect(state()).toBe('hover');
  });

  it('leaves the focus where it was', () => {
    render(<Harness />);
    trigger().focus();
    hoverOpen();

    expect(document.activeElement).toBe(trigger());
  });
});

describe('a card opened from the keyboard', () => {
  it('opens at once and gives the focus to its first button', () => {
    render(<Harness />);
    trigger().focus();

    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });

    expect(state()).toBe('keyboard');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'close and return' }));
  });

  it('takes the focus itself when it has no button', () => {
    render(<Harness actions={false} />);
    trigger().focus();

    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });

    expect(document.activeElement).toBe(screen.getByRole('dialog'));
  });

  it('takes the focus when the pointer had already opened it', () => {
    render(<Harness />);
    trigger().focus();
    hoverOpen();

    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });

    expect(state()).toBe('keyboard');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'close and return' }));
  });

  it('stays open when the pointer leaves the trigger or the card', () => {
    render(<Harness />);
    fireEvent.mouseEnter(trigger());
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });

    fireEvent.mouseLeave(trigger());
    wait(10 * HIDE_MS);
    fireEvent.mouseEnter(screen.getByRole('dialog'));
    fireEvent.mouseLeave(screen.getByRole('dialog'));
    wait(10 * HIDE_MS);

    expect(state()).toBe('keyboard');
  });

  it('drops the show delay that was running, so it does not open as a hover card afterwards', () => {
    render(<Harness />);
    fireEvent.mouseEnter(trigger());
    wait(SHOW_MS - 1);
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('button', { name: 'close' }));

    wait(10 * SHOW_MS);

    expect(state()).toBe('closed');
  });
});

describe('closing a card', () => {
  it('returns the focus to the element it is given', () => {
    render(<Harness />);
    trigger().focus();
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });

    fireEvent.click(screen.getByRole('button', { name: 'close and return' }));

    expect(state()).toBe('closed');
    expect(document.activeElement).toBe(trigger());
  });

  it('moves no focus when it is given no element', () => {
    render(<Harness />);
    const elsewhere = screen.getByRole('button', { name: 'elsewhere' });

    hoverOpen();
    elsewhere.focus();
    fireEvent.click(screen.getByRole('button', { name: 'close' }));

    expect(state()).toBe('closed');
    expect(document.activeElement).toBe(elsewhere);
  });

  it('closes a card that the pointer opened, without waiting for the hide delay', () => {
    render(<Harness />);
    hoverOpen();

    fireEvent.click(screen.getByRole('button', { name: 'close' }));

    expect(state()).toBe('closed');
  });
});

it('drops a delay that is still running when it goes away', () => {
  const { unmount } = render(<Harness />);

  fireEvent.mouseEnter(trigger());
  expect(jest.getTimerCount()).toBe(1);
  unmount();

  expect(jest.getTimerCount()).toBe(0);
});
