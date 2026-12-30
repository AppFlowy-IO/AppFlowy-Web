import './init-presentation-i18n';
import { act, render, screen, waitFor, within } from '@testing-library/react';

import { textWidth } from '../chart-text';
import { getArtifactAsset, getArtifactScene } from '../presentation-client';
import ServerSlideCanvas, { ServerSlideSceneProvider } from '../ServerSlideCanvas';

import type { DeckScene } from '../server-scene';
import type { SavedDeck } from '../types';
import type { CSSProperties } from 'react';

jest.mock('../presentation-client', () => ({ getArtifactScene: jest.fn(), getArtifactAsset: jest.fn() }));
jest.mock('../chart-text', () => {
  const actual = jest.requireActual('../chart-text');

  return { ...actual, textWidth: jest.fn(actual.textWidth) };
});
const scope = { workspaceId: 'workspace', pageId: 'page' };
const deck = { id: 'deck', version: 3 } as SavedDeck;
const scene: DeckScene = {
  schemaVersion: 1,
  width: 1280,
  height: 720,
  title: 'Native scene',
  style: { id: 'style', version: 2 },
  theme: {
    id: 'paper',
    name: 'Paper',
    description: '',
    color: '#112233',
    background: '#FFFFFF',
    textColor: '#000000',
    font: 'Arial',
    bodyFont: 'Arial',
    footer: '',
    palette: [],
    guidelines: '',
  },
  warnings: [],
  slides: [
    {
      id: 'one',
      layout: 'title',
      background: 'FFFFFF',
      notes: '',
      sourceIds: [],
      warnings: [],
      elements: [
        {
          id: 'title',
          kind: 'text',
          bounds: { x: 128, y: 72, width: 640, height: 144 },
          text: 'Server title',
          font: 'Arial',
          size: 48,
          bold: true,
          color: '112233',
        },
        {
          id: 'image',
          kind: 'image',
          asset_id: 'private-image',
          revision: 'rev-1',
          attribution: 'Evidence image',
          bounds: { x: 128, y: 288, width: 640, height: 300 },
        },
      ],
    },
  ],
};

function Preview({ version = 3, workspaceId = 'workspace' }) {
  return (
    <ServerSlideSceneProvider scope={{ ...scope, workspaceId }} deck={{ ...deck, version }}>
      <ServerSlideCanvas />
      <ServerSlideCanvas miniature />
    </ServerSlideSceneProvider>
  );
}

beforeEach(() => {
  jest.mocked(getArtifactScene).mockReset().mockResolvedValue(scene);
  jest
    .mocked(getArtifactAsset)
    .mockReset()
    .mockResolvedValue(new Blob(['image'], { type: 'image/png' }));
  URL.createObjectURL = jest.fn(() => 'blob:private');
  URL.revokeObjectURL = jest.fn();
});

test('renders saved geometry and shares one authorized image read across previews', async () => {
  const { unmount } = render(<Preview />);

  await screen.findAllByText('Server title');
  expect(getArtifactScene).toHaveBeenCalledTimes(1);
  expect(getArtifactAsset).toHaveBeenCalledTimes(1);
  expect(getArtifactAsset).toHaveBeenCalledWith(scope, 'deck', 3, 'private-image', 'rev-1', expect.any(AbortSignal));
  expect(screen.getAllByText('Server title')[0].style).toMatchObject({
    left: '10%',
    top: '10%',
    width: '50%',
    height: '20%',
    color: 'rgb(17, 34, 51)',
  });
  expect(screen.getAllByAltText('Evidence image')[0].getAttribute('src')).toBe('blob:private');
  const signal = jest.mocked(getArtifactScene).mock.calls[0][3];

  unmount();
  expect(signal?.aborted).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private');
});

test.each([[undefined, 'left'], ['center', 'center'], ['right', 'right']] as const)('draws a text with the alignment %s at the %s', async (align, side) => {
  const [title] = scene.slides[0].elements;

  jest.mocked(getArtifactScene).mockResolvedValue({ ...scene, slides: [{ ...scene.slides[0], elements: [{ ...title, align }] }] } as DeckScene);
  render(<Preview />);
  // The slide and its thumbnail, which the presenter and the history draw in the same way.
  expect((await screen.findAllByText('Server title')).map((text) => text.style.textAlign)).toEqual([side, side]);
});

