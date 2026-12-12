import { PromptDatabaseConfiguration } from '@/components/chat/provider/prompt-modal-provider';
import { ChatRequest } from '@/components/chat/request/chat-request';

import type { ChatMentionComposer } from './composer';
import { RawPromptData, PromptDatabaseField } from './prompt';
import type { RenderQuestionMention } from './question-mention';
import { User } from './request';

export * from './ai-model';
export * from './checkbox';
export * from './composer';
export * from './mention';
export * from './prompt';
export * from './question-mention';
export * from './request';
export * from './writer';
export * from '@/components/chat/request';
export * from '@/components/chat/writer';

export interface ChatProps {
  workspaceId: string;
  chatId: string;
  requestInstance: ChatRequest;
  currentUser?: User;
  openingViewId?: string;
  onOpenView?: (viewId: string, rowId?: string) => void;
  onCloseView?: () => void;
  selectionMode?: boolean;
  onOpenSelectionMode?: () => void;
  onCloseSelectionMode?: () => void;
  loadDatabasePrompts?: (config: PromptDatabaseConfiguration) => Promise<{
    rawDatabasePrompts: RawPromptData[];
    fields: PromptDatabaseField[];
  }>;
  testDatabasePromptConfig?: (databaseViewId: string) => Promise<{
    config: PromptDatabaseConfiguration;
    fields: PromptDatabaseField[];
  }>;
  /**
   * The message box with the @ menu for People and Pages. It is used once the chat's settings say
   * that this reader may mention something. Without it, or without that, the box is plain text.
   */
  mentionComposer?: ChatMentionComposer;
  /**
   * Draws a page or person that a question mentions: in a sent question, and where the chat shows
   * what the next one takes along. Without it, every question is shown as the text it was sent as,
   * and no page is carried from one question to the next.
   */
  renderQuestionMention?: RenderQuestionMention;
}
