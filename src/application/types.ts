import EventEmitter from 'events';

import { AxiosInstance } from 'axios';
import * as Y from 'yjs';

import { SyncContext } from '@/application/services/js-services/sync-protocol';
import { PromptDatabaseConfiguration } from '@/components/chat';

export type BlockId = string;

export type ExternalId = string;

export type ChildrenId = string;

export type ViewId = string;

export type RowId = string;

export type CellId = string;

export enum BlockType {
  Paragraph = 'paragraph',
  Page = 'page',
  HeadingBlock = 'heading',
  TodoListBlock = 'todo_list',
  BulletedListBlock = 'bulleted_list',
  NumberedListBlock = 'numbered_list',
  ToggleListBlock = 'toggle_list',
  CodeBlock = 'code',
  EquationBlock = 'math_equation',
  QuoteBlock = 'quote',
  CalloutBlock = 'callout',
  DividerBlock = 'divider',
  ImageBlock = 'image',
  VideoBlock = 'video',
  AudioBlock = 'audio',
  GoogleDriveBlock = 'google_drive',
  GridBlock = 'grid',
  BoardBlock = 'board',
  CalendarBlock = 'calendar',
  TimelineBlock = 'timeline',
  DashboardBlock = 'dashboard',
  ListBlock = 'list',
  ChartBlock = 'chart',
  DatabaseGalleryBlock = 'gallery',
  /// Cross-client document block for an embedded/linked Feed database view.
  /// Matches `DatabaseBlockKeys.feedType` on Desktop.
  FeedBlock = 'feed',
  BreadcrumbBlock = 'document_breadcrumb',
  OutlineBlock = 'outline',
  TableBlock = 'table',
  TableCell = 'table/cell',
  LinkPreview = 'link_preview',
  FileBlock = 'file',
  GalleryBlock = 'multi_image',
  SubpageBlock = 'sub_page',
  LinkedPageBlock = 'linked_page',
  SimpleTableBlock = 'simple_table',
  SimpleTableRowBlock = 'simple_table_row',
  SimpleTableCellBlock = 'simple_table_cell',
  ColumnsBlock = 'simple_columns',
  ColumnBlock = 'simple_column',
  AIMeetingBlock = 'ai_meeting',
  AIMeetingSummaryBlock = 'ai_meeting_summary',
  AIMeetingNotesBlock = 'ai_meeting_notes',
  AIMeetingTranscriptionBlock = 'ai_meeting_transcription',
  AIMeetingSpeakerBlock = 'ai_meeting_speaker',
  PDFBlock = 'pdf',
}

export enum InlineBlockType {
  Formula = 'formula',
  Mention = 'mention',
}

export enum AlignType {
  Left = 'left',
  Center = 'center',
  Right = 'right',
}

export interface BlockData {
  bgColor?: string;
  font_color?: string;
  align?: AlignType;
  delta?: {
    insert: string;
    attributes: Record<string, unknown>;
  }[];
}

export interface HeadingBlockData extends BlockData {
  level: number;
}

export interface NumberedListBlockData extends BlockData {
  number: number;
}

export interface TodoListBlockData extends BlockData {
  checked: boolean;
}

export interface ToggleListBlockData extends BlockData {
  collapsed: boolean;
  level?: number;
}

export interface CodeBlockData extends BlockData {
  language: string;
  pin_language?: boolean;
  caption?: string | null;
  mermaid_display_mode?: 'code' | 'preview' | 'split' | null;
  wrap_code?: boolean;
}

export interface CalloutBlockData extends BlockData {
  icon?: string | null;
  icon_type?: 'emoji' | 'icon' | 'custom';
  version?: number;
  textColor?: string;
}

export interface MathEquationBlockData extends BlockData {
  formula?: string;
}

export enum LinkPreviewType {
  Bookmark = 'bookmark',
  Embed = 'embed',
}

export interface LinkPreviewBlockData extends BlockData {
  width_factor?: number;
  height_factor?: number;
  url?: string;
  preview_type?: LinkPreviewType;
  caption?: string;
  link_name?: string;
  is_page_link?: boolean;
}

export enum FieldURLType {
  Upload = 2,
  Link = 1,
}

export interface FileBlockData extends BlockData {
  upload_error?: boolean;
  name?: string;
  uploaded_at?: number;
  url?: string;
  url_type?: FieldURLType;
  retry_local_url?: string;
  pending_upload_id?: string;
}

export enum ImageType {
  Local = 0,
  Internal = 1,
  External = 2,
}

export interface ImageBlockData extends BlockData {
  name?: string;
  caption?: string;
  link?: string;
  source?: 'upload' | 'network' | 'unsplash';
  upload_error?: boolean;
  upload_error_code?: number | null;
  url?: string;
  width?: number;
  align?: AlignType;
  image_type?: ImageType;
  height?: number;
  retry_local_url?: string;
  pending_upload_id?: string;
}

export enum VideoType {
  Local = 0,
  Internal = 1,
  External = 2,
}

/**
 * Desktop (Flutter) stores video type as string in `url_type`: "local" | "network" | "cloud"
 * Web stores video type as number in `video_type`: 0 | 1 | 2
 * Both keys are read/written for cross-platform compatibility.
 */
export type DesktopVideoUrlType = 'local' | 'network' | 'cloud';

export interface VideoBlockData extends BlockData {
  url?: string;
  width?: number;
  height?: number;
  align?: AlignType;
  video_type?: VideoType;
  url_type?: DesktopVideoUrlType;
  name?: string;
  caption?: string;
  size_factor?: number;
  file_size?: number;
  uploaded_at?: number;
  uploaded_by?: string;
  duration_in_second?: number;
  upload_error?: boolean;
  upload_error_code?: number | null;
  retry_local_url?: string;
  pending_upload_id?: string;
}

export enum AudioUrlType {
  Local = 'local',
  Network = 'network',
  Cloud = 'cloud',
}

export interface AudioBlockData extends BlockData {
  caption?: string;
  thumbnail?: string;
  upload_error?: boolean;
  upload_error_code?: number | null;
  url?: string;
  url_type?: AudioUrlType | string;
  name?: string;
  uploaded_at?: number;
  uploaded_by?: string;
  duration_in_second?: number;
  retry_local_url?: string;
  pending_upload_id?: string;
}

export interface GoogleDriveBlockData extends BlockData {
  caption?: string;
  file_id?: string;
  url?: string;
  name?: string;
  email?: string;
  uploaded_at?: number;
  width_factor?: number;
  height_factor?: number;
  mime_type?: string;
  size?: string;
  modified_time?: string;
}

export interface AIMeetingBlockData extends BlockData {
  meeting_source?: string;
  meeting_app_name?: string;
  scheduled_start_time?: string;
  scheduled_end_time?: string;
  title?: string;
  date?: string | number;
  audio_file_path?: string;
  recording_state?: string;
  web_recording_id?: string;
  summary_template?: string;
  summary_detail?: string;
  summary_language?: string;
  summary_language_explicit?: boolean;
  speaker_labels?: boolean;
  transcript_id?: string;
  /** Document presence client currently applying this pending upload. */
  transcript_writer_id?: number;
  transcript_language?: string;
  transcription_type?: string;
  youtube_caption_source?: { video_id: string; language: string; is_auto_generated: boolean };
  created_at?: string | number;
  last_modified?: string | number;
  selected_tab_index?: number | string;
  pending_billing_duration?: number;
  show_notes_directly?: boolean;
  auto_start_recording?: boolean;
  speaker_info_map?: string | Record<string, Record<string, unknown>>;
}

export interface AIMeetingSpeakerBlockData extends BlockData {
  speaker_id?: string;
  timestamp?: number;
  end_timestamp?: number;
}

export interface PDFBlockData extends BlockData {
  name?: string;
  uploaded_at?: number;
  url?: string;
  // Flutter uses string values; retain support for existing web numeric values.
  url_type?: FieldURLType | 'network' | 'cloud' | 'local' | 0;
  retry_local_url?: string;
  pending_upload_id?: string;
  widthFactor?: number;
  heightFactor?: number;
  caption?: string;
  needPassword?: boolean;
  upload_error?: boolean;
}

export enum GalleryLayout {
  Carousel = 0,
  Grid = 1,
}

export interface GalleryBlockData extends BlockData {
  images: {
    type: ImageType;
    url: string;
  }[];
  layout: GalleryLayout;
}

export interface OutlineBlockData extends BlockData {
  depth?: number;
}

export interface TableBlockData extends BlockData {
  colDefaultWidth: number;
  colMinimumWidth: number;
  colsHeight: number;
  colsLen: number;
  rowDefaultHeight: number;
  rowsLen: number;
}

export enum TableAlignType {
  Left = 'Left',
  Center = 'Center',
  Right = 'Right',
}

// Older Web versions wrote the menu labels. Flutter stores lowercase keys.
type StoredTableAlign = TableAlignType | Lowercase<TableAlignType>;

export interface SimpleTableData extends BlockData {
  column_text_colors?: Record<string, string>;
  row_text_colors?: Record<string, string>;
  column_bold_attributes?: Record<string, boolean>;
  row_bold_attributes?: Record<string, boolean>;
  column_widths?: Record<string, number>;
  enable_header_row?: boolean;
  row_colors?: Record<string, string>;
  enable_header_column?: boolean;
  column_aligns?: Record<string, StoredTableAlign>;
  column_colors?: Record<string, string>;
  row_aligns?: Record<string, StoredTableAlign>;
}

export interface TableCellBlockData extends BlockData {
  colPosition: number;
  height: number;
  rowPosition: number;
  width: number;
  rowBackgroundColor: string;
  colBackgroundColor: string;
}

// Each linked source owns its embedded views. Keep the original view_ids
// single-source for clients which only understand one database per block.
export interface LinkedDatabaseSource {
  database_id: string;
  view_ids: string[];
}

export interface DatabaseNodeData extends BlockData {
  linked_sources?: LinkedDatabaseSource[];
  view_id?: ViewId;
  view_ids?: ViewId[];
  parent_id?: ViewId;
  database_id?: string;
  is_database_duplicate_placeholder?: boolean;
  /** The block's view is still being made. Desktop writes and reads the same key. */
  is_loading?: boolean;
}

export interface SubpageNodeData extends BlockData {
  view_id: string;
}

export interface ColumnNodeData extends BlockData {
  ratio?: number;
}

export enum MentionType {
  PageRef = 'page',
  Date = 'date',
  childPage = 'childPage',
  externalLink = 'externalLink',
  Person = 'person',
}

export interface Mention {
  // inline page ref id
  page_id?: string;
  block_id?: string;
  row_id?: string;
  // reminder date ref id
  date?: string;
  end?: string;
  reminder_id?: string;
  reminder_option?: string;
  include_time?: boolean;

  // external link
  url?: string;
  link_name?: string;
  is_page_link?: boolean;
  type: MentionType;

  // mention person
  person_id?: string;
  person_name?: string;

  // database and database row references
  database_id?: string;
  database_view_id?: string;
  database_row_id?: string;
  row_document_id?: string;

  // Optional denormalized display data for mention types that cannot be
  // resolved from the outline alone, such as database rows.
  data?: Record<string, unknown>;

  // The plain text the mention was saved as (database Text cells). Readers
  // compute it for known types and show it for types they do not know.
  label?: string;
}

export enum MentionTargetKind {
  Person = 'person',
  Page = 'page',
  Database = 'database',
  DatabaseRow = 'database_row',
  Date = 'date',
  Reminder = 'reminder',
  ExternalLink = 'external_link',
}

export enum MentionSearchSectionKind {
  Suggested = 'suggested',
  People = 'people',
  Pages = 'pages',
  Databases = 'databases',
  DatabaseRows = 'database_rows',
  Dates = 'dates',
  Links = 'links',
}

export interface MentionSearchContext {
  view_id?: string;
  database_id?: string;
  database_view_id?: string;
  row_id?: string;
}

export interface MentionSearchFilter {
  database_ids?: string[];
  database_view_ids?: string[];
  database_row_ids?: string[];
}

