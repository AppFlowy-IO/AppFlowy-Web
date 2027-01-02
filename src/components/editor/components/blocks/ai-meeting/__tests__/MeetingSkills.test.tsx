import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Element, Node } from 'slate';
import * as Y from 'yjs';

import translations from '@/@types/translations/en.json';
import japanese from '@/@types/translations/ja-JP.json';
import korean from '@/@types/translations/ko-KR.json';
import simplifiedChinese from '@/@types/translations/zh-CN.json';
import traditionalChinese from '@/@types/translations/zh-TW.json';
import { ERROR_CODE } from '@/application/constants';
import * as chatApi from '@/application/services/js-services/http/meeting-chat-api';
import type { MeetingChatAnswer, MeetingSkillTemplate } from '@/application/services/js-services/http/meeting-chat-api';
import { getView } from '@/application/services/js-services/http/view-api';
import { YjsEditor } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { createBlock, deleteBlock, getBlock, getChildrenArray, getPageId, initializeDocumentStructure, updateBlockParent } from '@/application/slate-yjs/utils/yjs';
import { BlockType, ViewLayout, YjsEditorKey, YSharedRoot } from '@/application/types';
import { PortalContainerContext } from '@/components/ui/portal-container';

import { applyAudioTranscript, initializeMeetingSections } from '../ai-meeting.import';
import { reviewMeetingEdit } from '../meeting-skill-drafts';
import { loadTaskMembers, loadTaskOptions, lookupTaskWiki, publishMeetingTasks, validateTaskTarget } from '../meeting-task-publish';
import { reviewedTasks, suggestedMember, taskLines } from '../meeting-task-review';
import { MeetingSkillActions } from '../MeetingSkillActions';
import { EvaButton, MeetingSkills } from '../MeetingSkills';
import { MeetingTaskDestinationContext } from '../useMeetingChat';

const copy = translations.document.aiMeeting.skills;
const mockT = (key: string, options?: { name?: string; number?: number; parent?: string }) => {
  const value = key.split('.').reduce<unknown>((current, part) => (current as Record<string, unknown>)?.[part], translations);

  return typeof value === 'string' ? value.replace('{{name}}', options?.name ?? '').replace('{{number}}', String(options?.number)).replace('{{parent}}', options?.parent ?? '') : key;
};

let mockUser: string;
let mockLocale: string;
const docs: Y.Doc[] = [];

jest.mock('@/application/services/js-services/http/view-api', () => ({ getView: jest.fn() }));
jest.mock('../meeting-task-publish', () => ({
  loadTaskOptions: jest.fn(),
  loadTaskMembers: jest.fn(),
  lookupTaskWiki: jest.fn(),
  validateTaskTarget: jest.fn(),
  publishMeetingTasks: jest.fn(),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT, i18n: { language: mockLocale } }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ userId: mockUser }),
  isTokenSessionCurrent: ({ userId }: { userId: string }) => userId === mockUser,
}));

beforeEach(() => {
  mockUser = 'owner';
  mockLocale = 'en';
  jest.spyOn(chatApi, 'getMeetingChatSkills').mockResolvedValue([]);
  jest.spyOn(console, 'debug').mockImplementation(jest.fn());
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  docs.splice(0).forEach((doc) => doc.destroy());
  jest.restoreAllMocks();
});

function button(name: string) {
  return screen.getByRole<HTMLButtonElement>('button', { name });
}

function click(name: string) {
  fireEvent.click(button(name));
}

