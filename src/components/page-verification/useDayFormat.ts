import { useCallback } from 'react';

import { DateFormat } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { useAppLocale } from '@/i18n/useAppLocale';
import { formatDay } from '@/utils/time';

/** Writes a day like the other dates of the account. */
export function useDayFormat(): (date: Date) => string {
  const dateFormat = (useCurrentUserOptional()?.metadata?.[MetadataKey.DateFormat] as DateFormat) ?? DateFormat.Local;
  const locale = useAppLocale();

  return useCallback((date) => formatDay(date, dateFormat, locale), [dateFormat, locale]);
}