export interface MentionSearchRequest {
  query?: string;
  limit?: number;
  cursor?: string;
  include?: MentionTargetKind[];
  context?: MentionSearchContext;
  filter?: MentionSearchFilter;
  /**
   * Opt-ins the server advertises in `ServerInfo.mention_features` and the client handles, such as
   * `section_degradation_v1` (Cloud MEN-CLOUD-12), `reasons_v1` (MEN-X-09), `suggested_v1` on a bare
   * `@` (MEN-X-10) and `selection_memory_v1` on typed queries (MEN-CLOUD-20); the picker decides
   * which request carries which (`mentionClientFeatures.ts`). Omitted when there are none, so the
   * request is the one released clients send; servers ignore values they do not know, and older ones
   * the field.
   */
  client_features?: string[];
}

export interface MentionPayloadPerson {
  type: MentionTargetKind.Person;
  person_id: string;
  person_name: string;
  page_id: string;
  block_id?: string;
  row_id?: string;
}

export interface MentionPayloadPage {
  type: MentionTargetKind.Page;
  page_id: string;
  block_id?: string;
  row_id?: string;
}

export interface MentionPayloadDatabase {
  type: MentionTargetKind.Database;
  database_id: string;
  database_view_id?: string;
}

export interface MentionPayloadDatabaseRow {
  type: MentionTargetKind.DatabaseRow | 'databaseRow';
  database_id: string;
  database_view_id?: string;
  row_id: string;
  row_document_id?: string;
}

export interface MentionPayloadDate {
  type: MentionTargetKind.Date;
  start?: string;
  date?: string;
  end?: string;
  reminder_id?: string;
  reminder_option?: string;
  include_time?: boolean;
}

export interface MentionPayloadExternalLink {
  type: MentionTargetKind.ExternalLink | MentionType.externalLink;
  url: string;
}

export type MentionSearchPayload =
  | MentionPayloadPerson
  | MentionPayloadPage
  | MentionPayloadDatabase
  | MentionPayloadDatabaseRow
  | MentionPayloadDate
  | MentionPayloadExternalLink;

/** One view of a mention item's breadcrumb (Cloud `MentionPathSegment`). */
export interface MentionPathSegment {
  view_id: string;
  title: string;
}

/**
 * Whether a mention item's `path` is there (Cloud `MentionPathStatus`): `complete`, or left out
 * because Search shed it for load (the answer is then `partial`) or could not resolve it.
 */
export type MentionPathStatus = 'complete' | 'omitted_due_to_load' | 'omitted_unavailable';

/** A mention item's icon as servers type it (Cloud `MentionIcon`). No server sets one yet. */
export interface MentionItemIcon {
  ty: string;
  value: string;
}

/**
 * Why a server offers a mention item where it does (Cloud MEN-X-09), sent only to a request that
 * opts in with `reasons_v1`. Every field may be missing; `signal` and `matched` are open strings,
 * and a value the client does not know means no reason it shows.
 */
export interface MentionItemReason {
  /** What placed the item: `viewed`, `created`, `participant` and the other MEN-X-09 signals. */
  signal?: string;
  /** When the signal's event happened, in epoch milliseconds. */
  at?: number;
  /** How a typed query matched the item's text, such as `prefix`. */
  matched?: string;
  /** The typeahead contract's tier (T0-T4) or people class (C0-C3) that `matched` names. */
  tier?: number;
}

export interface MentionSearchResultItem {
  kind: MentionTargetKind;
  object_id?: string;
  title: string;
  subtitle?: string;
  /**
   * A page's ancestors, or a row's database view, root first; databases have none. Servers since
   * Cloud 0.17.6 send it with `path_status`; older ones send neither, and no breadcrumb shows. Only a
   * `complete` path is shown.
   */
  path?: MentionPathSegment[];
  path_status?: MentionPathStatus;
  /**
   * No server sets it. Servers type it as an object, so it must never reach an `img` or a saved
   * mention as is; older Web code typed it as a string, which is still read as an image URL.
   */
  icon?: MentionItemIcon | string | null;
  database_id?: string;
  database_view_id?: string;
  database_row_id?: string;
  row_document_id?: string;
  can_access_context?: boolean;
  /** Only for a request that sent `client_features: ['reasons_v1']` (Cloud MEN-X-09). */
  reason?: MentionItemReason;
  mention: MentionSearchPayload;
}

export interface MentionSearchSection {
  kind: MentionSearchSectionKind;
  title: string;
  items: MentionSearchResultItem[];
  next_cursor?: string;
  has_more: boolean;
  status: string;
  message?: string;
}

export interface MentionSearchResponse {
  sections: MentionSearchSection[];
  partial?: boolean;
}

/** Transport options for one mention search request. */
export interface MentionSearchOptions {
  /** Aborts the request. */
  signal?: AbortSignal;
  /**
   * Sent as `x-request-stream-id`. Search cancels an in-flight request when a newer one arrives on
   * the same stream, so requests that must both complete need different streams.
   */
  streamId?: string;
  /** Sent as `x-request-time`, in epoch milliseconds. It must strictly increase within a stream. */
  requestTime?: number;
}

export type SearchMentions = (
  request: MentionSearchRequest,
  options?: MentionSearchOptions
) => Promise<MentionSearchResponse>;

export interface FolderMeta {
  current_view: ViewId;
  current_workspace: string;
}

export enum DocCoverType {
  Color = 'CoverType.color',
  Image = 'CoverType.file',
  Asset = 'CoverType.asset',
}

export type DocCover = {
  image_type?: ImageType;
  cover_selection_type?: DocCoverType;
  cover_selection?: string;
} | null;

export enum ViewLayout {
  Document = 0,
  Grid = 1,
  Board = 2,
  Calendar = 3,
  AIChat = 4,
  Chart = 5,
  List = 6,
  Gallery = 7,
  /// Folder-side layout value for feed views. Matches
  /// `ViewLayout::Feed = 8` in `libs/collab/src/folder/view.rs`.
  Feed = 8,
  /// Folder-side layout value for form views. Matches
  /// `ViewLayout::Form = 9` in `libs/collab/src/folder/view.rs`. The
  /// database-side `DatabaseViewLayout.Form` has a different numeric
  /// value (7) — they're distinct enums and the mapping between them
  /// lives in `dispatch.ts`.
  Form = 9,
  /// Folder-side layout value for timeline views. Matches
  /// `ViewLayout::Timeline = 10` in `libs/collab/src/folder/view.rs`.
  Timeline = 10,
  /// Folder-side layout value for dashboard views. Matches
  /// `ViewLayout::Dashboard = 11` in `libs/collab/src/folder/view.rs`.
  Dashboard = 11,
}

export enum YjsEditorKey {
  data_section = 'data',
  document = 'document',
  database = 'database',
  workspace_database = 'databases',
  folder = 'folder',
  // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values
  database_row = 'data',
  user_awareness = 'user_awareness',
  empty = 'empty',

  // document
  blocks = 'blocks',
  page_id = 'page_id',
  meta = 'meta',
  children_map = 'children_map',
  text_map = 'text_map',
  text = 'text',
  delta = 'delta',
  block_id = 'id',
  block_type = 'ty',
  // eslint-disable-next-line @typescript-eslint/no-duplicate-enum-values
  block_data = 'data',
  block_parent = 'parent',
  block_children = 'children',
  block_external_id = 'external_id',
  block_external_type = 'external_type',

  // row comment
  comment = 'comment',
}

export enum YjsFolderKey {
  views = 'views',
  relation = 'relation',
  section = 'section',
  private = 'private',
  favorite = 'favorite',
  recent = 'recent',
  trash = 'trash',
  meta = 'meta',
  current_view = 'current_view',
  current_workspace = 'current_workspace',
  id = 'id',
  name = 'name',
  icon = 'icon',
  extra = 'extra',
  cover = 'cover',
  line_height_layout = 'line_height_layout',
  font_layout = 'font_layout',
  type = 'ty',
  value = 'value',
  layout = 'layout',
  bid = 'bid',
}

