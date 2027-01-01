import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Element, Node } from 'slate';
import * as Y from 'yjs';

import translations from '@/@types/translations/en.json';
import type { MeetingChatAnswer } from '@/application/services/js-services/http/meeting-chat-api';
import { getView } from '@/application/services/js-services/http/view-api';
import { YjsEditor } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { createBlock, deleteBlock, getBlock, getChildrenArray, initializeDocumentStructure, updateBlockParent } from '@/application/slate-yjs/utils/yjs';
import { BlockType, ViewLayout, YjsEditorKey, YSharedRoot } from '@/application/types';

import { applyAudioTranscript, initializeMeetingSections } from '../ai-meeting.import';
import { reviewMeetingEdit } from '../meeting-skill-drafts';
import { loadTaskOptions, publishMeetingTasks, validateTaskTarget } from '../meeting-task-publish';
import { reviewedTasks, suggestedMember, taskLines } from '../meeting-task-review';
import { MeetingSkillActions } from '../MeetingSkillActions';
import { MeetingSkills } from '../MeetingSkills';

const copy = translations.document.aiMeeting.skills;
const mockT = (key: string, options?: { name?: string; number?: number }) => {
  const value = key.split('.').reduce<unknown>((current, part) => (current as Record<string, unknown>)?.[part], translations);

  return typeof value === 'string' ? value.replace('{{name}}', options?.name ?? '').replace('{{number}}', String(options?.number)) : key;
};

let mockUser: string;
const docs: Y.Doc[] = [];

jest.mock('@/application/services/js-services/http/view-api', () => ({ getView: jest.fn() }));
jest.mock('../meeting-task-publish', () => ({
  loadTaskOptions: jest.fn(),
  validateTaskTarget: jest.fn(),
  publishMeetingTasks: jest.fn(),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ userId: mockUser }),
  isTokenSessionCurrent: ({ userId }: { userId: string }) => userId === mockUser,
}));

beforeEach(() => {
  mockUser = 'owner';
  jest.spyOn(console, 'debug').mockImplementation(jest.fn());
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  docs.splice(0).forEach((doc) => doc.destroy());
  jest.restoreAllMocks();
});

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

describe('After meeting skills', () => {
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
    expect((screen.getByRole('button', { name: translations.button.save })).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'Review my decisions' } });
    click(translations.button.save);
    expect(onRun).not.toHaveBeenCalled();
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

function setup() {
  const doc = new Y.Doc();

  docs.push(doc);
  initializeDocumentStructure(doc, false, 'skills');
  const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const meeting = createBlock(sharedRoot, { ty: BlockType.AIMeetingBlock, data: { title: 'Weekly standup' } });

  updateBlockParent(sharedRoot, meeting, getBlock(sharedRoot.get(YjsEditorKey.document).get(YjsEditorKey.page_id), sharedRoot), 0);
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
    expect(tasks.every((node) => node.data.checked === false)).toBe(true);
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
    databases: [{ id: 'grid', name: 'Backlog' }, { id: 'other', name: 'Inventory' }],
    members: [
      { id: '1', name: 'Alex', email: 'first@team.test' },
      { id: '2', name: 'Alex', email: 'other@team.test' },
      { id: '3', name: 'Taylor' },
    ],
  };
  const scope = { workspaceId: 'workspace', sourceId: 'row', requestId: 'turn' };
  const publish = jest.mocked(publishMeetingTasks);
  const validate = jest.mocked(validateTaskTarget);
  const load = jest.mocked(loadTaskOptions);
  const submit = () => screen.getByRole('button', { name: labels.createTasks });

  beforeEach(() => {
    (getView as jest.Mock).mockReset();
    load.mockReset().mockResolvedValue(options);
    validate.mockReset().mockResolvedValue(undefined);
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
    expect((screen.getByTestId('task-destination')).disabled).toBe(true);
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
