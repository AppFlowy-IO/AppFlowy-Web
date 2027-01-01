import { APIResponse, executeAPIRequest, getAxios } from './core';

/** The value that a rollup or formula shows in a row. Clients compute these and never store them. */
export type ComputedColorValue =
  /** It cannot be computed, for example because a formula divides by zero. */
  | { type: 'failed' }
  | { type: 'text'; text: string }
  | { type: 'number'; number: number | null; text: string }
  /** Unix seconds. */
  | { type: 'date'; start: number | null; end: number | null; text: string }
  | { type: 'checkbox'; checked: boolean }
  /** The items of a formula that returns a list. */
  | { type: 'list'; items: string[] }
  /** What a rollup lists: the related rows, each with its cell of the property that is collected. */
  | { type: 'related'; rows: ColorRequestRow[]; text: string };

/** A property as the document of its database has it. */
export interface ColorRequestField {
  id: string;
  ty: number;
  type_option: Record<string, unknown>;
}

export interface ColorRequestRow {
  id: string;
  cells: Record<string, unknown>;
  created_at?: unknown;
  last_modified?: unknown;
  created_by?: unknown;
  last_edited_by?: unknown;
}

/** What both requests say about a view. */
export interface ColorRequestView {
  /** `layout`, and the settings that this version does not know. */
  view: Record<string, unknown>;
  fields: ColorRequestField[];
  /** The property that a rollup collects, by the id of the rollup. */
  rollup_targets?: Record<string, ColorRequestField>;
  /** The type of the values that a formula returns, by the id of the formula. */
  formula_types?: Record<string, number>;
}

export interface RowColorsRequest extends ColorRequestView {
  /** Unix seconds. */
  now: number;
  /** An IANA name, for the day of the person who looks at the view. */
  timezone: string;
  rows: ColorRequestRow[];
  /** By the id of the row, then of the property. A value that is missing leaves colors undecided. */
  computed?: Record<string, Record<string, ComputedColorValue>>;
}

export interface ColoredRow {
  row_id: string;
  /** The name that select options store the color under; `null` is no color. */
  color: string | null;
  /** The cells with another color than their row. */
  cells?: Record<string, string | null>;
  /** A value is missing in the request, so the row keeps the colors that it was shown with. */
  undecided?: boolean;
}

export interface RowColorsAnswer {
  /** Rows that are not listed have no color. */
  row_colors: ColoredRow[];
  /** Unix seconds: until then the answer is right as long as nothing in the request changes. `null` is for good. */
  valid_until: number | null;
}

/** A text of the server. `{some.key}` stands for a translation, and `{value}` for what a value is set to. */
export type TextTemplate = string;

export interface ColorSettingsChoice {
  id: string;
  label: TextTemplate;
}

/** A part of a rule that one of several choices is made for. */
export interface ColorSettingsPart {
  id: string;
  title: TextTemplate;
  /** What is chosen at the moment. */
  text: TextTemplate;
  /** Empty for a part that a click sets right. */
  choices: ColorSettingsChoice[];
  choice: string | null;
}

/** What people enter, by the control that they enter it with. */
export interface ColorSettingsContents {
  text: string;
  number: string;
  /** The ids of select options, people and rows. Authors are user numbers. */
  options: string[];
  people: string[];
  authors: string[];
  rows: string[];
  /** Unix seconds. */
  day: { timestamp?: number; relative_date?: string };
  days: { start?: number; end?: number };
  period: { relative_direction?: string; relative_amount?: number; relative_unit?: string };
}

export type ColorSettingsControl = keyof ColorSettingsContents;

export type ColorSettingsValue = {
  [Control in ColorSettingsControl]: {
    title: TextTemplate;
    control: Control;
    content: ColorSettingsContents[Control];
    /** Shown as long as nothing is entered. */
    missing: TextTemplate;
  };
}[ColorSettingsControl];

export type ColorCondition =
  | { type: 'group'; node_id: string; operator: 'and' | 'or'; children: ColorCondition[] }
  | { type: 'predicate'; node_id: string; rule: ColorSettingsRule };

export interface ColorSettingsRule {
  conditions?: ColorCondition;
  id: string;
  /** The property that the rule is named after. Without it, `title` is the name. */
  field_id: string | null;
  title: TextTemplate | null;
  hint: TextTemplate | null;
  summary: TextTemplate;
  /** To be sent back with some edits. A rule without it can only be moved and deleted. */
  about: unknown;
  parts: ColorSettingsPart[];
  value: ColorSettingsValue | null;
  /** The name of a select option color; `null` is none. */
  color: string | null;
  matches_option: boolean;
  /** The label of the switch for `matches_option`. `null` if there is none. */
  match_option: TextTemplate | null;
  target: ColorSettingsPart | null;
}

