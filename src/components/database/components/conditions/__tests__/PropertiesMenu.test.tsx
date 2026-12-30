import { fireEvent, render, screen } from '@testing-library/react';

import { TooltipProvider } from '@/components/ui/tooltip';

import PropertiesMenu from '../PropertiesMenu';

jest.mock('@/application/database-yjs', () => ({
  FieldType: { Summary: 11, Translate: 12, Media: 14 },
  usePropertiesSelector: () => ({
    properties: ['Name', 'Owner', 'Status'].map((id) => ({ id, name: id, type: 0, visible: true })),
  }),
}));

jest.mock('@/components/database/components/field', () => ({
  FieldDisplay: ({ fieldId }: { fieldId: string }) => <span>{fieldId}</span>,
}));

function openPicker() {
  const onSelect = jest.fn();

  render(
    <TooltipProvider>
      <PropertiesMenu asChild open onSelect={onSelect} searchPlaceholder='Filter by...'>
        <button type='button'>Add filter</button>
      </PropertiesMenu>
    </TooltipProvider>
  );
  return { input: screen.getByPlaceholderText('Filter by...'), onSelect };
}

describe('Filter and sort property picker', () => {
  it('immediately reveals the previous row across the list boundary, even over a stationary pointer', () => {
    const { input, onSelect } = openPicker();
    const last = screen.getByText('Status').closest<HTMLElement>('[data-item-id]')!;

    last.scrollIntoView = jest.fn();
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(last.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
    fireEvent.mouseEnter(screen.getByText('Name'));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledWith('Status');
  });

  it('confirms the current filtered result and leaves IME confirmation alone', () => {
    const { input, onSelect } = openPicker();

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.change(input, { target: { value: 'owner' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('Owner');
  });
});
