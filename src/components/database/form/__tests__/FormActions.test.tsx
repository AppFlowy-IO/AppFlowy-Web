import { render, screen } from '@testing-library/react';

import { FieldType } from '@/application/database-yjs/database.type';
import { YjsDatabaseKey } from '@/application/types';

import FormActions from '../FormActions';

const mockFields = new Map([
  ['include', new Map([[YjsDatabaseKey.type, FieldType.Checkbox]])],
  ['brief', new Map([[YjsDatabaseKey.type, FieldType.RichText]])],
]);
const mockInclude = { fieldId: 'include' };
const mockBrief = {
  fieldId: 'brief',
  showWhen: { conditions: [{ question_id: 'include', operator: 'checked' }] },
};
let mockQuestions = [mockInclude, mockBrief];

jest.mock('@/application/database-yjs', () => ({
  useDatabaseFields: () => mockFields,
  useDatabaseFieldsVersion: () => 1,
  useFormLayoutSnapshot: () => ({ questions: mockQuestions }),
}));
jest.mock('../FormPreviewButton', () => ({ FormPreviewButton: () => null }));
jest.mock('../FormShareContext', () => ({ useFormShareContext: () => ({ resolveShareUrl: () => '' }) }));
jest.mock('../FormSharePopover', () => ({ FormSharePopover: ({ trigger }: { trigger: React.ReactNode }) => trigger }));

it('blocks toolbar sharing after a referenced question moves or disappears', () => {
  const { rerender } = render(<FormActions />);

  expect(screen.getByTestId('form-share-button')).toBeTruthy();
  mockQuestions = [mockBrief, mockInclude];
  rerender(<FormActions />);
  expect(screen.queryByTestId('form-share-button')).toBeNull();
  mockQuestions = [mockBrief];
  rerender(<FormActions />);
  expect(screen.queryByTestId('form-share-button')).toBeNull();
  mockQuestions = [mockInclude, mockBrief];
  rerender(<FormActions />);
  expect(screen.getByTestId('form-share-button')).toBeTruthy();
});
