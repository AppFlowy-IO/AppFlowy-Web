import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { PublishNameSetting } from '../PublishNameSetting';
import UpdateNamespace from '../UpdateNamespace';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/utils/url', () => ({ openUrl: jest.fn() }));

describe('Publication address settings', () => {
  it.each(['a'.repeat(110), 'draft / address'])('submits the unmodified path to Cloud for validation', async (draft) => {
    const updatePublishName = jest.fn(async () => undefined);

    render(
      <PublishNameSetting
        open
        url='https://example.org/current'
        defaultName='current'
        onClose={jest.fn()}
        onUnPublish={jest.fn()}
        updatePublishName={updatePublishName}
      />
    );
    const input = screen.getByRole('textbox');
    const save = screen.getByRole('button', { name: 'button.save' });

    expect(save.hasAttribute('disabled')).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(updatePublishName).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('settings.sites.error.updatePathNameFailed');
    expect(save.hasAttribute('disabled')).toBe(true);

    fireEvent.change(input, { target: { value: draft } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'shareAction.visitSite' }), { key: 'Enter' });
    expect(updatePublishName).not.toHaveBeenCalled();
    fireEvent.click(save);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(updatePublishName).toHaveBeenCalledTimes(1);
    expect(updatePublishName).toHaveBeenCalledWith(draft);
    await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
  });

  it('keeps a rejected namespace open for correction and closes after success', async () => {
    const onUpdateNamespace = jest.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce(undefined);
    const onClose = jest.fn();

    render(<UpdateNamespace open namespace='current' onClose={onClose} onUpdateNamespace={onUpdateNamespace} />);
    const input = screen.getByRole('textbox');
    const save = screen.getByTestId('modal-ok-button');

    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onUpdateNamespace).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'unavailable' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(save.hasAttribute('disabled')).toBe(false));
    expect(onUpdateNamespace).toHaveBeenCalledTimes(1);
    expect(onUpdateNamespace).toHaveBeenCalledWith('unavailable');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'corrected' } });
    fireEvent.click(save);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onUpdateNamespace).toHaveBeenLastCalledWith('corrected');
  });
});
