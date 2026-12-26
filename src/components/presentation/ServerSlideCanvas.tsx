import {
  createContext,
  CSSProperties,
  memo,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';

import { chartNumbers, textWidth, unitWord } from './chart-text';
import { CompositeChart, Name } from './CompositeChart';
import { slideFontFamily } from './font-family';
import { getArtifactAsset, getArtifactScene } from './presentation-client';
import { presentationMessage } from './presentation-errors';
import { sceneFontRevision, subscribeToSceneFonts } from './scene-fonts';
import { registerSceneTable } from './scene-tables';
import { isScenePicture, savedDeckScene } from './server-scene';

import type { PresentationScope } from './server-contract';
import type { DeckScene, SceneElement } from './server-scene';
import type { SavedDeck } from './types';

type ScenePicture = Extract<SceneElement, { kind: 'image' }>;
type SceneState = {
  key: string;
  scene?: DeckScene;
  images: ReturnType<typeof createSceneImages>;
  error?: string;
};
const SceneContext = createContext<SceneState | undefined>(undefined);
const assetKey = (id: string, revision: string) => `${id}:${revision}`;
const rgb = (color: string) => (/^#?[0-9a-f]{6}$/i.test(color) ? `#${color.replace(/^#/, '')}` : 'transparent');
const isPicture = (element: SceneElement): element is ScenePicture => element.kind === 'image';
/** The page of a template that a slide stands on: its background, logo and decoration in one picture, and no content. */
const isTemplatePage = (picture: ScenePicture) => picture.id === 'template-page';
const supported = (scene: DeckScene) => scene.schemaVersion === 1 && scene.width === 1280 && scene.height === 720;

/** Each asset revision notifies only its mounted image copies, leaving scene geometry stable. */
function createSceneImages() {
  const values = new Map<string, string | null>();
  const listeners = new Map<string, Set<() => void>>();
  const notify = (id: string) => listeners.get(id)?.forEach((listener) => listener());

  return {
    read: (id: string) => values.get(id),
    subscribe(id: string, listener: () => void) {
      const subscribers = listeners.get(id) ?? new Set<() => void>();

      subscribers.add(listener);
      listeners.set(id, subscribers);
      return () => {
        subscribers.delete(listener);
        if (!subscribers.size) listeners.delete(id);
      };
    },
    publish(id: string, url: string | null) {
      if (values.get(id) === url) return;
      values.set(id, url);
      notify(id);
    },
    clear() {
      const ids = [...values.keys()];

      values.forEach((url) => url && URL.revokeObjectURL(url));
      values.clear();
      ids.forEach(notify);
    },
  };
}

/** Fetch one authorized scene and one copy of each private image for all thumbnails and slides. */
export function ServerSlideSceneProvider({
  deck,
  scope,
  children,
}: {
  deck: SavedDeck;
  scope: Pick<PresentationScope, 'workspaceId'>;
  children: ReactNode;
}) {
  const key = `${scope.workspaceId}:${deck.id}:${deck.version}`;
  // A deck read with its scene (loadSavedDeck, runGeneration) only needs its images.
  const known = savedDeckScene(deck, scope.workspaceId);
  const images = useMemo(createSceneImages, [key]);
  const [state, setState] = useState<SceneState>(() => ({
    key,
    scene: known && supported(known) ? known : undefined,
    images,
  }));

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        if (!deck.version) throw new Error(presentationMessage('fileInvalid'));
        const version = deck.version;
        const scene = known ?? (await getArtifactScene(scope, deck.id, version, controller.signal));

        if (controller.signal.aborted) return;
        if (!supported(scene)) throw new Error(presentationMessage('madeByNewerVersion'));
        const pictures = scene.slides.flatMap((slide) => slide.elements.filter(isPicture));
        const assets = new Map<string, ScenePicture>();

        // The pages of a template come first, because one of them is behind every slide.
        for (const picture of [...pictures.filter(isTemplatePage), ...pictures])
          assets.set(assetKey(picture.asset_id, picture.revision), picture);
        // Scene context changes only when the scene changes; images publish to their own subscribers.
        setState((current) =>
          current.key === key && current.scene === scene && current.images === images && !current.error
            ? current
            : { key, scene, images }
        );
        const pending = [...assets.entries()];
        let next = 0;
        const worker = async () => {
          while (!controller.signal.aborted && next < pending.length) {
            const [id, element] = pending[next++];

            try {
              const blob = await getArtifactAsset(
                scope,
                deck.id,
                version,
                element.asset_id,
                element.revision,
                controller.signal
              );

              if (controller.signal.aborted) return;
              if (!isScenePicture(blob)) throw new Error('Unsupported presentation image.');
              images.publish(id, URL.createObjectURL(blob));
            } catch {
              if (controller.signal.aborted) return;
              // One unavailable image must not hide the rest of the deck.
              images.publish(id, null);
            }
          }
        };

        await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
      } catch (error) {
        if (!controller.signal.aborted) {
          setState({
            key,
            images,
            error: error instanceof Error ? error.message : presentationMessage('fileInvalid'),
          });
          controller.abort();
        }

        images.clear();
      }
    }

    void load();
    return () => {
      controller.abort();
      images.clear();
    };
    // pageId is not an authority for artifact reads; the server rechecks its saved source ACLs.
    // The known scene belongs to this key's artifact version, which never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, scope.workspaceId, deck.id, deck.version, images]);

  // A stable value lets memoized thumbnails skip renders that change nothing in the scene.
  const value = useMemo<SceneState>(
    () =>
      state.key === key && state.images === images
        ? state
        : { key, scene: known && supported(known) ? known : undefined, images },
    [state, key, known, images]
  );

  return <SceneContext.Provider value={value}>{children}</SceneContext.Provider>;
}

