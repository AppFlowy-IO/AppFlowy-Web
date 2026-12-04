/**
 * Lists the URLs an llms.txt sends agents to. The llms.txt tests use it to
 * check the files' links: llms-txt.test.ts offline, and
 * llms-txt.integration.test.ts against the live sites.
 */

// Inline code holds URL patterns such as `https://site/<namespace>/<page-name>`,
// which are not links, so it is removed before searching.
const INLINE_CODE = /`[^`]*`/g;
const URL_PATTERN = /https?:\/\/[^\s<>()[\]`]+/g;
// Sentence punctuation after a URL in prose, as in "at https://docs.example.com, which".
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/**
 * @param content - An llms.txt, rendered for one site.
 * @returns Every URL in it, from links and prose alike, without duplicates, in
 *   the order they first appear.
 */
export const listLlmsTxtUrls = (content: string): string[] => {
  const urls = content.replace(INLINE_CODE, '').match(URL_PATTERN) ?? [];

  return [...new Set(urls.map((url) => url.replace(TRAILING_PUNCTUATION, '')))];
};
