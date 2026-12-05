/**
 * Lists the URLs an llms.txt sends agents to. The llms.txt tests use it to
 * check the files' links: llms-txt.test.ts offline, and
 * llms-txt.integration.test.ts against the live sites.
 */

// Inline code holds URL patterns such as `https://site/<namespace>/<page-name>`,
// which are not links, so it is removed before searching.
const INLINE_CODE = /`[^`]*`/g;
// A Markdown link, "[name](url)". Its target is what an agent follows, so it
// is taken exactly as written: "(https://site/pricing.)" leads to "/pricing.".
const MARKDOWN_LINK = /\[[^\]]*\]\(\s*([^\s)]*)[^)]*\)/g;
const URL_PATTERN = /https?:\/\/[^\s<>()[\]`]+/g;
// Sentence punctuation after a URL in prose, as in "at https://docs.example.com, which".
const TRAILING_PUNCTUATION = /[.,;:!?]+$/;

/**
 * @param content - An llms.txt, rendered for one site.
 * @returns Every URL in it, from links and prose alike, without duplicates.
 *   Link targets come first, then the URLs of the prose.
 */
export const listLlmsTxtUrls = (content: string): string[] => {
  const text = content.replace(INLINE_CODE, '');
  const targets = Array.from(text.matchAll(MARKDOWN_LINK), ([, target]) => target).filter((target) =>
    /^https?:\/\//.test(target)
  );
  const prose = text.replace(MARKDOWN_LINK, ' ').match(URL_PATTERN) ?? [];

  return [...new Set([...targets, ...prose.map((url) => url.replace(TRAILING_PUNCTUATION, ''))])];
};
