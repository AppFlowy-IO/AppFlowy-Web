import { suggestTaskDestination, taskParentPath } from '../meeting-task-suggestion';

const catalog = (...names: string[]) => names.map((name, index) => ({ id: String(index), name }));
const target = { kind: 'existing', databaseId: '1', reason: 'named' };
const choose = { kind: 'choose' };

describe('Meeting task destination suggestions', () => {
  it.each([
    ['Create a new one', 'new'],
    ['Please make a new one instead.', 'new'],
    ['新建一个', 'new'],
    ['Create a task database from this meeting.', 'new'],
    ['Put these tasks in a new database', 'new'],
    ['Create a follow-up document with a checklist for this meeting.', 'document'],
    ['请创建一个新的任务数据库', 'new'],
    ['建立跟進清單', 'document'],
  ])('respects an explicit creation request in "%s"', (question, kind) => {
    expect(suggestTaskDestination(question, catalog('Tasks'))).toEqual({ kind });
  });

  it.each([
    ['Add the follow-ups to Roadmap', 'Roadmap'],
    ['Add tasks to the database called Roadmap', 'Roadmap'],
    ['Save the tasks to the database named “Roadmap”', 'Roadmap'],
    ['Add the tasks to Onboarding follow-ups', 'Onboarding follow-ups'],
    ['Add tasks to Onboarding follow-ups', 'Onboarding follow-ups'],
    ['Create tasks for this meeting in Roadmap', 'Roadmap'],
    ['Put the follow-up tasks in “Meeting tasks · QA 20270101”', 'Meeting tasks · QA 20270101'],
    ['Add these tasks to the PLATFORM  database.', 'Platform'],
    ['Create tasks in the [Dev]+ database', '[Dev]+'],
    ['请把待办添加到「研发任务」数据库', '研发任务'],
    ['Put tasks in “New Task Database”', 'New Task Database'],
    ['把任務放到產品看板', '產品看板'],
  ])('resolves the complete catalog name in "%s"', (question, name) => {
    expect(suggestTaskDestination(question, catalog('Tasks', name))).toEqual(target);
  });

  it.each([
    'Create follow-up tasks',
    'Create tasks for this meeting.',
    'Create tasks in a database',
    'Put tasks into an existing task database',
    'Create follow-up tasks from this meeting',
    'List only follow-up tasks explicitly accepted in this meeting, one per line. ' +
      'Include owners and dates only when confirmed. Exclude proposals and examples.',
    '帮我整理本次会议的待办',
  ])('suggests a single task-like candidate for "%s"', (question) => {
    expect(suggestTaskDestination(question, catalog('Notes', 'Team action items')))
      .toEqual({ kind: 'discover', fallbackId: '1' });
  });

  it.each<[string, string[]]>([
    ["Don't create a new one", ['Tasks']],
    ['Create a new one or use Tasks', ['Tasks']],
    ['Create tasks for Roadmap', ['Tasks']],
    ['Create a task database or a document', ['Tasks']],
    ['Add the tasks to Missing', ['Tasks']],
    ['Add tasks to “Other Tasks”', ['Tasks']],
    ['Put tasks in Projects', [' Projects ', 'PROJECTS']],
    ['Add tasks to Alpha and Beta', ['Alpha', 'Beta']],
    ['Add tasks to the Tasks database, not Roadmap', ['Tasks']],
    ['Create tasks but don’t use Tasks', ['Tasks']],
    ['请不要把待办添加到任务清单', ['任务清单']],
    ['把待办保存到缺失的数据库', ['待办']],
  ])('leaves an explicit, ambiguous or negative command to the user: %s', (question, names) => {
    expect(suggestTaskDestination(question, catalog(...names))).toEqual(choose);
  });

  it.each<[string, string[]]>([
    ['Create follow-up tasks', ['Tasks', 'Meeting follow-ups']],
    ['Create tasks', []],
    ['Create tasks', ['Notes', 'Inbox']],
    ['Create follow-up tasks', ['Roadmap']],
    ['Create tasks', ['']],
    ['Create tasks', ['0']],
  ])('asks the wiki without a name-only fallback for "%s" (%j)', (question, names) => {
    expect(suggestTaskDestination(question, catalog(...names))).toEqual({ kind: 'discover' });
  });
});


it('uses an exact named space ahead of private defaults and never redirects an unknown location', () => {
  const parents = catalog('Team', 'My notes');
  const options = { parents, privatePath: [parents[1]] };

  expect(taskParentPath('Create a checklist in Team', options)).toEqual([parents[0]]);
  expect(taskParentPath('Create a checklist in Unknown', options)).toEqual([]);
  expect(taskParentPath('Create a checklist in Team', { ...options, parents: catalog('Team', 'TEAM') })).toEqual([]);
  expect(taskParentPath('Create a checklist from this meeting', options)).toEqual(options.privatePath);
});
