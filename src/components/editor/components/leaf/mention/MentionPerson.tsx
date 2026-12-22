import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { MentionType } from '@/application/types';
import { useEditorContext } from '@/components/editor/EditorContext';

import { PersonMentionLabel } from './MentionLabel';

export function MentionPerson({ personId, person_name }: { type: MentionType; personId: string; person_name?: string }) {
  const [isDeleted, setIsDeleted] = useState(false);
  const { t } = useTranslation();
  const fallbackName = person_name?.trim() || personId;
  const [name, setName] = useState(fallbackName);
  const { getMentionUser } = useEditorContext();

  useEffect(() => {
    if (!getMentionUser) {
      setIsDeleted(false);
      setName(fallbackName);
      return;
    }

    let cancelled = false;

    const fetchUser = async () => {
      try {
        const user = await getMentionUser(personId);

        if (cancelled) return;

        if (user) {
          setName(user.name);
          setIsDeleted(false);
        } else {
          setIsDeleted(true);
        }
      } catch (error) {
        if (cancelled) return;

        setIsDeleted(false);
        setName(fallbackName);
      }
    };

    void fetchUser();

    return () => {
      cancelled = true;
    };
  }, [fallbackName, getMentionUser, personId]);

  return (
    <span contentEditable={false} data-mention-id={personId} className='mention-person'>
      <PersonMentionLabel>{isDeleted ? t('deleted') : name}</PersonMentionLabel>
    </span>
  );
}