test('a screen reader gets each slide as a named group with its title as a heading', async () => {
  const [title] = scene.slides[0].elements;
  const table = { id: 'table', kind: 'table', bounds: title.bounds, columns: ['Region'], rows: [['North']], accent: '112233', color: '112233', font: 'Arial' };
  const slides = [
    { ...scene.slides[0], elements: [{ ...title, text: 'R&D budget' }, table] },
    // Cloud leaves an empty title in place, and the exported file does not call that a title either.
    { ...scene.slides[0], id: 'two', elements: [{ ...title, text: ' ' }, { ...title, id: 'message', text: 'Thank you' }] },
  ] as DeckScene['slides'];
  const view = (index: number) => (
    <ServerSlideSceneProvider scope={scope} deck={deck}>
      <ServerSlideCanvas index={index} />
      {/* The button around a thumbnail names it. */}
      <ServerSlideCanvas index={index} miniature />
    </ServerSlideSceneProvider>
  );

  jest.mocked(getArtifactScene).mockResolvedValue({ ...scene, slides });
  const { rerender } = render(view(0));
  const slide = await screen.findByRole('group', { name: 'Slide 1 of 2: R&D budget' });
  const announced = slide.querySelector('[aria-live="polite"]')!;

  expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('R&D budget');
  expect(within(slide).getByRole('table', { name: 'R&D budget' })).toBeTruthy();
  rerender(view(1));
  expect(screen.getByRole('group', { name: 'Slide 2 of 2' })).toBe(slide);
  expect(screen.queryByRole('heading')).toBeNull();
  // The same element changes its text, which is what makes a screen reader read it.
  expect(slide.contains(announced)).toBe(true);
  expect(announced.textContent).toBe('Slide 2 of 2');
});

test('does not retain private content when a new workspace read is rejected', async () => {
  const { rerender } = render(<Preview />);

  await screen.findAllByText('Server title');
  jest.mocked(getArtifactScene).mockRejectedValue(new Error('Access revoked'));
  rerender(<Preview workspaceId='another-workspace' />);
  expect(screen.queryByText('Server title')).toBeNull();
  await screen.findAllByText('Access revoked');
  expect(screen.queryByAltText('Evidence image')).toBeNull();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:private');
});

test('aborts obsolete version requests and never publishes their late scene', async () => {
  let resolveOld!: (value: DeckScene) => void;

  jest.mocked(getArtifactScene).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOld = resolve;
      })
  );
  const { rerender } = render(<Preview />);
  const signal = jest.mocked(getArtifactScene).mock.calls[0][3];

  rerender(<Preview version={4} />);
  await screen.findAllByText('Server title');
  await act(async () => resolveOld({ ...scene, slides: [{ ...scene.slides[0], elements: [] }] }));
  expect(signal?.aborted).toBe(true);
  expect(screen.getAllByText('Server title')).toHaveLength(2);
  expect(getArtifactAsset).toHaveBeenCalledTimes(1);
});

