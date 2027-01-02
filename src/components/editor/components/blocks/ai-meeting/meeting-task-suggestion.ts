import type { TaskOptions, TaskTarget } from './meeting-task-publish';
import type { TaskTopic, WikiTarget } from './meeting-task-wiki';

export type TaskSuggestion =
  | { kind: 'new' }
  | { kind: 'document' }
  | { kind: 'existing'; databaseId: string; reason: 'named' }
  | { kind: 'discover'; fallbackId?: string }
  | { kind: 'previous' }
  | { kind: 'choose' };

const choose: TaskSuggestion = { kind: 'choose' };
const taskName = /\b(?:tasks?|to[ -]?dos?|action items?|follow[ -]?ups?)\b|任务|任務|待办|待辦|行动项|行動項|跟进|跟進/;
const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

// Treat a destination as a complete name, not a substring. In particular, "Tasks"
// in "add tasks to Missing Tasks" must never send the user to a different grid.
function requestedNames(text: string): string[] | undefined {
  // The built-in skill says “in this meeting”. That describes the task source.
  const request = text.replace(/\b(?:in|for|on) (?:this|the) meeting\b(?=[,.]| (?:in|to|into) |$)/g, '');
  const phrase = request.match(/(?:\b(?:to|in|into|under|using|use|named|called|for|on|onto) |(?:到|至|存入|放入|加入|放在|使用)\s*)(.+)$/)?.[1];

  if (!phrase) return;
  // “For me” can be a polite ending or part of the name. If both are grids, ask.
  const variants = phrase.endsWith(' for me') ? [phrase, phrase.replace(/ for me$/, '')] : [phrase];

  return variants.flatMap((variant) => {
    const label = variant.replace(/^the /, '').replace(/^database (?:called |named )?/, '')
      .replace(/(?: database|数据库|資料庫)$/, '').trim();
    const unquoted = label.replace(/^["'“‘「《](.+)["'”’」》]$/, '$1');

    return [variant, label, unquoted];
  });
}

/** Suggest from the caller's catalog only. The caller validates the live schema and asks before saving. */
export function suggestTaskDestination(question: string, databases: TaskTarget[]): TaskSuggestion {
  const text = normalize(question).replace(/[.!?。]+$/, '');

  // A short creation reply after clarification must not reuse a previous
  // database. Match the entire reply so a quoted name or negation stays intact.
  if (/^(?:please )?(?:(?:create|make|build|use|set up) )?(?:a )?new (?:one|(?:task )?database)(?: instead)?$/.test(text) ||
    /^(?:请|請)?(?:新建|创建|創建|建立)(?:一个|一個)(?:新的?)?$/.test(text)) return { kind: 'new' };

  if (!text || /\b(?:no|not|never|don['’]t|except|without|instead|avoid|or)\b|不要|别|別|不能|禁止|或者|还是|還是/.test(text)) return choose;

  const grid = /\b(?:create|make|build|generate) (?:a )?(?:new )?(?:task |follow[ -]up )?database\b/.test(text) ||
    /\b(?:in|to|into) (?:a )?new (?:task )?database\b/.test(text) ||
    /(?:创建|創建|新建|建立|新增)(?:一个|一個)?(?:新的?)?(?:任务|任務|待办|待辦)?(?:数据库|資料庫)/.test(text);
  const document = /\b(?:create|make|draft|generate) (?:a )?(?:new )?(?:follow[ -]up |task )?(?:doc(?:ument)?|checklist|page)\b/.test(text) ||
    /(?:创建|創建|新建|建立|新增)(?:一个|一個)?(?:跟进|跟進)?(?:清单|清單|文档|文件)/.test(text);

  if (grid && document) return choose;
  if (grid) return { kind: 'new' };
  if (document) return { kind: 'document' };

  if (/ (?:in|into|to) (?:the )?same database$|(?:到|至|放在)(?:同一|上次的)(?:个|個)?(?:数据库|資料庫)$/.test(text)) {
    return { kind: 'previous' };
  }

  const request = text.replace(/ (?:in|into|to) (?:a|an existing|a suitable|the most suitable) (?:task )?database$/, '');
  const names = requestedNames(request);

  // An unresolved explicit destination never falls back to the only task-like database.
  if (!names && /["“”「」《》]|\bdatabase\b|数据库|資料庫/.test(request)) return choose;
  const matches = databases.filter(({ name, id }) => {
    const label = normalize(name);

    if (!id || !label || label === normalize(id)) return false;
    return names ? names.includes(label) : taskName.test(label);
  });

  // An explicit but unavailable name must not turn into a discovery request.
  if (names) {
    return matches.length === 1 ? { kind: 'existing', databaseId: matches[0].id, reason: 'named' } : choose;
  }

  return { kind: 'discover', fallbackId: matches.length === 1 ? matches[0].id : undefined };
}

// Only a plain creation request may inherit the verified private home. An unresolved
// location must not silently become a different destination.
export function taskParentPath(question: string, options: Pick<TaskOptions, 'parents' | 'privatePath'>): TaskTarget[] {
  const text = normalize(question).replace(/[.!?。]+$/, '');
  const named = text.match(/ (?:in|under|inside) (.+)$/)?.[1] ??
    text.match(/(?:在|放到|保存到)(.+?)(?:下|中)?(?:创建|創建|建立|新建)/)?.[1];

  if (named && !/^(?:this|the) meeting$/.test(named)) {
    const name = named.replace(/^["“「](.+)["”」]$/, '$1');
    const matches = options.parents.filter((parent) => normalize(parent.name) === name);

    return matches.length === 1 ? matches : [];
  }

  if (!/(?:database|checklist|document|doc|page)(?: (?:from|for|in) (?:this|the) meeting)?$|(?:数据库|資料庫|清单|清單|文档|文件)$/.test(text)) return [];
  return options.privatePath ?? [];
}

export type TaskPlan = {
  value: string;
  preflighted?: boolean;
  reason?: 'named' | 'suggested' | 'topic' | 'guidance' | 'location' | 'previous' | 'personal';
};

type AgentTarget = { database_id?: string; target_name?: string };

// Check the current catalog even for a server-resolved target. If a named grid was
// removed or renamed, never substitute an identically named grid with another ID.
function catalogTarget(databases: WikiTarget[], reason: 'named' | 'previous' | 'suggested', id?: string, name?: string): TaskPlan {
  const label = name && normalize(name);
  const matches = databases.filter((db) => label ? normalize(db.name) === label : db.id === id);
  const [target] = matches;

  if (matches.length !== 1 || !target?.name.trim() || !target.id || target.id === target.name ||
    (id && target.id !== id)) return { value: '' };
  if (reason === 'previous' && databases.some((db) => db !== target && normalize(db.name) === normalize(target.name))) {
    return { value: '' };
  }

  return { value: target.id, reason };
}

/** Suggestions are only preflight candidates. A user must confirm a live, validated target. */
export async function planTaskDestination(
  workspaceId: string,
  databases: WikiTarget[],
  request: { question: string; topic: TaskTopic; previous?: string; hint?: AgentTarget },
  signal: AbortSignal,
  onLookup: () => void,
  privateParentId?: string
): Promise<TaskPlan> {
  const { hint: target, previous } = request;
  const suggestion = suggestTaskDestination(request.question, databases);

  // An agent hint cannot resolve a negation, an alternative, or a missing name
  // by picking another grid whose label happens to be a substring.
  if (suggestion.kind === 'choose') return { value: '' };
  if (target?.target_name) {
    const named = catalogTarget(databases, 'named', target.database_id, target.target_name);

    if (suggestion.kind === 'existing' && named.value !== suggestion.databaseId) return { value: '' };
    if (suggestion.kind !== 'existing' && suggestion.kind !== 'discover') return { value: '' };
    return named;
  }

  if (suggestion.kind === 'existing') {
    if (target?.database_id && target.database_id !== suggestion.databaseId) return { value: '' };
    return { value: suggestion.databaseId, reason: 'named' };
  }

  if (suggestion.kind === 'document' || suggestion.kind === 'new') return { value: suggestion.kind };
  if (previous || suggestion.kind === 'previous') return catalogTarget(databases, 'previous', previous);
  if (target?.database_id) return catalogTarget(databases, 'suggested', target.database_id);

  if (!databases.length || signal.aborted) return { value: '' };

  onLookup();
  try {
    const { lookupTaskWiki } = await import('./meeting-task-publish');
    const hint = await lookupTaskWiki(workspaceId, privateParentId
      ? { ...request.topic, privateParentId } : request.topic, databases, signal);

    if (signal.aborted || hint === 'choose') return { value: '' };
    if (hint) {
      return databases.some(({ id }) => id === hint.databaseId)
        ? { value: hint.databaseId, reason: hint.reason, preflighted: hint.preflighted } : { value: '' };
    }
  } catch {
    // Offline or older Cloud: keep the original local picker. Don't surface private diagnostics.
  }

  return suggestion.fallbackId ? { value: suggestion.fallbackId, reason: 'suggested' } : { value: '' };
}
