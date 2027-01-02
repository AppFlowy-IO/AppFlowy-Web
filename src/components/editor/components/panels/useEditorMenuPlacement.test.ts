import { editorMenuPlacement } from './useEditorMenuPlacement';

describe('editor menu placement', () => {
  it('limits a long mention list to the available height below the line', () => {
    const origin = { top: 214, left: 396 };
    const { maxHeight, position, transformOrigin } = editorMenuPlacement(origin, 402, 562);

    expect(transformOrigin.vertical).toBe(-30);
    expect(position.top + 30 + maxHeight).toBe(window.innerHeight - 16);
  });

  it('leaves room for the full height of a heading', () => {
    const { transformOrigin } = editorMenuPlacement({ top: 120, left: 60 }, 320, 400, 48);

    expect(transformOrigin.vertical).toBeLessThan(-48);
  });

  it('opens above a low caret with the list inside the viewport', () => {
    const origin = { top: window.innerHeight * 0.65, left: window.innerWidth - 24 };
    const { position, transformOrigin, maxHeight } = editorMenuPlacement(origin, 402, 562);

    expect(transformOrigin).toEqual({ vertical: 'bottom', horizontal: 'right' });
    expect(position.top).toBeLessThan(origin.top);
    expect(position.top - maxHeight).toBeGreaterThanOrEqual(16);
    expect(maxHeight).toBeGreaterThan(0);
  });

  it('keeps a compact picker below when it fits even with more space above', () => {
    const { maxHeight, transformOrigin } = editorMenuPlacement({ top: 410, left: 24 }, 402, 258);

    expect(maxHeight).toBe(258);
    expect(transformOrigin.vertical).toBe(-30);
  });
});