test('rejects unsupported image formats without hiding the rest of the deck', async () => {
  jest.mocked(getArtifactAsset).mockResolvedValue(new Blob(['<svg/>'], { type: 'image/svg+xml' }));
  render(<Preview />);

  await waitFor(() => expect(screen.getAllByRole('img', { name: 'Image unavailable' })).toHaveLength(2));
  expect(screen.getAllByText('Server title')).toHaveLength(2);
  expect(screen.queryByAltText('Evidence image')).toBeNull();
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

// The head is two strokes long, which is 8 px in a frame of 12 px, or half of a very short arrow.
test.each([
  { geometry: 'right_connector', length: 48, thickness: 20, head: 13.33 },
  { geometry: 'right_connector', length: 30, thickness: 12, head: 8 },
  { geometry: 'right_connector', length: 400, thickness: 12, head: 8 },
  { geometry: 'down_connector', length: 48, thickness: 20, head: 13.33 },
  { geometry: 'down_connector', length: 30, thickness: 12, head: 8 },
] as const)('a $geometry of $length px has a line of a third of its frame and a head of $head px', async ({ geometry, length, thickness, head }) => {
  const along = geometry === 'right_connector' ? 0 : 1;
  const size = along === 0 ? { width: length, height: thickness } : { width: thickness, height: length };
  const bounds = { x: 128, y: 72, ...size };

  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{ ...scene.slides[0], elements: [{ id: 'arrow', kind: 'shape', geometry, bounds, fill: '112233', line: '112233' }] }],
  });
  const { container } = render(<ServerSlideSceneProvider scope={scope} deck={deck}><ServerSlideCanvas /></ServerSlideSceneProvider>);
  const shape = await waitFor(() => {
    const element = container.querySelector<HTMLElement>('.ps-scene [aria-hidden="true"]');

    if (!element) throw new Error('The shape is not drawn yet.');
    return element;
  });
  const points = [...shape.style.clipPath.matchAll(/(-?[\d.]+)%? (-?[\d.]+)%?/g)].map((point) => [Number(point[1]), Number(point[2])]);
  const across = (at: (position: number) => boolean) => {
    const sides = points.filter((point) => at(point[along])).map((point) => point[1 - along]);

    return [Math.min(...sides), Math.max(...sides)];
  };

  expect(across((position) => position === 0)).toEqual([33.33, 66.67]);
  expect(across((position) => position > 0)).toEqual([0, 100]);
  const ends = [...new Set(points.map((point) => point[along]))].sort((a, b) => a - b);

  expect(ends).toEqual([0, expect.any(Number), 100]);
  expect(((100 - ends[1]) / 100) * length).toBeCloseTo(head, 1);
});

test('horizontal charts keep the six category rows and zero values in source order', async () => {
  const items = ['Delivery', 'Installation', 'Initial inventory'].flatMap((cost, index) =>
    ['Purchase', 'Operating lease'].map((option, n) => ({
      label: cost + ' paid at signing · ' + option,
      value: (2 * index + n) * 100,
      sourceId: cost + option,
    }))
  );

  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        id: 'chart', kind: 'chart', horizontal: true, labels: true,
        bounds: { x: 64, y: 280, width: 1152, height: 290 },
        unit: 'USD', items, font: 'Arial', color: '243B53', accent: '35C9C8',
      }],
    }],
  });
  render(<Preview />);
  const charts = await screen.findAllByRole('img', { name: /Initial inventory/ });

  expect(charts).toHaveLength(2);
  for (const chart of charts) {
    const rows = chart.querySelectorAll('g');

    expect(rows).toHaveLength(6);
    rows.forEach((row, index) => {
      const [label, value] = row.querySelectorAll('foreignObject');
      const bar = row.querySelector('rect')!;

      expect(label.textContent).toBe(items[index].label);
      expect(value.textContent).toBe(items[index].value + ' USD');
      expect(Number(bar.getAttribute('width'))).toBeCloseTo(1152 * 0.44 * index / 5);
      expect(Number(label.getAttribute('y'))).toBeCloseTo(290 * index / 6);
      expect(Number(label.getAttribute('height'))).toBeCloseTo(290 / 6);
    });
  }
});

test.each([
  { horizontal: true, unit: '%', values: [12, 14.5], printed: ['12.0%', '14.5%'] },
  { horizontal: false, unit: '%', values: [12, 14.5], printed: ['12.0%', '14.5%'] },
  { horizontal: true, unit: 'USD', values: [1250000, 98000], printed: ['1,250,000 USD', '98,000 USD'] },
])('a chart saved without a format prints its numbers as $printed', async ({ horizontal, unit, values, printed }) => {
  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        id: 'chart', kind: 'chart', horizontal, labels: true, unit, bounds: { x: 64, y: 280, width: 1152, height: 290 },
        items: values.map((value, index) => ({ label: 'Q' + (index + 1), value, sourceId: 'source-' + index })),
        font: 'Arial', color: '243B53', accent: '35C9C8',
      }],
    }],
  });
  render(<Preview />);
  const charts = await screen.findAllByRole('img', { name: /Q1/ });

  expect(charts).toHaveLength(2);
  for (const chart of charts) {
    const texts = [...chart.querySelectorAll('foreignObject')].map((box) => box.textContent);

    printed.forEach((text) => expect(texts.some((value) => value?.endsWith(text))).toBe(true));
  }
});