export enum YjsDatabaseKey {
  views = 'views',
  id = 'id',
  metas = 'metas',
  fields = 'fields',
  is_primary = 'is_primary',
  last_modified = 'last_modified',
  created_at = 'created_at',
  created_by = 'created_by',
  last_edited_by = 'last_edited_by',
  name = 'name',
  type = 'ty',
  type_option = 'type_option',
  property_id = 'property_id',
  previous_field_type = 'previous_field_type',
  content = 'content',
  data = 'data',
  iid = 'iid',
  database_id = 'database_id',
  is_two_way = 'is_two_way',
  reciprocal_field_id = 'reciprocal_field_id',
  reciprocal_field_name = 'reciprocal_field_name',
  source_limit = 'source_limit',
  target_limit = 'target_limit',
  relation_field_id = 'relation_field_id',
  target_field_id = 'target_field_id',
  calculation_type = 'calculation_type',
  show_as = 'show_as',
  condition_value = 'condition_value',
  rollup_show_as_type = '__rollup_show_as_type__',
  rollup_show_as_color = '__rollup_show_as_color__',
  rollup_show_as_divisor = '__rollup_show_as_divisor__',
  rollup_show_as_show_number = '__rollup_show_as_show_number__',
  // Formula field: the expression source, with property references stored
  // as prop("<field_id>") so renames never break a formula. Key name matches
  // the collab crate's FormulaTypeOption (AppFlowy-Cloud-Premium PR #412).
  expression = 'expression',
  field_orders = 'field_orders',
  field_settings = 'field_settings',
  /// Per-view form-builder map (`form_field_settings` key on each view in
  /// the database collab). Keys are field ids; values are the
  /// `FormFieldSettings` map (see `parseFormFieldSettings`).
  form_field_settings = 'form_field_settings',
  visibility = 'visibility',
  wrap = 'wrap',
  width = 'width',
  filters = 'filters',
  children = 'children',
  groups = 'groups',
  layout = 'layout',
  layout_settings = 'layout_settings',
  modified_at = 'modified_at',
  row_orders = 'row_orders',
  /// Present on an anchored view, which lists no rows; see `database-yjs/row-placements.ts`.
  row_placements = 'row_placements',
  sorts = 'sorts',
  height = 'height',
  cells = 'cells',
  field_type = 'field_type',
  end_timestamp = 'end_timestamp',
  include_time = 'include_time',
  is_range = 'is_range',
  reminder_id = 'reminder_id',
  // Text cell formatting, stored beside the plain-text `data` so Desktop,
  // search and export keep reading `data`. See fields/text/rich-text.ts.
  rich_text = 'rich_text',
  time_format = 'time_format_v2',
  date_format = 'date_format_v2',
  calculations = 'calculations',
  field_id = 'field_id',
  calculation_value = 'calculation_value',
  cv = 'cv',
  source_field_type = 'source_field_type', // Added this
  condition = 'condition',
  rollup_target_type = 'rollup_target_ty',
  rollup_meta = 'rollup_meta',
  schema_version = 'schema_version',
  row_templates = 'row_templates',
  default_row_template = 'default_row_template',
  format = 'format',
  filter_type = 'filter_type',
  visible = 'visible',
  group_color = 'group_color',
  collapsed_group_ids = 'collapsed_group_ids',
  hide_ungrouped_column = 'hide_ungrouped_column',
  hide_empty_groups = 'hide_empty_groups',
  display_mode = 'display_mode',
  visible_field_ids = 'visible_field_ids',
  show_cover = 'show_cover',
  show_icon = 'show_icon',
  card_width = 'card_width',
  fit_image = 'fit_image',
  card_size = 'card_size',
  card_preview = 'card_preview',
  cover_field_id = 'cover_field_id',
  group_field_id = 'group_field_id',
  show_field_names = 'show_field_names',
  shown_empty_group_ids = 'shown_empty_group_ids',
  collapse_hidden_groups = 'collapse_hidden_groups',
  first_day_of_week = 'first_day_of_week',
  first_day_of_week_v2 = 'first_day_of_week_v2',
  show_week_numbers = 'show_week_numbers',
  show_weekends = 'show_weekends',
  layout_ty = 'layout_ty',
  day_count = 'day_count',
  /// Timeline layout setting: whether the property table is docked on the left.
  show_table = 'show_table',
  /// Timeline layout setting: Relation field (to this database) drawn as dependency arrows.
  dependency_field_id = 'dependency_field_id',
  /// Timeline layout setting: Number field (0–100) drawn as a progress fill.
  progress_field_id = 'progress_field_id',
  /// Timeline layout setting: second date field supplying each bar's end.
  end_field_id = 'end_field_id',
  /// Timeline layout setting: how dependents move with a dragged bar (`TimelineDependencyShift`).
  dependency_shift_ty = 'dependency_shift_ty',
  /// Timeline layout setting: which side of the relation `dependency_field_id` lists.
  dependency_direction = 'dependency_direction',
  /// Timeline layout setting: per-link type and lag, keyed "predecessor:successor".
  dependency_links = 'dependency_links',
  /// Timeline layout setting: shifted dependents skip Saturdays and Sundays.
  avoid_weekends = 'avoid_weekends',
  /// Timeline layout setting: properties shown as columns of the docked table.
  table_field_ids = 'table_field_ids',
  /// Dashboard layout setting: rows of widgets (`{ id, height, widgets: [{ id, view_id, database_id, width }] }`).
  dashboard_rows = 'rows',
  /// Dashboard layout setting: global filters applied across widgets (`{ id, name, ty, condition, content, targets }`).
  dashboard_global_filters = 'global_filters',
  /// Dashboard layout setting: whether widget names render above each widget in View mode.
  show_widget_titles = 'show_widget_titles',
  /// Dashboard layout setting: whether widget titles show their view icon (bool, absent = false; WP03).
  show_icons_in_heading = 'show_icons_in_heading',
  // Chart layout setting keys of `chart-extended-settings.ts` (ARCHITECTURE §3.2). Absent reads as the
  // default; string enums keep an unknown value unread and unwritten.
  /// Chart: decimals of formatted values, 0–5 (absent or null = auto; WP10).
  decimal_places = 'decimal_places',
  /// Chart: "auto" | "colorful" | "colorless" | a single hue (absent = "auto"; WP10).
  color_theme = 'color_theme',
  /// Chart: whether values are drawn on the marks (absent = true; WP10).
  show_data_labels = 'show_data_labels',
  /// Chart: "auto" | "off" | "bottom"; "side" reads as "bottom" (absent = "auto"; WP10).
  legend_position = 'legend_position',
  /// Chart: X axis order, "auto" | "manual" | "label_asc" | "label_desc" | "value_desc" | "value_asc" (WP11).
  x_sort = 'x_sort',
  /// Chart: group keys in manual order (string[], absent = []; WP11).
  x_manual_order = 'x_manual_order',
  /// Chart: group keys left out of the chart (string[], absent = []; WP11).
  hidden_groups = 'hidden_groups',
  /// Chart: Number X axis bucket size > 0 (absent = auto; WP11).
  x_number_bucket_size = 'x_number_bucket_size',
  /// Chart: Number X axis lower bucket bound (absent = data min; WP11).
  x_number_bucket_min = 'x_number_bucket_min',
  /// Chart: Number X axis upper bucket bound (absent = data max; WP11).
  x_number_bucket_max = 'x_number_bucket_max',
  /// Chart: text X axis grouping, "exact" | "first_letter" (absent = "exact"; WP11).
  x_text_grouping = 'x_text_grouping',
  /// Chart: whether the Number card shows its title (absent = true; WP11).
  show_title = 'show_title',
  /// Chart: Number card value color name (absent = "default"; WP11).
  number_color = 'number_color',
  /// Chart: Number card rules `{ enabled, rules: [{ id, operator, value, color }], else_color? }` (absent; WP11).
  number_conditional_color = 'number_conditional_color',
  /// Chart: sub-group field (absent or "" = no sub-groups; WP12).
  group_by_field_id = 'group_by_field_id',
  /// Chart: `DateGroupCondition` of a date sub-group field (absent = Month; WP12).
  group_by_date_condition = 'group_by_date_condition',
  /// Chart: "stacked" | "grouped" | "percent" (absent = "stacked"; WP12).
  group_style = 'group_style',
  /// Board layout setting: whether columns are tinted with their option color (absent = false; WP09).
  show_color_columns = 'show_color_columns',
  /// Board layout setting: the column aggregate `{ type: CalculationType, field_id }` (absent = Count; WP09).
  group_calculation = 'group_calculation',
  /// Database view: the dashboard view that owns this widget view (mirror of the folder extra; WP05).
  dashboard_owner = 'dashboard_owner',
  /// Database view: "side_peek" | "center_peek" | "full_page" (absent = by where the record opens; WP13).
  open_pages_in = 'open_pages_in',
  icon = 'icon',
  is_inline = 'is_inline',
  embedded = 'embedded',
  auto_fill = 'auto_fill',
  language = 'language',
  number_of_days = 'number_of_days',
  // Person type option keys
  is_single_select = 'is_single_select',
  fill_with_creator = 'fill_with_creator',
  disable_notification = 'disable_notification',
  persons = 'persons',
  // URL type option keys
  url = 'url',
}

/**
 * YDoc extends Y.Doc with AppFlowy-specific properties.
 *
 * Document Identification:
 * - `object_id`: Collab object ID used by sync/persistence routing.
 *                - Document collab: `object_id = viewId`
 *                - Database collab: `object_id = databaseId`
 * - `view_id`: Host view ID that currently renders this doc.
 *              For database collab, this distinguishes grid/board/calendar layouts that
 *              share the same underlying `object_id`.
 * - `guid`: The Y.Doc globally unique identifier. In AppFlowy, this is typically
 *           set to the same collab object ID as `object_id`.
 *           The guid is used for sync context registration and WebSocket communication.
 *
 * Note:
 * - `guid` and `object_id` should align on collab object identity.
 * - `view_id` is the UI routing identity.
 */
export interface YDoc extends Y.Doc {
  /** Private draft with a single writer. Never set on a document that can sync, even when offline. */
  isIsolatedDraft?: true;
  /** Committed database branch captured before generating local updates. */
  databaseRestoreId?: string;
  /**
   * Collab object ID used by sync/persistence routing.
   */
  object_id?: string;

  /**
   * Host view ID used by route-level/render-level guards.
   */
  view_id?: string;

  /**
   * Collab version for this document.
   */
  version?: string;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  getMap(key: YjsEditorKey.data_section): YSharedRoot | any;
}

/**
 * Extended YDoc with metadata for deferred sync binding.
 * These properties are set during loadView and used by bindViewSync.
 */
export interface YDocWithMeta extends YDoc {
  /** The collab type for sync binding */
  _collabType?: Types;
  /** Whether sync has been bound for this doc */
  _syncBound?: boolean;
}

export interface YDatabaseRow extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.id): RowId;

  get(key: YjsDatabaseKey.database_id | YjsDatabaseKey.height): string;

  get(key: YjsDatabaseKey.visibility): boolean;

  get(key: YjsDatabaseKey.cells): YDatabaseCells;

  get(key: YjsDatabaseKey.created_at): CreatedAt;

  get(key: YjsDatabaseKey.last_modified): LastModified;

  get(key: YjsDatabaseKey.created_by | YjsDatabaseKey.last_edited_by): string | number | bigint | undefined;
}

export interface YDatabaseCells extends Y.Map<unknown> {
  get(key: FieldId): YDatabaseCell;
}

export type EndTimestamp = string;
export type ReminderId = string;

export interface YDatabaseCell extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.created_at): CreatedAt;

  get(key: YjsDatabaseKey.last_modified): LastModified;

  get(key: YjsDatabaseKey.field_type | YjsDatabaseKey.source_field_type): string;

  get(key: YjsDatabaseKey.data): string | boolean | number | null | Y.Array<string> | object;

  get(key: YjsDatabaseKey.end_timestamp): EndTimestamp;

  get(key: YjsDatabaseKey.include_time): boolean;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.is_range): boolean;

  get(key: YjsDatabaseKey.reminder_id): ReminderId;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.rich_text): string | undefined;

  // Preserve Y.Map's generic lookup for dynamic and future cell keys.
  get(key: string): unknown;
}

export interface YSharedRoot extends Y.Map<unknown> {
  get(key: YjsEditorKey.document): YDocument;

  get(key: YjsEditorKey.folder): YFolder;

  get(key: YjsEditorKey.database): YDatabase;

  get(key: YjsEditorKey.database_row): YDatabaseRow;

  get(key: YjsEditorKey.meta): Y.Map<unknown>;

  get(key: YjsEditorKey.comment): Y.Map<Y.Map<unknown>>;
}

export interface YFolder extends Y.Map<unknown> {
  get(key: YjsFolderKey.views): YViews;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsFolderKey.meta): YFolderMeta;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsFolderKey.relation): YFolderRelation;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsFolderKey.section): YFolderSection;
}

export interface YViews extends Y.Map<unknown> {
  get(key: ViewId): YView;
}

export interface YView extends Y.Map<unknown> {
  get(key: YjsFolderKey.id): ViewId;

  get(key: YjsFolderKey.bid): string;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsFolderKey.name): string;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsFolderKey.icon | YjsFolderKey.extra): string;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsFolderKey.layout): string;
}

export interface YFolderRelation extends Y.Map<unknown> {
  get(key: ViewId): Y.Array<ViewId>;
}

export interface YFolderMeta extends Y.Map<unknown> {
  get(key: YjsFolderKey.current_view | YjsFolderKey.current_workspace): string;
}

export interface YFolderSection extends Y.Map<unknown> {
  get(key: YjsFolderKey.favorite | YjsFolderKey.private | YjsFolderKey.recent | YjsFolderKey.trash): YFolderSectionItem;
}

export interface YFolderSectionItem extends Y.Map<unknown> {
  get(key: string): Y.Array<unknown>;
}

export interface YDocument extends Y.Map<unknown> {
  get(key: YjsEditorKey.blocks | YjsEditorKey.page_id | YjsEditorKey.meta): YBlocks | YMeta | string;
}

export interface YBlocks extends Y.Map<unknown> {
  get(key: BlockId): YBlock;
}

export interface YBlock extends Y.Map<unknown> {
  get(key: YjsEditorKey.block_id | YjsEditorKey.block_parent): BlockId;

  get(key: YjsEditorKey.block_type): BlockType;

  get(key: YjsEditorKey.block_data): string;

  get(key: YjsEditorKey.block_children): ChildrenId;

  get(key: YjsEditorKey.block_external_id): ExternalId;
}

export interface YMeta extends Y.Map<unknown> {
  get(key: YjsEditorKey.children_map | YjsEditorKey.text_map): YChildrenMap | YTextMap;
}

export interface YChildrenMap extends Y.Map<unknown> {
  get(key: ChildrenId): Y.Array<BlockId>;
}

export interface YTextMap extends Y.Map<unknown> {
  get(key: ExternalId): Y.Text;
}

export interface YDatabase extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.views): YDatabaseViews;

  get(key: YjsDatabaseKey.metas): YDatabaseMetas;

  get(key: YjsDatabaseKey.fields): YDatabaseFields;

  get(key: YjsDatabaseKey.id): string;
}

export interface YDatabaseViews extends Y.Map<YDatabaseView> {
  get(key: ViewId): YDatabaseView;
}

export type DatabaseId = string;
export type CreatedAt = string;
export type LastModified = string;
export type ModifiedAt = string;
export type FieldId = string;

export enum DatabaseViewLayout {
  Grid = 0,
  Board = 1,
  Calendar = 2,
  Chart = 3,
  List = 4,
  Gallery = 5,
  /// Matches `DatabaseLayout::Feed = 6` in
  /// `libs/collab/src/database/views/layout.rs`.
  Feed = 6,
  /// Matches `DatabaseLayout::Form = 7` in
  /// `libs/collab/src/database/views/layout.rs`.
  Form = 7,
  /// Matches `DatabaseLayout::Timeline = 8` in
  /// `libs/collab/src/database/views/layout.rs`.
  Timeline = 8,
  /// Matches `DatabaseLayout::Dashboard = 9` in
  /// `libs/collab/src/database/views/layout.rs`.
  Dashboard = 9,
}

