import { fireEvent, render, screen } from '@testing-library/react';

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

  // Rows of four photos take turns: the large one is first, then third. A last row can be shorter.
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 12])('opens the photo that was clicked, for each of %d photos', (count) => {
    const sources = Array.from({ length: count }, (_, index) => `blob:https://app.test/${index}`);
    const onPreview = jest.fn();

    render(<ImageGallery images={sources.map((src) => ({ src, thumb: src }))} onPreview={onPreview} />);
    expect(screen.getAllByRole('img')).toHaveLength(count);

    const shown = screen.getAllByRole('img').map((image) => {
      fireEvent.click(image);
      return [image.getAttribute('src'), image.getAttribute('alt'), onPreview.mock.lastCall[0]];
    });

    expect(shown.sort((a, b) => a[2] - b[2])).toEqual(sources.map((src, index) => [src, `Image ${index + 1}`, index]));
  });
});
