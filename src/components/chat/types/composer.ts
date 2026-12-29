import type { ComponentType, Ref } from 'react';

import type { SerializedQuestion } from '@/components/chat/lib/mentions';

import type { ChatMentionCapability, ChatMentionRefusal } from './mention';

/** The test id of the chat's message box, whichever input it is drawn with. */
export const CHAT_INPUT_TEST_ID = 'chat-input-message';

/** What the chat asks of its message box from outside it. */
export interface ChatMentionComposerHandle {
  /**
   * Gives the box the keyboard focus. The caret stays where the reader left it, and goes after the
   * text of a box that had none. A box that takes no typing gets the focus once it does.
   */
  focus: () => void;
}

/**
 * A message box with an @ menu, which the chat is given by the app around it: the menu belongs to
 * the document editor, and the chat does not reach into that. The chat owns what the box holds
 * and passes it in. The box reports every change in the form a question is sent in.
 */
export interface ChatMentionComposerProps {
  workspaceId: string;
  chatId: string;
  /** The sections the @ menu offers. At least one is on. */
  capability: ChatMentionCapability;
  /**
   * What the box holds. A value other than the one the box last reported takes the place of its
   * content: a question that was given back, a prompt, or nothing once a question is in the chat.
   */
  value: SerializedQuestion;
  /** The box after a change: its exact text, and each pill as a mention with its range in that text. */
  onChange: (value: SerializedQuestion) => void;
  /** Enter was pressed. `value` is the box at that moment, which `onChange` may not have reported yet. */
  onSubmit: (value: SerializedQuestion) => void;
  /** The pages and people the server refused when the question was last sent. Their pills say so. */
  refusals: readonly ChatMentionRefusal[];
  placeholder: string;
  /** The box shows its content and takes no typing. */
  readOnly: boolean;
  /** Whether the box takes the keyboard focus when it appears. */
  autoFocus: boolean;
  onFocus: () => void;
  onBlur: () => void;
  handle: Ref<ChatMentionComposerHandle>;
}

export type ChatMentionComposer = ComponentType<ChatMentionComposerProps>;