/** What somebody did in the settings. */
export type ColorSettingsEdit =
  | { type: 'add'; field_id: string }
  | { type: 'duplicate'; id: string }
  | { type: 'add_condition'; id: string; field_id: string; parent_id?: string; as_group: boolean }
  | { type: 'set_operator'; id: string; node_id: string; operator: 'and' | 'or' }
  | { type: 'remove_condition'; id: string; node_id: string }
  | { type: 'set_target_field'; id: string; field_id: string }
  | { type: 'set_field'; id: string; node_id?: string; field_id: string }
  | { type: 'choose'; id: string; node_id?: string; about: unknown; part: string; choice?: string }
  | { type: 'set_value'; id: string; node_id?: string; about: unknown; control: ColorSettingsControl; content: unknown }
  | {
      type: 'toggle';
      id: string;
      node_id?: string;
      about: unknown;
      control: ColorSettingsControl;
      item: string;
      on: boolean;
    }
  | { type: 'set_color'; id: string; color: string | null }
  | { type: 'match_option'; id: string; on: boolean }
  | { type: 'move'; id: string; before: string | null }
  | { type: 'delete'; id: string };

export interface ColorSettingsRequest extends ColorRequestView {
  edit?: ColorSettingsEdit;
}

/** The settings as they are, or as an edit makes them. */
export interface ColorSettingsAnswer {
  rules: ColorSettingsRule[];
  /** The properties that can be chosen for a rule. */
  fields: string[];
  can_add: boolean;
  /** The id of the rule that the edit added. */
  added?: string;
  /** Why the edit did nothing, if people should know. */
  message?: TextTemplate;
  /** What to store in the map of the view. */
  writes: { path: string[]; value: unknown }[];
}

/** The most rows that one request can ask about. */
export const MAX_COLORED_ROWS = 200;

const JSON_BODY = { headers: { 'Content-Type': 'application/json' } };

/**
 * Ask which colors some rows of a view have. This needs no account, so it also works for the
 * visitors of a published page.
 *
 * `body` comes from `stringifyStored`; the caller already has it to measure its size.
 */
export async function getRowColors(body: string, signal?: AbortSignal): Promise<RowColorsAnswer> {
  return executeAPIRequest<RowColorsAnswer>(
    () =>
      getAxios()?.post<APIResponse<RowColorsAnswer>>('/api/workspace/v1/row-colors', body, {
        ...JSON_BODY,
        skipSessionAuth: true,
        ...(signal ? { signal } : {}),
      }),
    { suppressResponseDataLogging: true }
  );
}

/** The effective decision includes rollout exemptions that are absent from billing plans. */
export async function getColorGroupAccess(workspaceId: string, signal: AbortSignal): Promise<boolean> {
  const allowed = await executeAPIRequest<boolean>(
    () =>
      getAxios()?.get<APIResponse<boolean>>(`/api/workspace/${encodeURIComponent(workspaceId)}/pro-feature-access`, {
        signal,
        timeout: 8000,
      }),
    { suppressResponseDataLogging: true }
  );

  if (typeof allowed !== 'boolean') throw new Error('Missing workspace access decision');
  return allowed;
}

/** Let the server describe the color settings of a view. With an edit, it also says what to store for it. */
export async function getColorSettings(
  request: ColorSettingsRequest,
  signal?: AbortSignal,
  workspaceId?: string
): Promise<ColorSettingsAnswer> {
  return executeAPIRequest<ColorSettingsAnswer>(
    () =>
      getAxios()?.post<APIResponse<ColorSettingsAnswer>>(
        '/api/workspace/v1/row-colors/settings',
        stringifyStored(request),
        {
          ...JSON_BODY,
          ...(signal ? { signal } : {}),
          ...(workspaceId ? { params: { workspace_id: workspaceId } } : {}),
        }
      ),
    { suppressResponseDataLogging: true }
  );
}

/**
 * JSON of values as documents store them. A document can hold whole numbers as `BigInt`, which
 * JSON does not know; the server reads them from text as well.
 */
export function stringifyStored(value: unknown): string {
  return JSON.stringify(value, (_, item: unknown) => (typeof item === 'bigint' ? item.toString() : item));
}