describe('Localized meeting skill defaults', () => {
  const catalog = ['recap', 'followUp', 'tasks', 'detail', 'handoff'].map((id) => ({
    id, name: `Server ${id}`, prompt: `Run ${id}`, ...(id === 'tasks' && { page_prompt: 'Include page items' }),
  }));

  it('shares one read across blocks and a page, keeps server order and derives the action from the ID', async () => {
    const onRun = jest.fn();

    jest.mocked(chatApi.getMeetingChatSkills).mockResolvedValue(catalog);
    const menu = (docked = false) => <MeetingSkills workspaceId='menu-order' docked={docked} onRun={onRun} />;
    const view = render(<>{menu()}{menu(true)}</>);

    await waitFor(() => expect(screen.getAllByText('Server recap')).toHaveLength(2));
    expect(chatApi.getMeetingChatSkills).toHaveBeenCalledTimes(1);
    expect(chatApi.getMeetingChatSkills).toHaveBeenCalledWith('menu-order', 'en', expect.any(AbortSignal));
    const [inline, corner] = screen.getAllByRole('group', { name: copy.title });

    expect(within(inline).getAllByText(/^Server /).map((n) => n.textContent))
      .toEqual(['Server followUp', 'Server tasks', 'Server detail', 'Server handoff', 'Server recap']);
    for (const skill of catalog) fireEvent.click(within(inline).getByRole('button', { name: skill.name }));
    fireEvent.pointerEnter(corner);
    fireEvent.click(within(corner).getByRole('button', { name: 'Server tasks' }));
    expect(onRun.mock.calls).toEqual([
      ['Run recap', 'recap'], ['Run followUp', 'custom'], ['Run tasks', 'tasks'],
      ['Run detail', 'detail'], ['Run handoff', 'custom'], ['Include page items', 'tasks'],
    ]);
    view.unmount();
    render(menu());
    await screen.findByText('Server recap');
    expect(chatApi.getMeetingChatSkills).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(0);
  });

  it('keeps personal edits ahead of defaults and restores current server prompts, including new IDs', async () => {
    const onRun = jest.fn();
    const key = 'appflowy:meeting-skills:override:owner';
    const mine = { id: 'mine', name: 'Personal', prompt: 'Only mine' };

    localStorage.setItem(key, JSON.stringify([
      mine, { id: 'tasks', name: 'My tasks', prompt: 'My own instructions' },
      { id: 'followUp', name: 'My draft', prompt: 'Write it' },
    ]));
    jest.mocked(chatApi.getMeetingChatSkills).mockResolvedValue(catalog);
    render(<MeetingSkills workspaceId='override' docked onRun={onRun} />);
    fireEvent.pointerEnter(screen.getByRole('group', { name: copy.title }));
    await screen.findByText('Server recap');
    expect(screen.queryByText('Server followUp')).toBeNull();
    click('My tasks');
    expect(onRun).toHaveBeenLastCalledWith('My own instructions', 'tasks');
    click('Edit My tasks');
    click(copy.restore);
    click('Server tasks');
    expect(onRun).toHaveBeenLastCalledWith('Include page items', 'tasks');
    click('Edit My draft');
    click(copy.restore);
    click('Server followUp');
    expect(onRun).toHaveBeenLastCalledWith('Run followUp', 'custom');
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([mine]);
  });

  it('keeps page checkboxes in scope when the server has no page-specific task prompt', async () => {
    const onRun = jest.fn();

    jest.mocked(chatApi.getMeetingChatSkills).mockResolvedValue(catalog.map(({ id, name, prompt }) => ({ id, name, prompt })));
    render(<MeetingSkills workspaceId='page-prompt' docked onRun={onRun} />);
    fireEvent.pointerEnter(screen.getByRole('group', { name: copy.title }));
    await screen.findByText('Server tasks');
    click('Server tasks');
    expect(onRun).toHaveBeenLastCalledWith(copy.pageTasksPrompt, 'tasks');
  });

  it('cancels an unfinished shared read only after the last menu closes', async () => {
    const get = jest.mocked(chatApi.getMeetingChatSkills).mockImplementation(() => new Promise(() => undefined));
    const menu = <MeetingSkills workspaceId='leave' onRun={jest.fn()} />;
    const first = render(menu);
    const second = render(menu);
    const signal = get.mock.calls[0][2];

    expect(get).toHaveBeenCalledTimes(1);
    await act(async () => first.unmount());
    expect(signal.aborted).toBe(false);
    await act(async () => second.unmount());
    expect(signal.aborted).toBe(true);
  });

  it('does not apply a late response or a pending edit across workspace, locale or account switches', async () => {
    const settle: Array<(skills: MeetingSkillTemplate[]) => void> = [];
    const get = jest.mocked(chatApi.getMeetingChatSkills).mockImplementation(() => new Promise((resolve) => settle.push(resolve)));
    const onRun = jest.fn();
    const menu = (id: string) => <MeetingSkills workspaceId={id} onRun={onRun} />;
    const view = render(menu('old'));

    click('Edit ' + copy.detail);
    view.rerender(menu('new'));
    expect(screen.queryByRole('dialog')).toBeNull();
    mockLocale = 'ja-JP';
    view.rerender(menu('new'));
    expect(get.mock.calls.map(([id, locale]) => [id, locale])).toEqual([['old', 'en'], ['new', 'en'], ['new', 'ja-JP']]);
    await act(async () => { settle[2](catalog); });
    expect(get.mock.calls[0][2].aborted).toBe(true);
    expect(get.mock.calls[1][2].aborted).toBe(true);
    await act(async () => {
      settle[0](catalog.slice(1));
      settle[1](catalog.slice(2));
    });
    click('Server recap');
    expect(onRun).toHaveBeenCalledWith('Run recap', 'recap');
    view.rerender(menu('pending'));
    expect(screen.queryByText('Server recap')).toBeNull();
    mockUser = 'another';
    await act(async () => { settle[3](catalog); });
    expect(screen.queryByText('Server recap')).toBeNull();
    click(copy.recap);
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it.each(['unsupported', 'malformed'])('retains bundled skills when the catalog is %s', async (failure) => {
    const onRun = jest.fn();

    if (failure === 'unsupported') jest.mocked(chatApi.getMeetingChatSkills).mockRejectedValue(new Error('404'));
    await act(async () => { render(<MeetingSkills workspaceId={failure} onRun={onRun} />); });
    click(copy.recap);
    expect(onRun).toHaveBeenCalledWith(copy.recapPrompt, 'recap');
    expect(button(copy.prd)).toBeTruthy();
  });
});

describe('After meeting skills', () => {
  it.each([
    ['en', translations, /cite their commitments.*ask which speaker I am and stop/, /explicit acceptance.*giving an instruction does not own/],
    ['ja-JP', japanese, /作業の出典.*どの発言者か尋ねてそこで止めて/, /明示的な引き受け.*指示しただけ.*担当者にしない/],
    ['ko-KR', korean, /약속의 출처.*어떤 발언자인지 묻고 멈추세요/, /명시적으로 수락.*지시만 한 발언자.*간주하지 마세요/],
    ['zh-CN', simplifiedChinese, /承诺的依据.*询问我是哪个发言人.*停下来/, /明确接受.*不要把下达指令的发言人当作负责人/],
    ['zh-TW', traditionalChinese, /承諾的依據.*詢問我是哪位發言人.*停下來/, /明確接受.*不要把下達指示的發言人當作負責人/],
  ] as const)('requires %s identity clarification with sources and explicit acceptance', (_, locale, who, accepted) => {
    const skills = locale.document.aiMeeting.skills;

    expect(skills.actionDraftPrompt).toMatch(who);
    expect(skills.handoffPrompt).toMatch(accepted);
  });

  it.each([
    ['en', translations, /later replies.*bugs.*expected behavior/, /scenarios.*independent customer reports/],
    ['ja-JP', japanese, /後のやり取り.*不具合.*期待する動作/, /シナリオ.*独立した報告/],
    ['ko-KR', korean, /후속 답변.*버그.*예상 동작/, /시나리오.*독립적인 고객 보고/],
    ['zh-CN', simplifiedChinese, /后续回复.*故障.*预期行为/, /场景.*独立的客户反馈/],
    ['zh-TW', traditionalChinese, /後續回覆.*錯誤.*預期行為/, /情境.*獨立的客戶回饋/],
  ] as const)('retains the %s resolution and independent evidence checks', (_, locale, gaps, reports) => {
    const skills = locale.document.aiMeeting.skills;

    expect(skills.gapsPrompt).toMatch(gaps);
    expect(skills.painPointsPrompt).toMatch(reports);
  });

  // An agreed “if X happens, do Y” rule can be settled even before X occurs.
  it.each([
    ['en', translations, /agreed conditions as decisions.*Exclude them from open items/],
    ['ja-JP', japanese, /合意済みの条件は決定事項.*未確定事項から除いて/],
    ['ko-KR', korean, /합의된 조건은 결정 사항.*미확정 항목에서 제외/],
    ['zh-CN', simplifiedChinese, /已商定的条件归入决策.*未决事项中排除/],
    ['zh-TW', traditionalChinese, /已議定的條件歸入決策.*未決事項中排除/],
  ] as const)('keeps agreed conditions out of the %s open items', (_, locale, condition) => {
    expect(locale.document.aiMeeting.skills.gapsPrompt).toMatch(condition);
  });

  // A question raised early in a meeting might be answered several turns later.
  it.each([
    ['en', translations, 'Check later replies', 'Exclude answered questions', 'none recorded'],
    ['ja-JP', japanese, '後のやり取りを確認', '回答済みの質問は除いて', '記録なし'],
    ['ko-KR', korean, '후속 답변을 확인', '해결된 질문은 제외', '기록 없음'],
    ['zh-CN', simplifiedChinese, '查看后续回复', '排除已解答的问题', '无记录'],
    ['zh-TW', traditionalChinese, '查看後續回覆', '排除已解答的問題', '無紀錄'],
  ] as const)('asks the %s PRD to check later replies and allow no open questions', (_, locale, check, omit, none) => {
    const { prdPrompt } = locale.document.aiMeeting.skills;

    expect(prdPrompt).toContain(check);
    expect(prdPrompt).toContain(omit);
    expect(prdPrompt).toContain(none);
  });

  it.each([
    ['en', translations, 'If the transcript is missing, ask for it', 'five short lines', 'never in the text'],
    ['ja-JP', japanese, '文字起こしがなければ', '5行', '本文には入れない'],
    ['ko-KR', korean, '전사문이 없으면', '다섯 줄', '본문에는 넣지 마세요'],
    ['zh-CN', simplifiedChinese, '如果没有转录', '五行', '不要放在正文'],
    ['zh-TW', traditionalChinese, '如果沒有逐字稿', '五行', '不要放在正文'],
  ] as const)('keeps %s drafts out of quotation mode and citations out of prose', (_, locale, missing, format, sources) => {
    const skills = locale.document.aiMeeting.skills;

    expect(skills.handoffPrompt).toContain(missing);
    expect(skills.prdPrompt).toContain(format);
    expect(skills.prdPrompt).toContain(sources);
    // The server treats these requests as a verbatim speaker quote, hiding
    // notes and summaries that a draft needs when the transcript is absent.
    const spokenQuote = /quote the speaker|speaker['’]s exact words|verbatim transcript|原话|原話|発言を引用|발언을 인용/i;

    for (const id of ['actionDraft', 'handoff', 'gaps', 'painPoints', 'prd'] as const) {
      expect(skills[`${id}Prompt`]).not.toMatch(spokenQuote);
    }
  });

  it('runs new draft suggestions only on demand as private prompts, including action items', () => {
    const onRun = jest.fn();

    render(<MeetingSkills workspaceId='space' docked onRun={onRun} />);
    fireEvent.pointerEnter(screen.getByRole('group', { name: copy.title }));
    expect(onRun).not.toHaveBeenCalled();

    for (const id of ['actionDraft', 'handoff', 'gaps', 'painPoints', 'prd'] as const) {
      click(copy[id]);
      expect(onRun).toHaveBeenLastCalledWith(copy[`${id}Prompt`], 'custom');
    }

    expect(onRun).toHaveBeenCalledTimes(5);
    expect(localStorage.length).toBe(0);
  });

  it('retains personal templates and edited drafts ahead of suggestions within the 12 slots', () => {
    const onRun = jest.fn();
    const key = 'appflowy:meeting-skills:space:owner';
    const templates = Array.from({ length: 8 }, (_, i) => ({ id: 'skill' + i, name: 'Test ' + i, prompt: 'Review' }));

    localStorage.setItem(key, JSON.stringify([...templates, { id: 'prd', name: 'My PRD', prompt: 'Draft my PRD' }]));
    render(<MeetingSkills workspaceId='space' onRun={onRun} />);
    expect(button('Test 7')).toBeTruthy();
    expect(button(copy.tasks)).toBeTruthy();
    expect(screen.queryByText(copy.prd)).toBeNull();
    expect(screen.queryByText(copy.actionDraft)).toBeNull();
    expect(screen.queryByRole('button', { name: copy.create })).toBeNull();
    click('My PRD');
    expect(onRun).toHaveBeenCalledWith('Draft my PRD', 'custom');
    click('Edit My PRD');
    click(copy.restore);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(templates);
    expect(button(copy.actionDraft)).toBeTruthy();
    expect(button(copy.create)).toBeTruthy();
  });

  it('restores the built-in handoff prompt without duplicating the shortcut', () => {
    const onRun = jest.fn();

    render(<MeetingSkills workspaceId='space' onRun={onRun} />);
    click('Edit ' + copy.handoff);
    fireEvent.change(screen.getByRole('textbox', { name: copy.instructions }), { target: { value: 'Check owners' } });
    click(translations.button.save);
    click(copy.handoff);
    expect(onRun).toHaveBeenLastCalledWith('Check owners', 'custom');
    click('Edit ' + copy.handoff);
    click(copy.restore);
    click(copy.handoff);
    expect(onRun).toHaveBeenLastCalledWith(copy.handoffPrompt, 'custom');
  });

  it('runs only the clicked prompt and keeps the quick action available when collapsed', () => {
    const onRun = jest.fn();

    render(<MeetingSkills workspaceId='space' onRun={onRun} />);
    expect(onRun).not.toHaveBeenCalled();
    click(copy.detail);
    click(copy.tasks);
    click(copy.collapse);
    expect(screen.queryByText(copy.tasks)).toBeNull();
    click(copy.recap);
    click(copy.title);
    expect(onRun.mock.calls).toEqual([[copy.detailPrompt, 'detail'], [copy.tasksPrompt, 'tasks'], [copy.recapPrompt, 'recap']]);
    expect(localStorage.length).toBe(0);
  });

  it('validates UTF-8 prompt bytes, puts custom skills first and isolates each account and workspace', () => {
    const onRun = jest.fn();
    const view = render(<MeetingSkills workspaceId='space' onRun={onRun} />);

    click(copy.create);
    fireEvent.change(screen.getByRole('textbox', { name: copy.name }), { target: { value: 'My review' } });
    const input = screen.getByRole('textbox', { name: copy.instructions });

    fireEvent.change(input, { target: { value: '会'.repeat(670) } });
    expect(button(translations.button.save).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'Review my decisions' } });
    click(translations.button.save);
    expect(onRun).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'My review' })).toBeTruthy();
    expect(screen.getByRole('button', { name: copy.recap })).toBeTruthy();
    click(copy.collapse);
    click('My review');
    expect(onRun).toHaveBeenCalledWith('Review my decisions', 'custom');
    view.rerender(<MeetingSkills workspaceId='other' onRun={onRun} />);
    expect(screen.queryByText('My review')).toBeNull();
    mockUser = 'collaborator';
    view.rerender(<MeetingSkills key='new-account' workspaceId='space' onRun={onRun} />);
    expect(screen.queryByText('My review')).toBeNull();
    mockUser = 'owner';
    view.rerender(<MeetingSkills key='owner' workspaceId='space' onRun={onRun} />);
    click('Edit My review');
    click(translations.button.delete);
    expect(screen.queryByText('My review')).toBeNull();
  });

  it('allows editing and restoring a default prompt without losing its action type', () => {
    const onRun = jest.fn();

    render(<MeetingSkills workspaceId='space' onRun={onRun} />);
    click(copy.library);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: copy.tasks }));
    fireEvent.change(screen.getByRole('textbox', { name: copy.instructions }), { target: { value: 'List decisions' } });
    click(translations.button.save);
    click(copy.tasks);
    expect(onRun).toHaveBeenCalledWith('List decisions', 'tasks');
    click('Edit ' + copy.tasks);
    click(copy.restore);
    click(copy.tasks);
    expect(onRun).toHaveBeenLastCalledWith(copy.tasksPrompt, 'tasks');
  });

  it('reserves room for all three built-ins and handles malformed preferences', () => {
    const key = 'appflowy:meeting-skills:space:owner';

    localStorage.setItem(key, '{');
    render(<MeetingSkills workspaceId='space' onRun={jest.fn()} />);
    expect(screen.getByText(copy.tasks)).toBeTruthy();
    localStorage.setItem(key, JSON.stringify(Array.from({ length: 14 }, (_, i) => ({ id: 'skill' + i, name: 'Test ' + i, prompt: 'Review' }))));
    act(() => { window.dispatchEvent(new Event('storage')); });
    expect(screen.getByText('Test 8')).toBeTruthy();
    expect(screen.queryByText('Test 9')).toBeNull();
    expect(screen.getByText(copy.tasks)).toBeTruthy();
    expect(screen.queryByRole('button', { name: copy.create })).toBeNull();
  });
});

