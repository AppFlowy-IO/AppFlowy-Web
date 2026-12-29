import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'fs';
import { join } from 'path';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

describe('Control motion', () => {
  // Jest normally stubs CSS imports. Load the real selectors to test their scope.
  const styles = document.createElement('style');

  beforeAll(() => {
    styles.textContent = readFileSync(join(__dirname, '../../../styles/ui-motion.css'), 'utf8');
    document.head.appendChild(styles);
  });

  afterAll(() => styles.remove());

  it('limits press scaling to enabled, standalone actions', () => {
    render(
      <>
        <Button>Save</Button>
        <Button variant='destructive'>Delete</Button>
        <Button disabled>Disabled</Button>
        <Button loading>Loading</Button>
        <Button size='icon'>Star</Button>
        <Button variant='ghost'>More</Button>
        <Button asChild>
          <button>Custom</button>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>Menu</Button>
          </DropdownMenuTrigger>
        </DropdownMenu>
      </>
    );

    const scaling = screen.getAllByRole('button').filter((button) => getComputedStyle(button).transition.includes('scale'));

    expect(scaling.map((button) => button.textContent)).toEqual(['Save', 'Delete']);
  });

  it('allows immediate dismissal during dialog entry and releases the page for another action', () => {
    render(
      <Dialog>
        <DialogTrigger>Edit</DialogTrigger>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Edit name</DialogTitle>
        </DialogContent>
      </Dialog>
    );

    const trigger = screen.getByText('Edit');

    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');

    expect(getComputedStyle(dialog).animation).toContain('200ms');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.pointerEvents).toBe('');
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
