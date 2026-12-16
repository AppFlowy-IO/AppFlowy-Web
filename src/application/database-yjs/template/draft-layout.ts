import { nanoid } from 'nanoid';
import { v4 as uuid } from 'uuid';

import { DatabaseViewLayout as Layout } from '@/application/types';

import { normalizeView } from '../creation/row-template-graph-data';
import { FieldType } from '../database.type';

import type {
  TemplateDatabaseArchive,
  TemplateDatabaseView,
  TemplateRecord,
} from '../creation/row-template-graph-types';

// Mirrors flowy-database2-data/template.rs. The scratch database has no
// Folder entry or provider. The server allocates neither rows nor views.
export function blankTemplateDatabase(layout: Layout, name: string): TemplateDatabaseArchive {
  const database_id = uuid();
  const fields: TemplateRecord[] = [];
  const now = Math.floor(Date.now() / 1000);
  const field = (label: string, ty: FieldType, options: TemplateRecord = {}) => {
    const id = nanoid(6);

    fields.push({
      id,
      name: label,
      icon: '',
      field_type: ty,
      is_primary: fields.length === 0,
      type_options: { [ty]: options },
    });
    return id;
  };

  const choices = (names: string[]) =>
    names.map((name, i) => ({ id: nanoid(4), name, color: ['Cream', 'Blue', 'Aqua'][i] }));
  const select = (names: string[]) => ({ content: JSON.stringify({ options: choices(names), disable_color: false }) });
  const empty = layout === Layout.Form || layout === Layout.Calendar || layout === Layout.Timeline;
  const rows: TemplateRecord[] = Array.from({ length: empty ? 0 : 3 }, () => ({
    id: uuid(),
    database_id,
    height: 60,
    visibility: true,
    cells: {},
    created_at: now,
    modified_at: now,
  }));

  if (layout === Layout.Board) {
    const primary = field('Description', FieldType.RichText);
    const options = choices(['To Do', 'Doing', 'Done']);
    const status = field('Status', FieldType.SingleSelect, {
      content: JSON.stringify({ options, disable_color: false }),
    });

    rows.forEach((row, i) => {
      row.cells = {
        [primary]: { data: 'Card ' + (i + 1), field_type: FieldType.RichText },
        [status]: { data: options[i].id, field_type: FieldType.SingleSelect },
      };
    });
  } else if (layout === Layout.Calendar || layout === Layout.Timeline) {
    field('Title', FieldType.RichText);
    field('Date', FieldType.DateTime, {
      date_format_v2: 3,
      time_format_v2: 1,
      timezone_id: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    });
    field('Tags', FieldType.MultiSelect, select([]));
  } else if (layout === Layout.Form) {
    field('Question 1', FieldType.RichText);
    field('Question 2', FieldType.SingleSelect, select(['Option 1', 'Option 2', 'Option 3']));
    field('Respondent', FieldType.Person, {
      content: JSON.stringify({
        is_single_select: false,
        fill_with_creator: false,
        disable_notification: false,
        persons: [],
      }),
    });
  } else {
    field('Name', FieldType.RichText);
    field('Type', FieldType.SingleSelect, select([]));
    field('Done', FieldType.Checkbox);
  }

  const archive: TemplateDatabaseArchive = { database_id, fields, rows, views: [] };

  archive.views.push(makeDraftView(archive, layout, name));
  if (layout === Layout.Form) archive.views.push(makeDraftView(archive, Layout.Grid, 'Responses'));
  return archive;
}

export function makeDraftView(archive: TemplateDatabaseArchive, layout: Layout, name: string): TemplateDatabaseView {
  const { fields, database_id, rows } = archive;
  const now = Math.floor(Date.now() / 1000);
  const id = uuid();
  const settings: TemplateRecord = {};
  const date = fields.find((field) => Number(field.field_type) === FieldType.DateTime);
  const respondent = fields.find((field) => Number(field.field_type) === FieldType.Person);

  if (layout === Layout.Board) settings[layout] = { collapse_hidden_groups: true, hide_ungrouped_column: false };
  if (layout === Layout.Calendar && date)
    settings[layout] = { field_id: date.id, layout_ty: 0, show_week_numbers: true, show_weekends: true };
  if (layout === Layout.Timeline && date)
    settings[layout] = {
      field_id: date.id,
      layout_ty: 4,
      avoid_weekends: false,
      dependency_direction: 0,
      dependency_links: {},
      dependency_shift_ty: 0,
      hide_empty_groups: true,
      show_table: true,
      table_field_ids: [],
    };
  if (layout === Layout.Form && respondent) settings[layout] = { respondent_field_id: respondent.id };

  return normalizeView(
    {
      database_id,
      id,
      name,
      layout,
      created_at: now,
      modified_at: now,
      field_orders: fields.map((field) => ({ id: String(field.id) })),
      field_settings: Object.fromEntries(
        fields.map((field) => [
          String(field.id),
          {
            width: 150,
            wrap: true,
            visibility: field.is_primary || layout === Layout.Grid ? 0 : 1,
          },
        ])
      ),
      layout_settings: settings,
      row_orders: rows.map((row) => ({ id: String(row.id), height: Number(row.height ?? 60) })),
    },
    id,
    database_id
  );
}
