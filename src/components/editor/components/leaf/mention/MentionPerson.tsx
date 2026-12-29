import { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { type MentionablePerson, MentionType } from '@/application/types';
import { ProfileHoverCard } from '@/components/_shared/profile/ProfileHoverCard';
import { useEditorContext } from '@/components/editor/EditorContext';

import { CellMentionContext } from './CellMentionContext';
import { PersonMentionLabel } from './MentionLabel';
import { subscribePersonChanges } from './subscribePersonChanges';

export function MentionPerson({ personId, person_name }: { type: MentionType; personId: string; person_name?: string }) {
  const cell = useContext(CellMentionContext);
  const { t } = useTranslation();
  const fallbackName = person_name?.trim() || personId;
  const { eventEmitter, getMentionUser, workspaceId } = useEditorContext();
  const [resolved, setResolved] = useState<{
    workspaceId: string;
    id: string;
    source: typeof getMentionUser;
    user: MentionablePerson | null;
  }>();

  useEffect(() => {
    if (!getMentionUser) {
      setResolved(undefined);
      return;
    }

    let revision = 0;
    const identity = { workspaceId, id: personId, source: getMentionUser };
    const refresh = (removed = false) => {
      const request = ++revision;

      setResolved(removed ? { ...identity, user: null } : undefined);
      if (removed) return;

      void getMentionUser(personId)
        .then((user) => {
          if (request === revision) setResolved({ ...identity, user: user ?? null });
        })
        .catch(() => {
          // Keep the saved label on lookup failure. Only a confirmed absence means deleted.
        });
    };

    const unsubscribe = eventEmitter && subscribePersonChanges(eventEmitter, personId, refresh);

    refresh();
    return () => {
      revision++;
      unsubscribe?.();
    };
  }, [eventEmitter, getMentionUser, personId, workspaceId]);

  const person =
    resolved && resolved.workspaceId === workspaceId && resolved.id === personId && resolved.source === getMentionUser
      ? resolved.user
      : undefined;
  const name = person?.name || fallbackName;
  const label = person === null ? t(cell ? 'document.mention.deleted' : 'deleted') : name;
  const trigger = (
    <span contentEditable={false} data-mention-id={personId} className='mention-person cursor-pointer'>
      {cell ? (
        <span className={person === null ? 'text-text-tertiary' : 'text-text-secondary'}>
          <span className='text-text-tertiary'>@</span>
          {label}
        </span>
      ) : (
        <PersonMentionLabel>{label}</PersonMentionLabel>
      )}
    </span>
  );

  if (!getMentionUser || !workspaceId) return trigger;

  return (
    <ProfileHoverCard person={person} name={label} workspaceId={workspaceId}>
      {trigger}
    </ProfileHoverCard>
  );
}
