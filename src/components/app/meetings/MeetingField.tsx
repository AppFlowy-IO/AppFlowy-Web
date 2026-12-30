import { useTranslation } from 'react-i18next';

import { FieldType } from '@/application/database-yjs/database.type';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { ReactComponent as TitleIcon } from '@/assets/icons/text.svg';
import { FieldTypeIcon } from '@/components/database/components/field/FieldTypeIcon';

import type { Field } from './meeting-query';

export function useFieldLabel() {
  const { t } = useTranslation();

  return (key: Field) => (key === 'title' ? t('title') : t(`meetings.${key}`));
}

const types = {
  attendees: FieldType.Person,
  createdBy: FieldType.CreatedBy,
  editedBy: FieldType.LastEditedBy,
  createdTime: FieldType.Time,
  editedTime: FieldType.Time,
  visitedTime: FieldType.Time,
};

export function MeetingFieldIcon({
  field,
  className = 'h-4 w-4 shrink-0 text-icon-secondary',
}: {
  field: Field;
  className?: string;
}) {
  if (field === 'title') return <TitleIcon aria-hidden='true' className={className} />;
  if (field === 'filedIn') return <DatabaseIcon aria-hidden='true' className={className} />;
  return <FieldTypeIcon type={types[field]} className={className} />;
}
