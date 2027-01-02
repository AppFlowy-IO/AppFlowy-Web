import { forwardRef, memo, useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import type { YjsEditor } from '@/application/slate-yjs';
import type { MentionablePerson } from '@/application/types';
import { AIMeetingSpeakerNode, EditorElementProps } from '@/components/editor/editor.type';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { editMeetingSpeaker, SpeakerIdentity } from './ai-meeting.speaker-edit';
import { formatTimestamp, getBaseSpeakerId } from './ai-meeting.utils';
import { MeetingSpeakerContext } from './MeetingSpeakerContext';

// Returns true only for actual image/URL sources (not emojis or non-URL strings)
const isImageSource = (value?: string) => {
  if (!value) return false;
  return /^https?:\/\//i.test(value) || value.startsWith('data:') || value.startsWith('blob:') || value.startsWith('/');
};

const resolveSpeakerInfo = (
  speakerId?: string,
  infoMap?: Record<string, Record<string, unknown>> | null,
  unknownLabel?: string,
  fallbackLabel?: (id: string) => string
) => {
  const resolvedUnknownLabel = unknownLabel ?? 'Unknown speaker';

  if (!speakerId) {
    return {
      name: resolvedUnknownLabel,
      email: '',
      avatarUrl: '',
    };
  }

  const baseId = getBaseSpeakerId(speakerId);
  const info = infoMap?.[speakerId] ?? infoMap?.[baseId];
  const name = typeof info?.name === 'string' ? info?.name?.trim() : '';
  const email = typeof info?.email === 'string' ? info?.email?.trim() : '';
  const avatarUrl = typeof info?.avatar_url === 'string' ? info?.avatar_url?.trim() : '';

  if (name) {
    return {
      name,
      email,
      avatarUrl,
    };
  }

  if (!baseId) {
    return {
      name: resolvedUnknownLabel,
      email,
      avatarUrl,
    };
  }

  return {
    name: fallbackLabel ? fallbackLabel(baseId) : `Speaker ${baseId}`,
    email,
    avatarUrl,
  };
};

function SpeakerPicker({
  initialIdentity,
  members,
  apply,
}: {
  initialIdentity: SpeakerIdentity;
  members: MentionablePerson[];
  apply: (identity: SpeakerIdentity, all: boolean) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { name } = initialIdentity;
  const [identity, setIdentity] = useState(initialIdentity);
  const search = identity.name.trim().toLowerCase();
  const matches = open
    ? members
        .filter((person) => !person.invited && `${person.name} ${person.email}`.toLowerCase().includes(search))
        .slice(0, 6)
    : [];
  const save = (all: boolean) => {
    if (!search) return;
    apply(identity, all);
    setOpen(false);
  };

  return (
    <Popover
      modal='backdrop'
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setIdentity(initialIdentity);
      }}
    >
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant='ghost'
              size='sm'
              className='ai-meeting-speaker__name min-w-0 shrink focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
              aria-label={`${t('document.aiMeeting.renameSpeaker')} ${name}`}
            >
              <span className='truncate'>{name}</span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align='start'
        collisionPadding={8}
        className='flex max-h-[min(24rem,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1rem)] flex-col gap-2 overflow-y-auto overscroll-contain p-3'
        contentEditable={false}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Input
          className='shrink-0'
          aria-label={t('document.aiMeeting.speakerName')}
          value={identity.name}
          maxLength={128}
          onFocus={(event) => event.target.select()}
          onChange={(event) => setIdentity({ name: event.target.value })}
        />
        {!identity.email && matches.length > 0 && (
          <div className='appflowy-scroller flex min-h-0 flex-col gap-2 overflow-y-auto overscroll-contain'>
            {matches.map((person) => (
              <Button
                key={person.person_id}
                variant='ghost'
                className='h-auto min-h-9 w-full justify-start py-1.5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
                onClick={() =>
                  setIdentity({
                    name: person.name || person.email,
                    email: person.email,
                    avatar_url: person.avatar_url || person.custom_image_url || undefined,
                  })
                }
              >
                <span className='min-w-0 whitespace-normal break-words text-left'>
                  {person.name || person.email}
                  {person.name && <span className='block text-text-secondary'>{person.email}</span>}
                </span>
              </Button>
            ))}
          </div>
        )}
        <div className='flex shrink-0 flex-wrap gap-2'>
          <Button
            size='sm'
            variant='outline'
            className='focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
            disabled={!search}
            onClick={() => save(false)}
          >
            {t('document.aiMeeting.thisSegment')}
          </Button>
          <Button
            size='sm'
            className='focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill'
            disabled={!search}
            onClick={() => save(true)}
          >
            {t('document.aiMeeting.allSegments')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// Keep the expensive avatar and popover stable when a different speaker is renamed.
const SpeakerHeader = memo(function SpeakerHeader({
  name,
  email,
  avatarUrl,
  memberAvatar,
  speakerId,
  blockId,
  meetingId,
  members,
  timestamp,
}: ReturnType<typeof resolveSpeakerInfo> & {
  memberAvatar?: string;
  speakerId?: string;
  blockId: string;
  meetingId?: string;
  members?: MentionablePerson[];
  timestamp: number;
}) {
  const editor = useSlateStatic() as YjsEditor;
  const resolvedAvatar = avatarUrl || memberAvatar;
  const displayTimestamp = formatTimestamp(timestamp);
  const avatarLabel = speakerId ? name.trim().charAt(0).toUpperCase() : '?';

  return (
    <div className="ai-meeting-speaker__header" contentEditable={false}>
      <Avatar size="sm" shape="circle" className="ai-meeting-speaker__avatar">
        <AvatarImage src={isImageSource(resolvedAvatar) ? resolvedAvatar : undefined} alt={name} />
        <AvatarFallback name={name}>
          {resolvedAvatar && !isImageSource(resolvedAvatar) ? (
            <span className="text-xs">{resolvedAvatar}</span>
          ) : (
            <span>{avatarLabel}</span>
          )}
        </AvatarFallback>
      </Avatar>
      {meetingId && speakerId && members ? (
        <SpeakerPicker
          initialIdentity={{ name, email: email || undefined, avatar_url: avatarUrl || undefined }}
          members={members}
          apply={(identity, all) => editMeetingSpeaker(editor, meetingId, blockId, speakerId, identity, all)}
        />
      ) : <div className="ai-meeting-speaker__name">{name}</div>}
      {displayTimestamp && <div className="ai-meeting-speaker__timestamp">{displayTimestamp}</div>}
    </div>
  );
});

export const AIMeetingSpeakerBlock = memo(
  forwardRef<HTMLDivElement, EditorElementProps<AIMeetingSpeakerNode>>(({ node, children, className, ...attributes }, ref) => {
    const { t } = useTranslation();
    const meeting = useContext(MeetingSpeakerContext);
    const speakerId = (node.data?.speaker_id || (node.data as Record<string, unknown>)?.speakerId) as
      | string
      | undefined;
    const info = resolveSpeakerInfo(
      speakerId,
      meeting?.speakerInfoMap,
      t('document.aiMeeting.speakerUnknown'),
      (id) => t('document.aiMeeting.speakerFallback', { id })
    );

    return (
      <div ref={ref} {...attributes} className={cn('ai-meeting-speaker', className)}>
        <SpeakerHeader
          {...info}
          memberAvatar={meeting?.avatars.get(info.email)}
          speakerId={speakerId}
          blockId={node.blockId}
          meetingId={meeting?.readOnly ? undefined : meeting?.blockId}
          members={meeting?.members}
          timestamp={Number(node.data?.timestamp)}
        />
        <div className="ai-meeting-speaker__content">{children}</div>
      </div>
    );
  })
);

AIMeetingSpeakerBlock.displayName = 'AIMeetingSpeakerBlock';