export interface YDatabaseView extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.database_id): DatabaseId;

  get(key: YjsDatabaseKey.name): string;

  get(key: YjsDatabaseKey.created_at): CreatedAt;

  get(key: YjsDatabaseKey.modified_at): ModifiedAt;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.layout): string;

  get(key: YjsDatabaseKey.layout_settings): YDatabaseLayoutSettings;

  get(key: YjsDatabaseKey.filters): YDatabaseFilters;

  get(key: YjsDatabaseKey.groups): YDatabaseGroups;

  get(key: YjsDatabaseKey.sorts): YDatabaseSorts;

  get(key: YjsDatabaseKey.field_settings): YDatabaseFieldSettings;

  /// Per-view form-builder map; only present on Form-layout views.
  /// Missing on every other layout (Grid/Board/Calendar/etc). On a Form
  /// layout, a missing map is the legacy opt-out shape: fields in that
  /// view's `field_orders` default to included until the decided sentinel
  /// switches the projection to builder opt-in mode.
  get(key: YjsDatabaseKey.form_field_settings): YDatabaseFormFieldSettings | undefined;

  get(key: YjsDatabaseKey.field_orders): YDatabaseFieldOrders;

  get(key: YjsDatabaseKey.row_orders): YDatabaseRowOrders;

  /// Present only on an anchored view. Read it through `database-yjs/row-placements-doc.ts`.
  get(key: YjsDatabaseKey.row_placements): YDatabaseRowPlacements | undefined;

  get(key: YjsDatabaseKey.calculations): YDatabaseCalculations;

  get(key: YjsDatabaseKey.is_inline): boolean;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.embedded): boolean;

  /// Absent unless the view is a dashboard-owned widget view (WP05) or chose how records open (WP13).
  get(key: YjsDatabaseKey.dashboard_owner | YjsDatabaseKey.open_pages_in): string | undefined;
}

export type YDatabaseFieldOrders = Y.Array<{ id: FieldId }>; // [ { id: FieldId } ]

export type YDatabaseRowOrders = Y.Array<{
  id: RowId;
  height: number;
  is_deleted?: boolean;
}>; // [ { id: RowId, height: number, is_deleted?: boolean } ]

/// row id -> { a: anchor row id, or '' for the start slot, p: order key }
export type YDatabaseRowPlacements = Y.Map<{ a: string; p: Uint8Array }>;

export type YDatabaseGroups = Y.Array<YDatabaseGroup>;

export type YDatabaseFilters = Y.Array<YDatabaseFilter>;

export type YDatabaseSorts = Y.Array<YDatabaseSort>;

export type YDatabaseCalculations = Y.Array<YDatabaseCalculation>;

export type SortId = string;

export type GroupId = string;

export interface YDatabaseLayoutSettings extends Y.Map<unknown> {
  // DatabaseViewLayout.Grid
  get(key: '0'): YDatabaseGridLayoutSetting;

  // DatabaseViewLayout.Board
  get(key: '1'): YDatabaseBoardLayoutSetting;

  // DatabaseViewLayout.Calendar
  get(key: '2'): YDatabaseCalendarLayoutSetting;

  // DatabaseViewLayout.Chart
  get(key: '3'): YDatabaseChartLayoutSetting;

  // DatabaseViewLayout.List
  get(key: '4'): YDatabaseListLayoutSetting;

  // DatabaseViewLayout.Gallery
  get(key: '5'): YDatabaseGalleryLayoutSetting;

  // DatabaseViewLayout.Timeline
  get(key: '8'): YDatabaseTimelineLayoutSetting;

  // DatabaseViewLayout.Dashboard
  get(key: '9'): YDatabaseDashboardLayoutSetting;
}

export interface YDatabaseGridLayoutSetting extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.hide_empty_groups): boolean;
}

export interface YDatabaseBoardLayoutSetting extends Y.Map<unknown> {
  get(
    key: YjsDatabaseKey.hide_ungrouped_column | YjsDatabaseKey.hide_empty_groups | YjsDatabaseKey.collapse_hidden_groups
  ): boolean;
  get(key: YjsDatabaseKey.shown_empty_group_ids): string[];
  /// Written by desktop too; absent means false.
  get(key: YjsDatabaseKey.show_color_columns): boolean | undefined;
  /// `{ type, field_id }`, parsed by its reader.
  get(key: YjsDatabaseKey.group_calculation): unknown;
}

export interface YDatabaseCalendarLayoutSetting extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.field_id): string;
  get(
    key:
      | YjsDatabaseKey.first_day_of_week
      | YjsDatabaseKey.first_day_of_week_v2
      | YjsDatabaseKey.layout_ty
      | YjsDatabaseKey.day_count
      | YjsDatabaseKey.number_of_days
  ): number | bigint | null | undefined;

  get(key: YjsDatabaseKey.show_week_numbers | YjsDatabaseKey.show_weekends): boolean;
}

/// Same keys as the calendar setting (`layout_ty`, `first_day_of_week_v2`) plus
/// the timeline-only `show_table` and optional field bindings.
export interface YDatabaseTimelineLayoutSetting extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.field_id): string;
  get(
    key: YjsDatabaseKey.dependency_field_id | YjsDatabaseKey.progress_field_id | YjsDatabaseKey.end_field_id
  ): string | undefined;
  get(
    key:
      | YjsDatabaseKey.layout_ty
      | YjsDatabaseKey.first_day_of_week
      | YjsDatabaseKey.first_day_of_week_v2
      | YjsDatabaseKey.dependency_shift_ty
      | YjsDatabaseKey.dependency_direction
  ): number | bigint | null | undefined;
  get(
    key: YjsDatabaseKey.show_table | YjsDatabaseKey.avoid_weekends | YjsDatabaseKey.hide_empty_groups
  ): boolean | undefined;
  get(key: YjsDatabaseKey.table_field_ids | YjsDatabaseKey.dependency_links): unknown;
}

/// Dashboard state: `rows` and `global_filters` are plain JSON values (arrays of
/// objects) so Yrs reads them as nested `Any`; see `dashboard-layout.ts`.
export interface YDatabaseDashboardLayoutSetting extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.dashboard_rows | YjsDatabaseKey.dashboard_global_filters): unknown;
  get(key: YjsDatabaseKey.show_widget_titles | YjsDatabaseKey.show_icons_in_heading): boolean | undefined;
}

/// Chart state uses collab's snake_case keys; charts saved by earlier web
/// builds carry the camelCase ones instead (see `chart.type.ts`).
export interface YDatabaseChartLayoutSetting extends Y.Map<unknown> {
  get(
    key: 'chart_type' | 'aggregation_type' | 'date_condition' | 'chartType' | 'aggregationType' | 'dateCondition'
  ): number | bigint | undefined;
  // The enum keys below are those of `chart-extended-settings.ts`; readers validate every value (`layout-codec.ts`).
  get(
    key:
      | 'x_field_id'
      | 'y_field_id'
      | 'xFieldId'
      | 'yFieldId'
      | 'numberFormat'
      | 'titleText'
      | YjsDatabaseKey.color_theme
      | YjsDatabaseKey.legend_position
      | YjsDatabaseKey.x_sort
      | YjsDatabaseKey.x_text_grouping
      | YjsDatabaseKey.number_color
      | YjsDatabaseKey.group_by_field_id
      | YjsDatabaseKey.group_style
  ): string | undefined;
  get(
    key:
      | 'show_empty_values'
      | 'showEmptyValues'
      | 'cumulative'
      | YjsDatabaseKey.show_data_labels
      | YjsDatabaseKey.show_title
  ): boolean | undefined;
  get(
    key:
      | YjsDatabaseKey.decimal_places
      | YjsDatabaseKey.x_number_bucket_size
      | YjsDatabaseKey.x_number_bucket_min
      | YjsDatabaseKey.x_number_bucket_max
      | YjsDatabaseKey.group_by_date_condition
  ): number | bigint | null | undefined;
  get(
    key: YjsDatabaseKey.x_manual_order | YjsDatabaseKey.hidden_groups | YjsDatabaseKey.number_conditional_color
  ): unknown;
}

export interface YDatabaseListLayoutSetting extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.display_mode | YjsDatabaseKey.card_width): number;
  get(key: YjsDatabaseKey.visible_field_ids): string[];
  get(key: YjsDatabaseKey.group_field_id): string | undefined;
  get(
    key:
      | YjsDatabaseKey.show_cover
      | YjsDatabaseKey.show_icon
      | YjsDatabaseKey.show_field_names
      | YjsDatabaseKey.hide_empty_groups
  ): boolean;
}

export enum GalleryCardSize {
  Small = 0,
  Medium = 1,
  Large = 2,
}

export enum GalleryCardPreview {
  PageCover = 0,
  PageContent = 1,
  FilesAndMedia = 2,
}

export interface GalleryLayoutSettings {
  showCover: boolean;
  fitImage: boolean;
  cardSize: GalleryCardSize;
  cardWidth: number;
  cardPreview: GalleryCardPreview;
  coverFieldId?: string;
}

export interface YDatabaseGalleryLayoutSetting extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.card_size | YjsDatabaseKey.card_width | YjsDatabaseKey.card_preview): number;
  get(key: YjsDatabaseKey.show_cover | YjsDatabaseKey.fit_image | YjsDatabaseKey.hide_empty_groups): boolean;
  get(key: YjsDatabaseKey.cover_field_id): string | undefined;
}

export interface YDatabaseGroup extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.id): GroupId;

  get(key: YjsDatabaseKey.field_id): FieldId;

  get(key: YjsDatabaseKey.type): number | string;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.content): string; // "{"hide_empty":false,"condition":2}"

  get(key: YjsDatabaseKey.groups): YDatabaseGroupColumns;

  get(key: YjsDatabaseKey.collapsed_group_ids): Y.Array<string> | string[] | undefined;
}

export type YDatabaseGroupColumns = Y.Array<YDatabaseGroupColumn>;

export interface YDatabaseGroupColumn extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.id): string;

  get(key: YjsDatabaseKey.visible): boolean;

  get(key: YjsDatabaseKey.group_color): string | undefined;
}

export interface YDatabaseSort extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.id): SortId;

  get(key: YjsDatabaseKey.field_id): FieldId;

  get(key: YjsDatabaseKey.condition): string;
}

export type FilterId = string;

export interface YDatabaseFilter extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.id): FilterId;

  get(key: YjsDatabaseKey.field_id): FieldId;

  get(key: YjsDatabaseKey.type | YjsDatabaseKey.condition | YjsDatabaseKey.content | YjsDatabaseKey.filter_type): string;

  get(key: YjsDatabaseKey.rollup_target_type): number | bigint | string | undefined;

  get(key: YjsDatabaseKey.rollup_meta): unknown;

  get(key: YjsDatabaseKey.children): YDatabaseFilters | YDatabaseFilter[] | undefined;
}

export interface YDatabaseCalculation extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.field_id): FieldId;

  get(key: YjsDatabaseKey.id | YjsDatabaseKey.cv): string;

  get(key: YjsDatabaseKey.type): string | number;

  get(key: YjsDatabaseKey.calculation_value): string | number | undefined;
}

export interface YDatabaseFieldSettings extends Y.Map<unknown> {
  get(key: FieldId): YDatabaseFieldSetting;
}

export interface YDatabaseFieldSetting extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.visibility): string;

  get(key: YjsDatabaseKey.wrap): boolean;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.width): string;
}