test.each([
  { horizontal: true, width: 480, height: 300 },
  { horizontal: false, width: 500, height: 270 },
])('a large number of a chart without a format has room for one line (horizontal $horizontal)', async ({ horizontal, width, height }) => {
  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        id: 'chart', kind: 'chart', horizontal, unit: '$', bounds: { x: 64, y: 280, width, height },
        items: [125, 126, 127, 128, 129].map((value) => ({ label: 'R' + value, value: value * 100000, sourceId: 'source-' + value })),
        font: 'Courier New', color: '243B53', accent: '35C9C8',
      }],
    }],
  });
  render(<Preview />);
  const numbers = await screen.findAllByText('$12,500,000');

  expect(numbers).toHaveLength(2);
  for (const number of numbers) {
    const size = parseFloat(number.closest<HTMLElement>('[style*="font-size"]')!.style.fontSize);

    // jsdom has no layout. The number takes 6.6 em in this font, the widest of the usual ones.
    expect(6.6 * size).toBeLessThanOrEqual(Number(number.closest('foreignObject')!.getAttribute('width')));
    expect(number.style.whiteSpace).toBe('nowrap');
    // Below a column it may use the gap, when a browser draws it a little wider than measured.
    expect(number.closest('foreignObject')!.style.overflow).toBe(horizontal ? '' : 'visible');
    // PowerPoint draws the usual figures of a font, and a canvas measures only those.
    expect(number.closest('[style*="font-variant"]')).toBeNull();
  }
});

test.each([undefined, { kind: 'column' as const, name: 'Revenue', series: [] }])(
  'a chart is drawn again when a web font arrives (format %j)', async (format) => {
    jest.mocked(getArtifactScene).mockResolvedValue({
      ...scene,
      slides: [{
        ...scene.slides[0],
        elements: [{
          id: 'chart', kind: 'chart', format, unit: '$', bounds: { x: 64, y: 280, width: 500, height: 270 },
          items: [125, 126].map((value) => ({ label: 'R' + value, value, sourceId: 'source-' + value })),
          font: 'Late Font', color: '243B53', accent: '35C9C8',
        }],
      }],
    });
    const { textWidth: estimate } = jest.requireActual<typeof import('../chart-text')>('../chart-text');
    const previousFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    const face = { status: 'loading' };
    const fonts = Object.assign(new EventTarget(), { [Symbol.iterator]: () => [face].values() });
    const listen = jest.spyOn(fonts, 'addEventListener');
    const remove = jest.spyOn(fonts, 'removeEventListener');

    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    try {
      const { unmount } = render(<Preview />);
      const charts = await screen.findAllByRole('img', { name: /R125/ });
      const before = charts.map((chart) => chart.innerHTML);

      expect(charts).toHaveLength(2);
      expect(listen).toHaveBeenCalledTimes(1);

      // The numbers are much wider in this font.
      jest.mocked(textWidth).mockReturnValue(40);
      face.status = 'loaded';
      act(() => { fonts.dispatchEvent(new Event('loadingdone')); });
      charts.forEach((chart, index) => expect(chart.innerHTML).not.toBe(before[index]));
      unmount();
      expect(remove).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledWith('loadingdone', listen.mock.calls[0][1]);
    } finally {
      jest.mocked(textWidth).mockImplementation(estimate);
      if (previousFonts) Object.defineProperty(document, 'fonts', previousFonts);
      else Reflect.deleteProperty(document, 'fonts');
    }
  }
);

