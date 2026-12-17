import { act, render, screen } from '@testing-library/react';

import SpaceIcon from '@/components/_shared/view-icon/SpaceIcon';
import { getIcon } from '@/utils/emoji';

jest.mock('@/utils/emoji', () => ({ getIcon: jest.fn() }));
jest.mock('@/components/main/useAppThemeMode', () => ({
  ThemeModeContext: jest.requireActual('react').createContext(null),
}));

const icon = (name: string) => ({
  id: name,
  name,
  keywords: [],
  content: `<svg><title>${name}</title></svg>`,
});

describe('SpaceIcon', () => {
  it('clears previous artwork and ignores delayed responses after switching spaces', async () => {
    let resolve!: (value: ReturnType<typeof icon>) => void;

    jest
      .mocked(getIcon)
      .mockResolvedValueOnce(icon('first'))
      .mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        })
      )
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(icon('home'));
    const { rerender } = render(<SpaceIcon value='first' />);

    await screen.findByTitle('first');
    rerender(<SpaceIcon value='slow' />);
    expect(screen.queryByTitle('first')).toBeNull();
    rerender(<SpaceIcon value='unknown' fallbackValue='home' />);
    await screen.findByTitle('home');
    expect(getIcon).toHaveBeenLastCalledWith('home');
    await act(async () => resolve(icon('slow')));
    expect(screen.queryByTitle('slow')).toBeNull();
    expect(screen.getByTitle('home')).toBeTruthy();
  });
});