/// Per-view form-builder overrides. Mirrors the collab struct
/// `FormFieldSettingsByFieldIdMap` in
/// `libs/collab/src/database/views/form_field_settings.rs` —
/// keys are field ids, values are the `FormFieldSettings` map. The
/// map stores projection overrides. Without the `__form_decided__`
/// sentinel, legacy opt-out semantics include each view field by default;
/// with the sentinel, builder opt-in semantics require an explicit included
/// entry. Entries render in `order` ascending, with view field order as the
/// stable tie-break. `__form_description__` carries form-level text; readers
/// must skip both sentinels when projecting per-question entries.
export interface YDatabaseFormFieldSettings extends Y.Map<unknown> {
  // The value type is intentionally a permissive `Y.Map<unknown>` rather
  // than a typed `YDatabaseFormFieldSetting` because the per-key set is
  // small enough that callers reach for `get(string)` directly and the
  // typed-overload pattern doesn't pay off here.
  get(key: string): Y.Map<unknown> | undefined;
}

export interface YDatabaseMetas extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.iid): string;
  get(key: YjsDatabaseKey.schema_version): string | number;
  get(key: YjsDatabaseKey.row_templates | YjsDatabaseKey.default_row_template): string | undefined;
}

export interface YDatabaseFields extends Y.Map<YDatabaseField> {
  get(key: FieldId): YDatabaseField;
}

export interface YDatabaseField extends Y.Map<unknown> {
  get(key: YjsDatabaseKey.name): string;

  get(key: YjsDatabaseKey.id): FieldId;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.icon): string;

  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.type): string;

  get(key: YjsDatabaseKey.type_option): YDatabaseFieldTypeOption;

  get(key: YjsDatabaseKey.is_primary): boolean;

  get(key: YjsDatabaseKey.created_at | YjsDatabaseKey.last_modified): LastModified;
}

export interface YDatabaseFieldTypeOption extends Y.Map<unknown> {
  // key is the field type
  get(key: string): YMapFieldTypeOption;
}

export interface YMapFieldTypeOption extends Y.Map<unknown> {
  // single select, Multi select, File media
  get(
    key:
      | YjsDatabaseKey.content
      | YjsDatabaseKey.relation_field_id
      | YjsDatabaseKey.target_field_id
      | YjsDatabaseKey.condition_value
  ): string;

  get(
    key:
      | YjsDatabaseKey.reciprocal_field_id
      | YjsDatabaseKey.reciprocal_field_name
      | YjsDatabaseKey.time_format
      | YjsDatabaseKey.date_format
      | YjsDatabaseKey.rollup_show_as_color
      | YjsDatabaseKey.property_id
  ): string | undefined;

  // Relation
  get(key: YjsDatabaseKey.database_id): DatabaseId;

  get(key: YjsDatabaseKey.is_two_way | YjsDatabaseKey.include_time): boolean;

  get(
    key:
      | YjsDatabaseKey.source_limit
      | YjsDatabaseKey.target_limit
      | YjsDatabaseKey.rollup_show_as_type
      | YjsDatabaseKey.rollup_show_as_divisor
      | YjsDatabaseKey.previous_field_type
  ): number | undefined;

  get(key: YjsDatabaseKey.calculation_type | YjsDatabaseKey.show_as): number;

  get(key: YjsDatabaseKey.rollup_show_as_show_number): boolean | undefined;

  // Number
  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.format): string;

  // Formula
  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.expression): string | undefined;

  // AI Translate
  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.auto_fill): boolean;

  get(key: YjsDatabaseKey.language): bigint;

  // Person
  // eslint-disable-next-line @typescript-eslint/unified-signatures
  get(key: YjsDatabaseKey.is_single_select | YjsDatabaseKey.disable_notification): boolean;

  get(key: YjsDatabaseKey.persons): string | unknown[] | undefined;
}

export enum Types {
  Document = 0,
  Database = 1,
  WorkspaceDatabase = 2,
  Folder = 3,
  DatabaseRow = 4,
  UserAwareness = 5,
  Empty = 6,
}

export enum CollabOrigin {
  // from local changes
  Local = 'local',
  // from remote changes and never sync to remote.
  Remote = 'remote',
  // from local changes manually applied to Yjs
  LocalManual = 'local_manual',
  // Inline-comment metadata is intentionally excluded from text undo history.
  // Writable editors still send this origin through normal collaboration.
  InlineComment = 'inline_comment',
  // Read-and-comment users cannot publish ordinary document updates. Their
  // anchor-only update is persisted by the inline-comment HTTP endpoint, so
  // the collaboration outbox must not enqueue the same update.
  InlineCommentAuthorized = 'inline_comment_authorized',
}

export interface PublishViewPayload extends PublishConfigPatch {
  publish_name?: string;
  visible_database_view_ids?: string[];
}

export interface UploadPublishNamespacePayload {
  old_namespace: string;
  new_namespace: string;
}

export const layoutMap = {
  [ViewLayout.Document]: 'document',
  [ViewLayout.Grid]: 'grid',
  [ViewLayout.Board]: 'board',
  [ViewLayout.Calendar]: 'calendar',
  [ViewLayout.Chart]: 'chart',
  [ViewLayout.List]: 'list',
  [ViewLayout.Gallery]: 'gallery',
  [ViewLayout.Feed]: 'feed',
  [ViewLayout.Form]: 'form',
  [ViewLayout.Timeline]: 'timeline',
  [ViewLayout.Dashboard]: 'dashboard',
};

export const databaseLayoutMap = {
  [DatabaseViewLayout.Grid]: 'grid',
  [DatabaseViewLayout.Board]: 'board',
  [DatabaseViewLayout.Calendar]: 'calendar',
  [DatabaseViewLayout.Chart]: 'chart',
  [DatabaseViewLayout.List]: 'list',
  [DatabaseViewLayout.Gallery]: 'gallery',
  [DatabaseViewLayout.Feed]: 'feed',
  [DatabaseViewLayout.Form]: 'form',
  [DatabaseViewLayout.Timeline]: 'timeline',
  [DatabaseViewLayout.Dashboard]: 'dashboard',
};

export enum FontLayout {
  small = 'small',
  normal = 'normal',
  large = 'large',
}

export enum LineHeightLayout {
  small = 'small',
  normal = 'normal',
  large = 'large',
}

export interface ViewMetaIcon {
  ty: number;
  value: string;
}

export interface ViewInfo {
  view_id: string;
  name: string;
  icon: ViewMetaIcon | null;
  extra: string | null;
  layout: number;
  created_at: string;
  created_by: string;
  last_edited_time: string;
  last_edited_by: string;
  child_views: ViewInfo[] | null;
}

export interface PublishViewMetaData {
  view: ViewInfo;
  child_views: ViewInfo[];
  ancestor_views: ViewInfo[];
}

export type AppendBreadcrumb = (view?: View) => void;

export type CreateRow = (rowKey: string, options?: { forceSync?: boolean }) => Promise<YDoc>;
/** Retained callers own one sync reference and must schedule its cleanup. */
export type BindViewSync = (doc: YDoc, options?: { retain?: boolean }) => SyncContext | null;
export interface LoadViewOptions {
  /** Cancels this consumer; other readers of a shared database keep loading. */
  signal?: AbortSignal;
  databaseId?: string | null;
  /** Load only the canonical database collab, without page-view row_data. */
  databaseMetadataOnly?: boolean;
  /** Embedded views share the database doc without taking over its page identity or sync binding. */
  preserveViewMetadata?: boolean;
  forceFetch?: boolean;
}

export type LoadView = (
  viewId: string,
  isSubDocument?: boolean,
  loadAwareness?: boolean,
  options?: LoadViewOptions
) => Promise<YDoc>;

export interface LoadRowDocumentOptions {
  /** Read only a hydrated local row body. A cache miss returns null without making a request. */
  localOnly?: boolean;
  maxAttempts?: number;
  /** Require a successful server fetch instead of falling back to local cached content. */
  requireServerFetch?: boolean;
  rowDocumentSource?: RowDocumentSourcePayload;
}

export type LoadRowDocument = (documentId: string, options?: LoadRowDocumentOptions) => Promise<YDoc | null>;

export interface LoadViewMetaOptions {
  /** Resolve display fields from the flat workspace metadata index when possible. */
  metadataOnly?: boolean;
  /**
   * Bypass the materialized outline, rendered trash list, and service caches. Metadata-only callers
   * refresh through the shared flat resolver; full callers retain the direct
   * response's immediate children for navigation and recovery flows.
   */
  authoritative?: boolean;
}

export type LoadViewMeta = (
  viewId: string,
  onChange?: (meta: View | null) => void,
  options?: LoadViewMetaOptions
) => Promise<View | null>;

export type DatabaseRelations = Record<DatabaseId, ViewId>;

export interface Workspace {
  icon: string;
  id: string;
  name: string;
  memberCount: number;
  owner?: {
    uid: number;
    name: string;
  };
  databaseStorageId: string;
  createdAt: string;
  role?: Role;
}

export interface UserWorkspaceInfo {
  userId: string;
  selectedWorkspace: Workspace;
  workspaces: Workspace[];
}

export interface SpaceView {
  id: string;
  extra: string | null;
  name: string;
  isPrivate: boolean;
}

export interface FolderView {
  id: string;
  icon: string | null;
  extra: string | null;
  name: string;
  isSpace: boolean;
  isPrivate: boolean;
  children: FolderView[];
  accessLevel?: AccessLevel;
  // Optional for backward compatibility: servers older than the
  // return_workspace_id change do not include this field in responses.
  workspaceId?: string;
}

export enum AuthProvider {
  GOOGLE = 'google',
  APPLE = 'apple',
  GITHUB = 'github',
  DISCORD = 'discord',
  PASSWORD = 'password',
  MAGIC_LINK = 'magic_link',
  SAML = 'saml',
  PHONE = 'phone',
  EMAIL = 'email',
  LDAP = 'ldap',
}

/**
 * Marks an identifier as belonging to an admin-registered provider rather than
 * one of the built-in `AuthProvider` members. The single runtime source of
 * truth — `CustomAuthProviderId` below has to repeat the literal because a
 * template literal type cannot reference a value.
 */
export const CUSTOM_PROVIDER_PREFIX = 'custom:';

/**
 * A custom OAuth/OIDC provider registered in the admin console. The identifier
 * is chosen per deployment, so unlike the providers above it cannot be an enum
 * member — the server names it and the client passes it straight back to
 * `/authorize?provider=`.
 */
export type CustomAuthProviderId = `custom:${string}`;

export type LoginProviderId = AuthProvider | CustomAuthProviderId;

/**
 * Display name an admin gave a custom provider. Sent alongside the identifier
 * so the login button can show "Okta Production" rather than a prettified
 * "Okta Prod" guessed from the identifier.
 *
 * `name` is empty when the server sent none; callers derive a label from the
 * identifier in that case rather than showing the raw identifier.
 */
export interface CustomAuthProvider {
  identifier: CustomAuthProviderId;
  name: string;
}

/**
 * An enabled LDAP connection advertised by AppFlowy Cloud.
 *
 * The id is sent back with the credential request so deployments with multiple
 * directories do not have to guess which connection should authenticate the
 * user. The name is chosen by the administrator and is safe to show at login.
 */
export interface LdapAuthProvider {
  id: string;
  name: string;
}

export function isCustomAuthProviderId(provider: LoginProviderId): provider is CustomAuthProviderId {
  return provider.startsWith(CUSTOM_PROVIDER_PREFIX);
}

/**
 * What the server says this deployment offers.
 *
 * `customProviders` carries the display names for the `custom:` entries in
 * `providers`. Older servers omit it, so callers must tolerate it being empty
 * and fall back to labelling a provider from its identifier.
 *
 * `ldapProviders` carries connection-specific choices. Older servers only
 * advertise the flat `ldap` provider, so an empty list means the client should
 * keep the legacy generic LDAP choice.
 */
export interface LoginProviders {
  providers: LoginProviderId[];
  customProviders: CustomAuthProvider[];
  ldapProviders: LdapAuthProvider[];
}

export interface User {
  email: string | null;
  name: string | null;
  uid: string;
  /** Exact lossless UID for automatic attribution, or null for a lossy legacy response. */
  attributionUid?: string | null;
  avatar: string | null;
  uuid: string;
  latestWorkspaceId: string;
  metadata?: Record<string, unknown>;
}

export interface DuplicatePublishView {
  workspaceId: string;
  spaceViewId: string;
  collabType: Types;
  viewId: string;
}

