import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

import ColumnRename from '@/components/database/components/board/column/ColumnRename';

const mockUpdate = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  FieldType: { SingleSelect: 3, MultiSelect: 4 },
  useFieldSelector: () => ({ field: { get: () => 3 }, clock: 0 }),
  parseSelectOptionTypeOptions: () => ({ options: [{ id: 'stage', name: 'Interview' }] }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateSelectOption: () => mockUpdate }));

function Stage() {
  const [open, setOpen] = useState(true);

  return (
    <div>
      <button onClick={() => setOpen(true)}>Rename stage</button>
      <ColumnRename id='stage' fieldId='status' open={open} onOpenChange={setOpen} />
    </div>
  );
}

it('discards the draft on Escape so reopening and pressing Enter cannot persist it', async () => {
  render(<Stage />);
  const input = await screen.findByRole('textbox');

  fireEvent.change(input, { target: { value: 'Review' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  fireEvent.click(screen.getByText('Rename stage'));
  const reopened = await screen.findByRole<HTMLInputElement>('textbox');

  expect(reopened.value).toBe('Interview');
  fireEvent.keyDown(reopened, { key: 'Enter', keyCode: 13, which: 13 });
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
  expect(mockUpdate).not.toHaveBeenCalled();
});
