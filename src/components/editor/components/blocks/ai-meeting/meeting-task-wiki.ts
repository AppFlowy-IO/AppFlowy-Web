export type WikiTarget = { id: string; name: string; tabs: { id: string; name: string }[]; parentId?: string };
export type TaskTopic = { title: string; tasks: string[]; sourceId: string; privateParentId?: string };

export type WikiSuggestion = { databaseId: string; reason: 'topic' | 'guidance' | 'location' | 'personal' };
type Page = { page_id: string; title: string; claims: unknown[]; claims_truncated: boolean; is_meeting_source?: boolean };

const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const taskTitle = /\b(?:tasks?|to[ -]?dos?|action items?|follow[ -]?ups?|backlog|tracker)\b|任务|任務|待办|待辦|行动项|行動項|跟进|跟進/;
const common = new Set((
  'the this that with from and for our you into are have will each team project meeting meetings weekly daily sync ' +
  'planning plan discussion review kickoff notes update updates status grid board database tracker backlog action items item ' +
  'follow ups followup followups tasks task todo todos create add prepare send check share draft complete ' +
  '项目 專案 会议 會議 周会 例会 计划 計畫 团队 團隊 任务 任務 待办 待辦 行动 行動 跟进 跟進 事项 事項 讨论 审核 评审'
).split(' '));
const utf8 = new TextEncoder();
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'word' }) : undefined;

function words(value: string) {
  // Omit an entire address or URL before splitting so even its individual components stay out of discovery.
  const text = normalize(value).replace(/\S*(?:@|:\/\/)\S*/g, ' ')
    .replace(/\b[a-f0-9]{8}(?:-?[a-f0-9]{4}){3}-?[a-f0-9]{12}\b/g, ' ');
  const parts = segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : text.split(/[^\p{L}\p{N}]+/u);

  return parts.filter((term) => /^[\p{L}\p{N}]+$/u.test(term) && /\p{L}/u.test(term) &&
    term.length >= (/\p{Script=Han}/u.test(term) ? 2 : 3) && !common.has(term) && utf8.encode(term).length <= 64);
}

function candidates(databases: WikiTarget[]) {
  return databases.filter((db) => db.id && db.name.trim() && db.name !== db.id &&
    (taskTitle.test(normalize(db.name)) || db.tabs.some((tab) => taskTitle.test(normalize(tab.name)))));
}

function topicWords(text: string) {
  // Don't send the prefix of an address or identifier that crosses the input bound.
  return words(text.length <= 512 ? text : text.slice(0, 512).replace(/\S+$/, ''));
}

/** Query only task tab views, their containing pages and a few topic words. Never send row or database IDs. */
export function taskWikiQuery(topic: TaskTopic, databases: WikiTarget[]): { page_ids: string[]; terms: string[] } {
  const targets = candidates(databases);
  const labels = new Set(targets.flatMap((db) => [...words(db.name), ...db.tabs.flatMap((tab) => words(tab.name))]));
  const title = topicWords(topic.title);
  // Prefer the meeting's own project. An incidental task like "publish the release"
  // shouldn't send us searching every release note when the project is already clear.
  const all = title.some((word) => labels.has(word)) ? title : [...title, ...topic.tasks.slice(0, 20).flatMap(topicWords)];
  const unique = [...new Set(all)];
  const terms = [...unique.filter((word) => labels.has(word)), ...unique.filter((word) => !labels.has(word))].slice(0, 12);

  if (!terms.length) return { page_ids: [], terms: [] };
  const exclude = new Set([topic.sourceId, topic.privateParentId, ...databases.map((db) => db.id)]);
  const overlap = (name: string) => new Set(words(name).filter((word) => terms.includes(word))).size;
  const ranked = targets.flatMap((db) => {
    const tabs = db.tabs.filter((tab) => tab.id && !exclude.has(tab.id))
      .map((tab) => ({ id: tab.id, score: overlap(tab.name) })).sort((a, b) => b.score - a.score);

    if (!tabs.length) return [];
    return [{ tabs, parent: db.parentId || '', score: Math.max(overlap(db.name), tabs[0].score) }];
  }).sort((a, b) => b.score - a.score);

  // Reserve a slot for each best grid before secondary tabs or incidental
  // matches. If even the strongest tie cannot fit, never rank a partial tie.
  const best = ranked.filter((db) => db.score && db.score === ranked[0].score);

  if (new Set(best.map((db) => db.tabs[0].id)).size > 32) return { page_ids: [], terms: [] };
  const ids = new Set([
    ...best.map((db) => db.tabs[0].id), ...best.map((db) => db.parent),
    ...ranked.map((db) => db.tabs[0].id), ...ranked.flatMap((db) => db.tabs.map((tab) => tab.id)),
    ...ranked.map((db) => db.parent),
  ].filter((id) => id && !exclude.has(id)));

  return { page_ids: [...ids].slice(0, 32), terms };
}

// The wiki reader verifies revisions. Require a complete, single-revision page and current block citations here as well.
function readPages(wiki: unknown, sourceId: string, scope: 'personal' | 'workspace') {
  const view = wiki as { scope?: string; pages?: unknown[]; next_cursor?: string };

  if (view?.scope !== scope || view.next_cursor || !Array.isArray(view.pages) || view.pages.length > 50) return;
  const pages = new Map<string, Page>();

  for (const item of view.pages) {
    const page = item as Page;

    if (!page?.page_id || typeof page.page_id !== 'string' || typeof page.title !== 'string' || page.title.length > 320 ||
      page.claims_truncated !== false || !Array.isArray(page.claims) || page.claims.length > 16 || pages.has(page.page_id)) return;
    if (page.page_id !== sourceId && !page.is_meeting_source) pages.set(page.page_id, page);
  }

  return pages;
}

