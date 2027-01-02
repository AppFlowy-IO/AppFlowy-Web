import * as Y from 'yjs';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, defaultValue: string) => defaultValue,
}));

import { sortBy } from '@/application/database-yjs/sort';
import { CalculationType, FieldType, RollupDisplayMode, SortCondition } from '@/application/database-yjs/database.type';
import { Row } from '@/application/database-yjs/selector';
import {
  RowId,
  YDatabaseField,
  YDatabaseSort,
  YDatabaseSorts,
  YDatabaseFields,
  YDatabaseRow,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

import {
  createCell,
  createField,
  createFieldWithTypeOption,
  createRelationRollupFixtureFromV069,
  createRowDoc,
  resolveRelationText,
  resolveRollupValue,
} from './test-helpers';

function createSorts(configs: { fieldId: string; condition: SortCondition }[]): YDatabaseSorts {
  const sorts = configs.map((config, index) => {
    const doc = new Y.Doc();
    const sort = doc.getMap(`sort-${index}`) as YDatabaseSort;

    sort.set(YjsDatabaseKey.id, `sort-${index}`);
    sort.set(YjsDatabaseKey.field_id, config.fieldId);
    sort.set(YjsDatabaseKey.condition, config.condition);

    return sort;
  });

  return {
    toArray: () => sorts,
  } as YDatabaseSorts;
}

function setRowAttribution(rowDoc: YDoc, key: YjsDatabaseKey.created_by | YjsDatabaseKey.last_edited_by, uid: number) {
  const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;

  row.set(key, uid);
}

describe('text sort tests', () => {
  const databaseId = 'db-sort-text';
  const fieldId = 'text-field';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(fieldId, createField(fieldId, FieldType.RichText));

  it('sorts text field ascending', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'Banana'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'Apple'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.RichText, ''),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a', 'row-c']);
  });

  it('sorts text field descending', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'Banana'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'Apple'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.RichText, ''),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Descending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-a', 'row-b', 'row-c']);
  });

  it('sorts text field case insensitive', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'alpha'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'Alpha'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'beta'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Descending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-c', 'row-a', 'row-b']);
  });

  it('places empty values at end for ascending', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.RichText, ''),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'Alpha'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a']);
  });

  it('places empty values at end for descending', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.RichText, ''),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.RichText, 'Alpha'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Descending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a']);
  });
});

describe('number sort tests', () => {
  const databaseId = 'db-sort-number';
  const fieldId = 'number-field';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(fieldId, createField(fieldId, FieldType.Number));

  it('sorts number field ascending', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c', 'row-d'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Number, '10'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Number, '-5'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.Number, '1.2'),
      }),
      'row-d': createRowDoc('row-d', databaseId, {
        [fieldId]: createCell(FieldType.Number, ''),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-c', 'row-a', 'row-d']);
  });

  it('sorts number field descending', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c', 'row-d'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Number, '10'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Number, '-5'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.Number, '1.2'),
      }),
      'row-d': createRowDoc('row-d', databaseId, {
        [fieldId]: createCell(FieldType.Number, ''),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Descending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-a', 'row-c', 'row-b', 'row-d']);
  });

  it('handles negative numbers', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Number, '-1'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Number, '1'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-a', 'row-b']);
  });

  it('handles decimal numbers', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Number, '1.5'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Number, '1.05'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a']);
  });

  it('places empty values at end', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Number, ''),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Number, '2'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a']);
  });
});

describe('checkbox sort tests', () => {
  const databaseId = 'db-sort-checkbox';
  const fieldId = 'checkbox-field';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(fieldId, createField(fieldId, FieldType.Checkbox));

  it('sorts checkbox ascending (unchecked first)', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Checkbox, 'Yes'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Checkbox, 'No'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a']);
  });

  it('sorts checkbox descending (checked first)', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Checkbox, 'Yes'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Checkbox, 'No'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Descending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-a', 'row-b']);
  });
});

