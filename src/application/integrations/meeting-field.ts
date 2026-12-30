import { v5 as uuidv5, validate as validUuid } from 'uuid';

import { FieldType } from '@/application/database-yjs/database.type';
import { type YDatabase, YjsDatabaseKey as Key } from '@/application/types';

// Keep ordinary text cells readable and quote labels containing a delimiter.
export function formatMeetingAttendees(labels: string[]) {
  return labels.map((label) => /[",]/.test(label) ? `"${label.replace(/"/g, '""')}"` : label).join(', ');
}

export function parseMeetingAttendees(value: string) {
  const labels: string[] = [];
  let label = '';
  let quoted = false;

  for (let i = 0; i < value.length; i++) {
    const char = value[i];

    if (char === '"' && (quoted || !label.trim())) {
      if (quoted && value[i + 1] === '"') {
        label += '"';
        i++;
      } else quoted = !quoted;
    } else if (char === ',' && !quoted) {
      if (label.trim()) labels.push(label.trim());
      label = '';
    } else label += char;
  }

  if (label.trim()) labels.push(label.trim());
  return labels;
}

// Read and file against the same server-issued field even after a rename.
// Only legacy databases without a binding may fall back to a unique name.
export function meetingField(
  database: YDatabase,
  name: 'Attendees' | 'External attendees' | 'Date',
  ...types: FieldType[]
) {
  const fields = database.get(Key.fields);

  if (!fields) return;
  const dbId = database.get(Key.id);
  const meta: { get(key: string): unknown } | undefined = database.get(Key.metas);
  const binding = meta?.get(`meeting_field:${name}`);
  let id = typeof binding === 'string' ? binding : undefined;

  if (!id && validUuid(dbId)) {
    const generated = uuidv5(`meeting_field:${name}:`, dbId);

    if (fields.has(generated)) id = generated;
  }

  if (!id) {
    const label = name.toLowerCase();

    for (const [key, field] of fields.entries()) {
      if (field.get(Key.name)?.trim().toLowerCase() !== label) continue;
      if (id) return;
      id = key;
    }
  }

  if (!id) return;
  const field = fields.get(id);

  if (field && !field.get(Key.is_primary) && types.includes(Number(field.get(Key.type)))) return [id, field] as const;
}
