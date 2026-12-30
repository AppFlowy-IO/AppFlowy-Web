import React from 'react';
import * as Y from 'yjs';

import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import type { FormulaIssue } from '@/application/database-yjs/fields/formula/errors';
import type { FormulaTextRun, FormulaType, FormulaValue } from '@/application/database-yjs/fields/formula/values';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { RollupVisualizationOption } from '@/application/database-yjs/fields/rollup/rollup.type';
import type { RichTextDelta } from '@/application/database-yjs/fields/text/rich-text';
import { DateFormat, FieldId, RowId, TimeFormat } from '@/application/types';

export interface Cell {
  createdAt: number;
  lastModified: number;
  fieldType: FieldType;
  data: unknown;
}

export interface TextCell extends Cell {
  fieldType: FieldType.RichText;
  data: string;
  /** Formatting for `data`, present only while it still describes `data`. */
  richText?: RichTextDelta;
  /**
   * The formatting was saved by a newer version of AppFlowy that this one
   * may not change: the cell is shown, never edited.
   */
  richTextReadOnly?: boolean;
}

export interface AICell extends Cell {
  fieldType: FieldType.Summary | FieldType.Translate;
  data: string;
}

export interface NumberCell extends Cell {
  fieldType: FieldType.Number;
  data: string;
}

export interface CheckboxCell extends Cell {
  fieldType: FieldType.Checkbox;
  data: string; // 'Yes' | 'No' | '1' | '0' | 'true' | 'false'
}

export interface UrlCell extends Cell {
  fieldType: FieldType.URL;
  data: string;
}

export type SelectionId = string;

export interface SelectOptionCell extends Cell {
  fieldType: FieldType.SingleSelect | FieldType.MultiSelect;
  data: SelectionId;
}

export interface DataTimeTypeOption {
  timeFormat: TimeFormat;
  dateFormat: DateFormat;
}

export interface DateTimeCell extends Cell {
  fieldType: FieldType.DateTime;
  data: string;
  endTimestamp?: string;
  includeTime?: boolean;
  isRange?: boolean;
  reminderId?: string;
}

export enum FileMediaType {
  Image = 1,
  Video = 5,
  Link = 2,
  Other = 0,
  Audio = 6,
  // Eg. pdf, doc, etc.
  Document = 3,
  // Eg. zip, rar, etc.
  Archive = 4,
  // Eg. txt, csv, etc.
  Text = 7,
}

export enum FileMediaUploadType {
  CloudMedia = 2,
  NetworkMedia = 1,
}

export interface FileMediaCellDataItem {
  file_type: FileMediaType;
  id: string;
  name: string;
  upload_type: FileMediaUploadType;
  url: string;
}

export type FileMediaCellData = FileMediaCellDataItem[];

export interface FileMediaCell extends Cell {
  fieldType: FieldType.Media;
  data: FileMediaCellData;
}

export interface ChecklistCell extends Cell {
  fieldType: FieldType.Checklist;
  data: string;
}

export interface RelationCell extends Cell {
  fieldType: FieldType.Relation;
  data: Y.Array<string>;
}

export type RelationCellData = RowId[];

export interface RollupListItem {
  label: string;
  rowId: RowId;
  viewId: string;
}

export interface RollupCell extends Cell {
  fieldType: FieldType.Rollup;
  data: string;
  rawNumeric?: number;
  list?: string[];
  listItems?: RollupListItem[];
  targetFieldType?: FieldType;
  calculationType?: CalculationType;
  showAs?: RollupDisplayMode;
  visualization?: RollupVisualizationOption;
}

export interface FormulaCell extends Cell {
  fieldType: FieldType.Formula;
  /** Result as text, with the field's number format and the default date format. */
  data: string;
  /** Inline styling for the formatted display text; plain text remains available to copy/export. */
  runs?: FormulaTextRun[];
  /** The evaluated value; the cell shows its dates in the viewer's date and time formats. */
  value?: FormulaValue;
  /** Static result type of the expression: text, number, boolean, date, list<...>, empty or any. */
  resultType: FormulaType;
  rawNumeric?: number;
  rawBoolean?: boolean;
  rawDate?: { start: number; end?: number; includeTime: boolean };
  /** Parse/type/evaluation error to surface in the cell. */
  error?: string;
  issue?: FormulaIssue;
  /** Missing prop() reference, as distinct from other formula errors. */
  missingPropertyRef?: string;
  /** True when the field has no expression yet. */
  isBlank?: boolean;
  /** Set while something that the formula reads is still on its way, so that the value can change. */
  isWaiting?: boolean;
  /** Set while that is the content of related pages, which may never come. */
  isPending?: boolean;
  /** Set if there is no value without it. */
  hasNoValue?: boolean;
  numberFormat?: NumberFormat;
  visualization?: RollupVisualizationOption;
}

export interface PersonCell extends Cell {
  fieldType: FieldType.Person;
  data: string;
}

export interface CellProps<T extends Cell> {
  cell?: T;
  rowId: string;
  fieldId: FieldId;
  style?: React.CSSProperties;
  readOnly?: boolean;
  placeholder?: string;
  className?: string;
  editing?: boolean;
  setEditing?: (editing: boolean) => void;
  isHovering?: boolean;
  wrap: boolean;
  onCellUpdated?: (cell: Cell) => void;
  onTextChange?: (text: string) => void;
  isCardCell?: boolean;
  /**
   * The field's live type and name, from the renderer that picked the cell
   * component (`Cell`, `Property`): it already reads the field, so a cell
   * that needs only these takes them from here rather than observing the
   * field once more.
   */
  fieldType?: FieldType;
  fieldName?: string;
}