describe.each([
  ['created by', FieldType.CreatedBy, YjsDatabaseKey.created_by],
  ['last edited by', FieldType.LastEditedBy, YjsDatabaseKey.last_edited_by],
] as const)('%s sort tests', (_name, fieldType, attributionKey) => {
  const databaseId = `db-sort-${fieldType}`;
  const fieldId = `attribution-${fieldType}`;
  const fields = new Map() as unknown as YDatabaseFields;
  const rows: Row[] = ['row-a', 'row-b', 'legacy-row'].map((id) => ({ id, height: 0 }));
  const rowMetas: Record<RowId, YDoc> = Object.fromEntries(rows.map(({ id }) => [id, createRowDoc(id, databaseId, {})]));

  fields.set(fieldId, createField(fieldId, fieldType));
  setRowAttribution(rowMetas['row-a'], attributionKey, 101);
  setRowAttribution(rowMetas['row-b'], attributionKey, 202);

  it('sorts by resolved display name and leaves legacy rows at the end', () => {
    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const names = new Map([
      ['101', 'Zoe'],
      ['202', 'Annie'],
    ]);
    const result = sortBy(rows, sorts, fields, rowMetas, {
      getAttributionName: (uid) => names.get(uid),
    }).map((row) => row.id);

    expect(result).toEqual(['row-b', 'row-a', 'legacy-row']);
  });

  it('uses a stable user label when the profile is not cached', () => {
    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);

    expect(result).toEqual(['row-a', 'row-b', 'legacy-row']);
  });

  it.each([SortCondition.Ascending, SortCondition.Descending])(
    'keeps the order of rows whose authors have no names at all (condition %s)',
    (condition) => {
      const unordered = ['row-b', 'legacy-row', 'row-a'].map((id) => ({ id, height: 0 }));
      const result = sortBy(unordered, createSorts([{ fieldId, condition }]), fields, rowMetas, {
        getAttributionName: () => null,
      });

      expect(result).toEqual(unordered);
    }
  );
});

describe('date sort tests', () => {
  const databaseId = 'db-sort-date';
  const fieldId = 'date-field';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(fieldId, createField(fieldId, FieldType.DateTime));

  it('sorts date field ascending', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.DateTime, '100'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.DateTime, '50'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.DateTime, ''),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a', 'row-c']);
  });

  it('sorts date field descending', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.DateTime, '100'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.DateTime, '50'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.DateTime, ''),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Descending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-a', 'row-b', 'row-c']);
  });

  it('handles empty date values', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.DateTime, ''),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.DateTime, '10'),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a']);
  });
});

