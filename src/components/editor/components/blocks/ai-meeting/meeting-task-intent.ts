// A shortcut for the same draft as the Tasks button. Keep questions about past
// assignments in Q&A. Even a direct command cannot authorize a database write.
export function requestsTaskDraft(question: string): boolean {
  const text = question.trim().toLowerCase().replace(/\s+/g, ' ');

  if (/^(?:(?:can|could|would|will) you )?(?:please )?(?:create|draft|make|generate|prepare|assign|extract|turn|build|add|put)\b/.test(text)) {
    return /\b(?:tasks?|to[ -]?dos?|action items?|follow[ -]?up (?:checklist|doc(?:ument)?|page))\b/.test(text);
  }

  return /^(?:请|麻烦|請|麻煩)?(?:帮我|幫我|为我|為我)?(?:创建|建立|生成|提取|分配|整理|新增|創建|把|将|將)/.test(text)
    && /任务|任務|待办|待辦|行动项|行動項|跟进清单|跟進清單/.test(text);
}
