import { metaIdFromRowId } from '../const';
import { RowMetaKey } from '../database.type';
import { rowIdBytes, rowIdFromBytes } from '../row-id';

describe('database row identities', () => {
  // UUIDv5 vectors from the Cloud row metadata contract, including two real REST row IDs.
  test.each([
    [
      '996956d0-4903-4fc9-d9fd-efcb8deed00d',
      'be42528e-8c7f-58da-bc99-926b5fe8f0ac',
      '392d0296-49c4-5dbc-af68-a2d976070ea3',
    ],
    [
      '4ddbed82-a88f-7e46-0845-5a0b1aeecc91',
      '51eb9f74-348c-567b-bf76-2673761b80cb',
      'd69f7bea-a717-5d3d-9ddc-1c1b0ec7ea16',
    ],
    [
      '11111111-1111-4111-8111-111111111111',
      '31ca1915-7e4c-5eb4-a310-d17fee35dfbd',
      '44193628-0bf2-5cfe-9d00-6184602ab092',
    ],
  ])('keeps the identity and derives the stored metadata for %s', (id, documentKey, emptyKey) => {
    expect(rowIdFromBytes(rowIdBytes(id.toUpperCase()))).toBe(id);
    expect(metaIdFromRowId(id)(RowMetaKey.DocumentId)).toBe(documentKey);
    expect(metaIdFromRowId(id)(RowMetaKey.IsDocumentEmpty)).toBe(emptyKey);
  });

  it('rejects malformed strings and blob IDs with the wrong width', () => {
    expect(rowIdBytes('not-a-row-id')).toBeUndefined();
    expect(rowIdBytes('996956d0-4903-4fc9-d9fd-efcb8deed00z')).toBeUndefined();
    expect(rowIdFromBytes(new Uint8Array(15))).toBeNull();
    expect(rowIdFromBytes(new Uint8Array(17))).toBeNull();
  });
});
