import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { DateFormat } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { getDateFormat } from '@/utils/time';

import type { RuleWords } from './rule-texts';

export function useRuleWords(): RuleWords {
  const { t } = useTranslation();
  const metadata = useCurrentUserOptional()?.metadata;
  const dateFormat = getDateFormat((metadata?.[MetadataKey.DateFormat] as DateFormat) ?? DateFormat.Local);

  return useMemo(() => ({ t, dateFormat }), [t, dateFormat]);
}