describe('select option sort tests', () => {
  const databaseId = 'db-sort-select';
  const singleFieldId = 'single-select';
  const multiFieldId = 'multi-select';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(
    singleFieldId,
    createField(singleFieldId, FieldType.SingleSelect, {
      options: [
        { id: 'opt-a', name: 'Alpha', color: 0 },
        { id: 'opt-b', name: 'Beta', color: 0 },
      ],
      disable_color: false,
    })
  );
  fields.set(
    multiFieldId,
    createField(multiFieldId, FieldType.MultiSelect, {
      options: [
        { id: 'opt-a', name: 'Alpha', color: 0 },
        { id: 'opt-b', name: 'Beta', color: 0 },
      ],
      disable_color: false,
    })
  );

  function optionSort(type: FieldType, cells: (string | undefined)[]) {
    const id = 'options';
    const rows = cells.map((_, index) => ({ id: 'T' + (index + 1), height: 0 }));
    const docs = Object.fromEntries(
      rows.map((row, i) => {
        const value = cells[i];

        return [row.id, createRowDoc(row.id, databaseId, value === undefined ? {} : { [id]: createCell(type, value) })];
      })
    );
    const schema = new Map() as unknown as YDatabaseFields;

    return (names: string[], condition = SortCondition.Ascending) => {
      const options = names.map((name) => ({ name, id: name.toLowerCase(), color: 0 }));

      schema.set(id, createField(id, type, { options, disable_color: false }));
      return sortBy(rows, createSorts([{ fieldId: id, condition }]), schema, docs).map((row) => row.id);
    };
  }

  it('uses the configured priority order after a reorder, keeping unassigned rows last', () => {
    const sorted = optionSort(FieldType.SingleSelect, ['low', 'high', undefined, 'medium', 'high', '', 'removed']);
    const priority = ['High', 'Medium', 'Low'];

    expect(sorted(priority)).toEqual(['T2', 'T5', 'T4', 'T1', 'T3', 'T6', 'T7']);
    expect(sorted(priority, SortCondition.Descending)).toEqual(['T1', 'T4', 'T2', 'T5', 'T3', 'T6', 'T7']);
    expect(sorted(['Low', 'High', 'Medium'])).toEqual(['T1', 'T2', 'T5', 'T4', 'T3', 'T6', 'T7']);
  });

  it('sorts by selection count then option positions and distinguishes cleared cells from missing cells', () => {
    const sorted = optionSort(FieldType.MultiSelect, ['red', 'red,blue', undefined, 'blue', undefined, '', 'red,green']);
    const labels = ['Red', 'Green', 'Blue'];

    expect(sorted(labels)).toEqual(['T6', 'T1', 'T4', 'T7', 'T2', 'T3', 'T5']);
    expect(sorted(labels, SortCondition.Descending)).toEqual(['T2', 'T7', 'T4', 'T1', 'T6', 'T3', 'T5']);
  });

  it('sorts single select by option order', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [singleFieldId]: createCell(FieldType.SingleSelect, 'opt-b'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [singleFieldId]: createCell(FieldType.SingleSelect, 'opt-a'),
      }),
    };

    const sorts = createSorts([{ fieldId: singleFieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a']);
  });

  it('sorts multi-select by first option', () => {
    const rows: Row[] = ['row-a', 'row-b'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [multiFieldId]: createCell(FieldType.MultiSelect, 'opt-b,opt-a'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [multiFieldId]: createCell(FieldType.MultiSelect, 'opt-a'),
      }),
    };

    const sorts = createSorts([{ fieldId: multiFieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a']);
  });
});

describe('checklist sort tests', () => {
  const databaseId = 'db-sort-checklist';
  const fieldId = 'checklist-field';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(fieldId, createField(fieldId, FieldType.Checklist));

  const complete = JSON.stringify({
    options: [{ id: '1', name: 'Task', color: 0 }],
    selected_option_ids: ['1'],
  });
  const partial = JSON.stringify({
    options: [
      { id: '1', name: 'Task', color: 0 },
      { id: '2', name: 'Other', color: 0 },
    ],
    selected_option_ids: ['1'],
  });

  it('sorts checklist by completion percentage ascending', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Checklist, ''),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Checklist, partial),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.Checklist, complete),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-a', 'row-b', 'row-c']);
  });

  it('sorts checklist by completion percentage descending', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [fieldId]: createCell(FieldType.Checklist, ''),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [fieldId]: createCell(FieldType.Checklist, partial),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [fieldId]: createCell(FieldType.Checklist, complete),
      }),
    };

    const sorts = createSorts([{ fieldId, condition: SortCondition.Descending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-c', 'row-b', 'row-a']);
  });
});

describe('multi-sort tests', () => {
  const databaseId = 'db-sort-multi';
  const textFieldId = 'text-field';
  const numberFieldId = 'number-field';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(textFieldId, createField(textFieldId, FieldType.RichText));
  fields.set(numberFieldId, createField(numberFieldId, FieldType.Number));

  it('sorts by primary field then secondary field', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Alpha'),
        [numberFieldId]: createCell(FieldType.Number, '2'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Alpha'),
        [numberFieldId]: createCell(FieldType.Number, '1'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Beta'),
        [numberFieldId]: createCell(FieldType.Number, '0'),
      }),
    };

    const sorts = createSorts([
      { fieldId: textFieldId, condition: SortCondition.Ascending },
      { fieldId: numberFieldId, condition: SortCondition.Ascending },
    ]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a', 'row-c']);
  });

  it('sorts by three fields with ties', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Alpha'),
        [numberFieldId]: createCell(FieldType.Number, '1'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Alpha'),
        [numberFieldId]: createCell(FieldType.Number, '1'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Beta'),
        [numberFieldId]: createCell(FieldType.Number, '1'),
      }),
    };

    const sorts = createSorts([
      { fieldId: textFieldId, condition: SortCondition.Ascending },
      { fieldId: numberFieldId, condition: SortCondition.Ascending },
    ]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-a', 'row-b', 'row-c']);
  });

  it('handles nulls in multi-sort', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Alpha'),
        [numberFieldId]: createCell(FieldType.Number, ''),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Alpha'),
        [numberFieldId]: createCell(FieldType.Number, '2'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Beta'),
        [numberFieldId]: createCell(FieldType.Number, '1'),
      }),
    };

    const sorts = createSorts([
      { fieldId: textFieldId, condition: SortCondition.Ascending },
      { fieldId: numberFieldId, condition: SortCondition.Ascending },
    ]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-b', 'row-a', 'row-c']);
  });

  it('multi-sort is deterministic', () => {
    const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = {
      'row-a': createRowDoc('row-a', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Gamma'),
        [numberFieldId]: createCell(FieldType.Number, '1'),
      }),
      'row-b': createRowDoc('row-b', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Gamma'),
        [numberFieldId]: createCell(FieldType.Number, '1'),
      }),
      'row-c': createRowDoc('row-c', databaseId, {
        [textFieldId]: createCell(FieldType.RichText, 'Gamma'),
        [numberFieldId]: createCell(FieldType.Number, '1'),
      }),
    };

    const sorts = createSorts([
      { fieldId: textFieldId, condition: SortCondition.Ascending },
      { fieldId: numberFieldId, condition: SortCondition.Ascending },
    ]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);
    expect(result).toEqual(['row-a', 'row-b', 'row-c']);
  });
});

