import { act, fireEvent, render, screen } from '@testing-library/react';
import { createEditor, Editor, Element } from 'slate';
import { Slate, withReact } from 'slate-react';

import { traverseBlock } from '@/application/slate-yjs/utils/convert';
import type { AIMeetingSpeakerNode } from '@/components/editor/editor.type';

import { updateMeetingData } from '../ai-meeting.import';
import { createLiveTranscriptWriter } from '../ai-meeting.live-transcript';
import { parseSpeakerInfoMap } from '../ai-meeting.utils';
import { AIMeetingSpeakerBlock } from '../AIMeetingSpeakerBlock';
import { MeetingSpeakerProvider } from '../MeetingSpeakerContext';

import { meetingNote } from './meetingRecorderFixture';

const mockRoster = jest.fn();
const mockAvatar = jest.fn(() => null);
const person = { name: 'Annie', email: 'annie@example.com', avatar_url: 'https://example.com/avatar.png' };

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  useMentionableUsersWithAutoFetch: (enabled: boolean) => mockRoster(enabled),
}));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children,
  TooltipContent: () => null,
}));
jest.mock('@/components/ui/avatar', () => ({ Avatar: () => mockAvatar(), AvatarImage: () => null, AvatarFallback: () => null }));

function fixture(count = 1) {
  const { note, target, read } = meetingNote();
  const { editor, transcriptId } = note;
  const { blockId } = target;

  updateMeetingData(editor, blockId, { transcription_type: 'realtime', speaker_info_map: JSON.stringify({ A: person }) });
  const write = createLiveTranscriptWriter(editor, blockId, transcriptId, true);

  for (let i = 0; i < count; i++) write('Plan', i, { speaker: 'A' });
  const meeting = traverseBlock(blockId, editor.sharedRoot)!;
  const transcript = traverseBlock(transcriptId, editor.sharedRoot)!;
  const slate = Object.assign(withReact(createEditor()), editor);
  const turns = transcript.children.filter(Element.isElement).map((turn) => (
    <AIMeetingSpeakerBlock key={turn.blockId} node={turn as AIMeetingSpeakerNode}>Plan</AIMeetingSpeakerBlock>
  ));
  const view = (speakerInfoMap = parseSpeakerInfoMap(read()?.speaker_info_map)) => (
    <Slate editor={slate} initialValue={[meeting]}>
      <MeetingSpeakerProvider blockId={blockId} transcript={transcript} readOnly={false} speakerInfoMap={speakerInfoMap}>
        {turns}
      </MeetingSpeakerProvider>
    </Slate>
  );
  const { rerender } = render(view());

  return { slate, read, rerender, view };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRoster.mockReturnValue({ users: [] });
});
afterEach(() => jest.restoreAllMocks());

it('preserves a mapped teammate on confirmation and clears identity when typing a custom name', () => {
  const { read } = fixture();
  const rename = screen.getByRole('button', { name: /renameSpeaker Annie/ });

  fireEvent.click(rename);
  fireEvent.click(screen.getByRole('button', { name: /allSegments/ }));
  expect(parseSpeakerInfoMap(read()?.speaker_info_map)?.A).toEqual(person);
  fireEvent.click(rename);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Custom' } });
  fireEvent.click(screen.getByRole('button', { name: /allSegments/ }));
  expect(parseSpeakerInfoMap(read()?.speaker_info_map)?.A).toEqual({ name: 'Custom' });
});

it('shares one roster and keeps unrelated turns stable across editor changes and speaker renames', () => {
  const { slate, rerender, view } = fixture(12);
  const above = jest.spyOn(Editor, 'above');

  expect(mockRoster).toHaveBeenCalledTimes(1);
  expect(mockRoster).toHaveBeenCalledWith(true);
  act(() => { slate.onChange(); });
  expect(above).not.toHaveBeenCalled();
  mockAvatar.mockClear();
  rerender(view({ A: person, B: { name: 'Brian' } }));
  expect(mockAvatar).not.toHaveBeenCalled();
  rerender(view({ A: { name: 'Jane' } }));
  expect(screen.getAllByRole('button', { name: /renameSpeaker Jane/ })).toHaveLength(12);
});