export interface DuplicatePublishViewResponse {
  viewId: string;
  /** Mapping of database_id -> list of view_ids for databases created during duplication */
  databaseMappings: Record<string, string[]>;
}

export enum ViewIconType {
  Emoji = 0,
  URL = 1,
  Icon = 2,
}

export interface ViewIcon {
  ty: ViewIconType;
  value: string;
}

export enum SpacePermission {
  Public = 0,
  Private = 1,
}

/**
 * Structured space visibility as emitted by the server.
 *
 * Public: every non-guest workspace member is implicitly a space member with
 * `member_default_access_level` (workspace owners get `owner_access_level`);
 * the roster is derived from the workspace and read-only.
 * Private: only explicit members can access the space.
 * Custom: explicitly managed membership with three audiences. Space owners
 * (people or groups with the owner role) hold `owner_access_level`, space
 * members (people or groups with the member role) all share
 * `member_default_access_level`, and every other non-guest workspace member
 * ("everyone else") receives `everyone_else_access_level`. Either collective
 * level may be `null` (No access). Membership does not follow later workspace
 * membership or role changes.
 *
 * The server also accepts the legacy wire values `default`/`open` (Public)
 * and `closed` (Private) on input but only ever emits these three. It may
 * introduce further values later: treat any unknown value as public-like for
 * display, and pass it through unchanged when saving.
 */
export enum SpaceVisibility {
  Public = 'public',
  Private = 'private',
  Custom = 'custom',
}

/**
 * Collapse the retired legacy wire values onto their modern equivalents:
 * `default`/`open` → Public, `closed` → Private. A server that predates the
 * public/private rework still emits them, and they must select the matching
 * card instead of reading as an unknown type. Any other unknown value is kept
 * verbatim so a newer server's future visibility is never rewritten on save.
 */
export function normalizeKnownLegacySpaceVisibility(visibility: SpaceVisibility): SpaceVisibility {
  switch (visibility as unknown as string) {
    case 'default':
    case 'open':
      return SpaceVisibility.Public;
    case 'closed':
      return SpaceVisibility.Private;
    default:
      return visibility;
  }
}

/**
 * Map a structured visibility onto the legacy binary `space_permission` used by
 * `POST /space` and `PATCH /space/{id}`: Private is 1, everything else
 * (Public, Custom, unknown values) is 0.
 */
export function legacySpacePermission(visibility: SpaceVisibility): SpacePermission {
  return visibility === SpaceVisibility.Private ? SpacePermission.Private : SpacePermission.Public;
}

/**
 * Whether the legacy binary `space_permission` expresses this visibility
 * losslessly. Only Public and Private do; Custom (and any unknown value) needs
 * the structured space endpoints and must never be silently downgraded.
 */
export function isLegacyCompatibleSpaceVisibility(visibility: SpaceVisibility): boolean {
  return visibility === SpaceVisibility.Public || visibility === SpaceVisibility.Private;
}

export enum SpaceMemberRole {
  Owner = 'owner',
  Member = 'member',
}

export enum SpaceInvitePolicy {
  OwnersOnly = 'owners_only',
  MembersAndOwners = 'members_and_owners',
}

export enum SpaceSidebarEditPolicy {
  OwnersOnly = 'owners_only',
  MembersAndOwners = 'members_and_owners',
}

export interface SpaceSecuritySettings {
  disable_guests: boolean;
  disable_public_links: boolean;
  disable_export: boolean;
}

export interface SpacePermissionSettings {
  visibility: SpaceVisibility;
  owner_access_level: AccessLevel;
  /**
   * Collective access for space members. Public: every non-guest workspace
   * member. Private: the default for newly added explicit members. Custom:
   * every explicit person or group member; `null` (No access) is only valid
   * for custom spaces.
   */
  member_default_access_level: AccessLevel | null;
  /**
   * Custom spaces only: access for workspace members who are neither space
   * owners nor space members ("everyone else"); `null` means No access. The
   * server ignores it for public and private spaces and always emits `null`
   * there. Older servers omit the field entirely.
   */
  everyone_else_access_level?: AccessLevel | null;
  invite_policy: SpaceInvitePolicy;
  sidebar_edit_policy: SpaceSidebarEditPolicy;
  invite_link_enabled: boolean;
  security: SpaceSecuritySettings;
}

export interface StructuredSpace {
  view_id: string;
}

export interface UpdateStructuredSpacePayload {
  name?: string;
  space_icon?: string;
  space_icon_color?: string;
  permission?: SpacePermissionSettings;
}

export interface SpacePermissionResponse {
  space_id: string;
  permission: SpacePermissionSettings;
  current_user_access_level?: AccessLevel | null;
  can_manage_space: boolean;
  can_manage_members: boolean;
  can_invite_members: boolean;
  can_edit_sidebar: boolean;
  explicit_member_count: number;
}

export interface SpaceListItem {
  space_id: string;
  name: string;
  permission: SpacePermissionSettings;
  current_user_access_level?: AccessLevel | null;
  explicit_member_count: number;
  is_explicit_member: boolean;
  can_leave: boolean;
}

export interface Spaces {
  spaces: SpaceListItem[];
}

export interface SpaceMember {
  uid: string;
  email?: string | null;
  name?: string | null;
  role: SpaceMemberRole;
  access_level: AccessLevel;
  source: string;
  /** The member's workspace role, shown under the name ("Workspace owner"). */
  workspace_role?: Role;
}

export interface WorkspaceGroupSpacePermission {
  group_id: string;
  name: string;
  role: SpaceMemberRole;
  access_level: AccessLevel;
  member_count: number;
  source: string;
}

export type PageSharingMode = 'inherit' | 'copy' | 'restricted';

export interface InheritedPermissionChange {
  target: { group_id: string } | { email: string };
  access_level: AccessLevel | null;
}

export interface PageSharingSettings {
  direct_grants?: { group_ids: string[]; emails: string[] };
  mode: PageSharingMode;
  parent_name: string | null;
  version: string;
  can_manage: boolean;
  has_exceptions: boolean;
  space_defaults_blocked: boolean;
  changes?: Array<{ name: string; email: string; before: AccessLevel | null; after: AccessLevel | null }>;
}

export interface WorkspaceGroupViewPermission {
  /** Only present for a removable group inherited from a Custom space. */
  inherited_space_id?: string;
  group_id: string;
  name: string;
  access_level: AccessLevel;
  member_count: number;
  source: string;
}

export interface SpaceMembers {
  members: SpaceMember[];
  groups: WorkspaceGroupSpacePermission[];
}

export interface AddSpaceMemberPayload {
  uid: string;
  role: SpaceMemberRole;
  access_level: AccessLevel;
}

export interface UpdateSpaceMemberPayload {
  role?: SpaceMemberRole;
  access_level?: AccessLevel;
}

export interface AddSpaceGroupPermissionPayload {
  role: SpaceMemberRole;
  access_level: AccessLevel;
}

export interface WorkspaceGroup {
  group_id: string;
  name: string;
  member_count: number;
  /** `scim` groups are owned by the external directory and are read-only. */
  source?: string;
}

export interface WorkspaceGroups {
  groups: WorkspaceGroup[];
}

export interface CreateWorkspaceGroupPayload {
  name: string;
}

export interface UpdateWorkspaceGroupPayload {
  name: string;
}

export interface WorkspaceGroupMember {
  uid: string;
  email?: string | null;
  name?: string | null;
}

export interface WorkspaceGroupMembers {
  members: WorkspaceGroupMember[];
}

export interface AddWorkspaceGroupMemberPayload {
  uid: string;
}

/**
 * Represents the space info of a view.
 * Aligned with Desktop/Flutter `SpaceInfo` struct.
 *
 * Two view types are supported:
 * - Space view: A view associated with space info. Parent view that can contain normal views.
 *   Child views inherit the space's permissions.
 * - Normal view: Cannot contain space views and has no direct permission controls.
 */
export interface SpaceInfo {
  /** Whether the view is a space view. */
  is_space: boolean;

  /** The permission of the space view. Defaults to SpacePermission.Public if not set. */
  space_permission?: SpacePermission;

  /** The created time of the space view (timestamp). */
  space_created_at?: number;

  /** Whether this space retains a home document at its own view ID. */
  has_space_home_page?: boolean;

  /** The space icon. If not set, uses the default icon. */
  space_icon?: string;

  /** The space icon color. Should be a valid hex color code: 0xFFA34AFD */
  space_icon_color?: string;

  /** Whether this is a hidden space. */
  is_hidden_space?: boolean;
}

/**
 * Information about a database view stored in the `extra` JSON field.
 * Aligned with Desktop/Flutter `DatabaseViewExtra` struct.
 * Used to track database container views and their children.
 */
export interface DatabaseViewExtra {
  /** A dedicated source database keeps its kind on the folder container. */
  database_kind?: string;

  /** Database heading mentions. The envelope is valid only while its text matches the page name. */
  title_rich_text?: string;

  /** The database_id that this view is linked to. */
  database_id?: string;

  /**
   * Whether this view is a database container (sidebar entry point).
   * Container views are folder-like views that hold actual database views as children.
   * When opening a container, the app should auto-select the first child view.
   */
  is_database_container?: boolean;

  /**
   * Whether this view is embedded/inline (created inside a document).
   * Aligned with Desktop/Flutter and server-side `EXTRA_KEY_EMBEDDED`.
   */
  embedded?: boolean;

  /**
   * The dashboard view that owns this view as one of its widgets. Owned views
   * are hidden from the database's view tabs; this folder extra is the
   * authoritative copy, mirrored on the database view map (WP05).
   */
  dashboard_owner?: string;

  /** A dashboard source can have a grid layout without being a selectable tab. */
  linked_dashboard_source?: boolean;

  /** Folder ID of the Responses grid created alongside this Form. */
  form_responses_view_id?: string;
}

/**
 * View cover configuration.
 */
export interface ViewCover {
  type: CoverType;
  value: string;
  offset?: number;
}

/**
 * Combined view extra data.
 * This is the union of all extra types that can be stored in a view's extra field.
 * The extra field is a JSON blob that may contain any combination of these properties.
 */
/**
 * Source ids of the database row a row-document view was materialized from.
 * Mirrors the server's `{"row_document":{"source":{...}}}` extra JSON written
 * by POST /orphaned-view with `row_document_source`.
 */
export interface RowDocumentSourceExtra {
  database_id?: string;
  database_view_id?: string;
  row_id?: string;
}

export interface ViewExtra extends SpaceInfo, DatabaseViewExtra {
  /** Page width shared with Desktop; absent means the client's default. */
  document_width?: import('./document-width').DocumentWidth;

  /** Whether this view is pinned. */
  is_pinned?: boolean;

  /** The view's cover image/color configuration. */
  cover?: ViewCover;

  /** Present on materialized row-document (row page) views. */
  row_document?: {
    source?: RowDocumentSourceExtra;
  };

  /** Desktop's marker for an orphan document that backs a database row template. */
  database_row_template?: boolean;
  /** Owning database view for a template document (paired with `database_row_template`). */
  database_view_id?: string;
  /** Owning row-template id for a template document (paired with `database_row_template`). */
  template_id?: string;
}

export interface View {
  folder_rid?: string;
  view_id: string;
  name: string;
  icon: ViewIcon | null;
  layout: ViewLayout;
  extra: ViewExtra | null;
  children: View[];
  has_children?: boolean;
  /** Authoritative space marker returned by newer folder-view APIs. */
  is_space?: boolean;
  /** Creator UID. Legacy cached JSON may contain a rounded number. */
  created_by?: string | number | null;
  is_published: boolean;
  is_private: boolean;
  /** Whether this view is currently in the user's favorites. Synced via the folder. */
  is_favorite?: boolean;
  /** Favorite-section pin state returned by the favorites endpoint. */
  is_pinned?: boolean;
  /** Whether the page is locked (read-only) for everyone until unlocked. Synced via the folder. */
  is_locked?: boolean;
  last_edited_time?: string;
  favorited_at?: string;
  /** Server timestamp of this trash entry, distinct from the page's edit time. */
  deleted_at?: string;
  last_viewed_at?: string;
  created_at?: string;
  database_relations?: DatabaseRelations;
  publish_name?: string;
  publish_timestamp?: string;
  parent_view_id?: string;
  access_level?: AccessLevel;
  workspace_id?: string;
}