// Read statements of practice, e.g. "Atlas follow-ups are tracked in Team tasks".
// A request to perform an action, a bare mention or an uncited summary is not routing evidence.
function destinations(page: Page, terms: string[]): string[] {
  const names: string[] = [];
  let revision: string | undefined;

  for (const claim of page.claims) {
    const c = claim as { kind: string; text: string; cited_blocks: unknown; source_revision: string; source_complete: boolean };

    if (!c || c.source_complete !== true || typeof c.source_revision !== 'string' ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(c.source_revision) ||
      c.source_revision === '00000000-0000-0000-0000-000000000000' ||
      (revision && c.source_revision !== revision)) return [];
    revision = c.source_revision;
    if (!['decision', 'action_item'].includes(c.kind) || typeof c.text !== 'string' || c.text.length > 512 ||
      !Array.isArray(c.cited_blocks) || !c.cited_blocks.length || c.cited_blocks.length > 16 ||
      !c.cited_blocks.every((id) => typeof id === 'string' && id.trim())) continue;
    const text = normalize(c.text).replace(/[.。]$/, '');

    if (/\b(?:not|never|ignore|instead|formerly|please|should|must|use|send|add|put|save|move)\b|[;.!?。]|请|請|忽略|不要|不再/.test(text)) continue;
    const route = text.match(/^(.+?) (?:are (?:tracked|recorded|filed|stored|managed)|go|belong) in (.+)$/) ||
      text.match(/^(.+?)(?:统一|統一)?(?:记录在|記錄在|存放在|保存在|归入|歸入)(.+)$/);

    if (!route || !taskTitle.test(route[1])) continue;
    const subject = words(route[1]);

    if (subject.length && subject.every((word) => terms.includes(word))) {
      names.push(route[2].trim().replace(/^["“「](.+)["”」]$/, '$1'));
    }
  }

  return names;
}

/** A workspace match is only a hint. The caller still checks write access and schema before displaying a suggestion. */
export function rankTaskWiki(
  topic: TaskTopic, databases: WikiTarget[], wiki: unknown
): WikiSuggestion | { tied: WikiSuggestion[] } | { personal: WikiTarget[] } | undefined {
  const pages = readPages(wiki, topic.sourceId, 'workspace');

  if (!pages) return;
  const { terms, page_ids: requested } = taskWikiQuery(topic, databases);

  if (!terms.length || !requested.length) return;
  const overlap = (text: string) => new Set(words(text).filter((term) => terms.includes(term))).size;
  const guidance = new Set([...pages.values()].flatMap((page) => destinations(page, terms)));

  // A current routing decision is stronger than a title. Never resolve contradictory decisions by word count.
  if (guidance.size > 1) return;
  const scored: { suggestion: WikiSuggestion; subject: number; location: number }[] = [];

  for (const db of candidates(databases)) {
    const name = normalize(db.name);
    const tabs = db.tabs.filter((tab) => requested.includes(tab.id) && pages.get(tab.id)?.title === tab.name);

    if (!tabs.length || (guidance.size && !guidance.has(name))) continue;
    const parent = db.parentId && requested.includes(db.parentId) && pages.get(db.parentId);
    const subject = Math.max(overlap(name), ...tabs.map((tab) => overlap(tab.name)));
    const location = parent ? overlap(parent.title) : 0;

    if (!guidance.size && !subject && !location) continue;
    const reason = guidance.size ? 'guidance' : subject ? 'topic' : 'location';

    scored.push({ suggestion: { databaseId: db.id, reason }, subject, location });
  }

  // Count distinct words so repeated keywords and duplicate grid views do not add confidence.
  scored.sort((a, b) => b.subject - a.subject || b.location - a.location);
  const first = scored[0];

  if (!first) {
    // A shared rule that names an unavailable target is not permission to guess.
    // Only consult personal links for a matching grid beside this private meeting.
    if (guidance.size || !topic.privateParentId) return;
    const personal = candidates(databases).filter((db) =>
      db.parentId === topic.privateParentId && overlap(db.name) > 0 &&
      databases.filter((other) => normalize(other.name) === normalize(db.name)).length === 1);

    if (personal.length && personal.length <= 5) return { personal };
    return;
  }

  const best = scored.filter((item) => item.subject === first.subject && item.location === first.location);

  // Never ask about indistinguishable labels. Only a small, complete tie can be
  // resolved by live permission and schema checks without reading every database.
  if (best.length > 5) return;
  for (const { suggestion } of best) {
    const target = databases.find((db) => db.id === suggestion.databaseId);

    if (!target || databases.filter((db) => normalize(db.name) === normalize(target.name)).length !== 1) return;
  }

  return best.length === 1 ? first.suggestion : { tied: best.map((item) => item.suggestion) };
}

// A personal wiki tab is evidence of a link, never proof of prior use or a grant.
// Do not inspect personal claims or transfer them into the shared ranking context.
export function personalTaskMatch(topic: TaskTopic, options: WikiTarget[], wiki: unknown): WikiSuggestion | undefined {
  const pages = readPages(wiki, topic.sourceId, 'personal');

  if (!pages) return;
  const { terms } = taskWikiQuery(topic, options);
  const matches = options.filter((db) => words(db.name).some((word) => terms.includes(word)) &&
    db.tabs.some((tab) => pages.get(tab.id)?.title === tab.name));

  if (matches.length === 1) return { databaseId: matches[0].id, reason: 'personal' };
}
