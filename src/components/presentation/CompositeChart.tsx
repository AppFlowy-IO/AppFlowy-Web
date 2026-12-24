import { axisNumbers, chartCategories, chartHeading, chartNumbers, isThreshold, textLines, textWidth, thresholdName } from './chart-text';
import { slideFontFamily } from './font-family';

import type { SceneElement } from './server-scene';
import type { ChartFormat } from './types';

type Chart = Extract<SceneElement, { kind: 'chart' }>;

/** Usual size of the labels in scene pixels, for which the chart is laid out. The exported chart writes 12 pt. */
const TEXT = 16;
const LINE = TEXT * 1.15;
/** A number that would have to be smaller than this at its mark is listed with its category. */
const SMALLEST_NUMBER = 12;

function color(value: string) {
  return /^#?[0-9a-f]{6}$/i.test(value) ? '#' + value.replace(/^#/, '') : 'transparent';
}

/**
 * Chromium adds the ellipsis after centered and right-aligned lines have their place, so it needs
 * room beside the text. Centered names borrow half of that room from their neighbors.
 */
const ALIGNED = {
  left: {},
  center: { textAlign: 'center', padding: '0 8px', margin: '0 -4px' },
  right: { textAlign: 'right', paddingRight: '1em' },
} as const;

/** Whole lines of a name, then an ellipsis. The tooltip has the complete name. */
export function Name({ name, lines, align = 'left' }: { name: string; lines: number; align?: keyof typeof ALIGNED }) {
  return (
    <div title={name} style={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: Math.max(1, Math.floor(lines + 0.01)),
      overflow: 'hidden', overflowWrap: 'anywhere', minWidth: 0, ...ALIGNED[align] }}>{name}</div>
  );
}

/** One number in a list, with the color of its series when there are several. */
function ListedNumber({ text, fill }: { text: string; fill?: string }) {
  return (
    <span style={{ whiteSpace: 'nowrap', fontWeight: fill ? 400 : 600 }}>
      {fill && <span style={{ display: 'inline-block', width: '0.5em', height: '0.5em', marginRight: '0.25em', background: fill }} />}
      {text}
    </span>
  );
}

/**
 * The part of a ring between two shares of a turn, from the top clockwise. A pie has no inner
 * radius. This is a filled shape because Chromium draws wide dashed strokes with stray wedges.
 */
function ringPart(center: { x: number; y: number }, outer: number, inner: number, from: number, share: number) {
  const point = (radius: number, turn: number) =>
    (center.x + radius * Math.sin(2 * Math.PI * turn)) + ' ' + (center.y - radius * Math.cos(2 * Math.PI * turn));
  // An arc that ends exactly where it starts is not drawn.
  const to = from + Math.min(share, 0.9999);
  const large = Number(share > 0.5);

  return ['M', point(outer, from), 'A', outer, outer, 0, large, 1, point(outer, to), 'L', point(inner, to),
    'A', inner, inner, 0, large, 0, point(inner, from), 'Z'].join(' ');
}

