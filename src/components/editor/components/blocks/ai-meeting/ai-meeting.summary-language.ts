// The recorder runs in the app shell. Keep this file free of the Markdown parser and AI client.
export interface SummaryLanguageOption {
  code: string;
  labelKey: string;
  defaultLabel: string;
}

export const DEFAULT_SUMMARY_LANGUAGE = 'en';

export const SUMMARY_LANGUAGE_OPTIONS: SummaryLanguageOption[] = [
  { code: 'en', labelKey: 'document.aiMeeting.regenerate.language.english', defaultLabel: 'English' },
  { code: 'zh-CN', labelKey: 'document.aiMeeting.regenerate.language.chineseSimplified', defaultLabel: 'Chinese (Simplified)' },
  { code: 'zh-TW', labelKey: 'document.aiMeeting.regenerate.language.chineseTraditional', defaultLabel: 'Chinese (Traditional)' },
  { code: 'es', labelKey: 'document.aiMeeting.regenerate.language.spanish', defaultLabel: 'Spanish' },
  { code: 'fr', labelKey: 'document.aiMeeting.regenerate.language.french', defaultLabel: 'French' },
  { code: 'de', labelKey: 'document.aiMeeting.regenerate.language.german', defaultLabel: 'German' },
  { code: 'ja', labelKey: 'document.aiMeeting.regenerate.language.japanese', defaultLabel: 'Japanese' },
  { code: 'ko', labelKey: 'document.aiMeeting.regenerate.language.korean', defaultLabel: 'Korean' },
  { code: 'pt', labelKey: 'document.aiMeeting.regenerate.language.portuguese', defaultLabel: 'Portuguese' },
  { code: 'ru', labelKey: 'document.aiMeeting.regenerate.language.russian', defaultLabel: 'Russian' },
  { code: 'th', labelKey: 'document.aiMeeting.regenerate.language.thai', defaultLabel: 'Thai' },
  { code: 'vi', labelKey: 'document.aiMeeting.regenerate.language.vietnamese', defaultLabel: 'Vietnamese' },
  { code: 'da', labelKey: 'document.aiMeeting.regenerate.language.danish', defaultLabel: 'Danish' },
  { code: 'fi', labelKey: 'document.aiMeeting.regenerate.language.finnish', defaultLabel: 'Finnish' },
  { code: 'no', labelKey: 'document.aiMeeting.regenerate.language.norwegian', defaultLabel: 'Norwegian' },
  { code: 'nl', labelKey: 'document.aiMeeting.regenerate.language.dutch', defaultLabel: 'Dutch' },
  { code: 'it', labelKey: 'document.aiMeeting.regenerate.language.italian', defaultLabel: 'Italian' },
  { code: 'sv', labelKey: 'document.aiMeeting.regenerate.language.swedish', defaultLabel: 'Swedish' },
];

export const getSummaryLanguageCode = (raw: unknown) => {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_SUMMARY_LANGUAGE;
  const normalized = raw.trim().replace(/_/g, '-');
  const matched = SUMMARY_LANGUAGE_OPTIONS.find(
    (option) => option.code.toLowerCase() === normalized.toLowerCase()
  );

  if (matched) return matched.code;
  const base = normalized.toLowerCase().split('-')[0];

  if (base === 'yue') return 'zh-TW';
  if (base === 'zh') return /^zh-(?:hant|tw|hk|mo)(?:-|$)/i.test(normalized) ? 'zh-TW' : 'zh-CN';
  return SUMMARY_LANGUAGE_OPTIONS.find((option) => option.code === base)?.code ?? DEFAULT_SUMMARY_LANGUAGE;
};
