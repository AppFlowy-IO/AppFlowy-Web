import { render, waitFor } from '@testing-library/react';

import Carousel from '../Carousel';
import { LOADING_PHOTO } from '../useDisplayPhotos';

const photo = (src: string) => ({ src, thumb: src });
const uploads = (...ids: number[]) => ids.map((id) => photo(`https://app.test/${id}`));

describe('Carousel', () => {
  const onPreview = jest.fn();
  const slide = (index: number) => document.querySelector(`.lg-object[data-index="${index}"]`);
  const thumbs = () => Array.from(document.querySelectorAll('.lg-thumb-item img'), (image) => image.getAttribute('src'));

  beforeAll(() => {
    // The viewer reports its license key.
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('puts a photo that finishes loading into the open viewer', async () => {
    const photos = uploads(1, 2, 3);
    const { rerender } = render(
      <Carousel
        photos={photos}
        images={[photo('blob:1'), photo(LOADING_PHOTO), photo('blob:3')]}
        onPreview={onPreview}
      />
    );

    await waitFor(() => expect(slide(1)).not.toBeNull());
    const opened = slide(1);

    // An image without an address neither loads nor fails, so the viewer's spinner stays.
    expect(opened?.hasAttribute('src')).toBe(false);
    expect(thumbs()).toEqual(['blob:1', LOADING_PHOTO, 'blob:3']);

    rerender(
      <Carousel photos={photos} images={[photo('blob:1'), photo('blob:2'), photo('blob:3')]} onPreview={onPreview} />
    );
    expect(slide(1)).toBe(opened);
    expect(opened?.getAttribute('src')).toBe('blob:2');
    expect(thumbs()).toEqual(['blob:1', 'blob:2', 'blob:3']);
  });

  it('opens another list in the middle, and fills it while the previous viewer is closing', async () => {
    const { rerender } = render(
      <Carousel
        photos={uploads(1, 2, 3, 4, 5)}
        images={[1, 2, 3, 4, 5].map((id) => photo(`blob:${id}`))}
        onPreview={onPreview}
      />
    );
    const photos = uploads(6, 7);

    rerender(<Carousel photos={photos} images={[photo(LOADING_PHOTO), photo('blob:7')]} onPreview={onPreview} />);
    expect(document.querySelectorAll('.lg-outer')).toHaveLength(2);
    rerender(<Carousel photos={photos} images={[photo('blob:6'), photo('blob:7')]} onPreview={onPreview} />);

    await waitFor(() => expect(document.querySelectorAll('.lg-outer')).toHaveLength(1));
    expect(thumbs()).toEqual(['blob:6', 'blob:7']);
    expect(slide(0)?.getAttribute('src')).toBe('blob:6');
    expect(document.querySelector('.lg-current .lg-object')).toBe(slide(0));
  });
});
