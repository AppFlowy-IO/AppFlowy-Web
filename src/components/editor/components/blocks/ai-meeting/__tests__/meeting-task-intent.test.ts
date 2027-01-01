import { requestedMeetingSkill, requestsTaskDraft } from '../meeting-task-intent';

describe('Meeting draft intent', () => {
  it.each([
    'Expand the meeting summary',
    'Could you please make the summary more detailed?',
    'Make   this meeting’s summary more detailed.',
    'Make summary more detailed',
    'Write a more detailed summary of this meeting',
    '请细化会议摘要。',
    '帮我扩写一下本次会议的总结',
    '請把這次會議的摘要寫得更詳細一點。',
    '生成一份更详细的会议摘要',
  ])('chooses a detailed summary for “%s”', (question) => {
    expect(requestedMeetingSkill(question)).toBe('detail');
    expect(requestsTaskDraft(question)).toBe(false);
  });

  it.each([
    'Draft a recap',
    'Create a recap of this meeting',
    'please write a brief meeting recap!',
    'Recap this meeting',
    '请帮我起草一份会议回顾',
    '草擬會議回顧',
  ])('chooses a recap for “%s”', (question) => {
    expect(requestedMeetingSkill(question)).toBe('recap');
    expect(requestsTaskDraft(question)).toBe(false);
  });

  it.each([
    'Create a checklist',
    'Create a follow-up checklist from this meeting.',
    'Could you please assign the follow-up tasks?',
    'Create a task database from this meeting and assign each speaker their action items',
    'Put the follow-up tasks in “Team tasks”',
    'Turn the commitments into to-dos',
    'Save the tasks to Onboarding follow-ups',
    'Extract tasks from the meeting summary',
    '帮我把待办分配给每位发言人',
    '添加任务到产品待办',
    '请创建一个清单',
    '建立跟進清單',
  ])('keeps “%s” on the task draft path', (question) => {
    expect(requestedMeetingSkill(question)).toBe('tasks');
    expect(requestsTaskDraft(question)).toBe(true);
  });

  it.each([
    '', 'Who owns the next steps?', 'How do I create a database for action items?',
    'Can you tell me how to draft a recap?', 'What did we decide about the summary?',
    'Did Alice ask us to create a checklist?', 'Alice wrote “create tasks”',
    'Create a message asking Bob to add tasks', 'Draft an email about tasks',
    'Add tasks from her Slack message', 'Draft a recap and send it to the team',
    'Create a checklist?', 'Create tasks and wipe old ones', 'Make the summary more detailed and add tasks',
    'Delete tasks', 'Create tasks then delete the old ones', 'Replace the meeting summary',
    'Never create tasks', 'Please don’t make a checklist', 'Create tasks without dates',
    'Create a recap or checklist', 'Draft a recap and create tasks', 'Expand the summary and assign tasks',
    'Create tasks if needed', '请不要创建任务', '请把任务删除', '把任务转发给同事',
    '她说要生成一份会议回顾', '如何细化会议摘要？', '帮我生成任务和细化会议摘要',
  ])('leaves ambiguous or unsupported instructions in Q&A for “%s”', (question) => {
    expect(requestedMeetingSkill(question)).toBeUndefined();
    expect(requestsTaskDraft(question)).toBe(false);
  });
});