test.each([
  { unit: 'customers', em: 5.4 },
  // A longer word breaks, because the bars need the rest of the width.
  { unit: 'Kundenzufriedenheitsindex', em: 8 },
])('the word "$unit" has $em em beside a bar', async ({ unit, em }) => {
  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        id: 'chart', kind: 'chart', horizontal: true, unit, bounds: { x: 64, y: 280, width: 480, height: 300 },
        items: [125, 126, 127].map((value) => ({ label: 'R' + value, value: value * 100, sourceId: 'source-' + value })),
        font: 'Courier New', color: '243B53', accent: '35C9C8',
      }],
    }],
  });
  render(<Preview />);
  const numbers = await screen.findAllByText('12,500');

  expect(numbers).toHaveLength(2);
  for (const number of numbers) {
    expect(Number(number.closest('foreignObject')!.getAttribute('width'))).toBeCloseTo(em * 16);
  }
});

/** jsdom does not know this property, and keeps it only by the name that React uses. */
const linesOf = (name: HTMLElement) => Number((name.style as CSSProperties).WebkitLineClamp);

test('a long name leaves a line for the number of its column', async () => {
  const label = 'Security review took longer than the procurement window allowed';

  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        id: 'chart', kind: 'chart', unit: '$', bounds: { x: 64, y: 280, width: 480, height: 345 },
        items: [label, 'Other'].map((name, index) => ({ label: name, value: 125 + index, sourceId: name })),
        font: 'Courier New', color: '243B53', accent: '35C9C8',
      }],
    }],
  });
  render(<Preview />);
  const names = await screen.findAllByTitle(label);

  expect(names).toHaveLength(2);
  for (const name of names) {
    const lines = linesOf(name);

    expect(name.textContent).toBe(label);
    expect(lines).toBeGreaterThan(0);
    // The lines of the name, a gap of 4 px and the number.
    expect((lines + 1) * 19.2 + 4).toBeLessThanOrEqual(Number(name.closest('foreignObject')!.getAttribute('height')));
  }
});

test.each([
  { height: 240, rows: 5, lines: 2 },
  { height: 330, rows: 6, lines: 3 },
])('a long name has $lines lines and then an ellipsis when $rows rows share $height px', async ({ height, rows, lines }) => {
  const label = 'Security review took longer than the procurement window allowed';

  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        id: 'chart', kind: 'chart', horizontal: true, unit: '$', bounds: { x: 64, y: 280, width: 480, height },
        items: [label, 'B', 'C', 'D', 'E', 'F'].slice(0, rows).map((name, index) => ({ label: name, value: 125 + index, sourceId: name })),
        font: 'Verdana', color: '243B53', accent: '35C9C8',
      }],
    }],
  });
  render(<Preview />);

  for (const name of await screen.findAllByTitle(label)) {
    expect(name.textContent).toBe(label);
    expect(linesOf(name)).toBe(lines);
  }
});

test.each([
  { height: 250, rows: 5, lines: 3 },
  { height: 240, rows: 6, lines: 2 },
])('a number and its unit have $lines whole lines when $rows rows share $height px', async ({ height, rows, lines }) => {
  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        id: 'chart', kind: 'chart', horizontal: true, unit: 'active accounts', bounds: { x: 64, y: 280, width: 580, height },
        items: ['A', 'B', 'C', 'D', 'E', 'F'].slice(0, rows).map((label, index) => ({ label, value: 12500 + index, sourceId: label })),
        font: 'Arial', color: '243B53', accent: '35C9C8',
      }],
    }],
  });
  render(<Preview />);
  const numbers = await screen.findAllByText('12,500');

  expect(numbers).toHaveLength(2);
  for (const number of numbers) {
    const box = number.parentElement!;

    expect(box.textContent).toBe('12,500 active accounts');
    expect(linesOf(box)).toBe(lines);
    // The edges of a line are empty, so the last one may stand 3 px lower than the row.
    expect(lines * 16 * Number(box.style.lineHeight)).toBeLessThanOrEqual(height / rows + 3);
  }
});