describe('unicode sort tests', () => {
  const databaseId = 'db-sort-unicode';
  const fieldId = 'text-field';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(fieldId, createField(fieldId, FieldType.RichText));

  it('sorts unicode characters correctly', () => {
    const values: Record<RowId, string> = {
      'row-a': 'Älpha',
      'row-b': 'alpha',
      'row-c': 'Éclair',
      'row-d': '日本',
    };
    const rows: Row[] = Object.keys(values).map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = Object.fromEntries(
      Object.entries(values).map(([rowId, value]) => [
        rowId,
        createRowDoc(rowId, databaseId, {
          [fieldId]: createCell(FieldType.RichText, value),
        }),
      ])
    );

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);

    const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true, usage: 'sort' });
    const expected = [...rows].sort((a, b) => collator.compare(values[a.id], values[b.id])).map((row) => row.id);

    expect(result).toEqual(expected);
  });

  it('sorts mixed ascii and unicode', () => {
    const values: Record<RowId, string> = {
      'row-a': 'Zebra',
      'row-b': 'alpha',
      'row-c': 'βeta',
      'row-d': '😀',
    };
    const rows: Row[] = Object.keys(values).map((id) => ({ id, height: 0 }));
    const rowMetas: Record<RowId, YDoc> = Object.fromEntries(
      Object.entries(values).map(([rowId, value]) => [
        rowId,
        createRowDoc(rowId, databaseId, {
          [fieldId]: createCell(FieldType.RichText, value),
        }),
      ])
    );

    const sorts = createSorts([{ fieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas).map((row) => row.id);

    const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true, usage: 'sort' });
    const expected = [...rows].sort((a, b) => collator.compare(values[a.id], values[b.id])).map((row) => row.id);

    expect(result).toEqual(expected);
  });
});

