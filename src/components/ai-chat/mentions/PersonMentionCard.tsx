import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { MentionablePerson } from '@/application/types';
import { renderProfileMarkdown } from '@/components/app/settings/profile/profileMarkdown';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

import { useChatMentions } from './chat-mentions-context';
import { personAvatar, type PersonRole, personRole } from './person-card-details';

const ROLE_NAMES = {
  owner: 'settings.appearance.members.owner',
  member: 'settings.appearance.members.member',
  guest: 'settings.appearance.members.guest',
} as const satisfies Record<PersonRole, string>;

const BADGE = 'rounded-200 px-2 py-px text-xs';

/**
 * The card of a mentioned person: who they are in the workspace, and for a reader who is a member
 * or the owner, how to reach them and what they say of themselves. A guest is shown neither: the
 * members of a workspace are not a guest's to list.
 *
 * It has nothing to press. A mention in a chat question tells the AI whom the question is about,
 * and notifies no one.
 */
export function PersonMentionCard({ person, name }: { person: MentionablePerson; name: string }) {
  const { t } = useTranslation();
  const { readerSeesContactDetails, ownerUid } = useChatMentions();
  const avatar = personAvatar(person.avatar_url);
  const role = personRole(person, ownerUid);
  const description = readerSeesContactDetails ? person.description?.trim() : undefined;
  const about = useMemo(() => (description ? renderProfileMarkdown(description) : null), [description]);

  return (
    <div data-testid='chat-mention-person-card' className='flex flex-col gap-2 p-3'>
      <div className='flex items-center gap-2'>
        <Avatar className='h-8 w-8'>
          <AvatarImage src={avatar.kind === 'image' ? avatar.src : undefined} alt='' />
          <AvatarFallback name={name}>
            {/* An element: of a string, the fallback keeps one UTF-16 unit, which is half of an emoji. */}
            {avatar.kind === 'emoji' ? (
              <span className='text-xl'>{avatar.emoji}</span>
            ) : (
              <span>{Array.from(name)[0]?.toUpperCase()}</span>
            )}
          </AvatarFallback>
        </Avatar>
        <div className='flex min-w-0 flex-1 flex-col'>
          <div data-testid='chat-mention-person-name' className='truncate font-medium'>
            {name}
          </div>
          {readerSeesContactDetails && person.email && (
            <div data-testid='chat-mention-person-email' className='truncate text-xs text-text-primary opacity-80'>
              {person.email}
            </div>
          )}
        </div>
      </div>
      {(role || person.invited) && (
        <div className='flex flex-wrap items-center gap-1'>
          {role && (
            <span
              data-testid='chat-mention-person-role'
              data-role={role}
              className={cn(
                BADGE,
                role === 'guest'
                  ? 'bg-fill-warning-light text-text-warning-on-fill'
                  : 'border border-border-primary text-text-primary opacity-80'
              )}
            >
              {t(ROLE_NAMES[role])}
            </span>
          )}
          {person.invited && (
            <span
              data-testid='chat-mention-person-invited'
              className={cn(BADGE, 'border border-border-primary text-text-primary opacity-80')}
            >
              {t('chat.mentions.invited')}
            </span>
          )}
        </div>
      )}
      {about && (
        <div data-testid='chat-mention-person-description' className='line-clamp-3 break-words text-xs'>
          {about}
        </div>
      )}
    </div>
  );
}

/**
 * The card of someone the workspace no longer lists. Their name is the one the sender saw: it is
 * all the question has of them.
 */
export function FormerPersonCard({ name }: { name: string }) {
  const { t } = useTranslation();

  return (
    <div data-testid='chat-mention-former-person-card' className='flex flex-col gap-1 p-3'>
      <div className='truncate font-medium text-text-primary opacity-80'>{name}</div>
      <div className='text-xs text-text-primary opacity-80'>{t('chat.mentions.noLongerInWorkspace')}</div>
    </div>
  );
}
