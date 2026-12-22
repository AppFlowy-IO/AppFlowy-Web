import './init-presentation-i18n';
import { fireEvent, render, screen } from '@testing-library/react';

import MindMapStylePicker from '../MindMapStylePicker';

test('style selections reach the owning action without inferring entitlement from a plan label', () => {
  const onStructure = jest.fn();
  const onBranchLine = jest.fn();

  render(<MindMapStylePicker container={null} structure='right' branchLine='rounded' onStructure={onStructure} onBranchLine={onBranchLine} />);
  fireEvent.click(screen.getByRole('button', { name: 'Mind map styles' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Left-facing tree' }));
  fireEvent.click(screen.getByRole('radio', { name: 'Curved branches' }));
  expect(onStructure).toHaveBeenCalledWith('left');
  expect(onBranchLine).toHaveBeenCalledWith('curved');
  expect(screen.queryByText(/upgrade/i)).toBeNull();
});
