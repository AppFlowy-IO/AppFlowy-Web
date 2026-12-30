import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { usePropertiesSelector } from '@/application/database-yjs/selector';
import FieldDisplay from '@/components/database/components/field/FieldDisplay';
import { TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { SearchInput } from '@/components/ui/search-input';
import { normalizeDashboardText } from '@/utils/normalize-text';

import { RuleChoice } from './RuleRows';

/** Chooses the property that a rule is about, also one that the view hides. */
export function RulePropertyPage({
  fieldIds,
  selectedId,
  onSelect,
}: {
  fieldIds: readonly string[];
  selectedId: string | null;
  onSelect: (fieldId: string) => void;
}) {
  const { t } = useTranslation();
  const { properties } = usePropertiesSelector(false);
  const [search, setSearch] = useState('');
  const keyword = normalizeDashboardText(search);
  const found = properties.filter(
    ({ id, name }) => fieldIds.includes(id) && normalizeDashboardText(name).includes(keyword)
  );

  return (
    <div className='flex flex-col gap-2'>
      <SearchInput
        aria-label={t('chart.settings.searchProperty')}
        autoFocus
        data-testid='color-rule-property-search'
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('chart.settings.searchProperty')}
        size='sm'
        value={search}
      />
      <div>
        {found.map(({ id, name }) => (
          <RuleChoice
            isSelected={id === selectedId}
            key={id}
            onSelect={() => onSelect(id)}
            testId={`color-rule-property-${id}`}
          >
            <span className='flex min-w-0 flex-1 items-center gap-2'>
              <FieldDisplay fieldId={id} showPropertyName={false} />
              <TemplateLabel>{name}</TemplateLabel>
            </span>
          </RuleChoice>
        ))}
        {found.length === 0 ? (
          <div className='py-4 text-center text-sm text-text-tertiary'>{t('chart.settings.noResults')}</div>
        ) : null}
      </div>
    </div>
  );
}
