import { v5 as uuidv5 } from 'uuid';
import * as Y from 'yjs';

import { FieldType } from '@/application/database-yjs/database.type';
import type { YDatabase } from '@/application/types';

import { formatMeetingAttendees, meetingField, parseMeetingAttendees } from '../meeting-field';

const id = 'f7873417-5a12-491b-ab04-ed9a01caf95b';
const fixed = uuidv5('meeting_field:Attendees:', id);
const field = (name: string, type = FieldType.Person) => new Y.Map<unknown>([['name', name], ['ty', type]]);

it('keeps commas and quotes inside one attendee and reads legacy cell values', () => {
  const labels = ['Doe, Jane (jane@example.org)', 'Jim "JD" Doe (jim@example.org)', 'name@example.org'];

  expect(parseMeetingAttendees(formatMeetingAttendees(labels))).toEqual(labels);
  expect(parseMeetingAttendees('Joel, Danny, ,')).toEqual(['Joel', 'Danny']);
  expect(formatMeetingAttendees(['Joel', 'Danny'])).toBe('Joel, Danny');
});

it('prefers a deterministic ID over a lookalike and skips incompatible bindings', () => {
  const doc = new Y.Doc();
  const db = doc.getMap('database');
  const fields = new Y.Map([['other', field('Attendees')], [fixed, field('Team')]]);
  const resolve = () => meetingField(db as YDatabase, 'Attendees', FieldType.Person)?.[0];

  db.set('id', id);
  db.set('fields', fields);
  expect(resolve()).toBe(fixed);
  fields.get(fixed)!.set('ty', FieldType.Number);
  expect(resolve()).toBeUndefined();
  db.set('metas', new Y.Map([['meeting_field:Attendees', 'removed']]));
  expect(resolve()).toBeUndefined();
  doc.destroy();
});

it('requires a unique, non-primary legacy field', () => {
  const doc = new Y.Doc();
  const db = doc.getMap('database');
  const fields = new Y.Map([['first', field(' Attendees ')], ['second', field('ATTENDEES')]]);
  const resolve = () => meetingField(db as YDatabase, 'Attendees', FieldType.Person)?.[0];

  db.set('id', id);
  db.set('fields', fields);
  expect(resolve()).toBeUndefined();
  fields.delete('first');
  expect(resolve()).toBe('second');
  fields.get('second')!.set('is_primary', true);
  expect(resolve()).toBeUndefined();
  doc.destroy();
});