/** Editable V6 charts use the plot and data allocated by the server. */
export function CompositeChart({ chart, format }: { chart: Chart; format: ChartFormat }) {
  // The view box enlarges a chart with larger labels. Only its thin lines keep their width.
  const zoom = (chart.label_size ?? TEXT) / TEXT;
  const width = chart.bounds.width / zoom;
  const height = chart.bounds.height / zoom;
  const hairline = 1 / zoom;
  // In a chart from before the label size, the names keep a fixed share of the frame.
  const fitted = chart.label_size !== undefined;
  const valueAxis = chart.value_axis;
  const { kind, name } = format;
  const series = [{ name, items: chart.items }, ...format.series];
  // Only historical scenes lack the six series colors selected for this deck.
  const palette = chart.palette ? chart.palette.map(color) : [color(chart.accent), '#CE722A', '#348385', '#8466C1', '#A8466D', '#6687B0'];
  const ink = color(chart.color);
  const legend = series.length > 1;
  const labels = chartCategories(format, chart.unit, chart.items);
  const values = labels.map((_, index) => series.map((s) => s.items[index].value));
  const sums = values.map((row) => row.reduce((sum, value) => sum + value, 0));
  const combo = kind === 'column_line';
  const horizontal = kind === 'bar' || kind === 'stacked_bar';
  const stacked = kind === 'stacked_bar';
  const vertical = kind === 'column' || kind === 'line' || combo;
  const last = series.length - 1;
  const threshold = isThreshold(format);
  const print = chartNumbers(chart.unit, series.flatMap((s) => s.items));
  // The legend prints the number of a threshold once, not every category.
  const names = series.map((s, i) => threshold && i === last ? thresholdName(s.name, print(s.items[0].value)) : s.name);
  const numbers = values.map((row) => row.slice(0, threshold ? last : undefined).map(print));
  const scale = stacked ? sums : values.flat();
  const min = valueAxis?.from ?? Math.min(0, ...scale);
  const max = valueAxis?.to ?? Math.max(0, ...scale);
  const span = max - min || 1;
  const n = labels.length;
  const title = chartHeading(format, chart.unit);
  // A unit can be a full source-column heading. Let it wrap inside the
  // allocated chart frame before reserving space for the plot and legend.
  const titleLines = Math.min(3, textLines(title, (width - 12) / 18.7, chart.font));
  const titleHeight = titleLines && titleLines * 23 + (legend ? 1 : 13);
  const widestName = Math.max(...names.map((s) => textWidth(s, chart.font) * TEXT + 28));
  // Names that do not fit side by side take more rows, down to one name in each.
  const legendRows = Math.ceil(series.length / Math.max(1, Math.floor(width / widestName)));
  const legendColumns = Math.ceil(series.length / legendRows);
  const legendWidth = width / legendColumns;
  const header = titleHeight + (legend ? 21 * legendRows + 7 : 0);
  const plot = height - header;
  const rowHeight = plot / n;
  const barHeight = rowHeight * 0.68 / (stacked ? 1 : series.length);
  // The numbers of the axis start where the title does, and the plot follows them.
  const steps = valueAxis ? axisNumbers(valueAxis) : [];
  const left = valueAxis ? 6 + Math.max(...steps.map((step) => textWidth(print(step), chart.font))) * TEXT + 8 : 0;
  const widthPerCategory = (width - left) / n;
  const columnWidth = widthPerCategory * 0.7 / (series.length - Number(combo));

  // The exported chart writes a number at its bar, column or point, except where a second line
  // could cross it. There, and where it does not fit its bar or column, it is listed with its
  // category, unless the chart has an axis to read it from.
  const widest = Math.max(...numbers.flat().map((number) => textWidth(number, chart.font)));
  const room = legend ? columnWidth : widthPerCategory;
  const labelled = kind === 'bar' || kind === 'column' || (kind === 'line' && !legend);
  const markSize = Math.min(TEXT, kind === 'bar' ? barHeight * 1.1 : (room - 4) / widest);
  const measured = series.length - Number(threshold);
  const fill = (j: number) => measured > 1 ? palette[j] : undefined;
  // A color key and a gap take 1.25 em beside each listed number. A single one is bold.
  const listed = measured > 1 ? widest + 1.25 : Math.max(...numbers.flat().map((number) => textWidth(number, chart.font, 600)));
  // The numbers listed for a bar follow its name on one line, or on two when that is larger.
  const listSize = (rows: number) => horizontal
    ? Math.min(rowHeight / (rows + 1) / 1.15, (width * 0.42 - 18) / (Math.ceil(measured / rows) * listed))
    : (widthPerCategory - 4) / listed;
  // A small number stays at its bar or column when the list would show it even smaller. A line chart
  // lists it, because the line often runs through numbers that wide.
  const atMark = labelled && (markSize >= SMALLEST_NUMBER ||
    (kind !== 'line' && markSize >= Math.max(listSize(1), listSize(2))));
  const count = atMark || valueAxis ? 0 : measured;
  const listRows = count && (listSize(2) > listSize(1) ? 2 : 1);
  const rowLine = Math.min(LINE, rowHeight / (listRows + 1));
  const listWidth = count && Math.ceil(measured / listRows) * listed * Math.min(TEXT, listSize(listRows));
  const widestLabel = Math.max(...labels.map((label) => textWidth(label, chart.font))) * TEXT;
  // A name ends 18 px before the bars, which is room for its ellipsis.
  const nameSpace = fitted ? Math.min(width * 0.42, Math.max(widestLabel, listWidth) + 18) : width * 0.42;
  const barSpace = width * 0.99 - nameSpace - (atMark ? widest * markSize + 10 : 0);

  const total = sums.reduce((sum, v) => sum + v, 0) || 1;
  const radius = Math.min(plot * 0.34, width * 0.155) * 1.275;
  // Two lines of a name and every listed number fit under the plot. Their text shrinks only in a
  // frame too low for one line of the name and the numbers.
  const share = Math.max(plot * 0.3, Math.min(plot * 0.6, (count + 2) * LINE + 6));
  const nameLines = Math.max(...labels.map((label) => textLines(label, (widthPerCategory - 8) / TEXT, chart.font)));
  const axis = fitted ? Math.min(share, (count + nameLines) * LINE + 6) : share;
  const axisLine = Math.min(LINE, (axis - 6) / (count + 1));
  const bottom = header + plot - axis;
  const below = atMark && min < 0 ? LINE : 0;
  const x = (i: number) => left + widthPerCategory * (i + 0.5);
  // The last series shares the exact zero baseline and value scale of the columns.
  const y = (v: number) => bottom - below - (Math.max(0, plot - axis - below - 26) * (v - min)) / span;
  const baseline = y(0);
  const subject = legend ? series.map((s) => s.name).join(', ') + (title && ' (' + title + ')') : title;
  const description = labels.map((label, i) => label + ' ' + values[i].map(print).join(', ')).join('. ');
  const lines = series.map((s, j) => {
    if (kind !== 'line' && !(combo && j === last)) return null;
    const points = s.items.map((item, i) => x(i) + ',' + y(item.value)).join(' ');

    if (threshold && j === last)
      return <polyline key={j} points={points} stroke={ink} strokeOpacity={0.55} strokeWidth={2} strokeDasharray='8 6' fill='none' />;
    return (
      <g key={j}>
        <polyline points={points} stroke={palette[j]} strokeWidth={4} fill='none' />
        {s.items.map((item, i) => <circle key={i} cx={x(i)} cy={y(item.value)} r={combo ? 4 : 5} fill={palette[j]} />)}
      </g>
    );
  });

  return (
    <svg viewBox={'0 0 ' + width + ' ' + height} role='img' aria-label={subject + '. ' + description}
      style={{ width: '100%', height: '100%', fontFamily: slideFontFamily(chart.font), fontSize: TEXT }} fill={ink}>
      {title && (
        <foreignObject x={6} y={0} width={width - 12} height={titleHeight}>
          <div style={{ fontSize: legend || titleLines > 2 ? TEXT : 18.7, lineHeight: 1.15, color: ink, overflowWrap: 'anywhere' }}>{title}</div>
        </foreignObject>
      )}
      {legend && series.map((s, i) => (
        <g key={i} transform={'translate(' + (i % legendColumns * legendWidth + 6) + ' ' +
          (titleHeight + Math.floor(i / legendColumns) * 21 + 6) + ')'}>
          {threshold && i === last
            ? <line x1={0} x2={14} y1={6} y2={6} stroke={ink} strokeOpacity={0.55} strokeWidth={2} strokeDasharray='6 2' />
            : combo && i === last
            ? <line x1={0} x2={14} y1={6} y2={6} stroke={palette[i]} strokeWidth={3} />
            : <rect width={12} height={12} fill={palette[i]} />}
          <foreignObject x={19} y={-3} width={Math.max(1, legendWidth - 28)} height={LINE}>
            <div style={{ display: 'flex', lineHeight: 1.15, color: ink }}>
              <Name name={s.name} lines={1} />
              {/* The number of a threshold stands nowhere else, so a long name is cut before it. */}
              <span style={{ flex: 'none' }}>{names[i].slice(s.name.length)}</span>
            </div>
          </foreignObject>
        </g>
      ))}
      {(min < 0 || combo) && <line x1={0} x2={width} y1={baseline} y2={baseline} stroke={ink} strokeWidth={hairline} />}
      {steps.map((step, i) => (
        <g key={i}>
          {/* A grid would run through the numbers at the points. The line where the axis starts stays. */}
          {(i === 0 || !atMark) && (
            <line x1={left} x2={width} y1={y(step)} y2={y(step)} stroke={ink} strokeOpacity={i === 0 ? 0.35 : 0.15} strokeWidth={hairline} />
          )}
          <text x={left - 8} y={y(step)} dy='0.35em' textAnchor='end'>{print(step)}</text>
        </g>
      ))}
      {kind === 'line' && lines}
      {labels.map((label, i) => {
        const row = header + rowHeight * i;

        if (kind === 'doughnut' || kind === 'pie') {
          const from = sums.slice(0, i).reduce((sum, v) => sum + v, 0) / total;
          const center = { x: width * 0.225, y: header + plot / 2 };

          return (
            <g key={i}>
              <path d={ringPart(center, radius, kind === 'pie' ? 0 : radius * 0.58, from, sums[i] / total)} fill={palette[i]} />
              <rect x={width * 0.46} y={row + rowHeight / 2 - 6} width={12} height={12} fill={palette[i]} />
              <foreignObject x={width * 0.46 + 20} y={row} width={width * 0.54 - 20} height={rowHeight}>
                <div style={{ display: 'flex', height: '100%', alignItems: 'center', gap: 8, lineHeight: 1.15, color: ink }}>
                  <Name name={label} lines={rowHeight / LINE} />
                  <span style={{ flex: 'none', fontWeight: 600 }}>{numbers[i][0]}</span>
                </div>
              </foreignObject>
            </g>
          );
        }

        return (
          <g key={i}>
            {values[i].map((v, j) => {
              const start = stacked ? values[i].slice(0, j).reduce((sum, q) => sum + q, 0) : 0;
              const number = atMark && numbers[i][j];

              if (kind === 'line') {
                // On its own axis a line is steep, and would run through the number above a point between
                // two higher ones. The axis starts far enough below that point for its number.
                const low = valueAxis && values[i - 1]?.[j] > v && values[i + 1]?.[j] > v;

                return number && (
                  <text key={j} x={x(i)} y={low ? y(v) + 11 + 0.72 * markSize : y(v) - 11} textAnchor='middle'
                    fontSize={markSize}>{number}</text>
                );
              }

              if (combo && j === last) return null;
              if (horizontal) {
                const top = row + rowHeight * 0.16 + (stacked ? 0 : j * barHeight);

                return (
                  <g key={j}>
                    <rect x={nameSpace + (barSpace * start) / span} y={top}
                      width={(barSpace * v) / span} height={barHeight} fill={palette[j]} />
                    {number && <text x={nameSpace + (barSpace * v) / span + 6} y={top + barHeight / 2} dy='0.35em'
                      fontSize={markSize}>{number}</text>}
                  </g>
                );
              }

              const left = x(i) - widthPerCategory * 0.35 + j * columnWidth;

              return (
                <g key={j}>
                  <rect x={left} y={Math.min(y(v), baseline)} width={columnWidth} height={Math.abs(baseline - y(v))} fill={palette[j]} />
                  {number && <text x={left + columnWidth / 2} y={v < 0 ? y(v) + markSize : y(v) - 5} textAnchor='middle'
                    fontSize={markSize}>{number}</text>}
                </g>
              );
            })}
            {horizontal && (
              <foreignObject x={0} y={row} width={nameSpace - 2} height={rowHeight}>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', height: '100%', color: ink,
                  fontSize: rowLine / 1.15, lineHeight: rowLine + 'px' }}>
                  <Name name={label} lines={rowHeight / rowLine - listRows} align='right' />
                  {listRows > 0 && (
                    <div style={{ display: 'flex', flex: 'none', flexWrap: 'wrap', justifyContent: 'flex-end', columnGap: '0.5em', paddingRight: 16,
                      fontSize: Math.min(TEXT, listSize(listRows)) }}>
                      {numbers[i].map((text, j) => <ListedNumber key={j} text={text} fill={fill(j)} />)}
                    </div>
                  )}
                </div>
              </foreignObject>
            )}
          </g>
        );
      })}
      {combo && lines}
      {vertical && (
        <foreignObject x={left} y={bottom + 6} width={width - left} height={axis - 6}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(' + n + ', minmax(0, 1fr))', textAlign: 'center', color: ink,
            fontSize: axisLine / 1.15, lineHeight: axisLine + 'px' }}>
            {labels.map((label, i) => <Name key={i} name={label} lines={(axis - 6) / axisLine - count} align='center' />)}
            {numbers[0].slice(0, count).map((_, j) => (
              <div key={j} style={{ display: 'contents', fontSize: Math.min(axisLine / 1.15, listSize(1)) }}>
                {numbers.map((row, i) => <ListedNumber key={i} text={row[j]} fill={fill(j)} />)}
              </div>
            ))}
          </div>
        </foreignObject>
      )}
    </svg>
  );
}
