import type { Theme } from './server-contract';
import type { ChartFormat, ChartItem, SavedDeck } from './types';

/** Geometry, citations and warnings must all belong to this workspace and deck version. */
export function savedDeckScene(deck?: SavedDeck, workspaceId?: string): DeckScene | undefined {
  const scene = deck?.scene;

  return workspaceId && deck?.version && scene?.workspaceId === workspaceId
    && scene.id === deck.id && scene.version === deck.version ? scene.value : undefined;
}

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

export type SceneElement = ElementBase &
  (
    | { kind: 'text'; text: string; font: string; size: number; bold: boolean; color: string }
    | { kind: 'shape'; geometry: 'rectangle' | 'rounded_rectangle' | 'ellipse' | 'down_arrow' | 'up_arrow' | 'right_arrow' | 'left_arrow' | 'chevron' | 'diamond' | 'triangle' | 'hexagon' | 'right_connector' | 'down_connector'; fill: string; line: string }
    | { kind: 'table'; layout?: TableLayout; columns: string[]; rows: string[][]; font: string; color: string; accent: string }
    | {
        kind: 'chart';
        labels?: boolean;
        horizontal?: boolean;
        format?: ChartFormat;
        palette?: string[];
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