test.each([undefined, true, false])('narrow charts wrap each complete label in its column (labels %s)', async (labels) => {
  const items = ['v1 Baseline', 'v2 Clear instructions', 'v3 Retrieval', 'v4 Hard examples', 'v5 Compact context'].map(
    (label, index) => ({ label, value: 62 + index, sourceId: `source-${index}` })
  );

  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [
      {
        ...scene.slides[0],
        elements: [
          {
            id: 'chart',
            kind: 'chart',
            labels,
            bounds: { x: 64, y: 280, width: 704, height: 330 },
            unit: 'answers',
            items,
            font: 'Arial',
            color: '243B53',
            accent: '1F7A8C',
          },
        ],
      },
    ],
  });
  render(<Preview />);
  const charts = await screen.findAllByRole('img', { name: /v2 Clear instructions/ });

  const numbersVisible = labels !== false;

  for (const chart of charts) {
    expect(chart.getAttribute('viewBox')).toBe('0 0 704 330');
    expect(chart.getAttribute('preserveAspectRatio')).not.toBe('none');
    const labels = chart.querySelectorAll('foreignObject');

    expect(labels).toHaveLength(items.length);
    labels.forEach((label, index) => {
      expect(label.textContent).toContain(items[index].label);
      expect(label.textContent?.includes(`${items[index].value} answers`)).toBe(numbersVisible);
      expect((label.firstElementChild as HTMLElement).style.overflowWrap).toBe('anywhere');
      if (index + 1 < labels.length) {
        expect(Number(label.getAttribute('x')) + Number(label.getAttribute('width'))).toBeLessThan(
          Number(labels[index + 1].getAttribute('x'))
        );
      }
    });
  }
});

test.each([
  ['4AAFF5', 'rgb(0, 0, 0)'],
  ['112233', 'rgb(255, 255, 255)'],
])('keeps table headers readable on %s in both preview sizes', async (accent, headerInk) => {
  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [
      {
        ...scene.slides[0],
        background: '112233',
        elements: [
          {
            kind: 'table',
            id: 'metrics',
            bounds: { x: 64, y: 280, width: 1152, height: 330 },
            columns: ['Measure', 'Target'],
            rows: [['Delivery', '95%']],
            font: 'Arial',
            color: 'FFFFFF',
            accent,
          },
        ],
      },
    ],
  });
  render(<Preview />);
  const headers = await screen.findAllByRole('columnheader', { name: 'Target' });

  expect(headers).toHaveLength(2);
  for (const header of headers) {
    expect(header.closest('thead')?.style.color).toBe(headerInk);
    expect(header.closest('table')?.style.color).toBe('rgb(0, 0, 0)');
    expect(header.closest('table')?.style.background).toBe('rgb(243, 244, 246)');
  }

  expect(screen.getAllByRole('cell', { name: '95%' })).toHaveLength(2);
});

test('every kind of slide text names its font in quotes with a generic fallback', async () => {
  const bounds = { x: 0, y: 0, width: 640, height: 300 };
  const colors = { color: '243B53', accent: '35C9C8' };
  const items = [{ sourceId: 'east', label: 'East', value: 2 }, { sourceId: 'west', label: 'West', value: 3 }];
  const heading = 'Source Serif 4';
  const body = 'Source Sans 3';

  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    theme: { ...scene.theme, font: heading, bodyFont: body },
    slides: [{
      ...scene.slides[0],
      elements: [
        { id: 'title', kind: 'text', bounds, text: 'Server title', font: heading, size: 48, bold: true, color: '112233' },
        { id: 'table', kind: 'table', bounds, columns: ['Region'], rows: [['East']], font: body, ...colors },
        { id: 'plain', kind: 'chart', bounds, unit: 'USD', items, font: body, ...colors },
        {
          id: 'formatted', kind: 'chart', bounds, unit: 'USD', items, font: body, ...colors,
          format: { kind: 'column', name: 'Sales', series: [] },
        },
      ],
    }],
  });
  const { container } = render(
    <ServerSlideSceneProvider scope={scope} deck={deck}><ServerSlideCanvas /></ServerSlideSceneProvider>
  );
  const title = await screen.findByText('Server title');
  const family = (element: Element | null) => (element as HTMLElement).style.fontFamily;

  expect(family(container.querySelector('.ps-slide'))).toBe('"Source Serif 4", serif');
  expect(family(title)).toBe('"Source Serif 4", serif');
  expect(family(screen.getByRole('table'))).toBe('"Source Sans 3", sans-serif');
  const charts = screen.getAllByRole('img');

  expect(charts).toHaveLength(2);
  for (const chart of charts) {
    expect(family(chart)).toBe('"Source Sans 3", sans-serif');
    expect(family(chart.parentElement)).toBe('"Source Sans 3", sans-serif');
  }
});