function SceneImage({
  element,
  box,
  images,
  unavailable,
}: {
  element: ScenePicture;
  box: CSSProperties;
  images: SceneState['images'];
  unavailable: string;
}) {
  const id = assetKey(element.asset_id, element.revision);
  const subscribe = useCallback((listener: () => void) => images.subscribe(id, listener), [images, id]);
  const read = useCallback(() => images.read(id), [images, id]);
  const src = useSyncExternalStore(subscribe, read, () => undefined);

  // Without it the slide has the plain color of the page, on which its words read as well.
  if (isTemplatePage(element)) return src ? <img alt='' draggable={false} src={src} style={box} /> : null;

  // Keep the frame in place while this image loads or when it cannot be shown.
  return src ? (
    <img alt={element.attribution} src={src} style={{ ...box, objectFit: 'contain' }} />
  ) : (
    <div
      role='img'
      aria-label={src === null ? unavailable : element.attribution}
      aria-busy={src === undefined}
      style={{
        ...box,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#0000000a',
        color: '#6b7e98',
        fontSize: '1.25cqw',
      }}
    >
      {src === null && unavailable}
    </div>
  );
}

// Match Cloud render/mod.rs and render/pptx.rs. These are document colors, independent of the app theme.
const TABLE_SURFACE = '#F3F4F6';

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;

    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

function tableInk(surface: string, preferred: string) {
  const bg = luminance(surface) + 0.05;
  const fg = luminance(preferred) + 0.05;

  if (Math.max(bg, fg) / Math.min(bg, fg) >= 4.5) return preferred;

  return bg / 0.05 >= 1.05 / bg ? '#000000' : '#FFFFFF';
}

