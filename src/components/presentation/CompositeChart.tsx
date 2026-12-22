import { slideFontFamily } from './font-family';

import type { SceneElement } from './server-scene';
import type { ChartFormat } from './types';

type Chart = Extract<SceneElement, { kind: 'chart' }>;

// Mirror the native workbook's row labels. The captured column name is only
// redundant when the legend already distinguishes multiple series.
function rowName(label: string, multiple: boolean) {
  const separator = label.lastIndexOf(' · ');

  return multiple && separator > 0 ? label.slice(0, separator) : label;
}

function color(value: string) {
  return /^#?[0-9a-f]{6}$/i.test(value) ? '#' + value.replace(/^#/, '') : 'transparent';
}

/** Editable V6 charts use the plot and data allocated by the server. */
export function CompositeChart({ chart, format }: { chart: Chart; format: ChartFormat }) {
  const { width, height } = chart.bounds;
  const { kind, name } = format;
  const series = [{ name, items: chart.items }, ...format.series];
  // Only historical scenes lack the six series colors selected for this deck.
  const palette = chart.palette ? chart.palette.map(color) : [color(chart.accent), '#CE722A', '#348385', '#8466C1', '#A8466D', '#6687B0'];
  const ink = color(chart.color);
  const legend = series.length > 1;
  const title = !chart.unit || name === chart.unit ? name : name + ' (' + chart.unit + ')';
  const labels = chart.items.map((item) => rowName(item.label, legend));
  const values = labels.map((_, index) => series.map((s) => s.items[index].value));
  const sums = values.map((row) => row.reduce((sum, value) => sum + value, 0));
  const combo = kind === 'column_line';
  const scale = kind === 'stacked_bar' ? sums : values.flat();
  const min = Math.min(0, ...scale);
  const max = Math.max(0, ...scale);
  const span = max - min || 1;
  const n = labels.length;
  // A unit can be a full source-column heading. Let it wrap inside the
  // allocated chart frame before reserving space for the plot and legend.
  const titleLines = Math.max(1, Math.ceil(Array.from(title).length * 11.5 / (width - 12)));
  const titleHeight = Math.min(3, titleLines) * 23 + 13;
  const widestName = Math.max(...series.map((s) => Array.from(s.name).length * 9 + 30));
  const legendColumns = legend && series.length > 2 && widestName * series.length > width ? 2 : series.length;
  const legendRows = Math.ceil(series.length / legendColumns);
  const legendWidth = width / legendColumns;
  const header = titleHeight + (legend ? 26 * legendRows + 2 : 0);
  const plot = height - header;
  const rowHeight = plot / n;
  const widthPerCategory = width / n;
  const total = sums.reduce((sum, v) => sum + v, 0) || 1;
  const radius = Math.min(plot * 0.34, width * 0.155);
  const center = width * 0.225;
  const bottom = header + plot * 0.7;
  const x = (i: number) => widthPerCategory * (i + 0.5);
  // The last series shares the exact zero baseline and value scale of the columns.
  const y = (v: number) => bottom - (Math.max(0, plot * 0.7 - 15) * (v - min)) / span;
  const baseline = y(0);
  const description = labels.map((label, i) => label + ' ' + values[i].join(', ')).join('. ');

  return (
    <svg viewBox={'0 0 ' + width + ' ' + height} role='img' aria-label={title + '. ' + description}
      style={{ width: '100%', height: '100%', fontFamily: slideFontFamily(chart.font), fontSize: 16 }} fill={ink}>
      <foreignObject x={6} y={0} width={width - 12} height={titleHeight}>
        <div style={{ textAlign: 'center', fontSize: titleLines > 2 ? 16 : 20, fontWeight: 600,
          lineHeight: 1.15, color: ink, overflowWrap: 'anywhere' }}>{title}</div>
      </foreignObject>
      {legend && series.map((s, i) => (
        <g key={i} transform={'translate(' + (i % legendColumns * legendWidth + 6) + ' ' +
          (titleHeight + Math.floor(i / legendColumns) * 26 + 6) + ')'}>
          {combo && i === series.length - 1
            ? <line x1={0} x2={14} y1={6} y2={6} stroke={palette[i]} strokeWidth={3} />
            : <rect width={12} height={12} fill={palette[i]} />}
          <text x={19} y={12}
            textLength={Array.from(s.name).length * 9 > legendWidth - 28 ? Math.max(1, legendWidth - 28) : undefined}
            lengthAdjust='spacingAndGlyphs'>{s.name}</text>
        </g>
      ))}
      {(min < 0 || combo) && <line x1={0} x2={width} y1={baseline} y2={baseline} stroke={ink} />}
      {kind === 'line' && series.map((s, j) => (
        <polyline key={j} points={s.items.map((v, i) => x(i) + ',' + y(v.value)).join(' ')}
          stroke={palette[j]} strokeWidth={4} fill='none' />
      ))}
      {labels.map((label, i) => {
        const row = header + rowHeight * i;
        const horizontal = kind === 'bar' || kind === 'stacked_bar';
        const stacked = kind === 'stacked_bar';
        const groupHeight = rowHeight * 0.68 / (stacked ? 1 : series.length);
        const groupWidth = widthPerCategory * 0.7 / (series.length - Number(combo));
        const value = values[i].join(' / ');

        if (kind === 'doughnut' || kind === 'pie') {
          // A stroke as wide as its diameter reaches the centre, even for one full slice.
          const ringWidth = radius * 0.55;
          const r = kind === 'pie' ? (radius + ringWidth / 2) / 2 : radius;
          const arc = Math.min(100, (100 * sums[i]) / total);
          const offset = (-100 * sums.slice(0, i).reduce((sum, v) => sum + v, 0)) / total;

          return (
            <g key={i}>
              <circle cx={center} cy={header + plot / 2} r={r} pathLength={100} stroke={palette[i]}
                transform={'rotate(-90 ' + center + ' ' + (header + plot / 2) + ')'} fill='none'
                strokeWidth={kind === 'pie' ? 2 * r : ringWidth} strokeDasharray={arc + ' ' + (100 - arc)} strokeDashoffset={offset} />
              <rect x={width * 0.46} y={row + rowHeight / 2 - 6} width={12} height={12} fill={palette[i]} />
              <foreignObject x={width * 0.46 + 20} y={row} width={width * 0.54 - 20} height={rowHeight}>
                <div style={{ display: 'flex', height: '100%', alignItems: 'center', color: ink }}>{label} · {value}{chart.unit === '%' ? '%' : ''}</div>
              </foreignObject>
            </g>
          );
        }

        return (
          <g key={i}>
            {values[i].map((v, j) => {
              const start = stacked ? values[i].slice(0, j).reduce((sum, q) => sum + q, 0) : 0;

              if (combo && j === series.length - 1) return null;
              if (horizontal) return (
                <rect key={j} x={width * (0.42 + (0.57 * start) / span)}
                  y={row + rowHeight * 0.16 + (stacked ? 0 : j * groupHeight)}
                  width={(width * 0.57 * v) / span} height={groupHeight} fill={palette[j]} />
              );
              if (kind === 'line') return <circle key={j} cx={x(i)} cy={y(v)} r={5} fill={palette[j]} />;

              return <rect key={j} x={x(i) - widthPerCategory * 0.35 + j * groupWidth} y={Math.min(y(v), baseline)}
                width={groupWidth} height={Math.abs(baseline - y(v))} fill={palette[j]} />;
            })}
            <foreignObject x={horizontal ? 0 : i * widthPerCategory + 3} y={horizontal ? row : bottom + 6}
              width={horizontal ? width * 0.4 : widthPerCategory - 6} height={horizontal ? rowHeight : plot * 0.3 - 6}>
              <div style={{ display: 'flex', flexDirection: 'column', color: ink, height: '100%', lineHeight: 1.15,
                textAlign: horizontal ? 'right' : 'center', justifyContent: horizontal ? 'center' : 'flex-start', overflowWrap: 'anywhere' }}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            </foreignObject>
          </g>
        );
      })}
      {combo && (
        <g>
          <polyline points={series[series.length - 1].items.map((v, i) => x(i) + ',' + y(v.value)).join(' ')}
            stroke={palette[series.length - 1]} strokeWidth={4} fill='none' />
          {series[series.length - 1].items.map((v, i) => (
            <circle key={i} cx={x(i)} cy={y(v.value)} r={4} fill={palette[series.length - 1]} />
          ))}
        </g>
      )}
    </svg>
  );
}