test('legacy tables share a font fit and a single font listener across preview sizes', async () => {
  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        kind: 'table', id: 'metrics', bounds: { x: 64, y: 280, width: 1152, height: 330 },
        columns: ['Measure', 'Target'], rows: [['Delivery', '95%']],
        font: 'Arial', color: 'FFFFFF', accent: '112233',
      }],
    }],
  });
  const previousFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const fonts = new EventTarget();
  const listen = jest.spyOn(fonts, 'addEventListener');
  const height = jest.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(440);

  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  try {
    const { unmount } = render(<Preview />);
    const values = await screen.findAllByText('95%');
    const tables = values.map((value) => value.closest('table')!);

    expect(tables).toHaveLength(2);
    expect(listen).toHaveBeenCalledTimes(1);
    expect(height.mock.calls.length).toBeLessThanOrEqual(5);
    for (const table of tables) {
      expect(table.style.fontSize).toBe('12px');
      expect(table.style.transform).toBe('scale(0.75)');
    }

    height.mockClear().mockImplementation(() => parseInt(tables[0].style.fontSize, 10) <= 17 ? 330 : 360);
    await act(async () => { fonts.dispatchEvent(new Event('loadingdone')); });
    expect(height.mock.calls.length).toBeLessThanOrEqual(5);
    for (const table of tables) {
      expect(table.style.fontSize).toBe('17px');
      expect(table.style.transform).toBe('');
    }

    unmount();
    height.mockClear();
    await act(async () => { fonts.dispatchEvent(new Event('loadingdone')); });
    expect(height).not.toHaveBeenCalled();
  } finally {
    height.mockRestore();
    if (previousFonts) Object.defineProperty(document, 'fonts', previousFonts);
    else Reflect.deleteProperty(document, 'fonts');
  }
});

test.each([290, 340])('fits a server grid measuring %i px at full size and in thumbnails', async (measured) => {
  const cell = { size: 19, bold: false, color: '111827', fill: 'F3F4F6', right: false };
  const focus = { ...cell, size: 22, bold: true, right: true, fill: '164E63', color: 'FFFFFF' };

  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        kind: 'table', id: 'table', bounds: { x: 64, y: 280, width: 1152, height: 290 },
        columns: ['Market', 'Readiness'], rows: [['Singapore', '82/100']],
        font: 'Arial', color: '111827', accent: '164E63',
        layout: { widths: [740, 412], heights: [90, 200], padding: [10, 5], cells: [[cell, focus], [cell, focus]] },
      }],
    }],
  });
  const height = jest.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(measured);

  try {
    render(<Preview />);
    const values = await screen.findAllByText('82/100');

    expect(values).toHaveLength(2);
    expect(height).toHaveBeenCalledTimes(1);
    for (const value of values) {
      expect(value.style).toMatchObject({ fontSize: '22px', textAlign: 'right', padding: '5px 10px', height: '200px' });
      expect(value.closest('table')?.style.transform).toBe(measured > 290 ? 'scale(' + 290 / measured + ')' : '');
      expect(value.closest('table')?.querySelector('col')?.style.width).toBe('740px');
      // A surface of the table would show between its own cells.
      expect(value.closest('table')?.style.background).toBe('');
      expect(value.style.backgroundColor).toBe('rgb(22, 78, 99)');
    }
  } finally {
    height.mockRestore();
  }
});

