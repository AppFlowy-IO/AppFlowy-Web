import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';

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

  it('notifies only the current preview handler once after the photo list changes', () => {
    const previous = jest.fn();
    const current = jest.fn();
    const initial = uploads(1, 2);
    const next = uploads(2, 3);
    const { rerender } = render(
      <Carousel photos={initial} images={initial} onPreview={previous} />,
      { wrapper: StrictMode }
    );

    const oldViewer = document.querySelector('.lg-react-element')!;

    rerender(<Carousel photos={next} images={next} onPreview={current} />);
    previous.mockClear();
    current.mockClear();
    const viewer = document.querySelector('.lg-react-element')!;

    // Toolbar actions can run during a transition, before lgAfterSlide.
    oldViewer.dispatchEvent(new CustomEvent('lgBeforeSlide', { detail: { index: 0 } }));
    viewer.dispatchEvent(new CustomEvent('lgBeforeSlide', { detail: { index: 1 } }));
    expect(previous).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledTimes(1);
    expect(current).toHaveBeenCalledWith(1);
    viewer.dispatchEvent(new CustomEvent('lgAfterSlide', { detail: { index: 1 } }));
    expect(current).toHaveBeenCalledTimes(1);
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

  describe('with five photos', () => {
    const photos = uploads(1, 2, 3, 4, 5);
    const current = () => document.querySelector('.lg-current .lg-object')?.getAttribute('data-index');
    const wait = (time: number) => act(() => { jest.advanceTimersByTime(time); });

    beforeEach(() => {
      jest.useFakeTimers();
      onPreview.mockClear();
      render(
        <>
          <input aria-label='Page title' />
          <Carousel photos={photos} images={photos} onPreview={onPreview} />
        </>
      );
      wait(1000);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('stays at the photo it opened with', () => {
      expect(current()).toBe('2');
      wait(60_000);
      expect(current()).toBe('2');
      expect(onPreview.mock.calls).toEqual([[2]]);
    });

    it('changes the photo with the arrows, the thumbnails and a swipe', () => {
      const ask = (action: () => void) => {
        action();
        wait(1000);
        expect(onPreview).toHaveBeenLastCalledWith(Number(current()));
        return current();
      };

      expect(ask(() => fireEvent.click(document.querySelector('.lg-next')!))).toBe('3');
      expect(ask(() => fireEvent.click(document.querySelector('.lg-prev')!))).toBe('2');
      expect(ask(() => {
        const thumb = document.querySelector('.lg-thumb-item img')!;

        fireEvent.mouseDown(thumb);
        fireEvent.mouseUp(thumb);
        fireEvent.click(thumb);
      })).toBe('0');
      expect(ask(() => {
        const photo = slide(0)!;

        fireEvent.touchStart(photo, { touches: [{ pageX: 300, pageY: 0 }] });
        fireEvent.touchMove(photo, { touches: [{ pageX: 100, pageY: 0 }] });
        fireEvent.touchEnd(photo);
      })).toBe('1');
    });

    it('leaves the arrow keys to the text unless somebody is using the carousel', () => {
      const press = (target: Element) => {
        const moved = fireEvent.keyDown(target, { key: 'ArrowRight', keyCode: 39 });

        wait(1000);
        return { photo: current(), caretMoves: moved };
      };

      expect(press(screen.getByLabelText('Page title'))).toEqual({ photo: '2', caretMoves: true });
      expect(press(document.querySelector('.lg-next')!)).toEqual({ photo: '3', caretMoves: false });
      fireEvent.keyDown(document.querySelector('.lg-next')!, { key: 'ArrowLeft', keyCode: 37 });
      wait(1000);
      expect(current()).toBe('2');
    });
  });
});
