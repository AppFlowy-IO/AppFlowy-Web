import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Element, Node } from 'slate';
import * as Y from 'yjs';

import translations from '@/@types/translations/en.json';
import type { MeetingChatAnswer } from '@/application/services/js-services/http/meeting-chat-api';
import { YjsEditor } from '@/application/slate-yjs';
import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import { createBlock, deleteBlock, getBlock, getChildrenArray, initializeDocumentStructure, updateBlockParent } from '@/application/slate-yjs/utils/yjs';
import { BlockType, YjsEditorKey, YSharedRoot } from '@/application/types';

import { applyAudioTranscript, initializeMeetingSections } from '../ai-meeting.import';
import { reviewMeetingEdit } from '../meeting-skill-drafts';
import { MeetingSkillActions } from '../MeetingSkillActions';
import { MeetingSkills } from '../MeetingSkills';

const copy = translations.document.aiMeeting.skills;
const mockT = (key: string, options?: { name?: string }) => {
  const value = key.split('.').reduce<unknown>((current, part) => (current as Record<string, unknown>)?.[part], translations);

  return typeof value === 'string' ? value.replace('{{name}}', options?.name ?? '') : key;
};

let mockUser: string;
const docs: Y.Doc[] = [];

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