export interface PublishConfig {
  comments_enabled: boolean;
  duplicate_enabled: boolean;
  /**
   * Whether the publisher allows search engines and AI crawlers to index the
   * page (server-rendered body, no noindex). Not yet sent by AppFlowy-Cloud;
   * the web server treats anything other than a real boolean as "not set".
   * See doc/PUBLISH_SSR.md.
   */
  indexing_enabled?: boolean;
}

export type PublishConfigPatch = Partial<PublishConfig>;

export interface UpdatePublishConfigPayload extends PublishConfigPatch {
  publish_name?: string;
  view_id: string;
}

export interface Invitation {
  invite_id: string;
  workspace_id: string;
  workspace_name: string;
  inviter_email: string;
  inviter_name: string;
  inviter_icon: string;
  workspace_icon: string;
  member_count: number;
  status: 'Accepted' | 'Pending';
}

export interface GuestInvitation {
  workspace_id: string;
  workspace_name: string;
  workspace_icon_url: string;
  view_id: string;
  page_name: string;
  is_existing_member: boolean;
}

export interface GuestConversionCodeInfo {
  workspace_name: string;
  requester_avatar?: string;
  requester_name: string;
  workspace_icon_url?: string;
  member_count: number;
  guest_name: string;
  guest_is_already_a_member: boolean;
}

export enum CoverType {
  NormalColor = 'color',
  GradientColor = 'gradient',
  BuildInImage = 'built_in',
  CustomImage = 'custom',
  LocalImage = 'local',
  UpsplashImage = 'unsplash',
  None = 'none',
}

export enum RowCoverType {
  ColorCover = 0,
  FileCover = 1,
  AssetCover = 2,
  GradientCover = 3,
}

export enum UIVariant {
  Publish = 'publish',
  App = 'app',
  Recent = 'recent',
  Favorite = 'favorite',
}

export interface AFWebUser {
  uuid: string;
  name: string;
  avatarUrl: string | null;
}

export enum RequestAccessInfoStatus {
  Pending = 0,
  Accepted = 1,
  Rejected = 2,
}

export enum Role {
  Owner = 'Owner',
  Member = 'Member',
  Guest = 'Guest',
}

export interface WorkspaceMember {
  uid?: string;
  name: string;
  email: string;
  avatar_url: string;
  role: Role;
  joined_at?: string | null;
  is_pending_invitation?: boolean;
}

export interface GetRequestAccessInfoResponse {
  request_id: string;
  workspace: Workspace;
  requester: AFWebUser & {
    email: string;
  };
  view: View;
  status: RequestAccessInfoStatus;
}

export enum SubscriptionPlan {
  Free = 'free',
  Pro = 'pro',
  Team = 'team',
  AIMax = 'ai_max',
}

export enum SubscriptionInterval {
  Month = 'month',
  Year = 'year',
}

export interface Subscription {
  currency: string;
  plan: SubscriptionPlan;
  price_cents: number;
  recurring_interval: SubscriptionInterval;
}

export type Subscriptions = Subscription[];

/** Stripe subscription lifecycle states as reported by the billing service. */
export enum SubscriptionStatus {
  Active = 'active',
  Canceled = 'canceled',
  Incomplete = 'incomplete',
  IncompleteExpired = 'incomplete_expired',
  PastDue = 'past_due',
  Paused = 'paused',
  Trialing = 'trialing',
  Unpaid = 'unpaid',
}

/** One workspace subscription from `GET /billing/api/v1/subscription-status/{workspace_id}`. */
export interface WorkspaceSubscriptionStatus {
  workspace_id: string;
  workspace_plan: SubscriptionPlan | 'ai_local';
  recurring_interval: SubscriptionInterval;
  subscription_status: SubscriptionStatus;
  subscription_quantity: number;
  /** Unix seconds when a canceled subscription ends; `null` while it still renews. */
  cancel_at: number | null;
  /** Unix seconds when the current billing period ends. */
  current_period_end: number;
}

/** `GET /api/workspace/{workspace_id}/usage-and-limit`. Optional fields are absent on older servers. */
export interface WorkspaceUsageAndLimit {
  member_count: number;
  member_count_limit: number;
  storage_bytes: number;
  storage_bytes_limit: number;
  storage_bytes_unlimited: boolean;
  /** Whether storage is being metered. Older gateways omit this display-only signal. */
  storage_usage_available?: boolean;
  single_upload_limit: number;
  single_upload_unlimited: boolean;
  ai_responses_count: number;
  ai_responses_count_limit: number;
  ai_image_responses_count?: number;
  ai_image_responses_count_limit?: number;
  ai_transcription_seconds?: number;
  ai_transcription_seconds_limit?: number;
  local_ai: boolean;
  ai_responses_unlimited: boolean;
}

/** Client-side view of a workspace's subscriptions, mirroring the desktop `WorkspaceSubscriptionInfoPB`. */
export interface WorkspaceSubscriptionInfo {
  /** The workspace plan: Free, Pro or Team. Add-ons never appear here. */
  plan: SubscriptionPlan;
  /** The paid workspace plan's subscription, or `null` on Free. */
  subscription: WorkspaceSubscriptionStatus | null;
  /** Workspace add-on subscriptions (AI Max, AI On-device). */
  addOns: WorkspaceSubscriptionStatus[];
}

/** Widens a literal union so unknown server values still type-check while keeping autocomplete. */
type LooseString = string & Record<never, never>;

/** `plans[].kind` in the billing pricing catalog. */
export type PricingPlanKind = 'workspace_plan' | 'workspace_add_on' | 'account_add_on';

/** `plans[].id` values the billing pricing catalog publishes today. */
export type PricingPlanId = SubscriptionPlan | 'ai_local';

/** Units a `quantity` feature value can carry. Unknown units fall back to `display`. */
export type FeatureValueUnit =
  | 'members'
  | 'guests'
  | 'gb'
  | 'mb'
  | 'days'
  | 'hours'
  | 'images_per_month'
  | 'responses_lifetime'
  | 'images_lifetime'
  | 'workspaces';

/**
 * Typed feature value from the billing pricing catalog. `display` is the
 * server's English fallback and is always present.
 */
export type FeatureValue =
  | { kind: 'unlimited'; display: string }
  | { kind: 'included'; display: string }
  | { kind: 'excluded'; display: string }
  | { kind: 'quantity'; amount: number; unit: FeatureValueUnit | LooseString; display: string }
  | { kind: 'text'; display: string };

export interface PricingPrice {
  interval: SubscriptionInterval;
  /** Total for the interval: a yearly price is the whole year, not per month. */
  price_cents: number;
}

export interface PricingFeature {
  key: string;
  /** English plan-card sentence, e.g. "Unlimited storage". */
  label: string;
  value: FeatureValue;
}

export interface PricingPlan {
  id: PricingPlanId | LooseString;
  kind: PricingPlanKind | LooseString;
  name: string;
  description: string;
  /** Month then year; empty for the free plan. */
  prices: PricingPrice[];
  /** Ordered plan-card bullets. */
  features: PricingFeature[];
}

export interface PricingComparisonRow {
  key: string;
  label: string;
  tooltip: string | null;
  /** Keyed by the `workspace_plan` ids present in `plans`. */
  values: Record<string, FeatureValue>;
}

/** Response of `GET /billing/api/v1/pricing` on the official AppFlowy cloud. */
export interface PricingCatalog {
  version: number;
  currency: string;
  annual_discount_percent: number;
  plans: PricingPlan[];
  comparison: PricingComparisonRow[];
}

export interface UpdatePagePayload {
  name: string;
  icon?: {
    ty: ViewIconType;
    value: string;
  };
  extra?: Partial<ViewExtra>;
  is_locked?: boolean;
}

export interface RowDocumentSourcePayload {
  database_id: string;
  database_view_id: string;
  row_id: string;
}

export type CreateRowDocument = (documentId: string, source?: RowDocumentSourcePayload) => Promise<Uint8Array | null>;

export type PrepareDuplicateRowDocumentSource = () => Promise<void>;

export type DuplicateRowDocument = (
  databaseId: string,
  sourceRowId: string,
  newRowId: string,
  clientDocStateB64?: string,
  prepareSource?: PrepareDuplicateRowDocumentSource
) => Promise<void>;

export interface CreateOrphanedViewPayload {
  document_id: string;
  row_document_source?: RowDocumentSourcePayload;
}

export type ViewMetaCover = ViewCover;

export interface ViewMetaProps {
  /** Disable live verification on snapshots, templates, and public pages. */
  showVerification?: boolean;
  icon?: ViewMetaIcon;
  cover?: ViewMetaCover;
  name?: string;
  viewId?: string;
  parentViewId?: string;
  workspaceId?: string;
  layout?: ViewLayout;
  visibleViewIds?: string[];
  database_relations?: DatabaseRelations;
  extra?: ViewExtra | null;
  readOnly?: boolean;
  updatePage?: (viewId: string, data: UpdatePagePayload) => Promise<void>;
  uploadFile?: (file: File) => Promise<string>;
  updatePageIcon?: (viewId: string, icon: { ty: ViewIconType; value: string }) => Promise<void>;
  updatePageName?: (viewId: string, name: string) => Promise<void>;
  onEnter?: (text: string) => void;
  maxWidth?: number;
  onFocus?: () => void;
}

export interface TextCount {
  words: number;
  characters: number;
}

export interface ViewComponentProps {
  doc: YDoc;
  workspaceId: string;
  readOnly: boolean;
  canComment?: boolean;
  /** Canonical server write permission, independent from locks/mobile UI. */
  canWrite?: boolean;
  /** Only overrides mobile presentation for event actions on unlocked pages. */
  canEditMobileCalendar?: boolean;
  /** Canonical server share-management permission. Never infer this from editability. */
  canShare?: boolean;
  navigateToView?: (viewId: string, blockId?: string) => Promise<void>;
  loadViewMeta?: LoadViewMeta;
  createRow?: CreateRow;
  loadView?: LoadView;
  bindViewSync?: BindViewSync;
  checkIfRowDocumentExists?: (documentId: string) => Promise<boolean>;
  /**
   * Load a row sub-document (document content inside a database row).
   * In app mode: loads from server via authenticated API.
   * In publish mode: loads from published cache.
   */
  loadRowDocument?: LoadRowDocument;
  /**
   * Create a row document on the server (orphaned view).
   * Only available in app mode - not provided in publish mode.
   */
  createRowDocument?: CreateRowDocument;
  duplicateRowDocument?: DuplicateRowDocument;
  viewMeta: ViewMetaProps;
  appendBreadcrumb?: AppendBreadcrumb;
  onRendered?: () => void;
  updatePage?: (viewId: string, data: UpdatePagePayload) => Promise<void>;
  addPage?: (parentId: string, payload: CreatePagePayload) => Promise<CreatePageResponse>;
  deletePage?: (viewId: string) => Promise<void>;
  restorePage?: (viewId: string) => Promise<void>;
  loadTrashViews?: () => Promise<View[]>;
  movePage?: (viewId: string, parentId: string) => Promise<void>;
  duplicatePage?: (viewId: string, options?: DuplicatePageOperationOptions) => Promise<void>;
  openPageModal?: (viewId: string) => void;
  variant?: UIVariant;
  isTemplateThumb?: boolean;
  loadViews?: (variant?: UIVariant) => Promise<View[] | undefined>;
  onWordCountChange?: (viewId: string, props: TextCount) => void;
  uploadFile?: (file: File) => Promise<string>;
  requestInstance?: AxiosInstance | null;
  generateAISummaryForRow?: (payload: GenerateAISummaryRowPayload) => Promise<string>;
  generateAITranslateForRow?: (payload: GenerateAITranslateRowPayload) => Promise<string>;
  loadDatabasePrompts?: (config: PromptDatabaseConfiguration) => Promise<{
    rawDatabasePrompts: DatabasePrompt[];
    fields: DatabasePromptField[];
  }>;
  testDatabasePromptConfig?: (viewId: string) => Promise<{
    config: PromptDatabaseConfiguration;
    fields: DatabasePromptField[];
  }>;
  updatePageIcon?: (viewId: string, icon: { ty: ViewIconType; value: string }) => Promise<void>;
  updatePageName?: (viewId: string, name: string) => Promise<void>;
  currentUser?: User;
  getViewIdFromDatabaseId?: (databaseId: string) => Promise<string | null>;
  loadDatabaseRelations?: (options?: { refresh?: boolean }) => Promise<DatabaseRelations | undefined>;
  scheduleDeferredCleanup?: (objectId: string, delayMs?: number) => void;
  getSubscriptions?: () => Promise<Subscription[]>;
  eventEmitter?: EventEmitter;
  getMentionUser?: (uuid: string) => Promise<MentionablePerson | undefined>;
  searchMentions?: SearchMentions;
  mentionContext?: MentionSearchContext;
  createDatabaseView?: (viewId: string, payload: CreateDatabaseViewPayload) => Promise<CreateDatabaseViewResponse>;
}

