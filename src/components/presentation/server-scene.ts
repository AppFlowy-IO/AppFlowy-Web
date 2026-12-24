import type { Theme } from './server-contract';
import type { ChartFormat, ChartItem, SavedDeck } from './types';

/** Geometry, citations and warnings must all belong to this workspace and deck version. */
export function savedDeckScene(deck?: SavedDeck, workspaceId?: string): DeckScene | undefined {
  const scene = deck?.scene;

  return workspaceId && deck?.version && scene?.workspaceId === workspaceId
    && scene.id === deck.id && scene.version === deck.version ? scene.value : undefined;
}

/** The server stores pictures in these formats only. Any other answer is not shown. */
export const isScenePicture = (blob: Blob) => blob.type === 'image/png' || blob.type === 'image/jpeg';

/** The server scene is the geometry used by the native PowerPoint renderer (1280 × 720). */
export interface SceneBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ElementBase {
  id: string;
  bounds: SceneBounds;
}

/** In scene pixels. Row zero is the column header. */
export interface TableLayout {
  widths: number[];
  heights: number[];
  padding: [number, number];
  cells: { size: number; bold: boolean; right: boolean; color: string; fill: string }[][];
}

/** The value axis of a line chart, with a number at every step. */
export interface ChartAxis {
  from: number;
  to: number;
  step: number;
}

export type SceneElement = ElementBase &
  (
    | {
        kind: 'text';
        text: string;
        font: string;
        size: number;
        bold: boolean;
        color: string;
        /** On a page of a template, whose texts can be centered. Without it the lines start on the left. */
        align?: 'center' | 'right';
      }
    | { kind: 'shape'; geometry: 'rectangle' | 'rounded_rectangle' | 'ellipse' | 'down_arrow' | 'up_arrow' | 'right_arrow' | 'left_arrow' | 'chevron' | 'diamond' | 'triangle' | 'hexagon' | 'right_connector' | 'down_connector'; fill: string; line: string }
    | { kind: 'table'; layout?: TableLayout; columns: string[]; rows: string[][]; font: string; color: string; accent: string }
    | {
        kind: 'chart';
        labels?: boolean;
        horizontal?: boolean;
        format?: ChartFormat;
        palette?: string[];
        /** For a line chart whose values are far above zero. Without it the values start at zero. */
        value_axis?: ChartAxis;
        /** Scene pixels, from render version 8. The rest of the chart grows with its labels. Without it they have 16. */
        label_size?: number;
        unit: string;
        items: ChartItem[];
        font: string;
        color: string;
        accent: string;
      }
    | { kind: 'image'; asset_id: string; revision: string; attribution: string }
  );

export interface SceneSlide {
  id: string;
  layout: string;
  background: string;
  elements: SceneElement[];
  notes: string;
  sourceIds: string[];
  warnings: string[];
}

/** Evidence from the immutable generation snapshot. Navigation opens the current resource. */
export interface SavedCitation {
  documentTitle: string;
  section: string;
  excerpt: string;
  revision: string | null;
  pageId: string | null;
  blockId: string | null;
  rowId: string | null;
  url: string | null;
  retrievedAt: string | null;
}

export interface DeckScene {
  /** Source omissions for this saved version, including unreadable database views. */
  sourceWarnings?: string[];
  citations?: Record<string, SavedCitation>;
  schemaVersion: number;
  width: number;
  height: number;
  title: string;
  style: { id: string; version: number };
  theme: Theme;
  slides: SceneSlide[];
  warnings: string[];
}

const oneLine = (text: string) => text.split(/\s+/).filter(Boolean).join(' ');

/**
 * What the presenter reads, by paragraph: the talk track, then the text that the slide does not show.
 * The notes of a scene can start with a copy of the slide, which the exported file leaves out too.
 */
export function presenterNotes(talk = '', slide?: SceneSlide): string[] {
  const shown = slide?.elements.flatMap((element) => (element.kind === 'text' ? [element.text] : [])) ?? [];
  const known = new Set([talk, ...shown].flatMap((text) => [text, ...text.split('\n')]).map(oneLine));
  const rest = slide?.notes.split('\n').filter((line) => !line.trim() || !known.has(oneLine(line))) ?? [];

  return [talk, rest.join('\n')].flatMap((text) => text.split(/\n{2,}/)).filter((paragraph) => paragraph.trim());
}
