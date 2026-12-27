import { render } from '@testing-library/react';

import { useAuthenticatedImage } from '@/components/_shared/hooks/useAuthenticatedImage';

import { CalloutSymbol } from '../CalloutSymbol';

jest.mock('@/components/_shared/hooks/useAuthenticatedImage', () => ({ useAuthenticatedImage: jest.fn() }));
jest.mock('../CalloutGlyph', () => ({ CalloutGlyph: () => null }));

const URL = 'https://app.test/api/file_storage/ws/v1/blob/view/icon';
const load = useAuthenticatedImage as jest.Mock;
const icon = { type: 'custom' as const, value: URL };

describe('uploaded callout icon', () => {
  it('never requests the private file without the session', () => {
    load.mockReturnValue('');
    const { container, rerender } = render(<CalloutSymbol icon={icon} color='red' />);

    expect(load).toHaveBeenCalledWith(URL, expect.objectContaining({ fit: 'contain' }));
    expect(container.querySelector('img')?.hasAttribute('src')).toBe(false);
    expect(container.querySelector('img')?.classList).toContain('invisible');

    load.mockReturnValue('blob:icon');
    rerender(<CalloutSymbol icon={icon} color='red' />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:icon');
    expect(container.querySelector('img')?.classList).not.toContain('invisible');
  });
});