function NativeTable({ element, box, label }: { element: Extract<SceneElement, { kind: 'table' }>; box: CSSProperties; label?: string }) {
  const { width, height } = element.bounds;
  const table = useRef<HTMLTableElement>(null);
  const header = rgb(element.accent);
  const ink = tableInk(TABLE_SURFACE, rgb(element.color));
  const grid = element.layout;
  const cellStyle = (row: number, column: number): CSSProperties | undefined => {
    const cell = grid?.cells[row]?.[column];

    if (!grid || !cell) return;
    const fill = rgb(cell.fill);

    return {
      height: grid.heights[row],
      padding: grid.padding[1] + 'px ' + grid.padding[0] + 'px',
      boxSizing: 'border-box',
      fontSize: cell.size,
      fontWeight: cell.bold ? 700 : 400,
      color: tableInk(fill, rgb(cell.color)),
      backgroundColor: fill,
      // Cells of a scaled slide share the pixels of their borders. A single coat of paint would let the slide
      // show through there as a fine line.
      backgroundImage: Array(3).fill(`linear-gradient(${fill}, ${fill})`).join(),
      textAlign: cell.right ? 'right' : 'left',
      verticalAlign: 'middle',
      whiteSpace: 'pre-wrap',
    };
  };

  useLayoutEffect(() => {
    const node = table.current;

    if (node) return registerSceneTable(element, node);
  }, [element]);

  return (
    <svg style={box} viewBox={`0 0 ${width} ${height}`}>
      <foreignObject width={width} height={height}>
        <table
          ref={table}
          aria-label={label}
          style={{
            width: '100%',
            height: '100%',
            transformOrigin: 'top left',
            tableLayout: 'fixed',
            borderCollapse: 'collapse',
            fontFamily: slideFontFamily(element.font),
            lineHeight: 1.2,
            overflowWrap: 'anywhere',
            textAlign: 'left',
            color: ink,
            background: grid ? undefined : TABLE_SURFACE,
          }}
        >
          {grid && <colgroup>{grid.widths.map((width, col) => <col key={col} style={{ width }} />)}</colgroup>}
          <thead style={{ background: header, color: tableInk(header, '#FFFFFF') }}>
            <tr>
              {element.columns.map((cell, i) => (
                <th key={i} scope='col' style={cellStyle(0, i) ?? { padding: '4.8px 9.6px', fontWeight: 700, textAlign: 'left' }}>
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {element.rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j} style={cellStyle(i + 1, j) ?? { padding: '4.8px 9.6px', border: `1px solid ${header}` }}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </foreignObject>
    </svg>
  );
}

const shapeClips: Partial<Record<Extract<SceneElement, { kind: 'shape' }>['geometry'], string>> = {
  down_arrow: 'polygon(25% 0,75% 0,75% 60%,100% 60%,50% 100%,0 60%,25% 60%)',
  up_arrow: 'polygon(25% 100%,75% 100%,75% 40%,100% 40%,50% 0,0 40%,25% 40%)',
  right_arrow: 'polygon(0 25%,65% 25%,65% 0,100% 50%,65% 100%,65% 75%,0 75%)',
  left_arrow: 'polygon(100% 25%,35% 25%,35% 0,0 50%,35% 100%,35% 75%,100% 75%)',
  triangle: 'polygon(0 100%,50% 0,100% 100%)',
  diamond: 'polygon(50% 0,100% 50%,50% 100%,0 50%)',
  chevron: 'polygon(0 0,75% 0,100% 50%,75% 100%,0 100%,25% 50%)',
  hexagon: 'polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)',
};

/**
 * A line with an arrowhead, as in the server's pictures and in PowerPoint: the head is three strokes
 * wide and two long, however long the line is.
 */
function connectorClip({ width, height }: SceneElement['bounds'], down: boolean) {
  const [length, thickness] = down ? [height, width] : [width, height];
  const stroke = Math.min(thickness / 3, length / 4);
  const neck = length - 2 * stroke;
  const corners = [[0, -0.5], [neck, -0.5], [neck, -1.5], [length, 0], [neck, 1.5], [neck, 0.5], [0, 0.5]];
  const points = corners.map(([along, strokes]) => {
    const point = [along / length, 0.5 + (strokes * stroke) / thickness].map((share) => `${+(share * 100).toFixed(2)}%`);

    return (down ? point.reverse() : point).join(' ');
  });

  return `polygon(${points.join(',')})`;
}

function shapeClip({ geometry, bounds }: Extract<SceneElement, { kind: 'shape' }>) {
  const isDown = geometry === 'down_connector';

  return isDown || geometry === 'right_connector' ? connectorClip(bounds, isDown) : shapeClips[geometry];
}

type ChartElement = Extract<SceneElement, { kind: 'chart' }>;
/** `widest` is the width in em of the longest number, which `print` keeps on one line. */
type BarsProps = { element: ChartElement; max: number; widest: number; print: (value: number) => ReactNode };

// Match the server's horizontal chart rows in scene pixels. Keep the number
// outside the bar so even a zero or a short bar has a readable value.
function HorizontalBars({ element, max, widest, print }: BarsProps) {
  const { width, height } = element.bounds;
  const row = height / Math.max(1, element.items.length);
  const start = width * 0.4;
  // A long number takes its room from the bars, and so does a word of the unit, up to 8 em.
  const word = Math.max(...unitWord(element.unit).split(' ').map((part) => textWidth(part, element.font)));
  const end = Math.min(width * 0.84, width - 12 - 16 * Math.max(widest, Math.min(word, 8)));
  // Lines have empty edges, so a name may be a few pixels higher than its row.
  const lines = row / 19.2 + 0.2;
  const labelStyle: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    height: '100%',
    fontSize: 16,
    lineHeight: 1.2,
    overflowWrap: 'anywhere',
    color: rgb(element.color),
  };

  return (
    <>
      <line x1={start} x2={start} y1={0} y2={height} stroke={rgb(element.color)} strokeWidth={1} />
      {element.items.map((item, index) => (
        <g key={index}>
          <foreignObject x={0} y={index * row} width={start} height={row}>
            <div style={{ ...labelStyle, justifyContent: 'flex-end' }}>
              <Name name={item.label} lines={lines} align='right' />
            </div>
          </foreignObject>
          <rect
            x={start}
            y={(index + 0.2) * row}
            width={(end - start) * (item.value / (max || 1))}
            height={row * 0.6}
            fill={rgb(element.accent)}
          />
          {element.labels !== false && (
            <foreignObject x={end + 12} y={index * row} width={width - end - 12} height={row}>
              <div style={labelStyle}>
                {/* The number and the whole lines of its unit that fit. Letters stand a little out of lines this tight. */}
                <div style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: Math.floor(row / 16.8 + 0.2),
                  overflow: 'hidden', lineHeight: 1.05, margin: 'auto 0', padding: '1px 0 2px' }}>{print(item.value)}</div>
              </div>
            </foreignObject>
          )}
        </g>
      ))}
    </>
  );
}

