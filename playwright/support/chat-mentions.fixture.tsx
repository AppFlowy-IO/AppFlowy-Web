import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';

import { initAPIService } from '@/application/services/js-services/http/core';
import { type MentionablePerson, MentionPersonRole, type View, ViewLayout } from '@/application/types';
import { ChatMentionComposer } from '@/components/ai-chat/mentions/ChatMentionComposer';
import { ChatMentionsContext } from '@/components/ai-chat/mentions/chat-mentions-context';
import { createChatMentionStore } from '@/components/ai-chat/mentions/chat-mention-store';
import { QuestionPagePill } from '@/components/ai-chat/mentions/QuestionPagePill';
import { QuestionPersonPill } from '@/components/ai-chat/mentions/QuestionPersonPill';
import { ChatContext } from '@/components/chat/chat/context';
import type { SerializedQuestion } from '@/components/chat/lib/mentions';
import type { ChatProps } from '@/components/chat/types';
import AppTheme from '@/components/main/AppTheme';

import '@/i18n/config';
import '@/styles/global.css';

initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });

const view = { view_id: 'page', name: 'Roadmap', layout: ViewLayout.Document, children: [] } as View;
const person: MentionablePerson = {
  uid: '7',
  person_id: 'person',
  name: 'Annie Lee',
  email: 'private@example.com',
  role: MentionPersonRole.Member,
  avatar_url: null,
  cover_image_url: null,
  custom_image_url: null,
  description: 'Private profile',
  invited: false,
  last_mentioned_at: null,
};
const store = createChatMentionStore({
  workspaceId: 'workspace',
  reader: 'guest',
  readOutline: () => [view],
  loadViewMeta: async () => {
    throw new Error('Guest page lookup');
  },
  getMentionUser: async () => person,
});
const reader = { store, readerSeesContactDetails: false, ownerUid: undefined };
const chat = { onOpenView: () => undefined } as ChatProps;

function Fixture() {
  const [draft, setDraft] = useState<SerializedQuestion>({
    content: 'Ask @Annie Lee about @Roadmap',
    mentions: [
      { type: 'person', person_id: 'person', start: 4, end: 14 },
      { type: 'page', view_id: 'page', start: 21, end: 29 },
    ],
  });
  const [sent, setSent] = useState<SerializedQuestion>();

  return (
    <ChatContext.Provider value={chat}>
      <ChatMentionsContext.Provider value={reader}>
        <main className='min-h-screen bg-surface-primary p-10 text-sm text-text-primary'>
          <div className='mx-auto flex max-w-lg flex-col gap-6'>
            <div className='self-end rounded-[16px] bg-muted px-4 py-2'>
              Ask <QuestionPersonPill personId='person' label='@Annie Lee' /> about <QuestionPagePill viewId='page' />
            </div>
            <div className='rounded-400 border border-border-primary p-2'>
              <ChatMentionComposer
                workspaceId='workspace'
                chatId='chat'
                capability={{ pages: true, people: true }}
                value={draft}
                onChange={setDraft}
                onSubmit={setSent}
                refusals={[]}
                placeholder='Ask AppFlowy AI'
                readOnly={false}
                autoFocus
                onFocus={() => undefined}
                onBlur={() => undefined}
                handle={null}
              />
            </div>
            <output hidden>{JSON.stringify(sent)}</output>
          </div>
        </main>
      </ChatMentionsContext.Provider>
    </ChatContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(
  <AppTheme>
    <MemoryRouter>
      <Fixture />
    </MemoryRouter>
  </AppTheme>
);
