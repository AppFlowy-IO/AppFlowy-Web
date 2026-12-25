import { useTranslation } from 'react-i18next';

import { type MentionablePerson, MentionPersonRole } from '@/application/types';
import { ReactComponent as DeletedIcon } from '@/assets/icons/deactivated_user.svg';
import { ReactComponent as ContactIcon } from '@/assets/icons/profile_contact.svg';
import { chatMentionReader } from '@/components/ai-chat/mentions/chat-mention-reader';
import { personAvatar, personRole } from '@/components/ai-chat/mentions/person-card-details';
import { useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';
import { bannerFromUrl } from '@/components/app/settings/profile/banner';
import { PreviewBanner } from '@/components/app/settings/profile/PreviewBanner';
import { renderProfileMarkdown } from '@/components/app/settings/profile/profileMarkdown';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import type { ReactElement } from 'react';

interface ProfileCardProps {
  workspaceId: string;
  /** A confirmed missing person is shown as deleted. */
  person: MentionablePerson | null;
  name: string;
}

/** Keep the trigger mounted while the caller resolves the person. Undefined means no profile is available yet. */
export function ProfileHoverCard({
  children,
  person,
  ...profile
}: Omit<ProfileCardProps, 'person'> & { children: ReactElement; person: MentionablePerson | null | undefined }) {
  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      {person !== undefined && (
        <TooltipContent
          aria-label={profile.name}
          // Portal events bubble through the mention. Keep the caret while following a bio link.
          onMouseDown={(event) => {
            event.stopPropagation();
            if (event.target instanceof Element && event.target.closest('a')) event.preventDefault();
          }}
          onClick={(event) => event.stopPropagation()}
          side='bottom'
          sideOffset={4}
          className='w-[280px] max-w-[90vw] break-words rounded-400 bg-surface-layer-01 p-0 text-text-primary shadow-popover'
        >
          <ProfileCard {...profile} person={person} />
        </TooltipContent>
      )}
    </Tooltip>
  );
}

export function ProfileCard({ person, name, workspaceId }: ProfileCardProps) {
  const { t } = useTranslation();
  const { seesContactDetails, ownerUid } = chatMentionReader(
    useUserWorkspaceInfoOptional(),
    workspaceId,
    useCurrentUserOptional()?.uid
  );
  const avatar = personAvatar(person?.avatar_url);
  const role = person && personRole(person, ownerUid);
  const contact = person?.role === MentionPersonRole.Contact;
  const invited = contact && person.invited;
  const description = seesContactDetails && person?.description?.trim();
  const roleLabel = role
    ? t(`settings.appearance.members.${role}`)
    : invited
    ? t('contactsPage.invitedMember')
    : t('contactsPage.contact');

  return (
    <>
      {!contact && (
        <div className='mx-2 mt-2 h-20 overflow-hidden rounded-300 bg-badge-color-20-light-1'>
          {person && seesContactDetails && (
            <PreviewBanner key={person.cover_image_url} banner={bannerFromUrl(person.cover_image_url)} />
          )}
        </div>
      )}
      <div className={cn('px-5 pb-5', contact ? 'pt-5' : '-mt-[50px]')}>
        <Avatar
          size='xl'
          className={cn(
            'bg-surface-layer-01',
            contact ? 'size-[90px]' : 'size-[100px] border-[5px] border-surface-layer-01'
          )}
        >
          {avatar.kind === 'image' && <AvatarImage className='object-cover' src={avatar.src} alt='' />}
          {person ? (
            <AvatarFallback name={name}>
              <span>{avatar.kind === 'emoji' ? avatar.emoji : Array.from(name)[0]}</span>
            </AvatarFallback>
          ) : (
            <span className='flex size-full items-center justify-center rounded-full border border-border-primary'>
              <DeletedIcon className='size-8 text-text-secondary' />
            </span>
          )}
        </Avatar>
        <div className={cn('mt-2.5 flex items-center text-xl font-bold leading-7', !person && 'text-text-tertiary')}>
          <span className='truncate'>{name}</span>
          {contact && <ContactIcon aria-hidden='true' className='shrink-0 [&_path]:fill-icon-tertiary' />}
        </div>
        {person && seesContactDetails && (
          <>
            <div className='text-sm leading-5 text-text-secondary'>{person.email}</div>
            {description && (
              <div className='appflowy-scroller mt-2 max-h-24 overflow-y-auto rounded-300 bg-fill-content-visible p-3 text-xs leading-[18px] tracking-[0.1px]'>
                {renderProfileMarkdown(description)}
              </div>
            )}
          </>
        )}
        {person && (role || contact) && (
          <div className='mt-5 flex min-h-8 items-center'>
            <span
              className={cn(
                'inline-flex items-center rounded-200 border border-border-primary py-px pr-2 text-sm leading-5',
                contact ? 'pl-2 text-text-tertiary' : 'pl-1',
                role === 'guest' ? 'text-badge-color-3-thick-2' : role && 'text-badge-color-15-thick-2'
              )}
            >
              {role && (
                <span className='grid size-5 place-items-center' aria-hidden='true'>
                  <span className='size-2 rounded-full bg-current' />
                </span>
              )}
              {roleLabel}
            </span>
          </div>
        )}
      </div>
    </>
  );
}