function ColumnBars({ element, max, widest, print }: BarsProps) {
  const min = Math.min(0, ...element.items.map((item) => item.value));
  const span = max - min || 1;
  // Use scene pixels so text scales uniformly with the slide, including narrower exhibit columns.
  const { width, height } = element.bounds;
  const plotHeight = height * 0.74;
  const baseline = (plotHeight * max) / span;
  const column = width / Math.max(1, element.items.length);
  // The server reserves the lines by an average width. A name that needs more leaves one for the number.
  const lines = (height - plotHeight - (element.labels === false ? 8 : 31.2)) / 19.2;

  return (
    <>
      <line x1={0} x2={width} y1={baseline} y2={baseline} stroke={rgb(element.color)} strokeWidth={1} />
      {element.items.map((item, index) => {
        const y = (plotHeight * (max - item.value)) / span;

        return (
          <g key={index}>
            <rect
              x={index * column + column * 0.15}
              y={Math.min(y, baseline)}
              width={column * 0.7}
              height={Math.max(1, Math.abs(y - baseline))}
              fill={rgb(element.accent)}
            />
            {/* Browsers that round letters to whole pixels can draw a number wider than measured. It may use the gap. */}
            <foreignObject x={index * column + 4} y={plotHeight + 8} width={column - 8} height={height - plotHeight - 8}
              style={{ overflow: 'visible' }}>
              <div
                style={{
                  fontSize: 16,
                  lineHeight: 1.2,
                  textAlign: 'center',
                  overflowWrap: 'anywhere',
                  color: rgb(element.color),
                }}
              >
                <Name name={item.label} lines={lines} />
                {element.labels !== false && (
                  <div style={{ marginTop: 4, fontSize: Math.min(16, (column - 8) / widest) }}>{print(item.value)}</div>
                )}
              </div>
            </foreignObject>
          </g>
        );
      })}
    </>
  );
}

