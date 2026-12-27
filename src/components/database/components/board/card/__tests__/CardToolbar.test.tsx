import { render } from '@testing-library/react';

import { rowTint } from '@/components/database/components/conditional-color/row-tint';

import CardToolbar from '../CardToolbar';

import type { CSSProperties } from 'react';

jest.mock('@/application/database-yjs/dispatch', () => ({ useDuplicateRowDispatch: () => jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/database/components/database-row/DeleteRowConfirm', () => ({ DeleteRowConfirm: () => null }));

describe('the buttons on a card', () => {
  const style = (tintStyle?: CSSProperties) => {
    const { container } = render(<CardToolbar onEdit={jest.fn()} rowId='row-1' tintStyle={tintStyle} visible={false} />);

    return (container.firstElementChild as HTMLElement).style;
  };

  it('have the lines and the background of a colored card, and stay hidden until the pointer comes', () => {
    const colored = style(rowTint('Purple')?.props.style);

    expect(colored.getPropertyValue('--border-primary')).toBe('var(--border-primary-hover)');
    expect(colored.opacity).toBe('0');
    expect(style().getPropertyValue('--border-primary')).toBe('');
  });
});
