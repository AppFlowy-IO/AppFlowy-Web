import { render, screen } from '@testing-library/react';

import ImageGallery from '../ImageGallery';
import { LOADING_PHOTO } from '../useDisplayPhotos';

describe('ImageGallery', () => {
  it('asks for a size only where the image host can produce one', () => {
    const sources = ['blob:https://app.test/1', LOADING_PHOTO, 'https://images.test/a.png'];

    render(<ImageGallery images={sources.map((src) => ({ src, thumb: src }))} onPreview={jest.fn()} />);
    expect(screen.getAllByRole('img').map((image) => image.getAttribute('src'))).toEqual([
      sources[0],
      sources[1],
      'https://images.test/a.png?auto=format&fit=crop&q=80&w=600&h=400',
    ]);
  });
});
