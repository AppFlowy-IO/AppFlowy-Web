import { fireEvent, render, screen } from '@testing-library/react';

import OutlineIcon from '../OutlineIcon';

describe('OutlineIcon touch area', () => {
  it('gives the expand triangle a 24x28px target inside its slot', () => {
    const setIsExpanded = jest.fn();
    const onRowClick = jest.fn();

    render(
      <div onClick={onRowClick}>
        <OutlineIcon level={0} isExpanded={false} setIsExpanded={setIsExpanded} />
      </div>
    );

    const button = screen.getByTestId('outline-toggle-expand');

    // Exactly 24x28px: no negative margin or extra padding, so the hit
    // area cannot overlap the neighbouring control or be clipped.
    expect(button.classList.contains('h-7')).toBe(true);
    expect(button.classList.contains('w-6')).toBe(true);
    expect(button.classList.contains('-ml-2')).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(button);
    expect(setIsExpanded).toHaveBeenCalledWith(true);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('collapses from the expanded state at a nested level', () => {
    const setIsExpanded = jest.fn();

    render(<OutlineIcon level={2} isExpanded setIsExpanded={setIsExpanded} />);

    const button = screen.getByTestId('outline-toggle-collapse');

    expect(button.classList.contains('h-7')).toBe(true);
    expect(button.classList.contains('w-6')).toBe(true);
    expect(button.style.marginLeft).toBe('2.25em');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.querySelector('svg')?.classList.contains('rotate-90')).toBe(true);

    fireEvent.click(button);
    expect(setIsExpanded).toHaveBeenCalledWith(false);
  });
});
