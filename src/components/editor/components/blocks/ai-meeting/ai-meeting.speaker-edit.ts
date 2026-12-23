import type { YjsEditor } from '@/application/slate-yjs';
import { assertDocExists, dataStringTOJson, getBlock } from '@/application/slate-yjs/utils/yjs';
import { BlockType, YjsEditorKey } from '@/application/types';

import { readMeetingData, updateMeetingData } from './ai-meeting.import';
import { getBaseSpeakerId, parseSpeakerInfoMap } from './ai-meeting.utils';

export interface SpeakerIdentity {
  name: string;
  email?: string;
  avatar_url?: string;
}

// Desktop stores a JSON map on the meeting. An individual correction has its
// own suffixed ID, so editing the base speaker preserves other exceptions.
export function editMeetingSpeaker(
  editor: YjsEditor,
  meetingId: string,
  blockId: string,
  expectedId: string,
  identity: SpeakerIdentity,
  all: boolean
) {
  const root = editor.sharedRoot;
  const meeting = readMeetingData(editor, meetingId);
  const block = getBlock(blockId, root);
  const name = identity.name.trim();

  if (!name || !meeting || !block || block.get(YjsEditorKey.block_type) !== BlockType.AIMeetingSpeakerBlock)
    return false;
  const transcript = getBlock(block.get(YjsEditorKey.block_parent), root);
  const data = dataStringTOJson(block.get(YjsEditorKey.block_data)) as { speaker_id?: string; speakerId?: string };

  if (transcript?.get(YjsEditorKey.block_parent) !== meetingId || (data.speaker_id ?? data.speakerId) !== expectedId)
    return false;
  const base = getBaseSpeakerId(expectedId);
  const id = all ? base : `${base}_${blockId}`;
  const map = { ...parseSpeakerInfoMap(meeting.speaker_info_map), [id]: { ...identity, name } };

  if (all && expectedId !== base) delete map[expectedId];
  assertDocExists(root).transact(() => {
    updateMeetingData(editor, meetingId, { speaker_info_map: JSON.stringify(map) });
    if (id !== expectedId) block.set(YjsEditorKey.block_data, JSON.stringify({ ...data, speaker_id: id }));
  });
  return true;
}