export interface CreatePagePayload {
  layout: ViewLayout;
  /** Opt into the server's empty meeting Grid and default row template. */
  database_kind?: 'meeting';
  /** A full-page database in a document has a page link instead of an embedded block. */
  is_embedded?: boolean;
  name?: string;
  page_data?: unknown;
  /** Use a caller-generated view ID. The backend generates one when omitted. */
  view_id?: string;
  /** Insert the new page after this sibling. When omitted the backend prepends. */
  prev_view_id?: string | null;
}

export interface CreatePageResponse {
  view_id: string;
  /** Ordered, user-visible tabs of a newly authored database page. */
  view_ids?: string[];
  container_view_id?: string;
  database_id?: string;
}

export interface UpgradeDatabaseContainerResponse {
  database_id: string;
  container_view_id: string;
  database_view_id: string;
  upgraded: boolean;
}

export interface DatabaseContainerUpgradeStatusResponse {
  eligible: boolean;
  already_upgraded: boolean;
}

export interface DuplicatePageOptions {
  parentViewId?: string;
  openAfterDuplicate?: boolean;
  includeChildren?: boolean;
  suffix?: string;
  source?: number;
}

/** Reuse one compatibility decision across all page copies in an editor gesture. */
export interface DatabaseCopyConfirmation {
  decision?: boolean | Promise<boolean>;
}

export interface DuplicatePageOperationOptions extends DuplicatePageOptions {
  databaseCopyConfirmation?: DatabaseCopyConfirmation;
  /** Registers the created view for cleanup; duplication may still fail after this callback. */
  onDuplicated?: (viewId: string) => void;
  /**
   * Client-only lifecycle hook. Runs after the pre-duplicate collab sync and
   * before the duplicate API request; it is not sent to the server.
   */
  afterPreSync?: () => Promise<void>;
}

export interface CreateDatabaseViewPayload {
  parent_view_id: string;
  /**
   * Insert the new database view after this sibling. When omitted, the
   * backend appends the view to the end of the parent's children.
   */
  prev_view_id?: string;
  database_id: string;
  layout: ViewLayout;
  name?: string;
  /** Whether this view is embedded inside a document (e.g., database block). Defaults to false. */
  embedded?: boolean;
}

export interface CreateDatabaseViewResponse {
  view_id: string;
  database_id: string;
  database_update?: number[];
}

export enum DatabaseCsvImportMode {
  Create = 'create',
  Append = 'append',
  Replace = 'replace',
}

export enum DatabaseCsvImportLayout {
  Grid = 'grid',
  Board = 'board',
  Calendar = 'calendar',
}

export interface DatabaseCsvOptions {
  has_header: boolean;
  delimiter: string;
  quote: string;
  escape?: string;
  encoding: string;
  trim: boolean;
}

export interface DatabaseCsvImportRequest {
  content_length: number;
  md5_base64?: string;
  mode: DatabaseCsvImportMode;
  parent_view_id?: string;
  database_id?: string;
  name?: string;
  layout: DatabaseCsvImportLayout;
  csv: DatabaseCsvOptions;
}

export interface DatabaseCsvImportCreateResponse {
  task_id: string;
  presigned_url: string;
  expires_in_secs: number;
}

export interface DatabaseCsvImportProgress {
  rows_processed: number;
  rows_total: number;
}

export type DatabaseCsvImportStatus = 'Pending' | 'Completed' | 'Failed' | 'Expire' | 'Cancel';

export interface DatabaseCsvImportStatusResponse {
  task_id: string;
  status: DatabaseCsvImportStatus;
  progress: DatabaseCsvImportProgress;
  database_id?: string;
  view_id?: string;
  error?: string;
}

/** Formats accepted by `POST /api/import/{workspace_id}/document` (one file → one page). */
export type DocumentFileImportFormat = 'html' | 'doc' | 'docx' | 'pdf';

export interface DocumentFileImportRequest {
  content_length: number;
  md5_base64?: string;
  /** Original file name; its stem becomes the page name unless `name` is given. */
  file_name: string;
  format: DocumentFileImportFormat;
  parent_view_id: string;
  name?: string;
}

export interface DocumentFileImportCreateResponse {
  task_id: string;
  presigned_url: string;
  expires_in_secs: number;
}

/** Server `ImportTaskState`; `Processing` is reported while the worker converts. */
export type ImportTaskStatus = DatabaseCsvImportStatus | 'Processing';

export interface ImportDiagnosticsWarning {
  code: string;
  count: number;
  message: string;
}

export interface ImportDiagnostics {
  warnings: ImportDiagnosticsWarning[];
  omitted_warning_count?: number;
}

export interface DocumentFileImportStatusResponse {
  task_id: string;
  status: ImportTaskStatus;
  view_id?: string;
  error?: string;
  /** Stable application error code; older workers report only the message. */
  error_code?: number;
  /** Optional public error metadata from newer workers. */
  user_error?: unknown;
  diagnostics?: ImportDiagnostics;
}

export interface CreateSpacePayload {
  name?: string;
  space_icon?: string;
  space_icon_color?: string;
  view_id?: string;
  /**
   * Client-only retry contract. When true, `view_id` (and an explicit
   * `initial_page.view_id`) are fresh UUIDs owned by this create attempt, so an
   * AlreadyExists response can be reconciled as the committed result. HTTP
   * services strip this field before sending payloads.
   */
  client_generated_view_id?: boolean;
  permission?: SpacePermissionSettings;
  space_permission?: SpacePermission; // 0 for public space, 1 for private space
}

export type CreateSpaceInitialPagePayload = CreatePagePayload;

export interface CreateSpaceWithInitialPagePayload extends CreateSpacePayload {
  initial_page: CreateSpaceInitialPagePayload;
}

export interface CreateSpaceWithInitialPageResponse {
  space: {
    view_id: string;
  };
  page: CreatePageResponse;
}

export interface UpdateSpacePayload extends CreateSpacePayload {
  view_id: string;
}

export interface QuickNoteEditorData {
  type: string;
  delta: { insert: string; attributes?: Record<string, string | boolean | number> }[];
  data?: BlockData;
  children: QuickNoteEditorData[];
}

export interface QuickNote {
  id: string;
  title: string;
  data: QuickNoteEditorData[];
  created_at: string;
  last_updated_at: string;
}

export interface CreateWorkspacePayload {
  workspace_name: string;
}

export interface UpdateWorkspacePayload {
  workspace_name: string;
}

export enum SettingMenuItem {
  ACCOUNT = 'ACCOUNT',
  PROFILE = 'PROFILE',
  WORKSPACE = 'WORKSPACE',
  MEMBERS = 'MEMBERS',
  MANAGE_DATA = 'MANAGE_DATA',
  CONNECTIONS = 'CONNECTIONS',
  MEETING_NOTES = 'MEETING_NOTES',
  /** Connect and manage AI apps through the AppFlowy MCP server. */
  AI_APPS = 'AI_APPS',
  SITES = 'SITES',
  PLAN = 'PLAN',
  BILLING = 'BILLING',
}

export interface GenerateAISummaryRowPayload {
  Content: {
    // key = field name, value = cell data
    [key: string]: string;
  };
}

export interface GenerateAITranslateRowPayload {
  cells: {
    // field name
    title: string;
    // cell data
    content: string;
  }[];
  language: string;
  include_header?: boolean;
}

export type LoadDatabasePrompts = (config: PromptDatabaseConfiguration) => Promise<{
  rawDatabasePrompts: DatabasePrompt[];
  fields: DatabasePromptField[];
}>;

export type TestDatabasePromptConfig = (viewId: string) => Promise<{
  config: PromptDatabaseConfiguration;
  fields: DatabasePromptField[];
}>;

export interface DatabasePrompt {
  id: string;
  name: string;
  content: string;
  example: string;
  category: string;
}

export interface DatabasePromptField {
  id: string;
  name: string;
  isPrimary: boolean;
  isSelect: boolean;
}

export interface DatabasePromptRow {
  id: string;
  data: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [fieldId: string]: any;
  };
}

export enum MentionPersonRole {
  Member = 1,
  Guest = 2,
  Contact = 3,
}
export interface MentionablePerson {
  /** Numeric workspace user ID used by automatic database attribution fields. */
  uid: string | number;
  avatar_url: string | null;
  cover_image_url: string | null;
  custom_image_url: string | null;
  description: string | null;
  email: string;

  name: string;
  role: MentionPersonRole;
  person_id: string;
  invited: boolean;
  last_mentioned_at: string | null;
}

export enum DateFormat {
  Local = 0,
  US = 1,
  ISO = 2,
  Friendly = 3,
  DayMonthYear = 4,
}

export enum TimeFormat {
  TwelveHour = 0,
  TwentyFourHour = 1,
}

/**
 * Why a user is listed in share access details. Additive on the server: legacy
 * servers omit it, and rows without it must keep rendering.
 */
export enum SharedUserAccessSource {
  /** A share addressed directly to this user on the page or an ancestor. */
  DirectShare = 'direct_share',
  /** Listed only because a workspace group the user belongs to was granted access. */
  WorkspaceGroup = 'workspace_group',
  /** Space membership, private-space ownership, or a workspace default. */
  Inherited = 'inherited',
}

export interface IPeopleWithAccessType {
  email: string;
  name: string;
  access_level?: number;
  role: Role;
  avatar_url: string;
  pending_invitation: boolean;
  access_source?: SharedUserAccessSource;
}

export interface ObjectPermission {
  object_id?: string;
  object_type?: string;
  access_level?: AccessLevel;
  visible?: boolean;
  object_creator?: boolean;
  ancestor_creator?: boolean;
  parent_private_view_id?: string | null;
  governing_view_id?: string | null;
}

/**
 * Authoritative capabilities returned by the collab object-permission API.
 *
 * `access_level` is display metadata. Callers must use the capability fields
 * instead of reconstructing permissions from that level.
 */
export interface CollabObjectPermission {
  object_id: string;
  collab_type: Types;
  governing_view_id: string;
  access_level: AccessLevel | null;
  can_read: boolean;
  can_write: boolean;
  can_comment: boolean;
  can_share: boolean;
}

export interface ShareAccessDetails {
  view_id?: string;
  target?: {
    type: string;
    page_id?: string;
  };
  current_user_permission?: (ObjectPermission & Partial<Pick<CollabObjectPermission, 'can_read' | 'can_share'>>) | null;
  /** Additional page controls returned by newer Cloud access-details responses. */
  share_capabilities?: {
    can_manage_full_access: boolean;
    can_manage_group_access: boolean;
  };
  shared_with: IPeopleWithAccessType[];
  groups?: WorkspaceGroupViewPermission[];
}

export enum AccessLevel {
  ReadOnly = 10,
  ReadAndComment = 20,
  ReadAndWrite = 30,
  FullAccess = 50,
}
