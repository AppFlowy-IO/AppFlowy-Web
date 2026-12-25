import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import Resizer from '../Resizer';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const originalWidth = window.innerWidth;

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  fireEvent.resize(window);
}

function Sidebar() {
  const [width, setWidth] = useState(320);

  return <Resizer drawerWidth={width} onResize={setWidth} />;
}

function renderHandle() {
  setViewport(1280);
  render(<Sidebar />);
  const handle = screen.getByRole('separator', { name: 'sideBar.workspace' });

  handle.setPointerCapture = jest.fn();
  // jsdom has MouseEvent but no native PointerEvent or pointer capture.
  function pointer(type: string, clientX: number, pointerId = 1, isPrimary = true, button = 0) {
    const event = new MouseEvent(type, { bubbles: true, clientX, button });

    Object.assign(event, { pointerId, isPrimary });
    fireEvent(handle, event);
  }

  return { handle, pointer, width: () => Number(handle.getAttribute('aria-valuenow')) };
}

afterEach(() => setViewport(originalWidth));

it('keeps the initial grab offset on reversal, clamps beyond either limit and stops on release', () => {
  const { handle, pointer, width } = renderHandle();

  pointer('pointerdown', 316);
  expect(handle.setPointerCapture).toHaveBeenCalledWith(1);
  pointer('pointermove', 356);
  expect(width()).toBe(360);
  pointer('pointermove', 900);
  expect(width()).toBe(511);
  pointer('pointermove', 100);
  expect(width()).toBe(268);
  pointer('pointermove', 336);
  expect(width()).toBe(340);
  pointer('pointerup', 336);
  pointer('pointermove', 500);
  expect(width()).toBe(340);
});

it.each(['pointercancel', 'lostpointercapture'])('ends the active drag on %s and permits a new drag', (end) => {
  const { pointer, width } = renderHandle();

  pointer('pointerdown', 318);
  pointer('pointermove', 398);
  pointer(end, 398);
  pointer('pointermove', 480);
  expect(width()).toBe(400);
  pointer('pointerdown', 397, 2);
  pointer('pointermove', 357, 2);
  expect(width()).toBe(360);
});

it('ignores secondary buttons, secondary touches and unrelated pointer events', () => {
  const { handle, pointer, width } = renderHandle();

  pointer('pointerdown', 317, 1, true, 2);
  pointer('pointerdown', 317, 2, false);
  expect(handle.setPointerCapture).not.toHaveBeenCalled();
  pointer('pointerdown', 317);
  pointer('pointermove', 440, 2);
  pointer('pointerup', 440, 2);
  expect(width()).toBe(320);
  pointer('pointermove', 357);
  expect(width()).toBe(360);
});

it('keeps keyboard steps and limits in sync with available space', () => {
  const { handle, width } = renderHandle();

  fireEvent.keyDown(handle, { key: 'ArrowRight' });
  expect(width()).toBe(352);
  fireEvent.keyDown(handle, { key: 'ArrowLeft' });
  expect(width()).toBe(320);
  fireEvent.keyDown(handle, { key: 'Home' });
  expect(width()).toBe(268);
  setViewport(1600);
  expect(handle.getAttribute('aria-valuemax')).toBe('800');
  fireEvent.keyDown(handle, { key: 'End' });
  expect(width()).toBe(800);
  expect(fireEvent.keyDown(handle, { key: 'Tab' })).toBe(true);
  setViewport(800);
  expect(screen.queryByRole('separator')).toBeNull();
});