describe('relation and rollup sort tests', () => {
  const databaseId = 'db-sort-relation';
  const relationFieldId = 'relation-field';
  const rollupTextFieldId = 'rollup-text-field';
  const rollupNumericFieldId = 'rollup-numeric-field';
  const fields = new Map() as unknown as YDatabaseFields;

  fields.set(relationFieldId, createField(relationFieldId, FieldType.Relation));
  fields.set(
    rollupTextFieldId,
    createFieldWithTypeOption(rollupTextFieldId, FieldType.Rollup, {
      [YjsDatabaseKey.show_as]: RollupDisplayMode.OriginalList,
      [YjsDatabaseKey.calculation_type]: CalculationType.Count,
    })
  );
  fields.set(
    rollupNumericFieldId,
    createFieldWithTypeOption(rollupNumericFieldId, FieldType.Rollup, {
      [YjsDatabaseKey.show_as]: RollupDisplayMode.Calculated,
      [YjsDatabaseKey.calculation_type]: CalculationType.Sum,
    })
  );

  const rows: Row[] = ['row-a', 'row-b', 'row-c'].map((id) => ({ id, height: 0 }));
  const rowMetas: Record<RowId, YDoc> = {
    'row-a': createRowDoc('row-a', databaseId, {
      [relationFieldId]: createCell(FieldType.Relation, ''),
    }),
    'row-b': createRowDoc('row-b', databaseId, {
      [relationFieldId]: createCell(FieldType.Relation, ''),
    }),
    'row-c': createRowDoc('row-c', databaseId, {
      [relationFieldId]: createCell(FieldType.Relation, ''),
    }),
  };

  const relationTexts: Record<RowId, string> = {
    'row-a': 'Beta',
    'row-b': 'Alpha',
    'row-c': '',
  };

  const rollupTextValues: Record<RowId, { value: string }> = {
    'row-a': { value: 'Gamma' },
    'row-b': { value: 'Alpha' },
    'row-c': { value: '' },
  };

  const rollupNumericValues: Record<RowId, { value: string; rawNumeric?: number }> = {
    'row-a': { value: '10', rawNumeric: 10 },
    'row-b': { value: '2', rawNumeric: 2 },
    'row-c': { value: '', rawNumeric: undefined },
  };

  it('sorts relation field by linked row text', () => {
    const sorts = createSorts([{ fieldId: relationFieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas, {
      getRelationCellText: (rowId) => relationTexts[rowId] ?? '',
    }).map((row) => row.id);

    expect(result).toEqual(['row-b', 'row-a', 'row-c']);
  });

  it('ignores list-output rollup field in sorting', () => {
    const sorts = createSorts([{ fieldId: rollupTextFieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas, {
      getRollupCellValue: (rowId) => rollupTextValues[rowId] ?? { value: '' },
    }).map((row) => row.id);

    expect(result).toEqual(['row-a', 'row-b', 'row-c']);
  });

  it('sorts numeric rollup field', () => {
    const sorts = createSorts([{ fieldId: rollupNumericFieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(rows, sorts, fields, rowMetas, {
      getRollupCellValue: (rowId) => rollupNumericValues[rowId] ?? { value: '' },
    }).map((row) => row.id);

    expect(result).toEqual(['row-b', 'row-a', 'row-c']);
  });
});

describe('relation and rollup sort tests (v069)', () => {
  const fixture = createRelationRollupFixtureFromV069({ suffix: 'sort' });
  const relationField = fixture.baseDatabase.get(YjsDatabaseKey.fields)?.get(fixture.relationFieldId) as YDatabaseField;
  const rollupField = fixture.baseDatabase.get(YjsDatabaseKey.fields)?.get(fixture.rollupSumFieldId) as YDatabaseField;

  let relationTexts: Record<RowId, string>;
  let rollupValues: Record<RowId, { value: string; rawNumeric?: number }>;

  beforeAll(async () => {
    relationTexts = {};
    rollupValues = {};
    for (const rowId of fixture.baseRowIds) {
      const rowDoc = fixture.baseRowMetas[rowId];
      const row = rowDoc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row) as YDatabaseRow;
      relationTexts[rowId] = await resolveRelationText({
        baseDoc: fixture.baseDoc,
        database: fixture.baseDatabase,
        relationField,
        row,
        rowId,
        fieldId: fixture.relationFieldId,
        loadView: fixture.loadView,
        createRow: fixture.createRow,
        getViewIdFromDatabaseId: fixture.getViewIdFromDatabaseId,
      });
      rollupValues[rowId] = await resolveRollupValue({
        baseDoc: fixture.baseDoc,
        database: fixture.baseDatabase,
        rollupField,
        row,
        rowId,
        fieldId: fixture.rollupSumFieldId,
        loadView: fixture.loadView,
        createRow: fixture.createRow,
        getViewIdFromDatabaseId: fixture.getViewIdFromDatabaseId,
      });
    }
  });

  it('sorts relation field by related names from v069', () => {
    const sorts = createSorts([{ fieldId: fixture.relationFieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(fixture.baseRows, sorts, fixture.baseFields, fixture.baseRowMetas, {
      getRelationCellText: (rowId) => relationTexts[rowId] ?? '',
    }).map((row) => row.id);

    expect(result).toEqual([fixture.baseRowIds[1], fixture.baseRowIds[0], fixture.baseRowIds[2]]);
  });

  it('sorts numeric rollup sum from v069', () => {
    const sorts = createSorts([{ fieldId: fixture.rollupSumFieldId, condition: SortCondition.Ascending }]);
    const result = sortBy(fixture.baseRows, sorts, fixture.baseFields, fixture.baseRowMetas, {
      getRollupCellValue: (rowId) => rollupValues[rowId] ?? { value: '' },
    }).map((row) => row.id);

    expect(rollupValues[fixture.baseRowIds[0]].rawNumeric).toBe(77700);
    expect(rollupValues[fixture.baseRowIds[1]].rawNumeric).toBe(1294400);
    expect(result).toEqual([fixture.baseRowIds[0], fixture.baseRowIds[1], fixture.baseRowIds[2]]);
  });
});