test.each(['line', 'doughnut', 'pie', 'bar', 'stacked_bar', 'column', 'column_line'] as const)(
  'previews the editable %s chart on both canvases', async (kind) => {
    const items = ['East', 'West'].map((label, i) => ({ label, sourceId: label, value: i + 2 }));
    const series = kind === 'doughnut' || kind === 'pie' ? [] : [{ name: 'Renewals', items: items.map((v) => ({ ...v, value: v.value * 2 })) }];

    jest.mocked(getArtifactScene).mockResolvedValue({
      ...scene,
      slides: [{
        ...scene.slides[0],
        elements: [{
          id: 'chart', kind: 'chart', format: { kind, name: 'Trials', series },
          palette: ['454D85', '863961', 'DCB73C', '176284', 'AA88CA', '424242'],
          bounds: { x: 64, y: 180, width: 534, height: 370 },
          unit: 'USD', items, font: 'Arial', color: '243B53', accent: '35C9C8',
        }, {
          kind: 'table', id: 'counts', bounds: { x: 626, y: 180, width: 590, height: 370 },
          columns: ['Region', 'Quotes'], rows: [['East', '12'], ['West', '15']],
          font: 'Arial', color: '243B53', accent: '35C9C8',
        }],
      }],
    });
    render(<Preview />);
    const charts = await screen.findAllByRole('img', { name: /Trials.*East 2.*West 3/ });

    expect(charts).toHaveLength(2);
    expect(screen.getAllByRole('columnheader', { name: 'Quotes' })).toHaveLength(2);
    for (const chart of charts) {
      expect(chart.getAttribute('viewBox')).toBe('0 0 534 370');
      expect(chart.textContent).toContain('West');
      expect(chart.querySelector('[stroke="#863961"],[fill="#863961"]')).not.toBeNull();
      expect(chart.innerHTML).not.toContain('#CE722A');
      if (kind === 'doughnut' || kind === 'pie') expect(chart.querySelectorAll('path')).toHaveLength(2);
      else expect(chart.textContent).toContain('Renewals');
      if (kind === 'line') expect(chart.querySelectorAll('polyline')).toHaveLength(2);
      if (kind === 'column_line') {
        expect(chart.querySelectorAll('polyline')).toHaveLength(1);
        expect(chart.querySelector('polyline')?.getAttribute('stroke')).toBe('#863961');
        expect(chart.querySelectorAll('rect')).toHaveLength(3);
      }
    }
  }
);

test('draws negative columns below zero and a constant line above the same baseline', async () => {
  const items = ['East', 'West'].map((label, i) => ({
    label, sourceId: label, value: i === 0 ? -63 : 32,
    calculation: [{ operation: 'subtract' as const, sourceId: 'cost-' + i }],
  }));
  const line = items.map(() => ({ label: 'Floor', sourceId: 'limit', value: 12 }));

  jest.mocked(getArtifactScene).mockResolvedValue({
    ...scene,
    slides: [{
      ...scene.slides[0],
      elements: [{
        id: 'cash', kind: 'chart', format: { kind: 'column_line', name: 'Cash', series: [{ name: 'Floor', items: line }] },
        palette: ['454D85', '863961', 'DCB73C', '176284', 'AA88CA', '424242'],
        bounds: { x: 50, y: 180, width: 580, height: 370 },
        unit: 'USD', items, font: 'Arial', color: '243B53', accent: '35C9C8',
      }],
    }],
  });
  render(<Preview />);
  const [chart] = await screen.findAllByRole('img', { name: /Cash.*East -63.*West 32/ });
  const zero = Number(chart.querySelector('line[stroke="#243B53"]:not([stroke-dasharray])')?.getAttribute('y1'));
  const [negative, positive] = chart.querySelectorAll('rect[y][fill="#454D85"]');
  const points = chart.querySelector('polyline')?.getAttribute('points')?.split(' ').map((s) => Number(s.split(',')[1]));

  expect(Number(negative.getAttribute('y'))).toBe(zero);
  expect(Number(negative.getAttribute('height'))).toBeGreaterThan(0);
  expect(Number(positive.getAttribute('y'))).toBeLessThan(zero);
  expect(points?.[0]).toBe(points?.[1]);
  expect(points?.[0]).toBeLessThan(zero);
});