function NativeChart({ element }: { element: ChartElement }) {
  // The texts have other widths when a web font arrives after the first drawing.
  useSyncExternalStore(subscribeToSceneFonts, sceneFontRevision);
  if (element.format) return <CompositeChart chart={element} format={element.format} />;
  const max = Math.max(0, ...element.items.map((item) => item.value));
  const { width, height } = element.bounds;
  const word = unitWord(element.unit);
  const number = chartNumbers(element.unit, element.items);
  const widest = Math.max(...element.items.map((item) => textWidth(number(item.value), element.font)));
  // Only the unit may wrap. A number on two lines reads as two numbers.
  const print = (value: number) => (
    <>
      <span style={{ whiteSpace: 'nowrap' }}>{number(value)}</span>
      {word && ' ' + word}
    </>
  );

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role='img'
      aria-label={`${element.unit}: ${element.items.map((item) => `${item.label} ${number(item.value)}`).join(', ')}`}
      style={{ width: '100%', height: '100%', fontFamily: slideFontFamily(element.font) }}
    >
      {element.horizontal
        ? <HorizontalBars element={element} max={max} widest={widest} print={print} />
        : <ColumnBars element={element} max={max} widest={widest} print={print} />}
    </svg>
  );
}

/** The text box that the exported file also marks as the title of its slide. */
const isTitle = (element: SceneElement): element is Extract<SceneElement, { kind: 'text' }> =>
  element.kind === 'text' && element.id === 'title' && !!element.text.trim();

/** Renders server geometry; local draft layout helpers are never used for saved previews. */
function ServerSlideCanvas({ index = 0, miniature = false }: { index?: number; miniature?: boolean }) {
  const { t } = useTranslation();
  const state = useContext(SceneContext);
  const scene = state?.scene;
  const slide = scene?.slides[index];

  if (state?.error)
    return (
      <div role='alert' className='ps-notice'>
        {state.error}
      </div>
    );
  if (!state || !scene || !slide)
    return (
      <div role='status' className='ps-slide'>
        {t('presentation.deck.loadingSlide')}
      </div>
    );

  const title = slide.elements.find(isTitle)?.text.trim();
  // React escapes the title already.
  const position = { number: index + 1, total: scene.slides.length, title, interpolation: { escapeValue: false } };
  const label = t(title ? 'presentation.deck.titledSlide' : 'presentation.deck.slide', position);

  return (
    <div
      className={`ps-slide ps-scene ${miniature ? 'ps-miniature' : ''}`}
      style={{ background: rgb(slide.background), fontFamily: slideFontFamily(scene.theme.font) }}
      {...(miniature ? {} : { role: 'group', 'aria-label': label })}
    >
      {/* Read aloud when another slide comes up, also in fullscreen, where only the slide is left. */}
      {!miniature && <span className='sr-only' aria-live='polite'>{label}</span>}
      {slide.elements.map((element) => {
        const box: CSSProperties = {
          position: 'absolute',
          left: `${(element.bounds.x / scene.width) * 100}%`,
          top: `${(element.bounds.y / scene.height) * 100}%`,
          width: `${(element.bounds.width / scene.width) * 100}%`,
          height: `${(element.bounds.height / scene.height) * 100}%`,
          margin: 0,
        };

        if (element.kind === 'text')
          return (
            <p
              key={element.id}
              {...(!miniature && isTitle(element) ? { role: 'heading', 'aria-level': 3 } : {})}
              style={{
                ...box,
                color: rgb(element.color),
                fontFamily: slideFontFamily(element.font),
                fontSize: `${(element.size / scene.width) * 100}cqw`,
                fontWeight: element.bold ? 700 : 400,
                lineHeight: 1.25,
                textAlign: element.align ?? 'left',
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
                letterSpacing: 0,
              }}
            >
              {element.text}
            </p>
          );
        if (element.kind === 'shape')
          return (
            <div
              key={element.id}
              aria-hidden='true'
              style={{
                ...box,
                background: rgb(element.fill),
                clipPath: shapeClip(element),
                border: `1px solid ${rgb(element.line)}`,
                borderRadius:
                  element.geometry === 'ellipse' ? '50%' : element.geometry === 'rounded_rectangle' ? '1cqw' : 0,
              }}
            />
          );
        if (element.kind === 'image')
          return (
            <SceneImage key={element.id} element={element} box={box} images={state.images}
              unavailable={t('presentation.deck.imageUnavailable')} />
          );

        if (element.kind === 'chart')
          return (
            <div key={element.id} style={{ ...box, fontFamily: slideFontFamily(element.font) }}>
              <NativeChart element={element} />
            </div>
          );
        return <NativeTable key={element.id} element={element} box={box} label={title} />;
      })}
    </div>
  );
}

// Thumbnails pass only primitive props, so a selected-slide change does not re-render them.
export default memo(ServerSlideCanvas);