describe('After meeting skills in the page corner', () => {
  it('starts compact, opens on hover, stays open over a row and runs only the selected action', () => {
    const onAsk = jest.fn();
    const onRun = jest.fn();

    render(<MeetingSkills workspaceId='space' docked onRun={onRun} onAsk={onAsk} />);
    const panel = screen.getByRole('group', { name: copy.title });

    expect(screen.queryByText(copy.tasks)).toBeNull();
    const quick = screen.getByRole('button', { name: copy.recap });

    fireEvent.pointerEnter(panel);
    expect(screen.getByRole('button', { name: copy.recap })).toBe(quick);
    expect(screen.getByRole('button', { name: copy.tasks })).toBeTruthy();
    fireEvent.pointerMove(screen.getByText(copy.detail));
    expect(screen.getByText(copy.tasks)).toBeTruthy();
    expect(onRun).not.toHaveBeenCalled();
    click(copy.tasks);
    expect(onRun).toHaveBeenCalledWith(copy.pageTasksPrompt, 'tasks');
    fireEvent.pointerLeave(panel);
    expect(screen.queryByText(copy.tasks)).toBeNull();
    click(`Eva · ${translations.document.aiMeeting.chat.pageLaunch}`);
    expect(onAsk).toHaveBeenCalledTimes(1);
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it('edits the primary shortcut without running it and keeps it in the library', () => {
    const onRun = jest.fn();

    render(<MeetingSkills workspaceId='space' docked onRun={onRun} onAsk={jest.fn()} />);
    fireEvent.pointerEnter(screen.getByRole('group', { name: copy.title }));
    click('Edit ' + copy.recap);
    fireEvent.change(screen.getByRole('textbox', { name: copy.name }), { target: { value: 'Write minutes' } });
    click(translations.button.save);
    expect(screen.queryByText(copy.recap)).toBeNull();
    click(copy.library);
    const library = within(screen.getByRole('dialog'));

    expect(library.getByRole('button', { name: 'Write minutes' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onRun).not.toHaveBeenCalled();
    click('Write minutes');
    expect(onRun.mock.calls).toEqual([[copy.recapPrompt, 'recap']]);
  });

  it('preserves a skill draft while scrolling away and hides the shortcut on dismissal', () => {
    const onRun = jest.fn();
    const dock = (inView: boolean) => (
      <MeetingSkills workspaceId='space' docked inView={inView} onRun={onRun} onAsk={jest.fn()} />
    );
    const view = render(dock(true));

    fireEvent.pointerEnter(screen.getByRole('group', { name: copy.title }));
    click('Edit ' + copy.recap);
    fireEvent.change(screen.getByRole('textbox', { name: copy.name }), { target: { value: 'My minutes' } });
    view.rerender(dock(false));
    expect(screen.getByDisplayValue('My minutes')).toBeTruthy();
    click(translations.button.cancel);
    expect(screen.queryByRole('group', { name: copy.title })).toBeNull();
    expect(screen.getByRole('button', { name: `Eva · ${translations.document.aiMeeting.chat.pageLaunch}` })).toBeTruthy();
    view.rerender(dock(true));
    expect(screen.getByRole('button', { name: copy.recap })).toBeTruthy();
    expect(screen.queryByText(copy.tasks)).toBeNull();
    expect(onRun).not.toHaveBeenCalled();
  });

  it('keeps the shortcut tooltip on the ordinary page launcher', async () => {
    render(<EvaButton onAsk={jest.fn()} />);
    const eva = screen.getByRole('button', { name: `Eva · ${translations.document.aiMeeting.chat.pageLaunch}` });

    act(() => eva.focus());
    expect((await screen.findByRole('tooltip')).textContent).toMatch(/Chat about this page(⌘J|Ctrl\+J)/);
  });

  it('keeps the page tooltip off the follow-up row while the skills are expanded', () => {
    jest.useFakeTimers();
    try {
      render(<MeetingSkills workspaceId='space' docked onRun={jest.fn()} onAsk={jest.fn()} />);
      const eva = screen.getByRole('button', { name: `Eva · ${translations.document.aiMeeting.chat.pageLaunch}` });

      fireEvent.pointerEnter(eva);
      act(() => eva.focus());
      fireEvent.pointerMove(eva);
      act(() => { jest.advanceTimersByTime(600); });
      expect(screen.getByRole('button', { name: copy.tasks })).toBeTruthy();
      expect(screen.queryByRole('tooltip')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });

  it('dismisses hover with Escape while keeping editor focus and leaving dialogs alone', () => {
    const editorKey = jest.fn();

    render(
      <>
        <textarea aria-label='Page body' onKeyDown={editorKey} />
        <MeetingSkills workspaceId='space' docked onRun={jest.fn()} onAsk={jest.fn()} />
      </>
    );
    const editor = screen.getByRole('textbox', { name: 'Page body' });
    const panel = screen.getByRole('group', { name: copy.title });

    act(() => editor.focus());
    fireEvent.pointerEnter(panel);
    fireEvent.keyDown(editor, { key: 'Escape', isComposing: true });
    expect(screen.getByText(copy.tasks)).toBeTruthy();
    editorKey.mockClear();
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(screen.queryByText(copy.tasks)).toBeNull();
    expect(document.activeElement).toBe(editor);
    expect(editorKey).not.toHaveBeenCalled();
    fireEvent.keyDown(editor, { key: 'Escape' });
    expect(editorKey).toHaveBeenCalledTimes(1);

    fireEvent.pointerEnter(panel);
    click(copy.create);
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('textbox', { name: copy.name }), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(copy.tasks)).toBeTruthy();
  });

  it('dismisses with minus or Escape and keeps the compact controls keyboard accessible', () => {
    render(<MeetingSkills workspaceId='space' docked onRun={jest.fn()} onAsk={jest.fn()} />);
    const panel = screen.getByRole('group', { name: copy.title });

    fireEvent.pointerEnter(panel);
    click(copy.collapse);
    expect(screen.queryByText(copy.tasks)).toBeNull();
    const quick = screen.getByRole('button', { name: copy.recap });

    act(() => quick.focus());
    expect(screen.getByRole('button', { name: copy.recap })).toBe(quick);
    expect(document.activeElement).toBe(quick);
    expect(screen.getByText(copy.tasks)).toBeTruthy();
    fireEvent.keyDown(screen.getByText(copy.tasks), { key: 'Escape' });
    expect(screen.queryByText(copy.tasks)).toBeNull();
    expect(document.activeElement).toBe(quick);
    // The same expansion affordance remains available for touch-only devices.
    click(copy.title);
    expect(screen.getByText(copy.detail)).toBeTruthy();
  });
});

function setup() {
  const doc = new Y.Doc();

  docs.push(doc);
  initializeDocumentStructure(doc, false, 'skills');
  const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const meeting = createBlock(sharedRoot, { ty: BlockType.AIMeetingBlock, data: { title: 'Weekly standup' } });

  updateBlockParent(sharedRoot, meeting, getBlock(getPageId(sharedRoot), sharedRoot), 0);
  const editor = { sharedRoot, isElementReadOnly: () => false } as unknown as YjsEditor;
  const meetingBlockId = meeting.get(YjsEditorKey.block_id);

  initializeMeetingSections(editor, meetingBlockId);
  const [summary, notes, transcript] = getChildrenArray(meeting.get(YjsEditorKey.block_children), sharedRoot).toArray();

  applyAudioTranscript(editor, meetingBlockId, transcript, {
    id: 'saved', text: 'Publish notes.', segments: [{ speaker: 'A', start: 2, end: 5, text: 'Publish notes.' }],
  });
  const read = (section: string) => traverseBlock(section, sharedRoot)!;
  const reply: MeetingChatAnswer = {
    complete: true, answer: '- [ ] Publish notes.\n- [ ] Publish notes.',
    sources: [{ block_id: transcript, revision: 'v1', meeting_section: 'transcript' }],
  };
  const props = { editor, meetingBlockId, reply, readOnly: false, authorize: jest.fn(async () => true), reveal: jest.fn() };

  return { props, read, doc, summary, notes, transcript };
}

describe('Private skill drafts and shared Yjs edits', () => {
  it('creates native unchecked tasks only after confirmation, keeps notes intact and deduplicates retries', async () => {
    const { props, read, notes, transcript } = setup();
    const original = read(transcript);

    expect(reviewMeetingEdit(props.editor, props.meetingBlockId, 'tasks')?.('Earlier note')).toBe(true);
    const before = read(notes);

    render(<MeetingSkillActions {...props} skill='tasks' />);
    click(copy.reviewTasks);
    click(translations.button.cancel);
    expect(props.authorize).not.toHaveBeenCalled();
    expect(read(notes)).toEqual(before);
    click(copy.reviewTasks);
    const input = screen.getByRole('textbox', { name: copy.addTasks });

    expect((input as HTMLTextAreaElement).value).toBe('Publish notes.');
    fireEvent.change(input, { target: { value: 'Publish notes.\n- Send report' } });
    click(copy.addTasks);
    await screen.findByText(copy.added);
    expect(props.authorize).toHaveBeenCalledTimes(1);
    expect(props.reveal).toHaveBeenCalledWith('notes');
    const tasks = read(notes).children.filter(Element.isElement).filter((node) => node.type === BlockType.TodoListBlock);

    expect(tasks.map((node) => Node.string(node))).toEqual(['Earlier note', 'Publish notes.', 'Send report']);
    for (const task of tasks) expect(task.data).toMatchObject({ checked: false });
    expect(read(transcript)).toEqual(original);
    expect(reviewMeetingEdit(props.editor, props.meetingBlockId, 'tasks')?.('Publish notes.')).toBe(false);
  });

  it('keeps the confirmation row visible after a long editable preview is measured', async () => {
    const { props } = setup();
    const scroll = jest.fn();
    const original = HTMLElement.prototype.scrollIntoView;

    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      const answer = Array.from({ length: 32 }, (_, index) => 'Task ' + index).join('\n');

      render(<MeetingSkillActions {...props} skill='tasks' reply={{ ...props.reply, answer }} />);
      click(copy.reviewTasks);
      await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: 'nearest' }));
      expect(props.authorize).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it('replaces only the summary, as plain text in a single transaction', async () => {
    const { props, read, doc, notes, transcript, summary } = setup();
    const before = [read(notes), read(transcript)];
    const updated = jest.fn();

    doc.on('update', updated);
    render(<MeetingSkillActions {...props} skill='detail' />);
    click(copy.reviewSummary);
    fireEvent.change(screen.getByRole('textbox', { name: copy.replace }), { target: { value: 'A\n<b>B</b>' } });
    click(copy.replace);
    await screen.findByText(copy.updated);
    expect(updated).toHaveBeenCalledTimes(1);
    expect(props.reveal).toHaveBeenCalledWith('summary');
    expect(Node.string(read(summary))).toBe('A<b>B</b>');
    expect([read(notes), read(transcript)]).toEqual(before);
  });

  it('offers no shared change for ungrounded, partial, read-only, custom or recap answers', () => {
    const { props } = setup();
    const { container } = render(<>
      <MeetingSkillActions {...props} skill='tasks' readOnly />
      <MeetingSkillActions {...props} skill='detail' reply={{ ...props.reply, sources: [] }} />
      <MeetingSkillActions {...props} skill='detail' reply={{ ...props.reply, complete: false }} />
      <MeetingSkillActions {...props} skill='recap' />
      <MeetingSkillActions {...props} skill='custom' />
    </>);

    expect(container.childElementCount).toBe(0);
  });

  it.each(['denied', 'account', 'permission', 'unmount'])('blocks writes after %s during validation', async (reason) => {
    const { props, read, notes } = setup();
    const before = read(notes);
    const view = render(<MeetingSkillActions {...props} skill='tasks' />);

    props.authorize.mockImplementationOnce(async () => {
      if (reason === 'account') mockUser = 'other';
      if (reason === 'permission') view.rerender(<MeetingSkillActions {...props} skill='tasks' readOnly />);
      if (reason === 'unmount') view.unmount();
      return reason !== 'denied';
    });
    click(copy.reviewTasks);
    click(copy.addTasks);
    await waitFor(() => expect(props.authorize).toHaveBeenCalled());
    expect(props.reveal).not.toHaveBeenCalled();
    expect(read(notes)).toEqual(before);
  });

  it('refuses stale reviews, deleted meetings, empty and unbounded inserts', () => {
    const { props: { editor, meetingBlockId }, read, summary } = setup();
    const review = () => reviewMeetingEdit(editor, meetingBlockId, 'detail');
    const stale = review();

    expect(review()?.('   ')).toBe(false);
    expect(review()?.('a'.repeat(12001))).toBe(false);
    expect(review()?.('Updated by a peer')).toBe(true);
    expect(stale?.('My edit')).toBe(false);
    expect(Node.string(read(summary))).toBe('Updated by a peer');
    const missing = review();

    deleteBlock(editor.sharedRoot, meetingBlockId);
    expect(missing?.('My edit')).toBe(false);
  });
});

describe('Database task review', () => {
  const labels = translations.document.aiMeeting.databaseTasks;
  const options = {
    parents: [{ id: 'space', name: 'Team' }],
    databases: [{ id: 'grid', name: 'Backlog', tabs: [] }, { id: 'other', name: 'Inventory', tabs: [] }],
    members: [
      { id: '1', name: 'Alex', email: 'first@team.test' },
      { id: '2', name: 'Alex', email: 'other@team.test' },
      { id: '3', name: 'Taylor' },
    ],
  };
  const scope = { workspaceId: 'workspace', sourceId: 'row', requestId: 'turn' };
  const publish = jest.mocked(publishMeetingTasks);
  const validate = jest.mocked(validateTaskTarget);
  const wiki = jest.mocked(lookupTaskWiki);
  const load = jest.mocked(loadTaskOptions);
  const submit = () => button(labels.createTasks);

  beforeEach(() => {
    (getView as jest.Mock).mockReset();
    load.mockReset().mockResolvedValue(options);
    jest.mocked(loadTaskMembers).mockReset().mockResolvedValue(options.members);
    validate.mockReset().mockResolvedValue(undefined);
    wiki.mockReset().mockResolvedValue(undefined);
    publish.mockReset().mockResolvedValue({ viewId: 'view', databaseId: 'grid', rowIds: ['id'] });
  });

  async function choose(testId: string, name: string) {
    fireEvent.keyDown(screen.getByTestId(testId), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitemradio', { name }));
  }

  async function open() {
    click(copy.reviewTasks);
    expect(load).not.toHaveBeenCalled();
    click(labels.publish);
    await screen.findByTestId('task-destination');
    expect(screen.getByText(labels.visibility)).toBeTruthy();
    expect(submit().disabled).toBe(true);
  }

  function fresh(question: string) {
    const { props, transcript } = setup();
    const reply = {
      ...props.reply, answer: 'Taylor: Publish notes',
      tasks: [{ title: 'Publish notes', source_block_id: transcript, speaker: 'Taylor' }],
    };

    return { ...props, ...scope, reply, question, skill: 'tasks' as const };
  }

  it('reviews an unchecked page task without offering to edit meeting notes or assigning a speaker', async () => {
    const title = '为每个方向准备一句面向用户的说明，避免内部项目代号。';
    const authorize = jest.fn().mockResolvedValue(true);
    const reply: MeetingChatAnswer = {
      answer: title, complete: true, outcome: { version: 1, kind: 'proposal', skill: 'tasks' },
      tasks: [{ title, source_block_id: 'todo', speaker: 'Taylor' }],
      sources: [{ block_id: 'todo', revision: 'r1', checked: false, meeting_section: 'page' }],
    };

    render(<MeetingSkillActions {...scope} question='Add tasks to Backlog' skill='tasks' reply={reply}
      readOnly={false} authorize={authorize} />);
    await screen.findByText('Should I add these tasks to “Backlog”?');
    expect(screen.getByText(labels.sharedPage)).toBeTruthy();
    expect(screen.getByText(labels.unassigned)).toBeTruthy();
    expect(screen.queryByText(copy.addTasks)).toBeNull();
    expect(publish).not.toHaveBeenCalled();
    click(labels.confirmAction);
    await screen.findByRole('link', { name: labels.open });
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0].meetingBlockId).toBeUndefined();
    expect(publish.mock.calls[0][0].tasks[0]).toMatchObject({ title, sourceBlockId: 'todo' });
  });

  it('checks just the named database and waits for one explicit confirmation in chat', async () => {
    const props = fresh('Add tasks to Backlog');

    render(<MeetingSkillActions {...props} />);
    expect(await screen.findByText(labels.named)).toBeTruthy();
    expect(screen.getByTestId('task-destination').getAttribute('data-value')).toBe('grid');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(labels.shared)).toBeTruthy();
    expect(screen.getByText(labels.unassigned)).toBeTruthy();
    expect(screen.getByText('Should I add these tasks to “Backlog”?')).toBeTruthy();
    expect(wiki).not.toHaveBeenCalled();
    expect(validate).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledWith('workspace', 'grid', expect.any(AbortSignal));
    expect(loadTaskMembers).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(props.authorize).not.toHaveBeenCalled();
    click(labels.confirmAction);
    expect(await screen.findByRole('link', { name: labels.open })).toBeTruthy();
    expect(props.authorize).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0].destination).toEqual({ kind: 'existing', databaseId: 'grid' });
    expect(publish.mock.calls[0][0].tasks[0].assigneeId).toBeUndefined();
  });

  const agentId = 'bc210a55-deaf-4e1c-a54b-27f90a540a66';
  const agentOptions = { ...options, databases: [{ id: agentId, name: 'Launch', tabs: [] }, ...options.databases] };

  function agentProposal(question: string, hint: { database_id?: string; target_name?: string }) {
    const props = fresh(question);

    return {
      ...props,
      reply: { ...props.reply, outcome: { version: 1, kind: 'proposal', skill: 'tasks', ...hint } },
    };
  }

  it.each([
    { database_id: agentId, target_name: 'Launch' },
    { target_name: '  LAUNCH ' },
  ])('rechecks a specific agent destination and waits for confirmation %j', async (hint) => {
    load.mockResolvedValueOnce(agentOptions);
    render(
      <MeetingTaskDestinationContext.Provider value={{ current: 'other' }}>
        <MeetingSkillActions {...agentProposal('Could you park her commitment in Launch?', hint)} />
      </MeetingTaskDestinationContext.Provider>
    );
    await screen.findByText('Should I add these tasks to “Launch”?');
    expect(validate).toHaveBeenCalledWith('workspace', agentId, expect.any(AbortSignal));
    expect(wiki).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    click(labels.confirmAction);
    await screen.findByRole('link', { name: labels.open });
    expect(publish.mock.calls[0][0].destination).toEqual({ kind: 'existing', databaseId: agentId });
  });

  it.each([
    [undefined, agentId],
    ['other', 'other'],
  ])('uses a confirmed in-chat target (%s) ahead of a generic suggestion without repeating the wiki lookup', async (previous, expected) => {
    load.mockResolvedValueOnce(agentOptions);
    render(
      <MeetingTaskDestinationContext.Provider value={{ current: previous }}>
        <MeetingSkillActions {...agentProposal('Create follow-ups', { database_id: agentId })} />
      </MeetingTaskDestinationContext.Provider>
    );
    await waitFor(() => expect(validate).toHaveBeenCalledWith('workspace', expected, expect.any(AbortSignal)));
    expect(wiki).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it.each([
    { database_id: agentId },
    { target_name: 'Missing' },
    { target_name: 'Backlog', database_id: agentId },
    { target_name: 'Inventory' },
  ])('never substitutes a different database when the agent target is missing or ambiguous (%j)', async (hint) => {
    load.mockResolvedValueOnce({
      ...options,
      databases: [...options.databases, { id: 'new-grid', name: 'INVENTORY', tabs: [] }],
    });
    render(<MeetingSkillActions {...agentProposal('Create follow-ups', hint)} />);
    await screen.findByText(labels.where);
    expect(wiki).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('refuses a model-selected substring of a different explicitly named grid', async () => {
    load.mockResolvedValueOnce({
      ...agentOptions, databases: [...agentOptions.databases, { id: 'full', name: 'Project Launch', tabs: [] }],
    });
    render(<MeetingSkillActions {...agentProposal('Put the tasks in Project Launch', {
      target_name: 'Launch', database_id: agentId,
    })} />);
    await screen.findByText(labels.where);
    expect(wiki).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it.each([
    'Put the todo tasks in Missing Atlas Tasks',
    'Could you get Annie’s commitment onto Missing Atlas Tasks for me?',
    'Do not put the tasks in Tasks',
    'Put the tasks in Tasks or Backlog',
    '请不要把待办放到 Tasks',
  ])('keeps the picker open when a real agent target conflicts with "%s"', async (question) => {
    load.mockResolvedValueOnce({ ...options, databases: [{ id: agentId, name: 'Tasks', tabs: [] }] });
    render(<MeetingSkillActions {...agentProposal(question, { target_name: 'Tasks', database_id: agentId })} />);
    await screen.findByText(labels.where);
    expect(wiki).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it.each([
    'Could you get Annie’s commitment onto Onboarding follow-ups for me?',
    'Onboarding follow-ups',
  ])('checks the complete database name for an indirect request or correction "%s"', async (question) => {
    const name = 'Onboarding follow-ups';

    load.mockResolvedValueOnce({ ...options, databases: [{ id: agentId, name, tabs: [] }] });
    render(<MeetingSkillActions {...agentProposal(question, { target_name: name, database_id: agentId })} />);
    await screen.findByText('Should I add these tasks to “Onboarding follow-ups”?');
    expect(validate).toHaveBeenCalledWith('workspace', agentId, expect.any(AbortSignal));
    expect(wiki).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('asks when the polite ending could also be part of another database name', async () => {
    load.mockResolvedValueOnce({
      ...agentOptions, databases: [...agentOptions.databases, { id: 'full', name: 'Launch for me', tabs: [] }],
    });
    render(<MeetingSkillActions {...agentProposal('Put the tasks in Launch for me', { target_name: 'Launch' })} />);
    await screen.findByText(labels.where);
    expect(wiki).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('respects an explicit creation request ahead of a generic database suggestion', async () => {
    load.mockResolvedValueOnce(agentOptions);
    render(<MeetingSkillActions {...agentProposal('Create a new task database', { database_id: agentId })} />);
    await screen.findByTestId('task-destination-parent');
    expect(wiki).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('learns a destination only from a successful save in this conversation and rechecks it on reuse', async () => {
    const memory = { current: undefined as string | undefined };
    const turn = (id: string, question: string) => (
      <MeetingTaskDestinationContext.Provider value={memory}>
        <MeetingSkillActions key={id} {...fresh(question)} requestId={id} />
      </MeetingTaskDestinationContext.Provider>
    );
    const view = render(turn('a', 'Add tasks to Backlog'));

    await screen.findByText(labels.named);
    expect(memory.current).toBeUndefined();
    click(labels.decline);
    expect(memory.current).toBeUndefined();
    click(labels.publish);
    await screen.findByText(labels.named);
    click(labels.confirmAction);
    await screen.findByRole('link', { name: labels.open });
    expect(memory.current).toBe('grid');
    view.rerender(turn('b', 'Add tasks to the same database'));
    await screen.findByText(labels.sameChat);
    expect(validate).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(wiki).not.toHaveBeenCalled();
    view.rerender(turn('c', 'Add tasks to Inventory'));
    await screen.findByText('Should I add these tasks to “Inventory”?');
    expect(screen.queryByText(labels.sameChat)).toBeNull();
    expect(memory.current).toBe('grid');
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('never guesses a missing previous destination after closing or losing access', async () => {
    const view = render(<MeetingSkillActions {...fresh('Add tasks to the same database')} />);

    await screen.findByText(labels.where);
    view.unmount();
    render(
      <MeetingTaskDestinationContext.Provider value={{ current: 'no-longer-visible' }}>
        <MeetingSkillActions {...fresh('Create follow-up tasks')} />
      </MeetingTaskDestinationContext.Provider>
    );
    await screen.findByText(labels.where);
    expect(wiki).not.toHaveBeenCalled();
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('keeps a pasted title editable and blocks control characters before submitting', async () => {
    render(<MeetingSkillActions {...fresh('Add tasks to Backlog')} />);
    await screen.findByText(labels.named);
    click(labels.editTasks);
    const title = await screen.findByLabelText(labels.task);

    fireEvent.change(title, { target: { value: 'Draft\troadmap' } });
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(labels.controlCharacters)).toBeTruthy();
    expect(button(labels.confirmAction).disabled).toBe(true);
    expect(publish).not.toHaveBeenCalled();
    fireEvent.change(title, { target: { value: 'Draft roadmap' } });
    click(labels.confirmAction);
    await screen.findByRole('link', { name: labels.open });
    expect(publish.mock.calls[0][0].tasks[0].title).toBe('Draft roadmap');
  });

  it('lets the reviewer correct a rejected first submission without replaying an invalid payload', async () => {
    publish.mockRejectedValueOnce({ code: ERROR_CODE.INVALID_REQUEST, message: 'private diagnostics' });
    render(<MeetingSkillActions {...fresh('Add tasks to Backlog')} />);
    await screen.findByText(labels.named);
    click(labels.confirmAction);
    const title = await screen.findByLabelText(labels.task);

    expect(screen.getByRole('alert').textContent).not.toContain('private diagnostics');
    expect(title.matches(':disabled')).toBe(false);
    fireEvent.change(title, { target: { value: 'Corrected title' } });
    click(labels.confirmAction);
    await screen.findByRole('link', { name: labels.open });
    expect(publish.mock.calls[1][0].tasks[0].title).toBe('Corrected title');
  });

  it('keeps a pending save and its identical retry when the next answer arrives', async () => {
    const props = fresh('Add tasks to Backlog');
    let reject!: (error: Error) => void;

    publish.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const view = render(<MeetingSkillActions {...props} />);

    await screen.findByText(labels.named);
    click(labels.confirmAction);
    await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
    view.rerender(<MeetingSkillActions {...props} question={undefined} />);
    expect(publish.mock.calls[0][1].aborted).toBe(false);
    await act(async () => reject(new Error('timeout')));
    await screen.findByText(labels.failed);
    expect(screen.getByTestId<HTMLButtonElement>('task-destination').disabled).toBe(true);
    click(labels.retry);
    await screen.findByRole('link', { name: labels.open });
    expect(publish.mock.calls[1][0]).toEqual(publish.mock.calls[0][0]);
  });

  it('leaves the notes review available if there are no destinations', async () => {
    load.mockResolvedValueOnce({ parents: [], members: [], databases: [] });
    render(<MeetingSkillActions {...fresh('Create follow-up tasks')} />);
    await screen.findByText(labels.empty);
    click(copy.addTasks);
    expect(screen.getByRole('textbox', { name: copy.addTasks })).toBeTruthy();
    expect(publish).not.toHaveBeenCalled();
  });

  it('suggests a unique task-like name for a generic request and defers members until editing', async () => {
    load.mockResolvedValueOnce({ ...options, databases: [{ id: 'target', name: 'Team tasks', tabs: [] }, options.databases[1]] });
    render(<MeetingSkillActions {...fresh('Create follow-up tasks')} />);
    await screen.findByText(labels.suggested);
    expect(validate).toHaveBeenCalledWith('workspace', 'target', expect.any(AbortSignal));
    expect(loadTaskMembers).not.toHaveBeenCalled();
    click(labels.editTasks);
    const title = await screen.findByLabelText(labels.task);

    fireEvent.change(title, { target: { value: 'Updated task' } });
    click(labels.closeEditor);
    click(labels.decline);
    click(copy.addTasks);
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: copy.addTasks }).value).toBe('Updated task');
    expect(publish).not.toHaveBeenCalled();
  });

  it('asks for a missing destination and checks a manual choice', async () => {
    render(<MeetingSkillActions {...fresh('Add tasks to “Missing database”')} />);
    await screen.findByText(labels.where);
    expect(validate).not.toHaveBeenCalled();
    await choose('task-destination', 'Inventory');
    await waitFor(() => expect(button(labels.confirmAction).disabled).toBe(false));
    expect(validate).toHaveBeenCalledWith('workspace', 'other', expect.any(AbortSignal));
    expect(publish).not.toHaveBeenCalled();
  });

  it('can edit a suggestion and refuses a write if source access changes', async () => {
    const props = fresh('Add tasks to Backlog');

    props.authorize.mockResolvedValue(false);
    render(<MeetingSkillActions {...props} />);
    await screen.findByText(labels.named);
    click(labels.editTasks);
    await screen.findByTestId('task-assignee-0');
    expect(loadTaskMembers).toHaveBeenCalledTimes(1);
    await choose('task-assignee-0', 'Taylor');
    click(labels.confirmAction);
    expect(await screen.findByText(labels.access)).toBeTruthy();
    expect(publish).not.toHaveBeenCalled();
  });

  it('keeps the picker editable but disables adding to a rejected database', async () => {
    validate.mockRejectedValueOnce(new Error('read only'));
    render(<MeetingSkillActions {...fresh('Add tasks to Backlog')} />);
    expect(await screen.findByText(labels.invalidTarget)).toBeTruthy();
    expect(screen.queryByText(labels.named)).toBeNull();
    expect(button(labels.confirmAction).disabled).toBe(true);
    await choose('task-destination', 'Inventory');
    await waitFor(() => expect(button(labels.confirmAction).disabled).toBe(false));
    expect(publish).not.toHaveBeenCalled();
  });

  it('asks about the wiki suggestion, updates the question on change, and lets the user decline', async () => {
    wiki.mockResolvedValue({ databaseId: 'grid', reason: 'guidance' });
    const props = fresh('Create follow-up tasks');

    render(<MeetingSkillActions {...props} meetingTitle='Atlas planning' />);
    await screen.findByText(labels.wikiGuidance);
    expect(wiki).toHaveBeenCalledWith('workspace', {
      title: 'Atlas planning', tasks: ['Publish notes'], sourceId: 'row',
    }, options.databases, expect.any(AbortSignal));
    expect(screen.getByText('Should I add these tasks to “Backlog”?')).toBeTruthy();
    await choose('task-destination', 'Inventory');
    await screen.findByText('Should I add these tasks to “Inventory”?');
    expect(screen.queryByText(labels.wikiGuidance)).toBeNull();
    click(labels.decline);
    expect(screen.queryByText(labels.confirmAction)).toBeNull();
    expect(publish).not.toHaveBeenCalled();
    expect(props.authorize).not.toHaveBeenCalled();
    click(labels.publish);
    await screen.findByText('Should I add these tasks to “Inventory”?');
    expect(wiki).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it('does not recheck a batch winner until a manual change and still waits for confirmation', async () => {
    wiki.mockResolvedValue({ databaseId: 'grid', reason: 'topic', preflighted: true });
    render(<MeetingSkillActions {...fresh('Create follow-up tasks')} />);
    await screen.findByText('Should I add these tasks to “Backlog”?');
    expect(validate).not.toHaveBeenCalled();
    await choose('task-destination', 'Inventory');
    await screen.findByText('Should I add these tasks to “Inventory”?');
    await choose('task-destination', 'Backlog');
    await screen.findByText('Should I add these tasks to “Backlog”?');
    expect(validate).toHaveBeenCalledTimes(2);
    expect(publish).not.toHaveBeenCalled();
  });

  it('prepares a new database at a verified private location and asks before creating', async () => {
    const privatePath = [{ id: 'my-space', name: 'My notes' }];

    load.mockResolvedValueOnce({ ...options, privatePath, parents: [...options.parents, ...privatePath] });
    render(<MeetingSkillActions {...fresh('Create a task database from this meeting.')} />);
    await screen.findByText('Should I create “Meeting tasks” under “My notes” and add these tasks?');
    expect(wiki).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    click(labels.decline);
    expect(publish).not.toHaveBeenCalled();
  });

  it('does not use a lone task name after an inconclusive wiki lookup', async () => {
    load.mockResolvedValueOnce({ ...options, databases: [{ id: 'target', name: 'Phoenix tasks', tabs: [] }] });
    wiki.mockResolvedValue('choose');
    render(<MeetingSkillActions {...fresh('Create tasks in a database')} />);
    await screen.findByText(labels.where);
    expect(wiki).toHaveBeenCalledTimes(1);
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('ignores an off-catalog wiki result and does not suggest an alternate for an unknown name', async () => {
    wiki.mockResolvedValue({ databaseId: 'other-workspace', reason: 'topic' });
    const { unmount } = render(<MeetingSkillActions {...fresh('Create follow-up tasks')} />);

    await screen.findByText(labels.where);
    expect(validate).not.toHaveBeenCalled();
    unmount();
    render(<MeetingSkillActions {...fresh('Add tasks to Wrong project')} />);
    await screen.findByText(labels.where);
    expect(wiki).toHaveBeenCalledTimes(1);
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('stops a late wiki lookup after dismissal and keeps manual choice available on lookup failure', async () => {
    let finish!: (value: { databaseId: string; reason: 'topic' }) => void;

    wiki.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { unmount } = render(<MeetingSkillActions {...fresh('Create tasks')} />);

    await screen.findByText(labels.wikiChecking);
    unmount();
    expect(wiki.mock.calls[0][3].aborted).toBe(true);
    await act(async () => finish({ databaseId: 'grid', reason: 'topic' }));
    expect(validate).not.toHaveBeenCalled();
    wiki.mockRejectedValueOnce(new Error('internal wiki diagnostics'));
    render(<MeetingSkillActions {...fresh('Create tasks')} />);
    await screen.findByText(labels.where);
    expect(screen.queryByText(/internal wiki/)).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it('requires confirmation of the actual name and parent for a new checklist', async () => {
    render(<MeetingSkillActions {...fresh('Create a follow-up document')} />);
    await screen.findByTestId('task-destination-parent');
    await choose('task-destination-parent', 'Team');
    fireEvent.change(screen.getByLabelText(labels.documentName), { target: { value: 'Friday\tplan' } });
    expect(screen.getByText(labels.controlCharacters)).toBeTruthy();
    expect(button(labels.confirmCreate).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(labels.documentName), { target: { value: 'Friday' } });
    expect(screen.getByText('Should I create “Friday” under “Team” with this checklist?')).toBeTruthy();
    click(labels.decline);
    expect(wiki).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('offers a new grid after clarification without reusing the previous target', async () => {
    render(
      <MeetingTaskDestinationContext.Provider value={{ current: 'grid' }}>
        <MeetingSkillActions {...agentProposal('Create a new one instead.', {})} />
      </MeetingTaskDestinationContext.Provider>
    );
    await screen.findByTestId('task-destination-parent');
    expect(button(labels.confirmCreate).disabled).toBe(true);
    expect(validate).not.toHaveBeenCalled();
    expect(wiki).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('keeps all 21 tasks visible while the reviewer chooses which 20 to save', async () => {
    const props = agentProposal('Put all tasks in Backlog', { target_name: 'Backlog' });
    const tasks = Array.from({ length: 21 }, (_, index) => ({
      title: 'Review item ' + index, source_block_id: props.reply.tasks[0].source_block_id,
    }));
    const reply = { ...props.reply, answer: tasks.map((task) => task.title).join('\n'), tasks };

    render(<MeetingSkillActions {...props} reply={reply} />);
    await screen.findByText(labels.limit);
    expect(screen.getAllByRole('checkbox')).toHaveLength(21);
    expect(button(labels.confirmAction).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Review item 0' }));
    await waitFor(() => expect(button(labels.confirmAction).disabled).toBe(false));
    expect(screen.getAllByRole('checkbox')).toHaveLength(21);
    expect(loadTaskMembers).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    click(labels.confirmAction);
    await screen.findByRole('link', { name: labels.open });
    const saved = publish.mock.calls[0][0].tasks;

    expect(saved).toHaveLength(20);
    expect(saved[0]).toMatchObject({ index: 1, title: 'Review item 1' });
    expect(saved[19]).toMatchObject({ index: 20, title: 'Review item 20' });
  });

  it('prepares a new grid inline with a default name but no implied parent', async () => {
    render(<MeetingSkillActions {...fresh('Create a task database from this meeting.')} />);
    await screen.findByTestId('task-destination-parent');
    expect(screen.getByLabelText<HTMLInputElement>(labels.name).value).toEqual(labels.defaultName);
    expect(button(labels.confirmCreate).disabled).toBe(true);
    expect(wiki).not.toHaveBeenCalled();
    await choose('task-destination-parent', 'Team');
    expect(validate).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect(screen.getByText('Should I create “Meeting tasks” under “Team” and add these tasks?')).toBeTruthy();
    click(labels.confirmCreate);
    await screen.findByRole('link', { name: labels.open });
    expect(publish.mock.calls[0][0].destination).toEqual({ kind: 'new', parentId: 'space', name: labels.defaultName });
  });

  it('offers no export for an incomplete answer and withdraws an open review if the reply becomes incomplete', async () => {
    const { props, transcript } = setup();
    const reply = {
      ...props.reply, complete: false, tasks: [{ title: 'Publish notes', source_block_id: transcript }],
    };
    const partial = <MeetingSkillActions {...props} {...scope} skill='tasks' reply={reply} />;
    const view = render(partial);

    expect(screen.queryByRole('button')).toBeNull();
    view.rerender(<MeetingSkillActions {...props} {...scope} skill='tasks' />);
    await open();
    await choose('task-destination', 'Backlog');
    await waitFor(() => expect(submit().disabled).toBe(false));
    view.rerender(partial);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(publish).not.toHaveBeenCalled();
  });

  it('keeps the destination confirmation in the scrollable task form and describes the submit action', async () => {
    const { props } = setup();
    const name = 'Engineering documentation '.repeat(8).trim();

    load.mockResolvedValueOnce({ ...options, databases: [{ id: 'grid', name, tabs: [] }] });
    render(<MeetingSkillActions {...props} {...scope} skill='tasks' />);
    await open();
    await choose('task-destination', name);
    await waitFor(() => expect(submit().disabled).toBe(false));
    const question = screen.getByText(labels.confirmAdd.replace('{{name}}', name));
    const panel = screen.getByTestId('task-destination').closest('.overflow-y-auto');

    expect(panel?.contains(question)).toBe(true);
    expect(panel?.contains(submit())).toBe(false);
    expect(submit().getAttribute('aria-describedby')).toBe(question.id);
  });

  it('narrows destinations locally and checks only the chosen database', async () => {
    const { props } = setup();

    render(<MeetingSkillActions {...props} {...scope} skill='tasks' />);
    await open();
    const trigger = screen.getByTestId('task-destination');

    fireEvent.keyDown(trigger, { key: 'Enter' });
    const search = await screen.findByRole('textbox', { name: translations.settings.meetingNotes.search });

    await waitFor(() => expect(document.activeElement).toBe(search));
    fireEvent.change(search, { target: { value: 'No matching name' } });
    expect(screen.getByText(translations.databaseSearch.noResults)).toBeTruthy();
    expect(screen.queryByRole('menuitemradio')).toBeNull();
    fireEvent.change(search, { target: { value: ' LoG ' } });
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(1);
    expect(validate).not.toHaveBeenCalled();
    fireEvent.keyDown(search, { key: 'Enter' });
    await waitFor(() => expect(submit().disabled).toBe(false));
    expect(validate).toHaveBeenCalledTimes(1);
    expect(validate).toHaveBeenCalledWith(scope.workspaceId, 'grid', expect.any(AbortSignal));
    await choose('task-destination', labels.create);
    expect(screen.getByTestId('task-destination-parent')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it('creates only confirmed tasks, preserving the original ordinal, speaker evidence, and edited fields', async () => {
    const { props, notes, read, transcript } = setup();
    const before = read(notes);
    const reply: MeetingChatAnswer = {
      complete: true, answer: '- Publish notes\n- Send email',
      sources: [props.reply.sources[0], {
        block_id: 'email', meeting_section: 'transcript', revision: 'rev',
        speaker: { block_id: 'speaker', name: 'Taylor', start_seconds: 65 },
      }],
      tasks: [
        { title: 'Publish notes', source_block_id: transcript, speaker: 'Alex' },
        { title: 'Send email', source_block_id: 'email', speaker: 'Taylor', due_date: '2027-01-05' },
      ],
    };

    render(<MeetingSkillActions {...props} {...scope} skill='tasks' reply={reply} />);
    await open();
    expect(screen.getByText(/Taylor · 01:05/)).toBeTruthy();
    expect(screen.queryByText('Assign to Alex')).toBeNull();
    expect(screen.getByTestId('task-assignee-1').getAttribute('data-value')).toBe('');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Task 1' }));
    click('Assign to Taylor');
    fireEvent.change(screen.getByLabelText(labels.task), { target: { value: ' Email the team ' } });
    fireEvent.change(screen.getByLabelText(labels.due), { target: { value: '2027-02-03' } });
    await choose('task-destination', labels.create);
    expect(submit().disabled).toBe(true);
    await choose('task-destination-parent', 'Team');
    fireEvent.change(screen.getByLabelText(labels.name), { target: { value: 'Follow-ups' } });
    expect(validate).not.toHaveBeenCalled();
    expect(props.authorize).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    fireEvent.click(submit());
    const link = await screen.findByRole('link', { name: labels.open });

    expect(link.getAttribute('href')).toEqual('/app/workspace/view');
    expect(props.authorize).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith({
      ...scope, meetingBlockId: props.meetingBlockId, sources: reply.sources,
      destination: { kind: 'new', parentId: 'space', name: 'Follow-ups' },
      tasks: [{ index: 1, title: 'Email the team', sourceBlockId: 'email', assigneeId: '3', dueDate: '2027-02-03' }],
    }, expect.any(AbortSignal));
    expect(read(notes)).toEqual(before);
    expect(props.reveal).not.toHaveBeenCalled();
  });

  it('creates a checklist under a nested page without carrying over database assignments', async () => {
    const { props, transcript, notes, read } = setup();
    const before = read(notes);
    const reply = {
      ...props.reply, tasks: [{ title: 'Publish notes', speaker: 'Taylor', source_block_id: transcript }],
    };
    const page = { view_id: 'project', name: 'Project', layout: ViewLayout.Document, parent_view_id: 'space' };
    const view = getView as jest.Mock;

    view.mockResolvedValueOnce({ view_id: 'space', children: [
      page, { ...page, view_id: 'locked', name: 'Locked', is_locked: true },
      { ...page, view_id: 'db', name: 'Grid', layout: ViewLayout.Grid },
      { ...page, view_id: 'viewer', name: 'Viewer', access_level: 10 },
      { ...page, view_id: 'foreign', name: 'Unrelated', parent_view_id: 'different' },
    ] });
    view.mockResolvedValueOnce({ ...page, children: [
      { view_id: 'plan', layout: ViewLayout.Document, name: 'Plan', parent_view_id: 'project' },
    ] });
    publish.mockResolvedValueOnce({ viewId: 'doc' });
    render(<MeetingSkillActions {...props} {...scope} skill='tasks' reply={reply} />);
    await open();
    await choose('task-destination', labels.create);
    await choose('task-destination-parent', 'Team');
    click('Assign to Taylor');
    expect(view).not.toHaveBeenCalled();
    await choose('task-destination', labels.document);
    expect(screen.getByText(labels.documentHint)).toBeTruthy();
    expect(screen.queryByTestId('task-assignee-0')).toBeNull();
    expect(screen.queryByText('Assign to Taylor')).toBeNull();
    expect(view).not.toHaveBeenCalled();
    click(labels.browse);
    await screen.findByTestId('task-destination-child');
    fireEvent.keyDown(screen.getByTestId('task-destination-child'), { key: 'Enter' });
    await screen.findByRole('menuitemradio', { name: 'Project' });
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Project' }));
    click(labels.browse);
    await screen.findByTestId('task-destination-child');
    await choose('task-destination-child', 'Plan');
    expect(screen.getByText('Team / Project / Plan')).toBeTruthy();
    expect(view.mock.calls).toEqual([[scope.workspaceId, 'space', 1], [scope.workspaceId, 'project', 1]]);
    fireEvent.change(screen.getByLabelText(labels.documentName), { target: { value: 'Meeting outcomes' } });
    fireEvent.change(screen.getByLabelText(labels.task), { target: { value: 'Taylor, publish notes' } });
    fireEvent.change(screen.getByLabelText(labels.due), { target: { value: '2027-03-01' } });
    expect(publish).not.toHaveBeenCalled();
    click(labels.createDocument);
    const link = await screen.findByRole('link', { name: labels.openDocument });

    expect(link.getAttribute('href')).toBe('/app/workspace/doc');
    expect(publish.mock.calls[0][0].destination).toEqual({ kind: 'document', parentId: 'plan', name: 'Meeting outcomes' });
    expect(publish.mock.calls[0][0].tasks).toStrictEqual([{
      title: 'Taylor, publish notes', sourceBlockId: transcript, index: 0, dueDate: '2027-03-01',
    }]);
    expect(props.authorize).toHaveBeenCalledTimes(1);
    expect(validate).not.toHaveBeenCalled();
    expect(read(notes)).toEqual(before);
  });

  it('allows a database under a subpage and handles empty or unavailable child lists', async () => {
    const { props } = setup();
    const view = getView as jest.Mock;

    view.mockRejectedValueOnce(new Error('Temporarily unavailable'));
    view.mockResolvedValueOnce({ view_id: 'space', children: [
      { view_id: 'project', name: 'Project', layout: ViewLayout.Document },
    ] });
    view.mockResolvedValueOnce({ view_id: 'project', children: [] });
    render(<MeetingSkillActions {...props} {...scope} skill='tasks' />);
    await open();
    await choose('task-destination', labels.create);
    await choose('task-destination-parent', 'Team');
    click(labels.browse);
    await screen.findByText(labels.pageError);
    click(labels.retry);
    await screen.findByTestId('task-destination-child');
    await choose('task-destination-child', 'Project');
    click(labels.browse);
    await screen.findByText(labels.noPages);
    expect(publish).not.toHaveBeenCalled();
    click(labels.createTasks);
    await screen.findByRole('link', { name: labels.open });
    expect(publish.mock.calls[0][0].destination).toEqual({ kind: 'new', parentId: 'project', name: labels.defaultName });
  });

  it('retains Add to notes without offering a shared export when a legacy draft cites only notes', () => {
    const { props } = setup();
    const reply: MeetingChatAnswer = {
      ...props.reply, sources: [{ block_id: 'old', revision: 'rev', meeting_section: 'notes' }],
    };

    render(<MeetingSkillActions {...props} {...scope} skill='tasks' reply={reply} />);
    click(copy.reviewTasks);
    expect(screen.getByRole('button', { name: copy.addTasks })).toBeTruthy();
    expect(screen.queryByRole('button', { name: labels.publish })).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('requires a transcript selection for an unmapped task without changing verified citations', async () => {
    const { props, transcript, notes } = setup();
    const reply: MeetingChatAnswer = {
      ...props.reply,
      sources: [...props.reply.sources, { block_id: notes, revision: 'rev', meeting_section: 'notes' }],
      tasks: [
        { title: 'Publish notes', source_block_id: transcript },
        { title: 'Set a date', source_block_id: notes },
      ],
    };

    expect(reviewedTasks(taskLines(reply, 'Edited task'))).toBeUndefined();
    render(<MeetingSkillActions {...props} {...scope} skill='tasks' reply={reply} />);
    await open();
    await choose('task-destination', 'Backlog');
    await screen.findByText(labels.compatible);
    expect(screen.queryByTestId('task-source-0')).toBeNull();
    expect(submit().disabled).toBe(true);
    expect(publish).not.toHaveBeenCalled();
    await choose('task-source-1', '1 · Transcript');
    fireEvent.click(submit());
    await screen.findByRole('link', { name: labels.open });
    expect(publish.mock.calls[0][0].tasks).toMatchObject([
      { index: 0, sourceBlockId: transcript }, { index: 1, sourceBlockId: transcript },
    ]);
  });

  it('restores a task dialog draft when the row passes a permission recheck', async () => {
    const container = document.createElement('div');
    const { props } = setup();
    const tree = (suspended: boolean) => (
      <PortalContainerContext.Provider value={{ container, suspended }}>
        <MeetingSkillActions {...props} {...scope} skill='tasks' />
      </PortalContainerContext.Provider>
    );
    const view = render(tree(false));

    await open();
    fireEvent.change(screen.getAllByLabelText(labels.task)[0], { target: { value: 'Edited task' } });
    view.rerender(tree(true));
    expect(screen.queryByDisplayValue('Edited task')).toBeNull();
    view.rerender(tree(false));
    expect(screen.getByDisplayValue('Edited task')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it('preflights an existing grid and retries the same reviewed legacy task after an uncertain write', async () => {
    const { props, transcript } = setup();

    validate.mockRejectedValueOnce(new Error('incompatible'));
    publish.mockRejectedValueOnce(new Error('timeout'));
    render(<MeetingSkillActions {...props} {...scope} skill='tasks' />);
    await open();
    await choose('task-destination', 'Inventory');
    await screen.findByText(labels.invalidTarget);
    expect(submit().disabled).toBe(true);
    expect(validate).toHaveBeenCalledWith(scope.workspaceId, 'other', expect.any(AbortSignal));
    await choose('task-destination', 'Backlog');
    await waitFor(() => expect(submit().disabled).toBe(false));
    await choose('task-assignee-0', 'Alex · other@team.test');
    fireEvent.click(submit());
    await screen.findByText(/some tasks may already be saved.*retry this same review to avoid duplicates/i);
    expect(screen.getByTestId<HTMLButtonElement>('task-destination').disabled).toBe(true);
    expect((screen.getByLabelText(labels.task)).matches(':disabled')).toBe(true);
    click(labels.retry);
    await screen.findByRole('link', { name: labels.open });
    expect(publish).toHaveBeenCalledTimes(2);
    expect(publish.mock.calls[1][0]).toEqual(publish.mock.calls[0][0]);
    expect(publish.mock.calls[1][0]).toMatchObject({
      requestId: 'turn', destination: { kind: 'existing', databaseId: 'grid' },
      tasks: [{ index: 0, title: 'Publish notes.', assigneeId: '2', sourceBlockId: transcript }],
    });
    expect(props.authorize).toHaveBeenCalledTimes(2);
  });

  it.each(['denied', 'account', 'unmount'])('cannot submit after %s during authorization', async (reason) => {
    const { props } = setup();
    const view = render(<MeetingSkillActions {...props} {...scope} skill='tasks' />);

    props.authorize.mockImplementationOnce(async () => {
      if (reason === 'unmount') view.unmount();
      if (reason === 'account') mockUser = 'other';
      return reason !== 'denied';
    });
    await open();
    await choose('task-destination', 'Backlog');
    await waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(submit());
    if (reason !== 'unmount') await screen.findByText(labels.access);
    expect(props.authorize).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  });

  it('ignores a slow preflight after switching grids and requires a manual source for older multi-source drafts', async () => {
    const { props } = setup();
    const reply: MeetingChatAnswer = {
      ...props.reply, sources: [...props.reply.sources, { block_id: 'second', revision: 'v2', meeting_section: 'transcript' }],
    };
    let finish!: () => void;

    validate.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    validate.mockRejectedValueOnce(new Error('incompatible'));
    render(<MeetingSkillActions {...props} {...scope} skill='tasks' reply={reply} />);
    await open();
    await choose('task-destination', 'Backlog');
    await screen.findByText(labels.checking);
    await choose('task-destination', 'Inventory');
    await screen.findByText(labels.invalidTarget);
    expect(validate.mock.calls[0][2].aborted).toBe(true);
    await act(async () => { finish(); });
    expect(screen.getByText(labels.invalidTarget)).toBeTruthy();
    await choose('task-destination', 'Backlog');
    await screen.findByText(labels.compatible);
    expect(submit().disabled).toBe(true);
    await choose('task-source-0', '2 · Transcript');
    fireEvent.click(submit());
    await screen.findByRole('link', { name: labels.open });
    expect(publish.mock.calls[0][0].tasks[0].sourceBlockId).toEqual('second');
  });

  it('recovers from a catalog error and allows cancellation without authorizing any write', async () => {
    const { props } = setup();

    load.mockRejectedValueOnce(new Error('offline'));
    render(<MeetingSkillActions {...props} {...scope} skill='tasks' />);
    click(copy.reviewTasks);
    click(labels.publish);
    await screen.findByText(labels.loadError);
    click(labels.retry);
    await screen.findByTestId('task-destination');
    click(translations.button.close);
    await screen.findByRole('button', { name: copy.addTasks });
    expect(props.authorize).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it('requires explicit evidence on ambiguous drafts and never guesses a person or invalid calendar date', () => {
    const { props, transcript } = setup();
    const reply: MeetingChatAnswer = {
      ...props.reply, sources: [...props.reply.sources, { block_id: 'other', revision: 'v2', meeting_section: 'transcript' }],
      tasks: [{ title: 'Publish notes.', source_block_id: transcript, speaker: 'Taylor', due_date: '2027-02-29' }],
    };
    const [line] = taskLines(reply, reply.answer);

    expect(line.dueDate).toBeUndefined();
    expect(line.assigneeId).toBeUndefined();
    expect(suggestedMember('Alex', options.members)).toBeUndefined();
    expect(suggestedMember('Tay', options.members)).toBeUndefined();
    expect(reviewedTasks(taskLines(reply, 'Edited task'))).toBeUndefined();
    expect(reviewedTasks([{ ...line, title: ' '.repeat(5) }])).toBeUndefined();
    expect(reviewedTasks([{ ...line, title: 'x'.repeat(513) }])).toBeUndefined();
    expect(reviewedTasks([{ ...line, title: 'first\nsecond' }])).toBeUndefined();
    expect(reviewedTasks([{ ...line, title: 'first\u0085second' }])).toBeUndefined();
    expect(reviewedTasks(Array(21).fill(line))).toBeUndefined();
  });

  it('allows 20 selected tasks with up to ten distinct assignees, ignoring skipped rows', () => {
    const tasks = Array.from({ length: 21 }, (_, index) => ({
      index, included: index < 20, title: 'Share ' + index, sourceBlockId: 'source', assigneeId: String(index % 10),
    }));

    tasks[20].assigneeId = 'skipped';
    expect(reviewedTasks(tasks)).toHaveLength(20);
    tasks[0].assigneeId = 'extra';
    expect(reviewedTasks(tasks)).toBeUndefined();
    tasks[0].assigneeId = '';
    expect(reviewedTasks(tasks)).toHaveLength(20);
  });
});
