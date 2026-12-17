import { useTranslation } from 'react-i18next';

import { mentionPersonName } from '@/application/mention-person-name';
import { PersonMentionLabel } from '@/components/editor/components/leaf/mention/MentionLabel';

import { usePersonMention } from './chat-mentions-context';
import { MentionPill } from './MentionPill';
import { FormerPersonCard, PersonMentionCard } from './PersonMentionCard';

/**
 * A person that a sent question mentions: '@' and the name the workspace has for them now.
 *
 * `label` is what the sender saw, with its '@'. It is shown for two people only. Someone the
 * workspace no longer lists has no other name left, and is shown greyed, with a card that says
 * they are gone. And when the roster cannot be read at all, nothing can be said of the person, so
 * the question keeps the text it was sent with, as it does for a reader without this feature.
 */
export function QuestionPersonPill({ personId, label }: { personId: string; label: string }) {
  const { t } = useTranslation();
  const state = usePersonMention(personId);
  // React escapes a name where it is written. Escaped twice, "R&D" would read "R&amp;D".
  const unescaped = { interpolation: { escapeValue: false } };

  switch (state.status) {
    case 'resolving':
      return <MentionPill kind='person' pending />;
    case 'member': {
      const { person } = state;
      const name = mentionPersonName(person.name, person.email) || t('signIn.anonymous');

      return (
        <MentionPill
          kind='person'
          status='member'
          tone='mention'
          name={t('chat.mentions.personLabel', { name, ...unescaped })}
          card={() => <PersonMentionCard person={person} name={name} />}
        >
          <span className='mention-person truncate'>
            <PersonMentionLabel tone='fill'>{name}</PersonMentionLabel>
          </span>
        </MentionPill>
      );
    }

    case 'unknown':
    case 'left': {
      const name = mentionPersonName(label.replace(/^@/, '')) || t('signIn.anonymous');

      if (state.status === 'unknown') return <>@{name}</>;

      return (
        <MentionPill
          kind='person'
          status='left'
          tone='former'
          name={t('chat.mentions.formerPersonLabel', { name, ...unescaped })}
          card={() => <FormerPersonCard name={name} />}
        >
          <span className='truncate'>@{name}</span>
        </MentionPill>
      );
    }
  }
}
