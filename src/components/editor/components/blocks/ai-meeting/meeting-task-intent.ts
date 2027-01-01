type DraftSkill = 'detail' | 'recap' | 'tasks';

// A pasted instruction or a request to communicate, undo or destroy something
// belongs in Q&A. Do not cherry-pick one supported verb from a mixed request.
function needsClarification(text: string) {
  return /\b(?:no|not|never|without|instead|except|or|whether|if|maybe|don'?t|shouldn'?t|can'?t)\b/.test(text) ||
    /\b(?:delete|erase|remove|replace|overwrite|clear|cancel|archive|discard|undo|drop|trash|destroy|wipe|purge)\b/.test(text) ||
    /\b(?:send|forward|publish|post|share|invite|emails?|messages?|slack|said|says|asked|wrote|quoted|ignore)\b/.test(text) ||
    /不要|请勿|請勿|禁止|不用|无需|無需|别|別|不想|不能|或者|还是|還是|如果|是否|[吗嗎呢]$/.test(text) ||
    /删除|刪除|清空|替换|替換|覆盖|覆蓋|撤销|撤銷|取消|发送|發送|转发|轉發|分享|发布|發佈|消息|訊息|邮件|郵件|[说說]/.test(text);
}

function asksForTasks(text: string) {
  if (/^(?:create|draft|make|generate|prepare|assign|extract|turn|build|add|put|save|file|log|record)\b/.test(text)) {
    return /\b(?:tasks?|to[ -]?dos?|action items?|follow[ -]?ups|follow[ -]?up (?:checklist|doc(?:ument)?|page))\b/.test(text) ||
      /^(?:create|make|draft|generate) (?:a )?(?:new )?checklist\b/.test(text);
  }

  return /^(?:创建|建立|生成|提取|分配|整理|新增|保存|添加|加入|储存|儲存|創建|新建|把|将|將)/.test(text) &&
    /任务|任務|待办|待辦|行动项|行動項|跟进清单|跟進清單|^(?:创建|創建|新建|建立|生成)(?:一个|一個|一份)?清[单單]/.test(text);
}

/** Only select a private draft. Applying an edit or publishing a follow-up still needs confirmation. */
export function requestedMeetingSkill(question: string): DraftSkill | undefined {
  const request = question.normalize('NFKC').toLowerCase().trim().replace(/’/g, "'").replace(/\s+/g, ' ');

  if (request.endsWith('?') && !/^(?:can|could|would|will) you /.test(request)) return;
  const text = request
    .replace(/^(?:(?:can|could|would|will) you )?(?:please )?/, '')
    .replace(/^(?:请|麻烦|請|麻煩)?(?:帮我|幫我|为我|為我)?/, '').replace(/[.!?。]+$/, '');

  if (!text || needsClarification(text)) return;

  if (/^(?:draft|write|create|prepare|generate|make) (?:a |the )?(?:short |brief |quick )?(?:meeting )?recap(?: (?:of|from|for) (?:this|the) meeting)?$/.test(text) ||
    /^recap (?:this|the) meeting$/.test(text) ||
    /^(?:起草|草拟|草擬|撰写|撰寫|写|寫|生成|整理)(?:一份|一个|一個)?(?:本次|这次|這次)?(?:会议|會議)回[顾顧]$/.test(text)) {
    return 'recap';
  }

  const summary = text.replace(/(?: of (?:the|this) meeting)$/, '')
    .replace(/(?:本次|这次|這次)?(?:会议|會議)的?/, '');

  if (/^(?:expand|elaborate on) (?:the |this )?(?:meeting(?:'s)? )?summary$/.test(summary) ||
    /^make (?:the |this )?(?:meeting(?:'s)? )?summary more detailed$/.test(summary) ||
    /^(?:write|make|create|generate) a (?:more )?detailed (?:meeting )?summary$/.test(summary) ||
    /^(?:细化|細化|扩写|擴寫|扩展|擴展|丰富|豐富)(?:一下)?(?:摘要|总结|總結)$/.test(summary) ||
    /^(?:把|将|將)(?:摘要|总结|總結)(?:写|寫)?得?更?[详詳][细細](?:一点|一點|一些)?$/.test(summary) ||
    /^(?:写|寫|生成|撰写|撰寫)(?:一份)?更?[详詳][细細]的(?:摘要|总结|總結)$/.test(summary)) {
    return 'detail';
  }

  if (asksForTasks(text) && !/\b(?:recap|expand|detailed summary|summary more detailed)\b|回顾|回顧|细化|細化|扩写|擴寫/.test(text)) return 'tasks';
}

export function requestsTaskDraft(question: string): boolean {
  return requestedMeetingSkill(question) === 'tasks';
}
