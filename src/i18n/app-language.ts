/** Match browser and saved profile tags to the CJK catalogs shipped by Web. */
export function appLanguage(tag: string): string {
  try {
    const { language, script, region } = new Intl.Locale(tag.replace(/_/g, '-'));

    if (language === 'ja') return 'ja-JP';
    if (language === 'ko') return 'ko-KR';
    if (language === 'zh') {
      // An explicit script wins even when the region normally uses the other one.
      if (script === 'Hans') return 'zh-CN';
      if (script === 'Hant' || region === 'TW' || region === 'HK' || region === 'MO') return 'zh-TW';
      return 'zh-CN';
    }
  } catch {
    // Leave malformed or legacy tags to i18next's normal fallback handling.
  }

  return tag;
}
