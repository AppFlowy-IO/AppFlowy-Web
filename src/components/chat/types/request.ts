import { ChatMention, ChatMentionCapability } from './mention';

export interface User {
  uuid: string;
  name: string;
  email: string;
  avatar: string;
}

export type GetChatMessagesPayload = Partial<{
  limit: number;
  offset: number;
  after: number;
  before: number;
}>;

export interface RepeatedChatMessage {
  messages: ChatMessage[];
  has_more: boolean;
  total: number;
}

export enum AuthorType {
  Unknown = 0,
  // Human message sent by user
  Human = 1,
  System = 2,
  AI = 3,
  // Placeholder message for assistant's streaming response
  Assistant = 1001,
}

export interface ChatMessage {
  message_id: number;
  author: {
    author_type: AuthorType;
    author_uuid: string;
    meta?: {
      starter_page_context_id?: string;
      answer_failure?: { reason: string; activity?: string[] };
      /** The pages and people a question mentions, as the server stored them. Read it with `readQuestionMentions`. */
      mentions?: unknown;
    };
  };
  content: string;
  created_at?: string;
  reply_message_id?: number;
  // Legacy uncited replies can store a JSON object or null in place of the citation array.
  meta_data?: ChatMessageMetadata[] | Record<string, unknown> | null;
}

export interface Suggestions {
  fallbackText?: string;
  message_id: string;
  items: SuggestionItem[];
}

export interface SuggestionItem {
  content: string;
}

export enum OutputLayout {
  Paragraph = 0,
  BulletList = 1,
  NumberedList = 2,
  SimpleTable = 3,
  Flex = 4,
}

export enum OutputContent {
  TEXT = 0,
  IMAGE = 1,
  RichTextImage = 2,
}

export interface ResponseFormat {
  output_layout: OutputLayout;
  output_content: OutputContent;

  // It's unclear what this is supposed to be
  // eslint-disable-next-line
  output_content_metadata?: any;
}

/** Let ordinary chat choose the document blocks that fit the answer. */
export const DEFAULT_CHAT_RESPONSE_FORMAT: ResponseFormat = {
  output_layout: OutputLayout.Flex,
  output_content: OutputContent.TEXT,
};

export enum MessageType {
  System = 0,
  User = 1,
}

export interface ChatMessageMetadata {
  // The id for the metadata. It can be a file_id, view_id
  id: string;
  // The name for the metadata. For example, @xxx, @xx.txt
  name: string;
  source: string;
  // Human-readable label for web results. Older servers may omit it.
  title?: string;
  // Stable request-scoped identifier used for inline citations such as [W1].
  citation_id?: string;
  /** Earlier servers can include retrieved passages they explicitly marked unused in the answer. */
  cited?: boolean;
  // Optional database routing metadata for opening cited row search results.
  database_id?: string;
  database_view_id?: string;
  database_row_id?: string;
}

export interface SendQuestionPayload {
  content: string;
  starter_page_context_id?: string;
  message_type: MessageType;
  prompt_id?: string;
  model_name?: string;
  /** The pages and people picked from the @ menu. An empty list is left out of the request. */
  mentions?: ChatMention[];
}

export enum ChatInputMode {
  Auto,
  FormatResponse,
}

export type ChatSourceMode = 'inherited_parent' | 'selected' | 'none' | 'workspace';

export interface ChatSourceReference {
  view_id: string;
  title: string;
}

export interface ChatSourcePreview {
  references: ChatSourceReference[];
  /** A text-only reply when this client cannot interpret the server's interaction. */
  fallbackText?: string;
}

export interface ChatSettings {
  /** Older servers only expose full_workspace and rag_ids. */
  source_mode?: ChatSourceMode;
  name: string;
  rag_ids: string[];
  metadata: Record<string, unknown>;
  full_workspace?: boolean;
  web_search_enabled: boolean;
  /** What the @ menu may offer this reader. Older servers leave it out: read it with `chatMentionCapability`. */
  mentions?: ChatMentionCapability;
}

export enum SpacePermission {
  Public = 0,
  Private = 1,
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

export interface ViewExtra {
  is_space: boolean;
  space_created_at?: number;
  space_icon?: string;
  space_icon_color?: string;
  space_permission?: number;
  is_pinned?: boolean;
  cover?: {
    type: CoverType;
    value: string;
  };

  // Database container support (aligned with Desktop/Flutter)
  is_database_container?: boolean;
  database_id?: string;
  dashboard_owner?: string;
}

export interface ViewIcon {
  ty: ViewIconType;
  value: string;
}

export enum ViewIconType {
  Emoji = 0,
  Icon = 2,
}

export enum ViewLayout {
  Document = 0,
  Grid = 1,
  Board = 2,
  Calendar = 3,
  AIChat = 4,
  List = 6,
  Gallery = 7,
  Feed = 8,
  Timeline = 10,
  Dashboard = 11,
}

export interface View {
  view_id: string;
  name: string;
  icon: ViewIcon | null;
  layout: ViewLayout;
  extra: ViewExtra | null;
  children: View[];
  has_children?: boolean;
  is_space?: boolean;
  parent_view_id?: string;
  is_private: boolean;
}

export enum StreamType {
  META_DATA = '0',
  TEXT = '1',
  IMAGE = '2',
  KEEP_ALIVE_KEY = '3',
  COMMENT = '4',
  PROGRESS = '5',
  REASONING = '6',
}
