import { createEditor, Editor, Element, Node, NodeEntry, Text, Transforms } from 'slate';
import * as Y from 'yjs';

import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory, YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { EditorMarkFormat, INLINE_COMMENT_IDS_KEY } from '@/application/slate-yjs/types';
import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import {
  executeOperations,
  getBlock,
  getChildrenArray,
  getDocument,
  moveNode,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import {
  BlockData,
  BlockType,
  CollabOrigin,
  YBlocks,
  YChildrenMap,
  YDoc,
  YjsEditorKey,
  YMeta,
} from '@/application/types';

import { getTestingDocData, insertBlock, withTestingYDoc } from './withTestingYjsEditor';

jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('lodash-es/isEqual', () => jest.requireActual('lodash/isEqual'));

type Client = { doc: YDoc; editor: YHistoryEditor };
type Seed = { id: string; type: BlockType; text?: string; parent?: string; data?: object };

const cleanups: (() => void)[] = [];
/** Updates that have not arrived yet. */
let underway: (() => void)[] | undefined;

/** Edits by both, made before either has received the other’s. */
function atOnce(...edits: (() => unknown)[]) {
  const updates: (() => void)[] = (underway = []);

  edits.forEach((change) => change());
  underway = undefined;
  updates.forEach((deliver) => deliver());
}

/** What a client has done without a connection. It arrives as one change. */
function offline(client: Client, peer: Client, ...edits: (() => unknown)[]) {
  underway = [];
  edits.forEach((change) => change());
  underway = undefined;
  Y.applyUpdate(peer.doc, Y.encodeStateAsUpdate(client.doc, Y.encodeStateVector(peer.doc)), CollabOrigin.Remote);
}

beforeAll(() => {
  for (const method of ['time', 'timeEnd', 'debug'] as const) jest.spyOn(console, method).mockImplementation();
});

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
});

function edit(doc: YDoc): Client {
  const editor = withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));

  editor.connect();
  let lastChange = 0;

  // The tests decide where a step ends, not the speed of the machine.
  Object.defineProperty(editor.undoManager, 'lastChange', {
    get: () => (lastChange ? Infinity : 0),
    set: (time: number) => (lastChange = time),
  });
  cleanups.push(() => {
    editor.disconnect();
    editor.undoManager.destroy();
    doc.destroy();
  });
  return { doc, editor };
}

/** Two editors on two documents, exchanging every update as the sync layer does. */
function open(seeds: Seed[]): [Client, Client] {
  const base = withTestingYDoc('page') as YDoc;
  const { blocks, childrenMap } = getTestingDocData(base);
  const previous = new Map<string, string>();

  for (const { id, type, text, parent = 'page', data = {} } of seeds) {
    // On Desktop, the text and the nested lines of a block have ids of their own.
    const block = insertBlock({
      doc: base,
      parentBlockId: parent === 'page' ? parent : `${parent}-children`,
      prevBlockId: previous.get(parent),
      blockObject: {
        id,
        ty: type,
        relation_id: `${id}-children`,
        text_id: `${id}-text`,
        data: JSON.stringify(data),
      },
    });

    if (text !== undefined) block.applyDelta([{ insert: text }]);
    blocks.get(id).set(YjsEditorKey.block_parent, parent);
    childrenMap.set(`${id}-children`, new Y.Array());
    previous.set(parent, id);
  }

  const clients = [0, 1].map(() => {
    const doc = new Y.Doc() as YDoc;

    Y.applyUpdate(doc, Y.encodeStateAsUpdate(base), CollabOrigin.Remote);
    return edit(doc);
  });

  clients.forEach(({ doc }, index) => {
    const peer = clients[1 - index].doc;

    doc.on('update', (update: Uint8Array, origin: unknown) => {
      const deliver = () => Y.applyUpdate(peer, update, CollabOrigin.Remote);

      if (origin === CollabOrigin.Remote) return;
      if (underway) underway.push(deliver);
      else deliver();
    });
  });

  return clients as [Client, Client];
}

function rows(editor: Editor) {
  return Array.from(
    Editor.nodes(editor, {
      at: [],
      match: (n) => !Editor.isEditor(n) && Element.isElement(n) && !!n.textId,
      mode: 'all',
    })
  ) as NodeEntry<Element>[];
}

const texts = ({ editor }: Client) => rows(editor).map(([node]) => Node.string(node));

function caret({ editor }: Client, row: number, offset: number) {
  let rest = offset;
  const [, path] = rows(editor)[row];

  for (const [leaf, leafPath] of Node.texts(Node.get(editor, path))) {
    if (rest <= leaf.text.length) {
      Transforms.select(editor, { path: [...path, ...leafPath], offset: rest });
      break;
    }

    rest -= leaf.text.length;
  }

  editor.flushLocalChanges();
}

/** Runs a command as a new history step, or as part of the latest one when it follows quickly. */
function run({ editor }: Client, command: () => void, quickly = false) {
  if (!quickly) editor.undoManager.stopCapturing();
  command();
  editor.flushLocalChanges();
}

function type(client: Client, row: number, text: string, offset?: number, quickly?: boolean) {
  caret(client, row, offset ?? texts(client)[row].length);
  run(client, () => client.editor.insertText(text), quickly);
}

function enter(client: Client, row: number, offset: number, quickly?: boolean) {
  caret(client, row, offset);
  run(client, () => CustomEditor.insertBreak(client.editor), quickly);
}

function backspace(client: Client, row: number, quickly?: boolean) {
  caret(client, row, 0);
  run(client, () => CustomEditor.deleteBlockBackward(client.editor), quickly);
}

/** Delete at the end of a line, which joins the next line to it. */
function joinNext(client: Client, row: number, quickly?: boolean) {
  caret(client, row, texts(client)[row].length);
  run(client, () => CustomEditor.deleteBlockForward(client.editor), quickly);
}

function tab(client: Client, row: number, shiftKey = false, quickly?: boolean) {
  caret(client, row, 0);
  run(client, () => CustomEditor.tabEvent(client.editor, { shiftKey } as KeyboardEvent), quickly);
}

const blockAt = ({ editor }: Client, row: number) => {
  const [, path] = rows(editor)[row];

  return (Node.parent(editor, path) as Element).blockId as string;
};

function expectBoth(clients: Client[], expected: string[]) {
  for (const client of clients) {
    expect(texts(client)).toEqual(expected);
    // What a fresh session would load, and what this editor shows, must agree.
    expect(yDocToSlateContent(client.doc)?.children).toEqual(client.editor.children);
  }
}

const splitTypes: [string, BlockType, object][] = [
  ['paragraph', BlockType.Paragraph, {}],
  ['heading 1', BlockType.HeadingBlock, { level: 1 }],
  ['heading 2', BlockType.HeadingBlock, { level: 2 }],
  ['heading 3', BlockType.HeadingBlock, { level: 3 }],
  ['bulleted list', BlockType.BulletedListBlock, {}],
  ['numbered list', BlockType.NumberedListBlock, {}],
  ['to-do', BlockType.TodoListBlock, { checked: false }],
  ['open toggle', BlockType.ToggleListBlock, { collapsed: false }],
  ['closed toggle', BlockType.ToggleListBlock, { collapsed: true }],
  ['quote', BlockType.QuoteBlock, {}],
  ['callout', BlockType.CalloutBlock, {}],
];

describe('editing a paragraph while another writer splits it', () => {
  const paragraph = { id: 'original', type: BlockType.Paragraph, text: 'Meeting' };

  it.each(['insert', 'delete', 'replace'])('keeps a disconnected %s on the copied heading through both histories', (action) => {
    const [a, b] = open([paragraph]);

    type(a, 0, 'Schedule', 0);
    atOnce(
      () => {
        if (action === 'insert') return type(b, 0, '!', 3);
        run(b, () => {
          selectAcross(b, [0, 3], [0, 4]);
          if (action === 'delete') b.editor.deleteFragment();
          else b.editor.insertText('!');
        });
      },
      () => enter(a, 0, 8)
    );
    const edited = action === 'insert' ? 'Sch!edule' : action === 'delete' ? 'Schdule' : 'Sch!dule';

    expectBoth([a, b], [edited, 'Meeting']);
    b.editor.undo();
    expectBoth([a, b], ['Schedule', 'Meeting']);
    b.editor.redo();
    expectBoth([a, b], [edited, 'Meeting']);
    a.editor.undo();
    expectBoth([a, b], [edited + 'Meeting']);
    a.editor.redo();
    expectBoth([a, b], [edited, 'Meeting']);
  });

  it.each([true, false])('keeps an offline append on the sentence after moving the caret, split arrives first %s', (splitFirst) => {
    const [a, b] = open([paragraph]);

    type(a, 0, 'Schedule', 0);
    const split = () => {
      caret(a, 0, 2);
      enter(a, 0, 8);
    };
    const append = () => type(b, 0, ' on Friday');

    if (splitFirst) atOnce(split, append);
    else atOnce(append, split);

    expectBoth([a, b], ['Schedule', 'Meeting on Friday']);
    expect(blockAt(a, 0)).toBe('original');
    b.editor.undo();
    expectBoth([a, b], ['Schedule', 'Meeting']);
    b.editor.redo();
    expectBoth([a, b], ['Schedule', 'Meeting on Friday']);
  });

  it.each([
    [0, 1, '!chedule'],
    [7, 8, 'Schedul!'],
    [0, 8, '!'],
  ] as const)('keeps replacement of characters %i to %i on the heading', (from, to, heading) => {
    const [a, b] = open([paragraph]);

    type(a, 0, 'Schedule', 0);
    atOnce(
      () =>
        run(b, () => {
          selectAcross(b, [0, from], [0, to]);
          b.editor.insertText('!');
        }),
      () => enter(a, 0, 8)
    );
    expectBoth([a, b], [heading, 'Meeting']);
    b.editor.undo();
    expectBoth([a, b], ['Schedule', 'Meeting']);
    b.editor.redo();
    expectBoth([a, b], [heading, 'Meeting']);
  });

  it('routes each edit once when the split and a later change arrive together and the update is retried', () => {
    const [a, b] = open([paragraph]);

    type(b, 0, 'Now ', 0);
    type(a, 0, 'Schedule', 0);
    underway = [];
    try {
      enter(a, 0, 8);
      type(a, 0, ' today');
      type(b, 0, '!', 3);
      type(b, 0, '?', 4);
    } finally {
      underway = undefined;
    }

    const split = Y.encodeStateAsUpdate(a.doc);
    const typing = Y.encodeStateAsUpdate(b.doc);

    for (let i = 0; i < 2; i++) {
      Y.applyUpdate(b.doc, split, CollabOrigin.Remote);
      Y.applyUpdate(a.doc, typing, CollabOrigin.Remote);
      expectBoth([a, b], ['Sch!?edule today', 'Now Meeting']);
    }

    const reopened = new Y.Doc() as YDoc;

    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(a.doc), CollabOrigin.Remote);
    expectBoth([edit(reopened)], ['Sch!?edule today', 'Now Meeting']);
    b.editor.undo();
    expectBoth([a, b], ['Sch!edule today', 'Now Meeting']);
    b.editor.undo();
    expectBoth([a, b], ['Schedule today', 'Now Meeting']);
    b.editor.undo();
    expectBoth([a, b], ['Schedule today', 'Meeting']);
  });

  it('follows an insertion inside another unsent insertion without merging their history', () => {
    const [a, b] = open([paragraph]);

    type(a, 0, 'Schedule', 0);
    atOnce(
      () => enter(a, 0, 8),
      () => {
        type(b, 0, '!!', 3);
        type(b, 0, '?', 4);
      }
    );
    expectBoth([a, b], ['Sch!?!edule', 'Meeting']);
    b.editor.undo();
    expectBoth([a, b], ['Sch!!edule', 'Meeting']);
    b.editor.undo();
    expectBoth([a, b], ['Schedule', 'Meeting']);
  });

  it.each([
    [5, 5, ['North', '', 'South']],
    [2, 5, ['No', 'rth', 'South']],
    [5, 2, ['No', 'rth', 'South']],
  ] as const)('keeps both simultaneous breaks at %i and %i without dropping the suffix', (first, second, expected) => {
    const [a, b] = open([{ ...paragraph, text: 'NorthSouth' }]);

    atOnce(
      () => enter(a, 0, first),
      () => enter(b, 0, second)
    );
    expectBoth([a, b], [...expected]);
    a.editor.undo();
    expectBoth([a, b], ['NorthSouth'.slice(0, second), 'NorthSouth'.slice(second)]);
    a.editor.redo();
    expectBoth([a, b], [...expected]);
  });

  it('keeps styled Unicode together without consuming an earlier edit on another line', () => {
    const [a, b] = open([paragraph, { ...paragraph, id: 'other', text: 'Notes' }]);

    type(b, 1, ' saved');
    type(a, 0, 'Schedule', 0);
    atOnce(
      () => {
        caret(b, 0, 3);
        run(b, () => {
          Editor.addMark(b.editor, EditorMarkFormat.Italic, true);
          b.editor.insertText('🕘!');
        });
      },
      () => enter(a, 0, 8)
    );
    const check = () => {
      expectBoth([a, b], ['Sch🕘!edule', 'Meeting', 'Notes saved']);
      for (const peer of [a, b]) {
        expect(rows(peer.editor)[0][0].children[1]).toMatchObject({ text: '🕘!', italic: true });
      }
    };

    check();
    b.editor.undo();
    expectBoth([a, b], ['Schedule', 'Meeting', 'Notes saved']);
    b.editor.redo();
    check();
  });

  it('keeps the peer’s already shared text on the original side of the break', () => {
    const [a, b] = open([paragraph]);

    type(b, 0, 'Agenda', 0);
    enter(a, 0, 6);
    expectBoth([a, b], ['Agenda', 'Meeting']);
    b.editor.undo();
    expectBoth([a, b], ['', 'Meeting']);
    b.editor.redo();
    expectBoth([a, b], ['Agenda', 'Meeting']);
  });
});

describe('splitting a freshly typed prefix', () => {
  const sentence = 'First delivery at dawn';
  const suffix = ' on Friday';

  it.each([false, true])('keeps disconnected edits with the sentence, grouped history %s', (grouped) => {
    const [a, b] = open([
      { id: 'other', type: BlockType.Paragraph, text: 'Before' },
      { id: 'original', type: BlockType.Paragraph, text: sentence },
      { id: 'control', type: BlockType.Paragraph, text: 'After' },
    ]);

    atOnce(
      () => type(b, 1, suffix),
      () => {
        type(a, 1, 'Sche', 0);
        type(a, 1, 'dule', 4, true);
        enter(a, 1, 8, grouped);
        expect(a.editor.selection?.anchor).toEqual({ path: [2, 0, 0], offset: 0 });
      }
    );
    const check = (tail: string) => {
      expectBoth([a, b], ['Before', 'Schedule', sentence + tail, 'After']);
      for (const peer of [a, b]) {
        expect(blockAt(peer, 2)).toBe('original');
        expect(rows(peer.editor)[2][0].textId).toBe('original-text');
      }
    };

    check(suffix);
    b.editor.undo();
    check('');
    b.editor.redo();
    check(suffix);
    a.editor.undo();
    expectBoth([a, b], ['Before', (grouped ? '' : 'Schedule') + sentence + suffix, 'After']);
    a.editor.redo();
    check(suffix);
  });

  it('preserves edits on both lines when the author undoes and redoes the break', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.Paragraph, text: sentence }]);

    type(a, 0, 'Schedule', 0);
    enter(a, 0, 8);
    type(b, 0, ' revised');
    type(b, 1, suffix);
    a.editor.undo();
    expectBoth([a, b], ['Schedule revised' + sentence + suffix]);
    a.editor.redo();
    expectBoth([a, b], ['Schedule revised', sentence + suffix]);
  });

  it('retains formatting on a multicode-unit prefix and the sentence', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.Paragraph, text: sentence }]);
    const heading = '🕘 Plan';

    bold(a, 0, 6, 14);
    caret(a, 0, 0);
    run(a, () => {
      Editor.addMark(a.editor, EditorMarkFormat.Italic, true);
      a.editor.insertText(heading);
    });
    enter(a, 0, heading.length);
    const check = () => {
      expectBoth([a, b], [heading, sentence]);
      expect(blockAt(a, 1)).toBe('original');
      expect(rows(a.editor)[0][0].children[0]).toMatchObject({ text: heading, italic: true });
      expect(rows(a.editor)[1][0].children[1]).toMatchObject({ text: 'delivery', bold: true });
    };

    check();
    expect(a.editor.selection?.anchor).toEqual({ path: [1, 0, 0], offset: 0 });
    a.editor.undo();
    expectBoth([a, b], [heading + sentence]);
    a.editor.redo();
    check();
  });

  it('preserves the original paragraph and its nested child', () => {
    const [a, b] = open([
      { id: 'parent', type: BlockType.Paragraph, text: 'Parent' },
      { id: 'original', type: BlockType.Paragraph, text: sentence, parent: 'parent' },
      { id: 'nested', type: BlockType.Paragraph, text: 'Nested', parent: 'original' },
    ]);

    type(a, 1, 'Schedule', 0);
    type(b, 1, suffix);
    enter(a, 1, 8);
    expectOutline([a, b], ['Parent', '- Schedule', '- ' + sentence + suffix, '-- Nested']);
    expect(blockAt(a, 2)).toBe('original');
    expect(blockAt(b, 3)).toBe('nested');
  });

  it('keeps a peer replacement undoable when its length matches the prefix', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.Paragraph, text: sentence }]);

    type(a, 0, 'Schedule', 0);
    run(b, () => {
      Transforms.select(b.editor, { anchor: { path: [0, 0, 0], offset: 0 }, focus: { path: [0, 0, 0], offset: 8 } });
      b.editor.insertText('Calendar');
    });
    enter(a, 0, 8);
    expectBoth([a, b], ['Calendar', sentence]);
    b.editor.undo();
    expectBoth([a, b], ['Schedule', sentence]);
    b.editor.redo();
    expectBoth([a, b], ['Calendar', sentence]);
  });

  it('keeps a peer formatting change on its original text through the break', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.Paragraph, text: sentence }]);

    type(a, 0, 'Schedule', 0);
    bold(b, 0, 2, 5);
    enter(a, 0, 8);
    expect(rows(a.editor)[0][0].children[1]).toMatchObject({ bold: true });
    b.editor.undo();
    expectBoth([a, b], ['Schedule', sentence]);
    expect(rows(a.editor)[0][0].children).toEqual([{ text: 'Schedule' }]);
  });

  it('uses an ordinary split if a peer removed the original boundary', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.Paragraph, text: sentence }]);

    type(a, 0, 'Schedule', 0);
    eraseAcross(b, [0, 8], [0, 14]);
    enter(a, 0, 8);
    expectBoth([a, b], ['Schedule', 'delivery at dawn']);
    expect(blockAt(a, 0)).toBe('original');
  });

  it('uses an ordinary split after moving the caret away and back', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.Paragraph, text: sentence }]);

    type(a, 0, 'Schedule', 0);
    caret(a, 0, 2);
    enter(a, 0, 8);
    expectBoth([a, b], ['Schedule', sentence]);
    expect(blockAt(a, 0)).toBe('original');
  });

  it('uses the existing selection replacement when Enter removes a range', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.Paragraph, text: sentence }]);

    type(a, 0, 'Schedule', 0);
    enterAcross(a, [0, 8], [0, 14]);
    expectBoth([a, b], ['Schedule', 'delivery at dawn']);
    expect(blockAt(a, 0)).toBe('original');
    expect(a.editor.selection?.anchor).toEqual({ path: [1, 0, 0], offset: 0 });
  });

  it('leaves a heading split and its existing identity unchanged', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.HeadingBlock, data: { level: 2 }, text: sentence }]);

    type(a, 0, 'Schedule', 0);
    enter(a, 0, 8);
    expectBoth([a, b], ['Schedule', sentence]);
    expect(blockAt(a, 0)).toBe('original');
  });

  it('keeps an ordinary middle split on its original first line', () => {
    const [a, b] = open([{ id: 'original', type: BlockType.Paragraph, text: 'North South' }]);

    enter(a, 0, 5);
    expectBoth([a, b], ['North', ' South']);
    expect(blockAt(a, 0)).toBe('original');
    expect(a.editor.selection?.anchor).toEqual({ path: [1, 0, 0], offset: 0 });
  });
});

describe('history keeps a collaborator’s text', () => {
  it.each(splitTypes)('through undo and redo of a %s split', (_name, blockType, data) => {
    const [a, b] = open([{ id: 'one', type: blockType, text: 'North South', data }]);

    enter(a, 0, 5);
    type(b, 1, ' East');
    expectBoth([a, b], ['North', ' South East']);

    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectBoth([a, b], ['North South East']);
      a.editor.redo();
      expectBoth([a, b], ['North', ' South East']);
    }
  });

  it('when a new edit follows the undo and clears redo', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'Plan sample' }]);

    enter(a, 0, 4);
    type(b, 1, ' East');
    a.editor.undo();
    type(a, 0, 'New ', 0);
    a.editor.redo();
    expectBoth([a, b], ['New Plan sample East']);
    a.editor.undo();
    expectBoth([a, b], ['Plan sample East']);
  });

  it('when the split leaves an empty line that the collaborator fills', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'Plan' }]);

    enter(a, 0, 4);
    type(b, 1, ' East');
    a.editor.undo();
    expectBoth([a, b], ['Plan East']);
    a.editor.redo();
    expectBoth([a, b], ['Plan', ' East']);
  });

  it('for replacements and edits on both sides of a split', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North South' }]);

    enter(a, 0, 5);
    type(b, 0, ' Upper');
    Transforms.delete(b.editor, {
      at: { anchor: { path: [1, 0, 0], offset: 1 }, focus: { path: [1, 0, 0], offset: 6 } },
    });
    b.editor.flushLocalChanges();
    type(b, 1, 'Harbor');
    expectBoth([a, b], ['North Upper', ' Harbor']);
    a.editor.undo();
    expectBoth([a, b], ['North Harbor Upper']);
    a.editor.redo();
    expectBoth([a, b], ['North Upper', ' Harbor']);
  });

  it('typed after the undo, when redo splits the block again', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North South' }]);

    enter(a, 0, 5);
    a.editor.undo();
    type(b, 0, ' East');
    a.editor.redo();
    expectBoth([a, b], ['North', ' South East']);
  });

  it('with its formatting', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North South' }]);

    enter(a, 0, 5);
    caret(b, 1, 6);
    Transforms.insertNodes(b.editor, { text: ' East', bold: true });
    b.editor.flushLocalChanges();
    a.editor.undo();
    expectBoth([a, b], ['North South East']);
    expect((getTestingDocData(a.doc).textMap.get('one-text') as Y.Text).toDelta()).toEqual([
      { insert: 'North South' },
      { insert: ' East', attributes: { bold: true } },
    ]);
  });

  it('on the right line through undo and redo of a join', () => {
    const [a, b] = open([
      { id: 'one', type: BlockType.Paragraph, text: 'Red' },
      { id: 'two', type: BlockType.Paragraph, text: 'Blue' },
    ]);

    backspace(a, 1);
    type(b, 0, ' Green');
    expectBoth([a, b], ['RedBlue Green']);

    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectBoth([a, b], ['Red', 'Blue Green']);
      a.editor.redo();
      expectBoth([a, b], ['RedBlue Green']);
    }
  });

  it('when the split and the typing after it are one step', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North South' }]);

    enter(a, 0, 5);
    type(a, 1, 'Upper', 0, true);
    type(b, 1, ' East');
    expectBoth([a, b], ['North', 'Upper South East']);
    a.editor.undo();
    expectBoth([a, b], ['North South East']);
    a.editor.redo();
    expectBoth([a, b], ['North', 'Upper South East']);
  });

  it('on every line that one step added', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North South' }]);

    enter(a, 0, 5);
    enter(a, 1, 0, true);
    expectBoth([a, b], ['North', '', ' South']);
    type(b, 1, ' Middle');
    type(b, 2, ' East');
    a.editor.undo();
    expectBoth([a, b], ['North Middle South East']);
    a.editor.redo();
    expectBoth([a, b], ['North', ' Middle', ' South East']);
  });

  it('on a line added above another', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North' }]);

    enter(a, 0, 0);
    type(b, 0, 'East ');
    expectBoth([a, b], ['East ', 'North']);
    a.editor.undo();
    expectBoth([a, b], ['East North']);
    a.editor.redo();
    expectBoth([a, b], ['East ', 'North']);
  });

  it('typed at the start of a line that another was added above', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North' }]);

    enter(a, 0, 0);
    type(b, 1, 'East ', 0);
    a.editor.undo();
    expectBoth([a, b], ['East North']);
    type(b, 0, ' West');
    a.editor.redo();
    expectBoth([a, b], ['', 'East North West']);
  });

  it.each<[string, string[], (client: Client) => void, string[]]>([
    ['Enter, then Backspace', ['Red', 'Blue'], (a) => [enter(a, 1, 0), backspace(a, 2, true)], ['Red', 'Blue']],
    ['Backspace, then Enter', ['Red', 'Blue'], (a) => [backspace(a, 1), enter(a, 0, 5, true)], ['RedBl', 'ue']],
    [
      'Backspace over blank lines',
      ['Red', '', '', 'Blue'],
      (a) => [backspace(a, 3), backspace(a, 2, true), backspace(a, 1, true)],
      ['RedBlue'],
    ],
    [
      'Delete over blank lines',
      ['Red', '', '', 'Blue'],
      (a) => {
        caret(a, 0, 3);
        run(a, () => [1, 2, 3].forEach(() => CustomEditor.deleteBlockForward(a.editor)));
      },
      ['RedBlue'],
    ],
    [
      'Backspace, then a deletion across the joined lines',
      ['Red', 'White', 'Blue'],
      (a) => {
        backspace(a, 2);
        Transforms.select(a.editor, { anchor: { path: [0, 0, 0], offset: 3 }, focus: { path: [1, 0, 0], offset: 7 } });
        run(a, () => CustomEditor.deleteBlockBackward(a.editor), true);
      },
      ['Redue'],
    ],
  ])('through one step of quick key presses: %s', (_name, before, press, after) => {
    const [a, b] = open(before.map((text, index) => ({ id: `line-${index}`, type: BlockType.Paragraph, text })));
    const green = (lines: string[]) => [...lines.slice(0, -1), `${lines[lines.length - 1]} Green`];

    press(a);
    expect(a.editor.undoManager.undoStack).toHaveLength(1);
    type(b, after.length - 1, ' Green');

    for (let round = 0; round < 2; round++) {
      expectBoth([a, b], green(after));
      a.editor.undo();
      expectBoth([a, b], green(before));
      a.editor.redo();
    }
  });

  it('in the middle of three lines that one step joined', () => {
    const [a, b] = open(['Red', 'White', 'Blue'].map((text) => ({ id: text, type: BlockType.Paragraph, text })));

    backspace(a, 2);
    backspace(a, 1, true);
    type(b, 0, '-x-', 5);
    expectBoth([a, b], ['RedWh-x-iteBlue']);
    a.editor.undo();
    expectBoth([a, b], ['Red', 'Wh-x-ite', 'Blue']);
    a.editor.redo();
    expectBoth([a, b], ['RedWh-x-iteBlue']);
  });

  it('next to typing that is undone after the block has moved', () => {
    const [a, b] = open([
      { id: 'parent', type: BlockType.BulletedListBlock, text: 'Parent' },
      { id: 'item', type: BlockType.BulletedListBlock, text: '' },
    ]);

    type(a, 1, 'Item');
    type(b, 1, ' East');
    tab(a, 1);
    a.editor.undo();
    expectBoth([a, b], ['Parent', 'Item East']);
    a.editor.undo();
    expectBoth([a, b], ['Parent', ' East']);
    a.editor.redo();
    expectBoth([a, b], ['Parent', 'Item East']);
  });

  it('that arrives between two quick moves of the same text', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North South' }]);

    enter(a, 0, 5);
    type(b, 1, ' East');
    // This would extend the step of the split.
    backspace(a, 1, true);
    expectBoth([a, b], ['North South East']);
    a.editor.undo();
    expectBoth([a, b], ['North', ' South East']);
    a.editor.undo();
    expectBoth([a, b], ['North South East']);
  });

  it('without losing text that a deletion across lines removed', () => {
    const [a, b] = open([
      { id: 'one', type: BlockType.Paragraph, text: 'Red one' },
      { id: 'two', type: BlockType.Paragraph, text: 'two Blue' },
    ]);

    Transforms.select(a.editor, { anchor: { path: [0, 0, 0], offset: 4 }, focus: { path: [1, 0, 0], offset: 4 } });
    run(a, () => CustomEditor.deleteBlockBackward(a.editor));
    type(b, 0, ' Green');
    expectBoth([a, b], ['Red Blue Green']);
    a.editor.undo();
    expectBoth([a, b], ['Red one', 'two Blue Green']);
    a.editor.redo();
    expectBoth([a, b], ['Red Blue Green']);
  });

  it.each(['indent', 'outdent'] as const)('through undo and redo of an %s', (direction) => {
    const nested = direction === 'outdent';
    const [a, b] = open([
      { id: 'parent', type: BlockType.BulletedListBlock, text: 'Parent' },
      { id: 'item', type: BlockType.BulletedListBlock, text: 'Item', parent: nested ? 'parent' : undefined },
      { id: 'child', type: BlockType.BulletedListBlock, text: 'Child', parent: 'item' },
    ]);
    const depth = () => rows(a.editor)[1][1].length;
    const before = depth();

    tab(a, 1, nested);
    const moved = depth();

    expect(moved).not.toBe(before);
    type(b, 1, ' East');
    type(b, 2, ' West');

    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expect(depth()).toBe(before);
      expectBoth([a, b], ['Parent', 'Item East', 'Child West']);
      a.editor.redo();
      expect(depth()).toBe(moved);
      expectBoth([a, b], ['Parent', 'Item East', 'Child West']);
    }
  });
});

const lines = (...list: string[]) => list.map((text, i): Seed => ({ id: `line-${i}`, type: BlockType.Paragraph, text }));
const bullets = (...list: [string, string?][]) =>
  list.map(([text, parent]): Seed => ({ id: text || 'blank', type: BlockType.BulletedListBlock, text, parent }));

const toggle = (text: string): Seed => ({
  id: 'toggle',
  type: BlockType.ToggleListBlock,
  text,
  data: { collapsed: false },
});
/** The right column goes away with its only line, and then the left one with the whole layout. */
const columns: Seed[] = [
  { id: 'top', type: BlockType.Paragraph, text: 'Top' },
  { id: 'columns', type: BlockType.ColumnsBlock },
  { id: 'left', type: BlockType.ColumnBlock, parent: 'columns' },
  { id: 'right', type: BlockType.ColumnBlock, parent: 'columns' },
  { id: 'one', type: BlockType.Paragraph, text: 'One', parent: 'left' },
  { id: 'two', type: BlockType.Paragraph, text: 'Two', parent: 'left' },
  { id: 'three', type: BlockType.Paragraph, text: 'North South', parent: 'right' },
  { id: 'end', type: BlockType.Paragraph, text: 'End' },
];

/** The lines with their depth, as `text`, `- text`, `-- text`. */
const outline = ({ editor }: Client) => {
  const entries = rows(editor);
  const top = Math.min(...entries.map(([, path]) => path.length));

  return entries.map(([node, path]) => {
    const depth = path.length - top;

    return `${'-'.repeat(depth)}${depth ? ' ' : ''}${Node.string(node)}`;
  });
};

function erase(client: Client, row: number, from: number, to: number) {
  const path = rows(client.editor)[row][1];

  run(client, () =>
    Transforms.delete(client.editor, {
      at: { anchor: { path: [...path, 0], offset: from }, focus: { path: [...path, 0], offset: to } },
    })
  );
}

const removeBlock = (client: Client, id: string) => run(client, () => CustomEditor.deleteBlock(client.editor, id));
const remove = (client: Client, row: number) => removeBlock(client, blockAt(client, row));

function dragBlock(client: Client, id: string, index: number, target: string) {
  const { sharedRoot } = client.editor;
  const [block, parent] = [id, target].map((name) => getBlock(name, sharedRoot));

  run(client, () => executeOperations(sharedRoot, [() => moveNode(sharedRoot, block, parent, index)], 'drag'));
}

/** Drags a line in front of the child of the page, or of another block, that has this index. */
const drag = (client: Client, row: number, index: number, target = 'page') =>
  dragBlock(client, blockAt(client, row), index, target);

describe('meeting block identity during a same-page move', () => {
  it.each(['page', 'section'])('preserves private chat and passage identities in %s, including undo and redo', (parent) => {
    const [a, b] = open([
      { id: 'meeting', type: BlockType.AIMeetingBlock, data: { title: 'Roadmap', web_recording_id: 'active' } },
      { id: 'notes', type: BlockType.AIMeetingNotesBlock, parent: 'meeting' },
      { id: 'passage', type: BlockType.Paragraph, text: 'Review budgets', parent: 'notes' },
      { id: 'section', type: BlockType.Paragraph, text: 'Actions' },
    ]);
    const { sharedRoot } = a.editor;
    const ids = ['meeting', 'notes', 'passage'];
    const blocks = ids.map((id) => getBlock(id, sharedRoot));
    const check = (expectedParent: string, first: string) => {
      // Recreating a Map under the same ID invalidates the server's chat binding.
      ids.forEach((id, index) => expect(getBlock(id, sharedRoot) === blocks[index]).toBe(true));
      expect(parentOf(a, 'meeting')).toBe(expectedParent);
      for (const { editor, doc } of [a, b]) {
        expect((editor.children[0] as Element).blockId).toBe(first);
        expect(yDocToSlateContent(doc)?.children).toEqual(editor.children);
      }
    };

    dragBlock(a, 'meeting', parent === 'page' ? 2 : 0, parent);
    check(parent, 'section');
    a.editor.undo();
    check('page', 'meeting');
    a.editor.redo();
    check(parent, 'section');
  });
});

/** What the plus button and the slash menu do, and a word in the new line. */
function addBlock(client: Client, row: number, kind: BlockType, text: string) {
  run(client, () => CustomEditor.addBelowBlock(client.editor, blockAt(client, row), kind, {}));
  type(client, row + 1, text, 0, true);
}

const addTable = (client: Client) => run(client, () => CustomEditor.createSimpleTable(client.editor, 'page', 1, 2, 1));
/** The images, each with the line it is nested in. */
const images = ({ editor }: Client) =>
  (
    [
      ...Editor.nodes(editor, {
        at: [],
        match: (n) => Element.isElement(n) && n.type === BlockType.ImageBlock,
        mode: 'all',
      }),
    ] as NodeEntry<Element>[]
  ).map(([{ blockId }, path]) => ({
    id: blockId as string,
    line: path.length > 1 ? Node.string(Node.get(editor, [...path.slice(0, -1), 0])) : '',
  }));

const parentOf = (client: Client, id: string) =>
  getBlock(id, client.editor.sharedRoot).get(YjsEditorKey.block_parent) as string;

/** Moves a line as Desktop does: it stays the same block. */
function moveInPlace(client: Client, id: string, index: number, target: string) {
  const { sharedRoot } = client.editor;
  const block = getBlock(id, sharedRoot);
  const [from, to] = [parentOf(client, id), target].map((parent) =>
    getChildrenArray(getBlock(parent, sharedRoot).get(YjsEditorKey.block_children), sharedRoot)
  );

  run(client, () =>
    client.doc.transact(() => {
      from.delete(from.toArray().indexOf(id));
      to.insert(index, [id]);
      block.set(YjsEditorKey.block_parent, target);
    }, CollabOrigin.Local)
  );
}

type Place = [row: number, offset: number];

/** Selects from an offset in one line to an offset in another one. */
function selectAcross({ editor }: Client, first: Place, last: Place) {
  const [anchor, focus] = [first, last].map(([row, offset]) => ({ path: [...rows(editor)[row][1], 0], offset }));

  Transforms.select(editor, { anchor, focus });
}

function eraseAcross(client: Client, first: Place, last: Place, quickly?: boolean) {
  selectAcross(client, first, last);
  run(client, () => CustomEditor.deleteBlockBackward(client.editor), quickly);
}

function enterAcross(client: Client, first: Place, last: Place, quickly?: boolean) {
  selectAcross(client, first, last);
  run(client, () => CustomEditor.insertBreak(client.editor), quickly);
}

/** Enter at the end of a line, and a word in the new one. */
function addBehind(client: Client, row: number, text: string) {
  enter(client, row, texts(client)[row].length);
  type(client, row + 1, text);
}

function nest(client: Client, row: number, text: string) {
  addBehind(client, row, text);
  tab(client, row + 1);
}

function bold(client: Client, row: number, from: number, to: number, leaf = 0) {
  const path = [...rows(client.editor)[row][1], leaf];

  Transforms.select(client.editor, { anchor: { path, offset: from }, focus: { path, offset: to } });
  run(client, () => CustomEditor.addMark(client.editor, { key: EditorMarkFormat.Bold, value: true }));
}

function expectOutline(clients: Client[], expected: string[]) {
  expect(clients.map(outline)).toEqual(clients.map(() => expected));
  expectBoth(clients, texts(clients[0]));
}

describe('history keeps what a collaborator does to moved lines', () => {
  it('when they press Enter in a nested line', () => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['Nested words', 'Item']));

    tab(a, 1);
    enter(b, 2, 6);
    type(b, 3, '!');

    for (let round = 0; round < 2; round++) {
      expectOutline([a, b], ['Parent', '- Item', '-- Nested', '--  words!']);
      a.editor.undo();
      expectOutline([a, b], ['Parent', 'Item', '- Nested', '-  words!']);
      a.editor.redo();
    }
  });

  it('when they press Enter in the line itself', () => {
    const [a, b] = open(bullets(['Parent'], ['Item one'], ['Last']));

    tab(a, 1);
    enter(b, 1, 4);
    type(b, 2, '!');
    enter(b, 2, 5);
    type(b, 3, 'more');

    for (let round = 0; round < 2; round++) {
      expectOutline([a, b], ['Parent', '- Item', '-  one!', '- more', 'Last']);
      a.editor.undo();
      expectOutline([a, b], ['Parent', 'Item', ' one!', 'more', 'Last']);
      a.editor.redo();
    }
  });

  it('when they join two nested lines', () => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['One', 'Item'], ['Two', 'Item']));

    tab(a, 1);
    joinNext(b, 2);

    for (let round = 0; round < 2; round++) {
      expectOutline([a, b], ['Parent', '- Item', '-- OneTwo']);
      a.editor.undo();
      expectOutline([a, b], ['Parent', 'Item', '- OneTwo']);
      a.editor.redo();
    }
  });

  it('when they erase a letter in a nested line that two steps have moved', () => {
    const [a, b] = open(bullets(['Top'], ['Item'], ['Milk', 'Item'], ['End']));

    tab(a, 1);
    joinNext(a, 0);
    erase(b, 1, 1, 2);
    a.editor.undo();
    expectOutline([a, b], ['Top', '- Item', '-- Mlk', 'End']);
    a.editor.undo();
    expectOutline([a, b], ['Top', 'Item', '- Mlk', 'End']);
    a.editor.redo();
    a.editor.redo();
    expectOutline([a, b], ['TopItem', '- Mlk', 'End']);
  });

  it('when they nest a line under a moved one', () => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['One', 'Item'], ['Two', 'Item']));

    tab(a, 1);
    tab(b, 3);
    type(b, 3, '!');

    for (let round = 0; round < 2; round++) {
      expectOutline([a, b], ['Parent', '- Item', '-- One', '--- Two!']);
      a.editor.undo();
      expectOutline([a, b], ['Parent', 'Item', '- One', '-- Two!']);
      a.editor.redo();
    }
  });

  it('when they add a line after the undo and redo moves the item again', () => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['Nested', 'Item']));

    tab(a, 1);
    a.editor.undo();
    enter(b, 2, 6);
    type(b, 3, 'new');
    a.editor.redo();
    expectOutline([a, b], ['Parent', '- Item', '-- Nested', '-- new']);
    a.editor.undo();
    expectOutline([a, b], ['Parent', 'Item', '- Nested', '- new']);
  });

  it.each<[string, (client: Client) => void, string[]]>([
    ['removes it', (b) => remove(b, 1), ['Parent']],
    ['moves it elsewhere', (b) => tab(b, 1, true), ['Parent', 'Item one']],
  ])('without a second copy when a collaborator %s', (_name, change, expected) => {
    const [a, b] = open(bullets(['Parent'], ['Item one']));

    tab(a, 1);
    change(b);
    expectOutline([a, b], expected);
    a.editor.undo();
    expectOutline([a, b], expected);
    a.editor.redo();
    expectOutline([a, b], expected);
  });

  it.each<[string, Seed[], (a: Client, b: Client) => void, string[], string[]]>([
    [
      'the collaborator joins a split line again',
      lines('Intro', 'North South'),
      (a, b) => [enter(a, 1, 5), backspace(b, 2), type(b, 1, '!')],
      ['Intro', 'North South!'],
      ['Intro', 'North South!'],
    ],
    [
      'the collaborator indents the second half',
      bullets(['North South']),
      (a, b) => [enter(a, 0, 5), tab(b, 1), type(b, 1, '!')],
      ['North', '-  South!'],
      ['North', '-  South!'],
    ],
    [
      'the collaborator removes the first half',
      lines('Intro', 'North South', 'End'),
      (a, b) => [enter(a, 1, 5), type(b, 2, ' East'), remove(b, 1)],
      ['Intro', ' South East', 'End'],
      ['Intro', ' South East', 'End'],
    ],
    [
      'the collaborator removes a blank line that was added above',
      lines('Intro', 'North South', 'End'),
      (a, b) => [enter(a, 1, 0), backspace(b, 2)],
      ['Intro', 'North South', 'End'],
      ['Intro', 'North South', 'End'],
    ],
    [
      'the collaborator adds a line to the second half',
      lines('North South', 'End'),
      (a, b) => [enter(a, 0, 5), enter(b, 1, 6), type(b, 2, 'East')],
      ['North', ' South', 'East', 'End'],
      ['North South', 'East', 'End'],
    ],
    [
      'the collaborator adds a line behind joined ones',
      lines('Red', 'Blue'),
      (a, b) => [joinNext(a, 0), addBehind(b, 0, 'new')],
      ['RedBlue', 'new'],
      ['Red', 'Blue', 'new'],
    ],
    [
      'the collaborator replaces the text of joined lines',
      lines('Red', 'Blue'),
      (a, b) => [joinNext(a, 0), erase(b, 0, 0, 7), type(b, 0, 'New')],
      ['New'],
      ['New', ''],
    ],
    [
      'the collaborator replaces the text of lines that were joined and indented',
      bullets(['Parent'], ['Red'], ['Blue']),
      (a, b) => [joinNext(a, 1), tab(a, 1, false, true), erase(b, 1, 0, 7), type(b, 1, 'New')],
      ['Parent', '- New'],
      ['Parent', 'New', ''],
    ],
    [
      'the collaborator nests a line in joined ones',
      bullets(['Red'], ['One', 'Red'], ['Last']),
      (a, b) => [joinNext(a, 0), nest(b, 0, 'new')],
      ['RedOne', '- new', 'Last'],
      ['Red', '- One', '-- new', 'Last'],
    ],
    [
      'the collaborator adds a line above a nested one that has stayed',
      bullets(['Red'], ['One', 'Red'], ['Two', 'Red']),
      (a, b) => [joinNext(a, 0), enter(b, 1, 0), type(b, 1, 'new')],
      ['RedOne', '- new', '- Two'],
      ['Red', '- One', '- new', '- Two'],
    ],
    [
      'the collaborator adds a line behind the nested ones that have stayed',
      bullets(['Red'], ['One', 'Red'], ['Two', 'Red'], ['Last']),
      (a, b) => [joinNext(a, 0), enter(b, 2, 0), type(b, 2, 'new')],
      ['RedOne', '- Two', 'new', 'Last'],
      ['Red', '- One', '- Two', 'new', 'Last'],
    ],
    [
      'the collaborator nests a line in a moved one',
      bullets(['Parent'], ['Item']),
      (a, b) => [tab(a, 1), nest(b, 1, 'new')],
      ['Parent', '- Item', '-- new'],
      ['Parent', 'Item', '- new'],
    ],
    [
      'the collaborator nests a line below a heading, which cannot contain it',
      [{ id: 'title', type: BlockType.HeadingBlock, text: 'North South', data: { level: 1 } }, ...lines('End')],
      (a, b) => [enter(a, 0, 5), nest(b, 1, 'new')],
      ['North', ' South', '- new', 'End'],
      ['North South', 'new', 'End'],
    ],
    [
      'the collaborator nests a line below a quote, which can contain it',
      [{ id: 'quote', type: BlockType.QuoteBlock, text: 'North South' }, ...lines('End')],
      (a, b) => [enter(a, 0, 5), nest(b, 1, 'new')],
      ['North', '-  South', '-- new', 'End'],
      ['North South', '- new', 'End'],
    ],
    [
      'the collaborator removes a moved line with a nested one',
      bullets(['Parent'], ['Item'], ['Nested', 'Item']),
      (a, b) => [tab(a, 1), remove(b, 1)],
      ['Parent'],
      ['Parent'],
    ],
    [
      'the collaborator removes a moved line with two levels below it',
      bullets(['Top'], ['Group'], ['One', 'Group'], ['Two', 'One'], ['End']),
      (a, b) => [tab(a, 1), remove(b, 1)],
      ['Top', 'End'],
      ['Top', 'End'],
    ],
    [
      'the collaborator empties the first half and removes the second',
      lines('Intro', 'North South', 'End'),
      (a, b) => [enter(a, 1, 5), erase(b, 1, 0, 5), remove(b, 2)],
      ['Intro', '', 'End'],
      ['Intro', '', 'End'],
    ],
    [
      'the collaborator replaces the second half after the first was indented',
      bullets(['Parent'], ['North South']),
      (a, b) => [enter(a, 1, 5), tab(a, 1, false, true), erase(b, 2, 0, 6), type(b, 2, ' East')],
      ['Parent', '- North', ' East'],
      ['Parent', 'North East'],
    ],
    [
      'the collaborator types where the end of a line was deleted with the break',
      lines('North', 'South'),
      (a, b) => [eraseAcross(a, [0, 3], [1, 0]), type(b, 0, '!', 3)],
      ['Nor!South'],
      ['North!', 'South'],
    ],
    [
      'the collaborator removes what a deletion across lines has left',
      lines('Intro', 'North South', 'East West'),
      (a, b) => [eraseAcross(a, [1, 6], [2, 5]), remove(b, 1)],
      ['Intro'],
      ['Intro', 'East West'],
    ],
    [
      'the collaborator removes the line that a moved one would return to',
      bullets(['Parent'], ['Item', 'Parent'], ['End']),
      (a, b) => [tab(a, 1, true), remove(b, 0)],
      ['Item', 'End'],
      ['Item', 'End'],
    ],
    [
      'the collaborator removes the line that a blank one would return to',
      [
        { id: 'parent', type: BlockType.BulletedListBlock, text: 'Parent' },
        { id: 'blank', type: BlockType.BulletedListBlock, text: '', parent: 'parent' },
        ...lines('End'),
      ],
      (a, b) => [tab(a, 1, true), remove(b, 0)],
      ['', 'End'],
      ['', 'End'],
    ],
    [
      'the collaborator removes the line that a blank one was split off',
      lines('Intro', 'Item', 'End'),
      (a, b) => [enter(a, 1, 4), remove(b, 1)],
      ['Intro', '', 'End'],
      ['Intro', 'End'],
    ],
    [
      'the collaborator removes that line after an undo has replaced it',
      bullets(['Top'], ['Parent'], ['Item', 'Parent'], ['End']),
      (a, b) => [tab(a, 1), a.editor.undo(), tab(a, 2, true), remove(b, 1)],
      ['Top', 'Item', 'End'],
      ['Top', 'Item', 'End'],
    ],
    [
      'the collaborator adds a line behind a moved one that has a nested one',
      bullets(['Parent'], ['Item'], ['Nested', 'Item'], ['End']),
      (a, b) => [tab(a, 1), addBehind(b, 2, 'new'), tab(b, 3, true)],
      ['Parent', '- Item', '-- Nested', '- new', 'End'],
      ['Parent', '- new', 'Item', '- Nested', 'End'],
    ],
    [
      'the collaborator types in a duplicate',
      lines('North'),
      (a, b) => [run(a, () => CustomEditor.duplicateBlock(a.editor, blockAt(a, 0))), type(b, 1, '!')],
      ['North', 'North!'],
      ['North'],
    ],
    [
      'the collaborator removes one of two moved lines and the one it was nested in',
      bullets(['One'], ['Two', 'One'], ['Three'], ['Four']),
      (a, b) => [tab(a, 1, true), tab(a, 3, false, true), remove(b, 1), remove(b, 0)],
      ['Three', '- Four'],
      ['Three', 'Four'],
    ],
    [
      'the collaborator adds a line above a nested one that has moved with the second half',
      bullets(['Item'], ['Nested', 'Item']),
      (a, b) => [enter(a, 0, 2), enter(b, 2, 0), type(b, 2, 'new')],
      ['It', 'em', '- new', '- Nested'],
      ['Item', '- new', '- Nested'],
    ],
    [
      'the collaborator nests a line in a heading from Desktop that was dragged',
      [
        { id: 'title', type: BlockType.HeadingBlock, text: 'Title', data: { level: 1 } },
        { id: 'item', type: BlockType.BulletedListBlock, text: 'Item', parent: 'title' },
        ...lines('End'),
      ],
      (a, b) => [drag(a, 0, 2), enter(b, 2, 0), type(b, 2, 'new')],
      ['End', 'Title', '- new', '- Item'],
      ['Title', '- new', '- Item', 'End'],
    ],
    [
      'the collaborator edits a line behind one they had added before the other was dragged there',
      lines('One', 'Two', 'Three'),
      (a, b) => [addBehind(b, 1, 'new'), drag(a, 0, 2), type(b, 1, '!')],
      ['Two', 'One!', 'new', 'Three'],
      ['One!', 'Two', 'new', 'Three'],
    ],
    [
      'the collaborator goes on in a blank line that was added above',
      lines('Item'),
      (a, b) => [enter(a, 0, 0), type(b, 0, 'one'), addBehind(b, 0, 'two')],
      ['one', 'two', 'Item'],
      ['one', 'two', 'Item'],
    ],
    [
      'the collaborator types in a moved line, first in the middle and then at the start',
      bullets(['Parent'], ['Item']),
      (a, b) => [tab(a, 1), type(b, 1, '!', 2), type(b, 1, '>', 0)],
      ['Parent', '- >It!em'],
      ['Parent', '>It!em'],
    ],
    [
      'the collaborator types behind an Enter that was taken back at once',
      lines('North South'),
      (a, b) => [enter(a, 0, 5), backspace(a, 1, true), type(b, 0, '!')],
      ['North South!'],
      ['North South!'],
    ],
    [
      'one step joined two lines and added a blank one that the collaborator fills',
      lines('Red', 'Blue'),
      (a, b) => [joinNext(a, 0), enter(a, 0, 0, true), type(b, 0, 'new ')],
      ['new ', 'RedBlue'],
      ['new Red', 'Blue'],
    ],
    [
      'one step indented a line and added a blank one that the collaborator fills',
      bullets(['Parent'], ['Item']),
      (a, b) => [tab(a, 1), enter(a, 1, 0, true), type(b, 1, 'new ')],
      ['Parent', '- new ', '- Item'],
      ['Parent', 'new Item'],
    ],
    [
      'one step split a line and added a blank one that the collaborator fills',
      lines('Item'),
      (a, b) => [enter(a, 0, 0), enter(a, 1, 2, true), type(b, 0, 'new ')],
      ['new ', 'It', 'em'],
      ['new Item'],
    ],
    [
      'the collaborator adds a line behind a blank one that was added above',
      lines('Plan', 'Budget'),
      (a, b) => [type(a, 0, '!'), enter(a, 1, 0), enter(b, 2, 0), type(b, 2, 'Team')],
      ['Plan!', '', 'Team', 'Budget'],
      ['Plan!', 'Team', 'Budget'],
    ],
    [
      'the collaborator drags a line behind a blank one that was added above',
      lines('Plan', 'Budget', 'Dates'),
      (a, b) => [type(a, 0, '!'), enter(a, 1, 0), drag(b, 3, 2)],
      ['Plan!', '', 'Dates', 'Budget'],
      ['Plan!', 'Dates', 'Budget'],
    ],
    [
      'the collaborator adds a line in one that goes away again',
      bullets(['One'], ['Item'], ['End']),
      (a, b) => [
        run(a, () => CustomEditor.addBelowBlock(a.editor, blockAt(a, 0), BlockType.BulletedListBlock, {})),
        tab(a, 2, false, true),
        addBehind(b, 2, 'new'),
      ],
      ['One', '', '- Item', '- new', 'End'],
      ['One', 'Item', 'new', 'End'],
    ],
    [
      'the collaborator adds a line in a toggle, behind the second half of its text',
      [toggle('North South'), ...bullets(['One', 'toggle'], ['End'])],
      (a, b) => [enter(a, 0, 5), addBehind(b, 1, 'new')],
      ['North', '-  South', '- new', '- One', 'End'],
      ['North South', '- new', '- One', 'End'],
    ],
    [
      'the collaborator splits the second half of the text of a toggle',
      [toggle('North South'), ...bullets(['One', 'toggle'], ['End'])],
      (a, b) => [enter(a, 0, 5), enter(b, 1, 3)],
      ['North', '-  So', '- uth', '- One', 'End'],
      ['North So', '- uth', '- One', 'End'],
    ],
    [
      'the collaborator splits a moved line in front of what this user has typed in it',
      bullets(['Parent'], ['Buy milk today'], ['End']),
      (a, b) => [tab(a, 1), type(a, 1, ' and eggs', 8), enter(b, 1, 3)],
      ['Parent', '- Buy', '-  milk and eggs today', 'End'],
      ['Parent', 'Buy', ' milk and eggs today', 'End'],
    ],
    [
      'the collaborator splits the last letter off a moved line and types',
      bullets(['Parent'], ['Items'], ['End']),
      (a, b) => [tab(a, 1), enter(b, 1, 4), type(b, 2, 'new', 0)],
      ['Parent', '- Item', '- news', 'End'],
      ['Parent', 'Item', 'news', 'End'],
    ],
    [
      'the collaborator presses Enter over a selection in a moved line',
      bullets(['Parent'], ['North big South'], ['End']),
      (a, b) => {
        tab(a, 1);
        const path = [...rows(b.editor)[1][1], 0];

        Transforms.select(b.editor, { anchor: { path, offset: 5 }, focus: { path, offset: 9 } });
        run(b, () => CustomEditor.insertBreak(b.editor));
      },
      ['Parent', '- North', '-  South', 'End'],
      ['Parent', 'North', ' South', 'End'],
    ],
    [
      'the collaborator splits a moved line and moves the second half back and forth',
      bullets(['Parent'], ['North South'], ['End']),
      (a, b) => [tab(a, 1), enter(b, 1, 5), tab(b, 2), tab(b, 2, true)],
      ['Parent', '- North', '-  South', 'End'],
      ['Parent', 'North', ' South', 'End'],
    ],
    [
      'the collaborator splits a moved line and types while offline',
      bullets(['Parent'], ['North South'], ['End']),
      (a, b) => [
        tab(a, 1),
        offline(
          b,
          a,
          () => enter(b, 1, 5),
          () => type(b, 2, 'East', 0)
        ),
      ],
      ['Parent', '- North', '- East South', 'End'],
      ['Parent', 'North', 'East South', 'End'],
    ],
    [
      'the collaborator splits a moved line and drags the second half away and back',
      bullets(['Parent'], ['North South'], ['End']),
      (a, b) => [tab(a, 1), enter(b, 1, 5), drag(b, 2, 0), b.editor.undo()],
      ['Parent', '- North', '-  South', 'End'],
      ['Parent', 'North', ' South', 'End'],
    ],
    [
      'the collaborator erases a word in a moved line and splits it while offline',
      bullets(['Parent'], ['North big South'], ['End']),
      (a, b) => [
        tab(a, 1),
        offline(
          b,
          a,
          () => erase(b, 1, 5, 9),
          () => enter(b, 1, 5)
        ),
      ],
      ['Parent', '- North', '-  South', 'End'],
      ['Parent', 'North', ' South', 'End'],
    ],
    [
      'the collaborator takes a nested line out of a moved one',
      bullets(['Parent'], ['Item'], ['Child', 'Item'], ['End']),
      (a, b) => [tab(a, 1), tab(b, 2, true)],
      ['Parent', '- Item', '- Child', 'End'],
      ['Parent', 'Item', 'Child', 'End'],
    ],
    [
      'the collaborator erases text in a dragged line and splits it',
      lines('North South East', 'One', 'Two'),
      (a, b) => [drag(a, 0, 3), erase(b, 2, 1, 3), enter(b, 2, 9)],
      ['One', 'Two', 'Nth South', ' East'],
      ['Nth South', ' East', 'One', 'Two'],
    ],
    [
      'the collaborator splits a dragged line and adds one behind it',
      lines('North South', 'One', 'Two'),
      (a, b) => [drag(a, 0, 3), enter(b, 2, 5), addBehind(b, 3, 'new')],
      ['One', 'Two', 'North', ' South', 'new'],
      ['North', ' South', 'new', 'One', 'Two'],
    ],
    [
      'the collaborator types in a line whose drag has dissolved the columns',
      columns,
      (a, b) => [drag(a, 3, 1, 'left'), type(b, 2, ' and', 5)],
      ['Top', 'One', 'North and South', 'Two', 'End'],
      ['Top', '-- One', '-- Two', '-- North and South', 'End'],
    ],
    [
      'the collaborator erases text in a line whose drag has dissolved the columns',
      columns,
      (a, b) => [drag(a, 3, 1, 'left'), erase(b, 2, 5, 11)],
      ['Top', 'One', 'North', 'Two', 'End'],
      ['Top', '-- One', '-- Two', '-- North', 'End'],
    ],
    [
      'the collaborator splits a line whose drag has dissolved the columns',
      columns,
      (a, b) => [drag(a, 3, 1, 'left'), enter(b, 2, 5)],
      ['Top', 'One', 'North', ' South', 'Two', 'End'],
      ['Top', '-- One', '-- Two', '-- North', '--  South', 'End'],
    ],
    [
      'the collaborator joins a line whose drag has dissolved the columns to the one above',
      columns,
      (a, b) => [drag(a, 3, 1, 'left'), backspace(b, 2)],
      ['Top', 'OneNorth South', 'Two', 'End'],
      ['Top', 'OneNorth South', 'Two', 'End'],
    ],
    [
      'the collaborator indents a line whose drag has dissolved the columns',
      columns,
      (a, b) => [drag(a, 3, 1, 'left'), tab(b, 2)],
      ['Top', 'One', '- North South', 'Two', 'End'],
      ['Top', 'One', '- North South', 'Two', 'End'],
    ],
    [
      'the collaborator removes every line that was in columns',
      columns,
      (a, b) => [drag(a, 3, 1, 'left'), remove(b, 1), remove(b, 1), remove(b, 1)],
      ['Top', 'End'],
      ['Top', 'End'],
    ],
    [
      'the collaborator replaces a line that was joined and nests one in it',
      lines('Red', 'Blue', 'End'),
      (a, b) => [joinNext(a, 0), erase(b, 0, 0, 7), type(b, 0, 'New'), nest(b, 0, 'child')],
      ['New', '- child', 'End'],
      ['New', '- child', '', 'End'],
    ],
    [
      'one step splits a line in columns and deletes the first half with them',
      columns,
      (a, b) => [enter(a, 3, 5), eraseAcross(a, [2, 3], [4, 0], true), type(b, 2, ' East')],
      ['Top', 'One', 'Two South East', 'End'],
      ['Top', '-- One', '-- Two', '-- North South East', 'End'],
    ],
    [
      'the collaborator types in a line that was joined to the other column',
      columns,
      (a, b) => [backspace(a, 3), type(b, 2, ' and', 8)],
      ['Top', 'One', 'TwoNorth and South', 'End'],
      ['Top', '-- One', '-- Two', '-- North and South', 'End'],
    ],
    [
      'the collaborator indents a line that got the one from the other column',
      columns,
      (a, b) => [joinNext(a, 2), tab(b, 2)],
      ['Top', 'One', '- TwoNorth South', 'End'],
      ['Top', 'One', '- TwoNorth South', 'End'],
    ],
  ])('when %s', (_name, seeds, change, before, after) => {
    const [a, b] = open(seeds);

    change(a, b);
    expectOutline([a, b], before);
    a.editor.undo();
    expectOutline([a, b], after);
    a.editor.redo();
    expectOutline([a, b], before);
  });

  it.each<[string, Seed[], (a: Client, b: Client) => void, (b: Client) => unknown, string[], string[]]>([
    [
      'types in the line',
      bullets(['Parent'], ['Item']),
      (a) => tab(a, 1),
      (b) => type(b, 1, '!'),
      ['Parent', '- Item!'],
      ['Parent', 'Item!'],
    ],
    [
      'types in the first of the lines it joins and indents',
      bullets(['Parent'], ['Red'], ['Blue']),
      (a) => [joinNext(a, 1), tab(a, 1, false, true)],
      (b) => type(b, 1, '!'),
      ['Parent', '- Red!Blue'],
      ['Parent', 'Red!', 'Blue'],
    ],
    [
      'types in the second of three lines it joins and indents',
      bullets(['Parent'], ['Red'], ['White'], ['Blue']),
      (a) => [joinNext(a, 1), joinNext(a, 1, true), tab(a, 1, false, true)],
      (b) => type(b, 2, '!'),
      ['Parent', '- RedWhite!Blue'],
      ['Parent', 'Red', 'White!', 'Blue'],
    ],
    [
      'replaces a line it splits and indents',
      bullets(['Parent'], ['Item']),
      (a) => [enter(a, 1, 4), tab(a, 1, false, true)],
      (b) => [erase(b, 1, 0, 4), type(b, 1, 'new')],
      ['Parent', '- new', ''],
      ['Parent', 'new'],
    ],
    [
      'types in the first half after removing the second',
      bullets(['North South'], ['One'], ['Two']),
      (a, b) => [enter(a, 0, 5), tab(a, 3, false, true), remove(b, 1)],
      (b) => type(b, 0, '!'),
      ['North!', 'One', '- Two'],
      ['North!', 'One', 'Two'],
    ],
    [
      'adds a line behind one it splits, which they have emptied',
      lines('Item', 'End'),
      (a) => enter(a, 0, 4),
      (b) => [addBehind(b, 0, 'new'), erase(b, 0, 0, 4)],
      ['', '', 'new', 'End'],
      ['', 'new', 'End'],
    ],
    [
      'adds a line behind one it splits twice',
      lines('North South East', 'End'),
      (a) => [enter(a, 0, 11), enter(a, 0, 5, true)],
      (b) => addBehind(b, 0, 'new'),
      ['North', ' South', ' East', 'new', 'End'],
      ['North South East', 'new', 'End'],
    ],
    [
      'adds a line behind the content of a toggle it splits',
      [
        { id: 'toggle', type: BlockType.ToggleListBlock, text: 'North South', data: { collapsed: false } },
        ...bullets(['One', 'toggle'], ['Two', 'toggle'], ['End']),
      ],
      (a) => enter(a, 0, 5),
      (b) => [enter(b, 3, 0), type(b, 3, 'new')],
      ['North', '-  South', '- One', '- Two', 'new', 'End'],
      ['North South', '- One', '- Two', 'new', 'End'],
    ],
    [
      'types in a line they had added before',
      bullets(['Parent'], ['Item']),
      (a, b) => [tab(a, 1), addBehind(b, 1, 'new')],
      (b) => type(b, 1, '!'),
      ['Parent', '- Item', '- new!'],
      ['Parent', '- new!', 'Item'],
    ],
    [
      'types in a line they had nested before',
      bullets(['Parent'], ['Item']),
      (a, b) => [tab(a, 1), nest(b, 1, 'new')],
      (b) => type(b, 2, '!'),
      ['Parent', '- Item', '-- new!'],
      ['Parent', 'Item', '- new!'],
    ],
    [
      'removes a line they had nested before',
      bullets(['Parent'], ['Item']),
      (a, b) => [tab(a, 1), nest(b, 1, 'new')],
      (b) => remove(b, 2),
      ['Parent', '- Item'],
      ['Parent', 'Item'],
    ],
    [
      'splits the line',
      lines('North South', 'One', 'Two'),
      (a) => drag(a, 0, 3),
      (b) => enter(b, 0, 5),
      ['One', 'Two', 'North', ' South'],
      ['North', ' South', 'One', 'Two'],
    ],
    [
      'types in a line that gets a blank one above it, and adds one behind it',
      lines('Item'),
      (a) => enter(a, 0, 0),
      (b) => [type(b, 0, '!'), addBehind(b, 0, 'new')],
      ['', 'Item!', 'new'],
      ['Item!', 'new'],
    ],
    [
      'types in the middle one of three lines it deletes across',
      lines('North', 'East', 'South'),
      (a) => eraseAcross(a, [0, 3], [2, 2]),
      (b) => type(b, 1, '!'),
      ['Nor!uth'],
      ['North', 'East!', 'South'],
    ],
    [
      'indents the last one of three lines it deletes across',
      lines('North', 'East', 'South'),
      (a) => eraseAcross(a, [0, 3], [2, 2]),
      (b) => tab(b, 2),
      ['Nor', '- South'],
      ['North', 'East', '- South'],
    ],
    [
      'fills and splits a blank line that gets another one above it',
      lines('Top', '', 'End'),
      (a) => enter(a, 1, 0),
      (b) => [type(b, 1, 'First Second'), enter(b, 1, 5)],
      ['Top', '', 'First', ' Second', 'End'],
      ['Top', 'First', ' Second', 'End'],
    ],
    [
      'drags a line to the top of a column that is dissolved again',
      columns,
      (a) => drag(a, 3, 0),
      (b) => drag(b, 2, 0, 'left'),
      ['North South', 'Top', 'Two', 'One', 'End'],
      ['Top', '-- Two', '-- One', '-- North South', 'End'],
    ],
    [
      'adds a line at the top of a column that is dissolved again',
      columns,
      (a) => backspace(a, 3),
      (b) => [enter(b, 1, 0), type(b, 1, 'new')],
      ['Top', 'new', 'One', 'TwoNorth South', 'End'],
      ['Top', '-- new', '-- One', '-- Two', '-- North South', 'End'],
    ],
    [
      'splits a line whose drag dissolves the columns',
      columns,
      (a) => drag(a, 3, 1, 'left'),
      (b) => enter(b, 3, 5),
      ['Top', 'One', 'North', ' South', 'Two', 'End'],
      ['Top', '-- One', '-- Two', '-- North', '--  South', 'End'],
    ],
  ])('when they come between undo and redo: a collaborator who %s', (_name, seeds, press, change, redone, undone) => {
    const [a, b] = open(seeds);

    press(a, b);
    a.editor.undo();
    change(b);
    expectOutline([a, b], undone);
    a.editor.redo();
    expectOutline([a, b], redone);
    a.editor.undo();
    expectOutline([a, b], undone);
  });

  it('through several steps back and forth', () => {
    const [a, b] = open(bullets(['One'], ['Two'], ['Item']));

    tab(a, 1);
    tab(a, 2);
    tab(a, 2);
    addBehind(b, 2, 'new');

    for (let round = 0; round < 2; round++) {
      expectOutline([a, b], ['One', '- Two', '-- Item', '-- new']);
      a.editor.undo();
      expectOutline([a, b], ['One', '- Two', '-- new', '- Item']);
      a.editor.undo();
      expectOutline([a, b], ['One', '- Two', '-- new', 'Item']);
      a.editor.redo();
      a.editor.redo();
    }
  });

  it('when they type between two undos that bring back text next to each other', () => {
    const [a, b] = open(lines('North South East'));

    enter(a, 0, 11);
    enter(a, 0, 5);
    a.editor.undo();
    type(b, 0, ' and');
    a.editor.undo();
    expectBoth([a, b], ['North South East and']);
    a.editor.redo();
    a.editor.redo();
    expectBoth([a, b], ['North', ' South and', ' East']);
  });

  it('when they type at both ends of a join and a later one is undone', () => {
    const [a, b] = open(lines('Red', 'White', 'Blue'));

    joinNext(a, 1);
    a.editor.undo();
    type(b, 1, ' and');
    type(b, 2, ' ', 0);
    a.editor.redo();
    joinNext(a, 0);

    for (let round = 0; round < 2; round++) {
      expectBoth([a, b], ['RedWhite Blue and']);
      a.editor.undo();
      expectBoth([a, b], ['Red', 'White Blue and']);
      a.editor.redo();
    }

    a.editor.undo();
    a.editor.undo();
    expectBoth([a, b], ['Red', 'White and', ' Blue']);
  });

  it('when their own undo takes a nested line back from the half that is undone next', () => {
    const [a, b] = open(bullets(['One two'], ['Item']));

    enter(a, 0, 3);
    tab(a, 2);
    enter(b, 1, 2);
    a.editor.undo();
    b.editor.undo();
    expectOutline([a, b], ['One', ' two', '- Item']);
    a.editor.undo();
    expectOutline([a, b], ['One two', '- Item']);
  });

  it.each([
    ['the second half', 2],
    ['a new line in the second half', 3],
  ])('when another client changes the parent of the first half in place, to %s', (_name, row) => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['Nested', 'Item'], ['Last']));

    enter(a, 1, 2);
    nest(b, 2, 'new');
    expectOutline([a, b], ['Parent', 'It', 'em', '- new', '-- Nested', 'Last']);
    const { sharedRoot } = b.editor;
    const [page, first, target] = ['page', blockAt(b, 1), blockAt(b, row)].map((id) => getBlock(id, sharedRoot));
    const move = [
      () => getChildrenArray(page.get(YjsEditorKey.block_children), sharedRoot).delete(1),
      () => updateBlockParent(sharedRoot, first, target, 0),
    ];

    run(b, () => executeOperations(sharedRoot, move, 'move'));
    // The first half would now have to go into itself.
    expect(() => a.editor.undo()).not.toThrow();
    expect(a.editor.undoManager.redoStack).toHaveLength(1);
    expect(() => [a.editor.redo(), a.editor.undo()]).not.toThrow();
  });

  it.each<[string, Seed[], (a: Client, b: Client) => void, number, string[]]>([
    [
      'behind the second half',
      lines('North South'),
      (a, b) => [enter(a, 0, 5), addBehind(b, 1, 'new')],
      1,
      ['North South', 'new'],
    ],
    [
      'behind an indented line',
      bullets(['Parent'], ['Item'], ['Last']),
      (a, b) => [tab(a, 1), addBehind(b, 1, 'new')],
      1,
      ['Parent', '- new', 'Item', 'Last'],
    ],
    [
      'behind a dragged line',
      lines('Item', 'One', 'Two'),
      (a, b) => [drag(a, 0, 3), addBehind(b, 2, 'new')],
      3,
      ['Item', 'One', 'Two', 'new'],
    ],
    [
      'behind a dragged line that they have shortened',
      lines('Items', 'One', 'Two'),
      (a, b) => [drag(a, 0, 3), erase(b, 2, 4, 5), addBehind(b, 2, 'news')],
      3,
      ['Item', 'One', 'Two', 'news'],
    ],
    [
      'that they have dragged behind a dragged line',
      lines('One', 'new', 'Two', 'Three'),
      (a, b) => [drag(a, 0, 4), drag(b, 0, 4)],
      3,
      ['One', 'Two', 'Three', 'new'],
    ],
    [
      'that they have dragged there once more after taking it back',
      lines('One', 'new', 'Two', 'Three'),
      (a, b) => [drag(a, 0, 4), drag(b, 0, 4), b.editor.undo(), b.editor.redo()],
      3,
      ['One', 'Two', 'Three', 'new'],
    ],
    [
      'behind a moved one from which they have removed a blank one, all while offline',
      bullets(['Parent'], ['Item'], ['', 'Item'], ['Last']),
      (a, b) => [
        tab(a, 1),
        offline(
          b,
          a,
          () => remove(b, 2),
          () => addBehind(b, 1, 'new')
        ),
      ],
      1,
      ['Parent', '- new', 'Item', 'Last'],
    ],
    [
      'that was the end of another one and that they have dragged behind a dragged line',
      lines('One', 'Two news', 'Three'),
      (a, b) => [drag(a, 0, 3), enter(b, 0, 4), drag(b, 1, 4)],
      3,
      ['One', 'Two ', 'Three', 'news'],
    ],
    [
      'that they have split off the second half',
      lines('North South news', 'Last'),
      (a, b) => [enter(a, 0, 5), enter(b, 1, 7)],
      1,
      ['North South ', 'news', 'Last'],
    ],
    [
      'behind joined lines',
      lines('Red', 'Blue', 'Last'),
      (a, b) => [backspace(a, 1), addBehind(b, 0, 'new')],
      2,
      ['Red', 'Blue', 'new', 'Last'],
    ],
    [
      'above an indented line',
      bullets(['Parent'], ['Item'], ['Last']),
      (a, b) => [tab(a, 1), enter(b, 1, 0), type(b, 1, 'new')],
      1,
      ['Parent', '- new', 'Item', 'Last'],
    ],
    [
      'in the first half',
      bullets(['North South'], ['Last']),
      (a, b) => [enter(a, 0, 5), nest(b, 0, 'new')],
      1,
      ['North South', '- new', 'Last'],
    ],
    [
      'behind an outdented line',
      bullets(['Parent'], ['Item', 'Parent']),
      (a, b) => [tab(a, 1, true), addBehind(b, 1, 'new')],
      2,
      ['Parent', '- Item', 'new'],
    ],
  ])('without replacing a line %s that can stay', (_name, seeds, change, row, after) => {
    const [a, b] = open(seeds);

    change(a, b);
    const now = texts(b).findIndex((text) => text.startsWith('new'));
    const id = blockAt(b, now);

    // They go on typing there before the undo has arrived.
    atOnce(
      () => a.editor.undo(),
      () => type(b, now, '!')
    );
    expectOutline(
      [a, b],
      after.map((line) => line.replace(/news?/, '$&!'))
    );
    expect(blockAt(b, row)).toBe(id);
    b.editor.undo();
    expectOutline([a, b], after);
  });

  it.each<[string, string[], (a: Client) => void, (b: Client) => void, string[]]>([
    [
      'removed, when the collaborator removes the line above it',
      ['Top', 'Red', '', 'Last'],
      (a) => backspace(a, 2),
      (b) => remove(b, 1),
      ['Top', '', 'Last'],
    ],
    [
      'removed, when the collaborator drags the line above it away',
      ['Top', 'Red', '', 'Last'],
      (a) => joinNext(a, 1),
      (b) => drag(b, 1, 0),
      ['Red', 'Top', '', 'Last'],
    ],
    [
      'removed, when the collaborator nests a line in the one above it',
      ['Top', '', '', 'Last'],
      (a) => backspace(a, 2),
      (b) => nest(b, 1, 'new'),
      ['Top', '', '- new', '', 'Last'],
    ],
    [
      'added and taken back, when the collaborator drags the line below it away',
      ['Top', 'Red', 'Last'],
      (a) => [enter(a, 1, 0), a.editor.undo()],
      (b) => drag(b, 1, 0),
      ['Red', 'Top', '', 'Last'],
    ],
    [
      'added and taken back, when the collaborator removes the line above it',
      ['Top', 'Red', 'Last'],
      (a) => [enter(a, 1, 3), a.editor.undo()],
      (b) => remove(b, 1),
      ['Top', '', 'Last'],
    ],
  ])('without forgetting a blank line that the user has %s', (_name, seeds, change, edits, expected) => {
    const [a, b] = open(lines(...seeds));

    change(a);
    edits(b);
    const now = texts(a);
    const isUndone = a.editor.undoManager.redoStack.length > 0;

    for (let i = 0; i < 2; i++) {
      isUndone ? a.editor.redo() : a.editor.undo();
      expectOutline([a, b], expected);
      isUndone ? a.editor.undo() : a.editor.redo();
      expectBoth([a, b], now);
    }
  });

  it.each<[string, (a: Client) => void, (b: Client) => void, string[], string[]]>([
    [
      'nests a line in the second half',
      (a) => enter(a, 0, 3),
      (b) => nest(b, 1, 'new'),
      ['Red', ' one', '- new', 'Two'],
      ['Red one', '- new', 'Two'],
    ],
    [
      'nests a line in joined ones',
      (a) => joinNext(a, 0),
      (b) => nest(b, 0, 'new'),
      ['Red oneTwo', '- new'],
      ['Red one', 'Two', '- new'],
    ],
  ])('when one from an old document has no list for nested ones and they %s', (_name, press, change, before, after) => {
    const [a, b] = open(lines('Red one', 'Two'));

    for (const { doc } of [a, b]) {
      doc.transact(() => getTestingDocData(doc).childrenMap.delete('line-0-children'), CollabOrigin.Remote);
    }

    press(a);
    change(b);
    expectOutline([a, b], before);
    a.editor.undo();
    expectOutline([a, b], after);
    a.editor.redo();
    expectOutline([a, b], before);
  });
});

describe('history after both have changed the same lines at once', () => {
  // The line that is joined goes away with the other one, although nobody wanted that.
  it.each<[string, Seed[], (a: Client) => void, (b: Client) => void, string[], string[]]>([
    [
      'drags the line',
      bullets(['Parent'], ['Item'], ['Next'], ['End']),
      (a) => joinNext(a, 1),
      (b) => drag(b, 1, 0),
      ['Item', 'Parent', 'End'],
      ['Item', 'Parent', 'Next', 'End'],
    ],
    [
      'indents the line',
      bullets(['Parent'], ['Item'], ['Next'], ['End']),
      (a) => joinNext(a, 1),
      (b) => tab(b, 1),
      ['Parent', '- Item', 'End'],
      ['Parent', '- Item', 'Next', 'End'],
    ],
    [
      'joins the line to the one above',
      lines('Parent', 'Item', 'Next', 'End'),
      (a) => joinNext(a, 1),
      (b) => backspace(b, 1),
      ['ParentItem', 'End'],
      ['ParentItem', 'Next', 'End'],
    ],
    [
      'moves the line it is nested in',
      bullets(['Title'], ['Item', 'Title'], ['Next'], ['End']),
      (a) => joinNext(a, 1),
      (b) => drag(b, 0, 2),
      ['Title', '- Item', 'End'],
      ['Next', 'Title', '- Item', 'End'],
    ],
    [
      'indents the line, of which a part was deleted too',
      bullets(['Parent'], ['Item'], ['Next'], ['End']),
      (a) => eraseAcross(a, [1, 2], [2, 2]),
      (b) => tab(b, 1),
      ['Parent', '- Item', 'End'],
      ['Parent', '- Item', 'Next', 'End'],
    ],
  ])('brings the joined line back when the collaborator %s', (_name, seeds, join, change, both, undone) => {
    const [a, b] = open(seeds);

    atOnce(
      () => join(a),
      () => change(b)
    );
    expectOutline([a, b], both);
    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectOutline([a, b], undone);
      a.editor.redo();
      expectOutline([a, b], both);
    }
  });

  it('undoes each step when the collaborator has removed the quote that a heading was dragged into and split in', () => {
    const [a, b] = open([
      { id: 'title', type: BlockType.HeadingBlock, text: 'North South', data: { level: 1 } },
      { id: 'quote', type: BlockType.QuoteBlock, text: 'Quote' },
      { id: 'inside', type: BlockType.Paragraph, text: 'Inside', parent: 'quote' },
      { id: 'end', type: BlockType.Paragraph, text: 'End' },
    ]);

    atOnce(
      () => [drag(a, 0, 1, 'quote'), enter(a, 2, 5)],
      () => remove(b, 1)
    );
    expectOutline([a, b], ['End']);
    a.editor.undo();
    expectOutline([a, b], ['End']);
    a.editor.undo();
    expectOutline([a, b], ['North South', 'End']);
  });

  it.each<[string, Seed[], (b: Client) => void, string[], string[]]>([
    [
      'the same word',
      bullets(['Parent'], ['Item'], ['Next'], ['End']),
      (b) => [drag(b, 1, 0), type(b, 3, ' Next')],
      ['Item', 'Parent', 'End Next'],
      ['Item', 'Parent', 'Next', 'End Next'],
    ],
    [
      'the same letters',
      bullets(['Parent'], ['A'], ['B'], ['End']),
      (b) => [drag(b, 1, 0), type(b, 3, ' CABLE')],
      ['A', 'Parent', 'End CABLE'],
      ['A', 'Parent', 'B', 'End CABLE'],
    ],
  ])('brings the joined line back when the collaborator writes %s elsewhere', (_name, seeds, change, both, undone) => {
    const [a, b] = open(seeds);

    atOnce(
      () => joinNext(a, 1),
      () => change(b)
    );
    expectOutline([a, b], both);
    a.editor.undo();
    expectOutline([a, b], undone);
  });

  it('brings the joined line back when the collaborator had written the same before', () => {
    const [a, b] = open(lines('Item', 'Next', 'End'));

    type(a, 2, '!');
    addBehind(b, 2, 'ItemNext');
    atOnce(
      () => joinNext(a, 0),
      () => drag(b, 0, 2)
    );
    expectBoth([a, b], ['Item', 'End!', 'ItemNext']);
    a.editor.undo();
    expectBoth([a, b], ['Next', 'Item', 'End!', 'ItemNext']);
  });

  it('takes the second half away when the collaborator has moved the whole line', () => {
    const [a, b] = open(bullets(['Parent'], ['North South'], ['End']));

    atOnce(
      () => enter(a, 1, 5),
      () => tab(b, 1)
    );
    expectOutline([a, b], ['Parent', '- North South', ' South', 'End']);
    // The whole line stays theirs when this user moves it and takes that back.
    tab(a, 1, true);
    a.editor.undo();
    expectOutline([a, b], ['Parent', '- North South', ' South', 'End']);
    a.editor.undo();
    expectOutline([a, b], ['Parent', '- North South', 'End']);
  });

  it('brings the joined line back when the collaborator takes the drag of the other one back', () => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['Next'], ['End']));

    atOnce(
      () => joinNext(a, 1),
      () => drag(b, 1, 0)
    );
    b.editor.undo();
    expectOutline([a, b], ['Parent', 'Item', 'End']);
    a.editor.undo();
    expectOutline([a, b], ['Parent', 'Item', 'Next', 'End']);
  });

  it('brings the second half back when the collaborator moves the first during an undo', () => {
    const [a, b] = open(bullets(['Parent'], ['North South'], ['End']));

    enter(a, 1, 5);
    atOnce(
      () => a.editor.undo(),
      () => tab(b, 1)
    );
    expectOutline([a, b], ['Parent', '- North', 'End']);
    a.editor.redo();
    expectOutline([a, b], ['Parent', '- North', ' South', 'End']);
  });

  it.each<[string, (a: Client, b: Client) => void, string]>([
    ['nothing else changes', () => undefined, 'ItemNext time'],
    ['they erase a part of the text', (_a, b) => erase(b, 1, 8, 13), 'ItemNext'],
    ['this user moves it back and forth', (a) => [tab(a, 1), a.editor.undo()], 'ItemNext time'],
  ])('leaves the text in one place when the collaborator’s undo has moved it and %s', (_name, change, line) => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['Next time'], ['End']));

    tab(b, 1);
    joinNext(a, 1);
    // This arrives in two parts, and the first one is without what this user has joined.
    b.editor.undo();
    change(a, b);
    expectOutline([a, b], ['Parent', line, 'End']);
    a.editor.undo();
    expectOutline([a, b], ['Parent', line, 'End']);
  });

  it.each<[string, (b: Client) => void, string[]]>([
    [
      'drags the joined lines and types in them',
      (b) => [drag(b, 1, 0), type(b, 0, '!', 6)],
      ['ItemNe!xt', 'Parent', 'End'],
    ],
    [
      'types in the joined lines and drags them',
      (b) => [type(b, 1, '!', 6), drag(b, 1, 0)],
      ['ItemNe!xt', 'Parent', 'End'],
    ],
    [
      'drags the joined lines and splits them',
      (b) => [drag(b, 1, 0), enter(b, 0, 6)],
      ['ItemNe', 'xt', 'Parent', 'End'],
    ],
    ['joins them to the line above', (b) => backspace(b, 1), ['ParentItemNext', 'End']],
  ])('leaves the text in one place when the collaborator %s', (_name, change, expected) => {
    const [a, b] = open(lines('Parent', 'Item', 'Next', 'End'));

    joinNext(a, 1);
    change(b);
    expectBoth([a, b], expected);
    a.editor.undo();
    expectBoth([a, b], expected);
  });

  it.each<[string, Seed[], (a: Client, b: Client) => void, string[]]>([
    [
      'joins it to another line and types there while offline',
      lines('Parent', 'A', 'B', 'End'),
      (a, b) => [
        joinNext(a, 1),
        offline(
          b,
          a,
          () => backspace(b, 1),
          () => type(b, 0, '!')
        ),
      ],
      ['ParentAB!', 'End'],
    ],
    [
      'drags it with its formatting',
      lines('Parent', 'A', 'B', 'End'),
      (a, b) => [bold(a, 2, 0, 1), joinNext(a, 1), drag(b, 1, 0)],
      ['AB', 'Parent', 'End'],
    ],
    [
      'shortens it and has it somewhere else before removing the line',
      lines('Item', 'Next time', 'End'),
      (a, b) => [joinNext(a, 0), erase(b, 0, 8, 13), type(b, 1, ' ItemNext'), remove(b, 0)],
      ['End ItemNext'],
    ],
  ])('leaves the joined text in one place when the collaborator %s', (_name, seeds, change, expected) => {
    const [a, b] = open(seeds);

    change(a, b);
    expectBoth([a, b], expected);
    a.editor.undo();
    expectBoth([a, b], expected);
  });
});

describe('history leaves lines alone that the collaborator’s undo has restored', () => {
  it('when they joined the first half to another line', () => {
    const [a, b] = open(lines('Intro', 'North South'));

    enter(a, 1, 5);
    joinNext(b, 0);
    b.editor.undo();
    expectBoth([a, b], ['Intro', 'North', ' South']);
    a.editor.undo();
    expectBoth([a, b], ['Intro', 'North', ' South']);
  });

  it('when that replaced a line this user had joined another to', () => {
    const [a, b] = open(bullets(['Item'], ['One', 'Item'], ['Two', 'Item']));

    joinNext(a, 1);
    enter(b, 0, 2);
    b.editor.undo();
    expectOutline([a, b], ['Item', '- OneTwo']);
    a.editor.undo();
    expectOutline([a, b], ['Item', '- OneTwo']);
  });

  it('when that replaced the line that redo would join another to', () => {
    const [a, b] = open(bullets(['Item'], ['One', 'Item'], ['Two', 'Item']));

    joinNext(a, 1);
    a.editor.undo();
    enter(b, 0, 2);
    b.editor.undo();
    a.editor.redo();
    expectOutline([a, b], ['Item', '- One', '- Two']);
  });

  it('when they did it twice and this user split the line in between', () => {
    const [a, b] = open(lines('Intro', 'North'));

    joinNext(b, 0);
    b.editor.undo();
    enter(a, 1, 2);
    joinNext(b, 0);
    b.editor.undo();
    expectBoth([a, b], ['Intro', 'No', 'rth']);
    a.editor.undo();
    expectBoth([a, b], ['Intro', 'No', 'rth']);
  });

  it('when the line had been indented before', () => {
    const [a, b] = open(bullets(['Parent'], ['North South']));

    tab(a, 1);
    enter(a, 1, 5);
    joinNext(b, 1);
    b.editor.undo();
    expectOutline([a, b], ['Parent', '- North', '-  South']);
    a.editor.undo();
    a.editor.undo();
    expectOutline([a, b], ['Parent', 'North', ' South']);
  });

  it('when an undo and a redo had moved the second half of it back and forth', () => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['North South'], ['End']));

    tab(a, 1);
    tab(a, 2);
    enter(b, 2, 5);
    a.editor.undo();
    expectOutline([a, b], ['Parent', '- Item', 'North', ' South', 'End']);
    a.editor.redo();
    remove(b, 2);
    b.editor.undo();
    expectOutline([a, b], ['Parent', '- Item', '- North', '-  South', 'End']);
    // The step for the second line is skipped, and the one before it is taken back.
    a.editor.undo();
    expectOutline([a, b], ['Parent', '- North', '-  South', 'Item', 'End']);
  });

  it('when they had dragged it', () => {
    const [a, b] = open(lines('One', 'Two', 'Three', 'Four'));

    drag(a, 0, 3);
    drag(b, 3, 0);
    b.editor.undo();
    expectBoth([a, b], ['Two', 'Three', 'One', 'Four']);
    a.editor.undo();
    expectBoth([a, b], ['One', 'Two', 'Three', 'Four']);
  });

  it('and undoes the drag of the line in front', () => {
    const [a, b] = open(lines('One', 'Two', 'Three', 'Four'));

    drag(a, 0, 2);
    joinNext(a, 2);
    expectBoth([a, b], ['Two', 'One', 'ThreeFour']);
    remove(b, 2);
    b.editor.undo();
    a.editor.undo();
    expectBoth([a, b], ['One', 'Two', 'ThreeFour']);
  });

  it.each<[string, string[], (a: Client) => void, string[]]>([
    ['a second half', ['North South'], (a) => enter(a, 0, 5), ['North', ' South']],
    ['a dragged line', ['One', 'Two'], (a) => drag(a, 0, 2), ['Two', 'One']],
  ])('when %s is without what this user had typed in it', (_name, before, change, after) => {
    const [a, b] = open(lines(...before));

    change(a);
    atOnce(
      () => type(a, 1, '!'),
      () => remove(b, 1)
    );
    b.editor.undo();
    expectBoth([a, b], after);
    a.editor.undo();
    a.editor.undo();
    expectBoth([a, b], after);
  });

  it('when they have typed in the second half since', () => {
    const [a, b] = open(lines('North South'));

    enter(a, 0, 5);
    remove(b, 0);
    b.editor.undo();
    type(b, 1, ' East');
    a.editor.undo();
    expectBoth([a, b], ['North', ' South East']);
  });

  it.each<[string, string[], (a: Client, b: Client) => void, string]>([
    ['of two letters', ['A', 'B'], (a, b) => [joinNext(a, 0), remove(b, 0), b.editor.undo()], 'AB'],
    [
      'of two letters and they had typed elsewhere in between',
      ['A', 'B'],
      (a, b) => [joinNext(a, 0), remove(b, 0), type(b, 0, '!'), b.editor.undo(), b.editor.undo()],
      'AB',
    ],
    [
      'that this user had shortened',
      ['Items', 'Next'],
      (a, b) => [erase(a, 0, 4, 5), joinNext(a, 0), remove(b, 0), b.editor.undo()],
      'ItemNext',
    ],
    [
      'that was longer while they were offline',
      ['Item', 'Next'],
      (a, b) => {
        joinNext(a, 0);
        offline(
          b,
          a,
          () => type(b, 0, '!'),
          () => remove(b, 0)
        );
        offline(
          b,
          a,
          () => b.editor.undo(),
          () => b.editor.undo()
        );
      },
      'ItemNext',
    ],
  ])('when it is a joined one %s', (_name, before, change, joined) => {
    const [a, b] = open(lines(...before, 'End'));

    change(a, b);
    expectBoth([a, b], [joined, 'End']);
    a.editor.undo();
    expectBoth([a, b], [joined, 'End']);
  });

  it('and adds a blank one above it again', () => {
    const [a, b] = open(lines('Intro', 'Item'));

    enter(a, 1, 0);
    a.editor.undo();
    remove(b, 1);
    b.editor.undo();
    a.editor.redo();
    expectBoth([a, b], ['Intro', '', 'Item']);
  });

  it('and puts what they typed in the blank one above it there', () => {
    const [a, b] = open(lines('Intro', 'Item'));

    enter(a, 1, 0);
    remove(b, 2);
    b.editor.undo();
    type(b, 1, 'new ');
    expectBoth([a, b], ['Intro', 'new ', 'Item']);
    a.editor.undo();
    expectBoth([a, b], ['Intro', 'new Item']);
  });

  it('when they have typed in the one that redo would join to it', () => {
    const [a, b] = open(bullets(['Item'], ['One', 'Item'], ['Two', 'Item']));

    joinNext(a, 1);
    a.editor.undo();
    enter(b, 0, 2);
    b.editor.undo();
    type(b, 2, '!');
    a.editor.redo();
    expectOutline([a, b], ['Item', '- One', '- Two!']);
  });

  it('and goes on to the step before', () => {
    const [a, b] = open(lines('Intro', 'North South'));

    type(a, 0, '!');
    enter(a, 1, 5);
    joinNext(b, 0);
    b.editor.undo();
    a.editor.undo();
    expectBoth([a, b], ['Intro', 'North', ' South']);
    expect(a.editor.undoManager.undoStack).toHaveLength(0);
  });

  it('in the column that a line was dragged out of', () => {
    const [a, b] = open(columns);

    drag(a, 1, 1, 'right');
    backspace(a, 3);
    remove(b, 2);
    b.editor.undo();
    for (const step of ['undo', 'redo'] as const) {
      a.editor[step]();
      expectOutline([a, b], ['Top', '-- Two', '-- North SouthOne', 'End']);
    }
  });
});

describe('history leaves a collaborator’s line alone', () => {
  const nested = bullets(['Top'], ['Item'], ['Child', 'Item']);

  it.each<[string, (client: Client) => void, string[]]>([
    ['typed in', (b) => type(b, 1, 'East'), ['TopItem', 'East', '- Child']],
    ['nested a line in', (b) => [enter(b, 2, 0), type(b, 2, 'East')], ['TopItem', '', '- East', '- Child']],
  ])('when redo would remove one that undo has brought back and they have %s', (_name, change, expected) => {
    const [a, b] = open(nested);

    caret(a, 1, 0);
    run(a, () => CustomEditor.turnToBlock(a.editor, blockAt(a, 1), BlockType.HeadingBlock, { level: 1 }));
    joinNext(b, 0);
    expectOutline([a, b], ['TopItem', 'Child']);
    a.editor.undo();
    expectOutline([a, b], ['TopItem', '', '- Child']);
    change(b);
    a.editor.redo();
    expectOutline([a, b], expected);
    a.editor.undo();
    expectOutline([a, b], expected);
  });

  it('when an earlier step was undone and redone before they typed in a line that undo has brought back', () => {
    const [a, b] = open(nested);

    tab(a, 1);
    run(a, () => CustomEditor.turnToBlock(a.editor, blockAt(a, 1), BlockType.HeadingBlock, { level: 1 }));
    joinNext(b, 0);
    a.editor.undo();
    a.editor.undo();
    a.editor.redo();
    expectOutline([a, b], ['TopItem', '- ', '-- Child']);
    type(b, 1, 'East');
    a.editor.redo();
    expectOutline([a, b], ['TopItem', '- East', '-- Child']);
  });

  it('but takes an undo back that brought a line back', () => {
    const [a, b] = open(nested);

    caret(a, 1, 0);
    run(a, () => CustomEditor.turnToBlock(a.editor, blockAt(a, 1), BlockType.HeadingBlock, { level: 1 }));
    joinNext(b, 0);

    for (const text of ['TopItem', 'TopItem!', 'TopItem!!']) {
      expectOutline([a, b], [text, 'Child']);
      a.editor.undo();
      expectOutline([a, b], [text, '', '- Child']);
      type(b, 0, '!');
      a.editor.redo();
    }
  });

  it.each<[string, (client: Client) => void, string[]]>([
    [
      'moved',
      (b) => [drag(b, 2, 0, 'left'), drag(b, 2, 0, 'left')],
      ['Top', '-- One', '-- Two', '-- North South', 'End'],
    ],
    [
      'replaced',
      (b) => [enter(b, 1, 0), type(b, 1, 'new'), remove(b, 2), remove(b, 2)],
      ['Top', '-- new', '-- North South', 'End'],
    ],
  ])('when redo would remove a column in which they have %s every line', (_name, change, expected) => {
    const [a, b] = open(columns);

    drag(a, 3, 0);
    a.editor.undo();
    change(b);
    a.editor.redo();
    expectOutline([a, b], expected);
    a.editor.undo();
    expectOutline([a, b], expected);
  });

  it('when redo would join two that they have moved, and then split the one these are nested in', () => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['North', 'Group'], ['South', 'North'], ['End']));

    joinNext(a, 2);
    enter(a, 1, 2);
    a.editor.undo();
    type(b, 2, 'x', 2);
    a.editor.undo();
    tab(b, 1);
    for (const step of ['redo', 'redo', 'undo', 'undo'] as const) {
      a.editor[step]();
      expectOutline([a, b], ['Top', '- Group', '-- Noxrth', '--- South', 'End']);
    }
  });

  it.each<[string, (client: Client) => void]>([
    ['an indent', (a) => tab(a, 3)],
    ['a join', (a) => joinNext(a, 2)],
  ])('when redo has skipped %s of it and would then delete the line it is nested in', (_name, move) => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['One', 'Group'], ['Two', 'Group'], ['End']));

    move(a);
    remove(a, 1);
    a.editor.undo();
    a.editor.undo();
    type(b, 3, ' eggs');
    remove(b, 2);
    for (const step of ['redo', 'redo', 'undo', 'undo'] as const) {
      a.editor[step]();
      expectOutline([a, b], ['Top', 'Group', '- Two eggs', 'End']);
    }
  });

  it('when redo has skipped a split of it and would then delete the line it is nested in', () => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['North South', 'Group'], ['End']));

    enter(a, 2, 5);
    remove(a, 1);
    a.editor.undo();
    a.editor.undo();
    remove(b, 2);
    b.editor.undo();
    for (const step of ['redo', 'redo', 'undo', 'undo'] as const) {
      a.editor[step]();
      expectOutline([a, b], ['Top', 'Group', '- North South', 'End']);
    }
  });

  it('when redo has skipped one step and then drags the line above it away', () => {
    const [a, b] = open(lines('Top', 'Milk and butter', 'Eggs', 'Bread', 'End'));

    enterAcross(a, [1, 4], [3, 2]);
    drag(a, 1, 0);
    a.editor.undo();
    a.editor.undo();
    remove(b, 3);
    b.editor.undo();
    enter(b, 1, 8);
    a.editor.redo();
    expectOutline([a, b], ['Milk and', ' butter', 'Top', 'Eggs', 'Bread', 'End']);
    a.editor.undo();
    expectOutline([a, b], ['Top', 'Milk and', ' butter', 'Eggs', 'Bread', 'End']);
  });

  it('when redo has skipped an indent of a line that they have split off, and undo then drags both back', () => {
    const [a, b] = open(bullets(['Top'], ['North South'], ['End']));

    drag(a, 1, 0);
    enter(b, 0, 5);
    tab(a, 1);
    a.editor.undo();
    remove(b, 1);
    b.editor.undo();
    a.editor.redo();
    expectOutline([a, b], ['North', ' South', 'Top', 'End']);
    a.editor.undo();
    expectOutline([a, b], ['Top', 'North', ' South', 'End']);
    a.editor.redo();
    expectOutline([a, b], ['North', ' South', 'Top', 'End']);
  });

  it('after an undo of something they had removed', () => {
    const [a, b] = open(bullets(['Parent'], ['Item one'], ['Last']));

    enter(a, 1, 4);
    tab(a, 1);
    a.editor.undo();
    remove(b, 2);
    remove(b, 1);
    a.editor.undo();
    a.editor.redo();
    expectOutline([a, b], ['Parent', 'Last']);
  });

  it('after an undo that had nothing left to change', () => {
    const [a, b] = open(nested);

    enter(a, 2, 1);
    joinNext(a, 0);
    enter(b, 0, 2);
    a.editor.undo();
    a.editor.undo();
    a.editor.redo();
    const row = texts(a).indexOf('hild');

    type(b, row, 'East ', 0);
    a.editor.undo();
    expect(texts(a).join('|')).toContain('East hild');
    expectBoth([a, b], texts(a));
  });
});

describe('history leaves the collaborator’s own characters in place', () => {
  const split = (text = ' one') => {
    const clients = open(lines('North South'));

    enter(clients[0], 0, 5);
    type(clients[1], 0, text);
    expectBoth(clients, [`North${text}`, ' South']);
    return clients;
  };

  it('so they can type on, erase and undo them', () => {
    const [a, b] = split();

    a.editor.undo();
    expectBoth([a, b], ['North South one']);
    type(b, 0, ' two');
    a.editor.redo();
    expectBoth([a, b], ['North one two', ' South']);
    a.editor.undo();
    expectBoth([a, b], ['North South one two']);
    b.editor.undo();
    expectBoth([a, b], ['North South one']);
    b.editor.undo();
    expectBoth([a, b], ['North South']);
    a.editor.redo();
    expectBoth([a, b], ['North', ' South']);
  });

  it('at the start of a line as well', () => {
    const [a, b] = open(lines('North South'));

    enter(a, 0, 5);
    type(b, 0, 'one ', 0);
    a.editor.undo();
    expectBoth([a, b], ['one North South']);
    b.editor.undo();
    expectBoth([a, b], ['North South']);
  });

  it.each<[string, (client: Client) => void, (client: Client) => void, string[], string[]]>([
    [
      'joined the halves again',
      (a) => enter(a, 1, 4),
      (b) => joinNext(b, 1),
      ['Top', 'Item', '- Child', 'End'],
      ['Top', 'Item', '', '- Child', 'End'],
    ],
    [
      'indented the second half',
      (a) => enter(a, 1, 2),
      (b) => tab(b, 2),
      ['Top', 'It', '- em', '-- Child', 'End'],
      ['Top', 'It', 'em', '- Child', 'End'],
    ],
  ])('in the same lines, which their undo knows, when they have %s', (_name, splitLine, move, moved, before) => {
    const [a, b] = open(bullets(['Top'], ['Item'], ['Child', 'Item'], ['End']));
    const ids = () => moved.map((_, row) => blockAt(b, row));

    splitLine(a);
    move(b);
    const own = ids();

    a.editor.undo();
    expectOutline([a, b], moved);
    expect(ids()).toEqual(own);
    b.editor.undo();
    expectOutline([a, b], before);
  });

  it('and still undoes the typing that a moved text came from', () => {
    const [a, b] = open(lines('North'));

    type(a, 0, ' South');
    enter(a, 0, 5);
    type(b, 0, ' one');
    a.editor.undo();
    expectBoth([a, b], ['North South one']);
    a.editor.undo();
    expectBoth([a, b], ['North one']);
    a.editor.redo();
    a.editor.redo();
    expectBoth([a, b], ['North one', ' South']);
  });

  it('and still undoes earlier edits in the second half', () => {
    const [a, b] = open(lines('North South East'));
    const delta = () => (getTestingDocData(a.doc).textMap.get('line-0-text') as Y.Text).toDelta();

    erase(a, 0, 11, 16);
    bold(a, 0, 5, 11);
    enter(a, 0, 5);
    type(b, 0, ' one');
    a.editor.undo();
    expect(delta()).toEqual([{ insert: 'North' }, { insert: ' South', attributes: { bold: true } }, { insert: ' one' }]);
    a.editor.undo();
    expect(delta()).toEqual([{ insert: 'North South one' }]);
    a.editor.undo();
    expectBoth([a, b], ['North South East one']);
    a.editor.redo();
    a.editor.redo();
    a.editor.redo();
    expectBoth([a, b], ['North one', ' South']);
  });

  it('when a character at the seam was erased and the line has moved since', () => {
    const [a, b] = open(bullets(['Groceries'], ['Buy milk'], [' and bread']));

    joinNext(a, 1);
    erase(b, 1, 8, 9);
    tab(a, 1);
    expectOutline([a, b], ['Groceries', '- Buy milkand bread']);
    a.editor.undo();
    a.editor.undo();
    expectOutline([a, b], ['Groceries', 'Buy milk', 'and bread']);
    a.editor.redo();
    a.editor.redo();
    expectOutline([a, b], ['Groceries', '- Buy milkand bread']);
  });

  it('in the line they typed them in when redo adds a blank line above', () => {
    const [a, b] = open(lines('Top', 'North'));

    enter(a, 1, 0);
    a.editor.undo();
    type(b, 1, 'East ', 0);
    a.editor.redo();
    expectBoth([a, b], ['Top', '', 'East North']);
  });

  it('on the right side of words that did not change', () => {
    const [a, b] = open(lines('Meet Ann', ' at noon'));

    backspace(a, 1);
    enter(a, 0, 4);
    type(b, 1, ', Bob', 4);
    type(b, 1, ' 12 sharp,', 12);
    expectBoth([a, b], ['Meet', ' Ann, Bob at 12 sharp, noon']);
    a.editor.undo();
    expectBoth([a, b], ['Meet Ann, Bob at 12 sharp, noon']);
    a.editor.undo();
    expectBoth([a, b], ['Meet Ann, Bob', ' at 12 sharp, noon']);
  });

  const indent = (a: Client) => tab(a, 1);

  it.each<[string, (a: Client) => void, (a: Client) => void, (b: Client) => void, string]>([
    ['typed in after a split and an indent', (a) => enter(a, 1, 2), indent, (b) => type(b, 1, '1', 1), 'W1ords'],
    ['typed in after a deletion and an indent', (a) => erase(a, 1, 2, 5), indent, (b) => type(b, 1, '1', 1), 'W1ords'],
    ['formatted after a split and an indent', (a) => enter(a, 1, 2), indent, (b) => bold(b, 1, 0, 1), 'Words'],
    [
      'typed in after a split and a drag',
      (a) => enter(a, 1, 2),
      (a) => drag(a, 2, 1),
      (b) => type(b, 2, '1', 1),
      'W1ords',
    ],
  ])('in a word that they have %s', (_name, shorten, move, edit, expected) => {
    const [a, b] = open(bullets(['Top'], ['Words']));

    shorten(a);
    move(a);
    edit(b);

    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      a.editor.undo();
      expectBoth([a, b], ['Top', expected]);
      a.editor.redo();
      a.editor.redo();
      expect(texts(a)).toContain(expected.replace('rds', ''));
      expectBoth([a, b], texts(a));
    }
  });

  it('in a word that they have typed in between undo and redo of an indent and more typing', () => {
    const [a, b] = open(bullets(['Top'], ['Word']));

    tab(a, 1);
    type(a, 1, 's');
    a.editor.undo();
    a.editor.undo();
    type(b, 1, '1', 1);

    for (let round = 0; round < 2; round++) {
      a.editor.redo();
      a.editor.redo();
      expectOutline([a, b], ['Top', '- W1ords']);
      a.editor.undo();
      a.editor.undo();
      expectOutline([a, b], ['Top', 'W1ord']);
    }
  });

  it('without keeping this user’s formatting from the same step', () => {
    const [a, b] = open(bullets(['Top'], ['Words']));
    const delta = () =>
      yDocToSlateContent(a.doc)?.children.map((node) => Array.from(Node.texts(node), ([leaf]) => leaf));

    bold(a, 1, 0, 2);
    tab(a, 1, false, true);
    type(b, 1, ' here');
    bold(b, 1, 4, 8, 1);
    a.editor.undo();
    expectOutline([a, b], ['Top', 'Words here']);
    expect(delta()?.[1]).toEqual([{ text: 'Words ' }, { text: 'here', bold: true }]);
    a.editor.redo();
    expectOutline([a, b], ['Top', '- Words here']);
    expect(delta()?.[0].slice(1)).toEqual([{ text: 'Wo', bold: true }, { text: 'rds ' }, { text: 'here', bold: true }]);
  });

  it('without bringing back formatting that was removed before', () => {
    const [a, b] = open(lines('North South'));

    bold(a, 0, 5, 11);
    run(a, () => CustomEditor.removeMark(a.editor, EditorMarkFormat.Bold));
    enter(a, 0, 5);
    type(b, 1, ' East');
    a.editor.undo();
    expectBoth([a, b], ['North South East']);
    expect((getTestingDocData(a.doc).textMap.get('line-0-text') as Y.Text).toDelta()).toEqual([
      { insert: 'North South East' },
    ]);
  });

  it('without keeping what this user typed in the same step', () => {
    const [a, b] = open(lines('North South'));

    enter(a, 0, 11);
    type(a, 1, 'ok', 0, true);
    type(b, 1, 'looks ', 0);
    type(b, 1, ' to me');
    a.editor.undo();
    expectBoth([a, b], ['North Southlooks  to me']);
    a.editor.redo();
    expectBoth([a, b], ['North South', 'looks ok to me']);
  });

  it('through one step that split and joined lines', () => {
    const [a, b] = open(lines('', 'cd'));

    enter(a, 1, 2);
    backspace(a, 1, true);
    expectBoth([a, b], ['cd', '']);
    a.editor.undo();
    type(b, 1, '1', 1);
    type(b, 1, '2');
    expectBoth([a, b], ['', 'c1d2']);
    a.editor.redo();
    expectBoth([a, b], ['c1d2', '']);
  });

  it('and keeps formatting where it was applied', () => {
    const [a, b] = open(lines('Title and body'));
    const delta = () => (getTestingDocData(a.doc).textMap.get('line-0-text') as Y.Text).toDelta();

    enter(a, 0, 5);
    bold(b, 0, 0, 5);
    a.editor.undo();
    expectBoth([a, b], ['Title and body']);
    expect(delta()).toEqual([{ insert: 'Title', attributes: { bold: true } }, { insert: ' and body' }]);
    a.editor.redo();
    bold(b, 1, 5, 9);
    a.editor.undo();
    expectBoth([a, b], ['Title and body']);
    expect(delta()).toEqual([
      { insert: 'Title', attributes: { bold: true } },
      { insert: ' and ' },
      { insert: 'body', attributes: { bold: true } },
    ]);
  });
});

describe('history keeps a collaborator’s text when Yjs tidies up formatting', () => {
  const format = (client: Client, row: number) => {
    const path = rows(client.editor)[row][1];

    Transforms.select(client.editor, Editor.range(client.editor, path));
    run(client, () => CustomEditor.addMark(client.editor, { key: EditorMarkFormat.Italic, value: true }));
  };

  it('while a split is made again', () => {
    const [a, b] = open(lines('Alpha Omega'));

    enter(a, 0, 5);
    format(b, 0);
    a.editor.undo();
    format(b, 0);
    a.editor.redo();
    expectBoth([a, b], ['Alpha', ' Omega']);
    type(b, 1, ' East');
    a.editor.undo();
    expectBoth([a, b], ['Alpha Omega East']);
    a.editor.undo();
    expectBoth([a, b], ['Alpha Omega East']);
  });

  it('while a split of a formatted line is taken back', () => {
    const [a, b] = open(lines('North South'));

    bold(a, 0, 5, 11);
    enter(a, 0, 5);
    bold(b, 0, 0, 5);
    a.editor.undo();
    a.editor.redo();
    type(b, 1, ' East');
    a.editor.undo();
    expectBoth([a, b], ['North South East']);
  });
});

describe('history shows restored text as it is in the document', () => {
  it('with formatting in the middle', () => {
    const [a, b] = open(lines('North South East'));

    bold(a, 0, 6, 11);
    enter(a, 0, 5);
    a.editor.undo();
    expectBoth([a, b], ['North South East']);
    type(a, 0, '!', 11);
    expectBoth([a, b], ['North South! East']);
  });

  it('with formatting in the middle of what the collaborator typed', () => {
    const [a, b] = open(lines('North South'));

    enter(a, 0, 5);
    type(b, 1, ' one two three');
    bold(b, 1, 11, 14);
    a.editor.undo();
    expectBoth([a, b], ['North South one two three']);
    a.editor.redo();
    expectBoth([a, b], ['North', ' South one two three']);
  });
});

describe('history keeps the order of a restored line that is moved and restored again', () => {
  it('when the line was restored in the same place before', () => {
    const [a, b] = open(lines('Alpha', '', 'End'));

    type(a, 1, 'North South East');
    enter(a, 1, 5);
    a.editor.undo();
    enter(a, 1, 11);
    type(b, 1, ' and');
    a.editor.undo();
    tab(a, 1);
    a.editor.undo();
    expectBoth([a, b], ['Alpha', 'North South East and', 'End']);
  });

  it('when the collaborator has moved it since', () => {
    const [a, b] = open(bullets(['Top'], ['Item'], ['End']));

    enter(a, 1, 1);
    tab(a, 2);
    enter(a, 2, 1);
    a.editor.undo();
    a.editor.undo();
    a.editor.redo();
    tab(b, 1);
    for (const step of ['undo', 'undo', 'redo', 'redo'] as const) {
      a.editor[step]();
      expectOutline([a, b], ['Top', '- I', '-- tem', 'End']);
    }
  });

  it('and a letter that was typed again in the meantime', () => {
    const [a, b] = open(lines('Red', 'Blue'));

    type(a, 1, 'q', 2);
    backspace(a, 1);
    type(b, 0, 'QQ', 5);
    expectBoth([a, b], ['RedBlQQque']);
    a.editor.undo();
    a.editor.undo();
    expectBoth([a, b], ['Red', 'BlQQue']);
    a.editor.redo();
    a.editor.redo();
    a.editor.undo();
    expectBoth([a, b], ['Red', 'BlQQque']);
  });

  // Written in two goes, so that its second half has two parts.
  const openLine = () => {
    const clients = open(lines('Alpha', 'North South', 'End'));

    type(clients[0], 1, '! and more');
    erase(clients[0], 1, 11, 12);
    enter(clients[0], 1, 5);
    return clients;
  };

  it('with a comment of the same user', () => {
    const [a, b] = openLine();
    const path = [...rows(a.editor)[2][1], 0];

    // As `addInlineCommentAnchor` does it, which is not a step of the history.
    Transforms.setNodes(
      a.editor,
      { [INLINE_COMMENT_IDS_KEY]: ['comment'] },
      { at: { anchor: { path, offset: 1 }, focus: { path, offset: 3 } }, match: Text.isText, split: true }
    );
    a.editor.flushLocalChanges(CollabOrigin.InlineComment);
    a.editor.undo();
    tab(a, 1);
    a.editor.undo();
    expectBoth([a, b], ['Alpha', 'North South and more', 'End']);
  });

  it('with formatting of the collaborator', () => {
    const [a, b] = openLine();

    bold(b, 2, 1, 3);
    a.editor.undo();
    remove(a, 1);
    a.editor.undo();
    expectBoth([a, b], ['Alpha', 'North South and more', 'End']);
  });

  it('with text of the collaborator', () => {
    const [a, b] = openLine();

    type(b, 2, 'XX', 3);
    a.editor.undo();
    drag(a, 1, 3);
    a.editor.undo();
    expectBoth([a, b], ['Alpha', 'North SoXXuth and more', 'End']);
  });
});

describe('history puts the caret back', () => {
  it('to the step when a collaborator’s text was kept', async () => {
    const [a, b] = open(lines('North South', 'Last'));
    // The editor notices a new selection a moment later.
    const click = async (row: number, offset: number) => {
      caret(a, row, offset);
      await Promise.resolve();
    };

    const row = () => a.editor.selection?.anchor.path[0];

    await click(0, 5);
    enter(a, 0, 5);
    await click(2, 2);
    type(b, 1, ' East');
    a.editor.undo();
    expectBoth([a, b], ['North South East', 'Last']);
    expect(row()).toBe(0);
    await click(1, 2);
    a.editor.redo();
    expectBoth([a, b], ['North', ' South East', 'Last']);
    expect(row()).toBe(0);
  });
});

describe('history keeps what a collaborator has put in something this user added', () => {
  const { Paragraph, BulletedListBlock, ToggleListBlock, ImageBlock } = BlockType;

  it.each<[string, Seed[], (a: Client, b: Client) => void, number, string[], string[]]>([
    [
      'a line',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, ToggleListBlock, 'Box');
        drag(b, 2, 0, blockAt(b, 1));
      },
      1,
      ['Alpha', 'Box', '- Omega'],
      ['Alpha', 'Box', '- Omega'],
    ],
    [
      'a line, when this user had nested the new one',
      bullets(['Alpha'], ['Omega']),
      (a, b) => {
        addBlock(a, 0, BulletedListBlock, 'New');
        tab(a, 1);
        drag(b, 2, 0, blockAt(b, 1));
      },
      2,
      ['Alpha', 'New', '- Omega'],
      ['Alpha', '- New', '-- Omega'],
    ],
    [
      'text in a line that has been joined to it and parted again',
      lines('Alpha', 'Old', 'Omega'),
      (a, b) => {
        addBlock(a, 0, Paragraph, 'New');
        joinNext(a, 1);
        a.editor.undo();
        type(b, 2, ' mine');
        a.editor.redo();
      },
      2,
      ['Alpha', 'Old mine', 'Omega'],
      ['Alpha', 'NewOld mine', 'Omega'],
    ],
    [
      'the second half of a line',
      lines('Alpha', 'North South'),
      (a, b) => {
        addBlock(a, 0, ToggleListBlock, 'Box');
        enter(b, 2, 5);
        drag(b, 3, 0, blockAt(b, 1));
      },
      1,
      ['Alpha', 'Box', '-  South', 'North'],
      ['Alpha', 'Box', '-  South', 'North'],
    ],
    [
      'a line that this user had nested there and they have put in another place',
      bullets(['Alpha'], ['Beta'], ['Gamma']),
      (a, b) => {
        addBlock(a, 0, BulletedListBlock, 'New');
        tab(a, 2);
        tab(a, 3);
        drag(b, 3, 0, blockAt(b, 1));
      },
      3,
      ['Alpha', 'New', '- Gamma', 'Beta'],
      ['Alpha', 'New', '- Gamma', '- Beta'],
    ],
    [
      'a line that they had removed there and have brought back',
      bullets(['Alpha'], ['Beta'], ['Gamma']),
      (a, b) => {
        addBlock(a, 0, BulletedListBlock, 'New');
        tab(a, 2);
        remove(b, 2);
        b.editor.undo();
      },
      2,
      ['Alpha', 'New', '- Beta', 'Gamma'],
      ['Alpha', 'New', '- Beta', 'Gamma'],
    ],
    [
      'the half that this user had split off',
      bullets(['Meeting notes'], ['End']),
      (a, b) => {
        enter(a, 0, 7);
        addBlock(a, 0, BulletedListBlock, 'New');
        tab(b, 2);
      },
      2,
      ['Meeting', 'New', '-  notes', 'End'],
      ['Meeting', 'New', '-  notes', 'End'],
    ],
    [
      'a line that this user had dragged into a table and they have dragged to the next cell',
      lines('Alpha', 'Beta', 'Gamma'),
      (a, b) => {
        addTable(a);
        drag(a, 3, 0, parentOf(a, blockAt(a, 1)));
        drag(b, 1, 0, parentOf(b, blockAt(b, 3)));
      },
      2,
      ['Alpha', '--- ', '--- Beta', '--- ', 'Gamma'],
      ['Alpha', '--- ', '--- Beta', '--- ', 'Gamma'],
    ],
    [
      'the text of a line',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, Paragraph, 'New ');
        joinNext(b, 1);
      },
      1,
      ['Alpha', 'New Omega'],
      ['Alpha', 'New Omega'],
    ],
    [
      'the text of a line that this user had nested there',
      bullets(['Alpha'], ['Beta'], ['Gamma']),
      (a, b) => {
        addBlock(a, 0, BulletedListBlock, 'New');
        tab(a, 2);
        joinNext(b, 1);
      },
      2,
      ['Alpha', 'NewBeta', 'Gamma'],
      ['Alpha', 'NewBeta', 'Gamma'],
    ],
    [
      'text that they have typed behind it when it was joined to another line',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, Paragraph, 'New');
        backspace(a, 1);
        type(b, 0, ' mine');
      },
      2,
      ['Alpha', 'New mine', 'Omega'],
      ['AlphaNew mine', 'Omega'],
    ],
    [
      'the text of a line that they have joined to it by then',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, Paragraph, 'New');
        backspace(a, 1);
        joinNext(b, 0);
      },
      2,
      ['Alpha', 'NewOmega'],
      ['AlphaNewOmega'],
    ],
    [
      'the text of a line that this user had joined to it, once they have removed that and brought it back',
      lines('Alpha', 'Old', 'Omega'),
      (a, b) => {
        addBlock(a, 0, ToggleListBlock, 'Box');
        nest(a, 1, 'New');
        drag(a, 3, 1, blockAt(a, 1));
        joinNext(a, 2);
        remove(b, 2);
        b.editor.undo();
      },
      4,
      ['Alpha', 'Box', '- NewOld', 'Omega'],
      ['Alpha', 'Box', '- NewOld', 'Omega'],
    ],
    [
      'a line that they have grouped with one of theirs when this user had nested it with a quick Enter and Tab',
      bullets(['Top'], ['Item'], ['End']),
      (a, b) => {
        enter(a, 1, 0);
        tab(a, 2, false, true);
        enter(b, 2, 0);
        type(b, 2, 'Group');
        tab(b, 3);
      },
      1,
      ['Top', '', '- Group', '-- Item', 'End'],
      ['Top', '', '- Group', '-- Item', 'End'],
    ],
    [
      'a line that they have grouped with one of theirs when this user had replaced several with it',
      bullets(['Top'], ['Milk and butter'], ['Eggs'], ['Bread'], ['End']),
      (a, b) => {
        enterAcross(a, [1, 4], [3, 2]);
        erase(b, 2, 0, 3);
        addBlock(b, 2, BulletedListBlock, 'mine');
        tab(b, 3);
      },
      1,
      ['Top', 'Milk and butter', 'Eggs', 'Br', '- mine', 'End'],
      ['Top', 'Milk', '', '- mine', 'End'],
    ],
    [
      'a line that they have grouped with one of theirs when this user had erased a letter elsewhere in that step',
      bullets(['Top'], ['Item'], ['End']),
      (a, b) => {
        erase(a, 0, 0, 1);
        enter(a, 1, 0, true);
        tab(a, 2, false, true);
        enter(b, 2, 0);
        type(b, 2, 'Group');
        tab(b, 3);
      },
      1,
      ['Top', '', '- Group', '-- Item', 'End'],
      ['op', '', '- Group', '-- Item', 'End'],
    ],
  ])('%s', (_name, seeds, play, count, undone, redone) => {
    const [a, b] = open(seeds);

    play(a, b);
    for (let i = 0; i < count; i++) a.editor.undo();
    expectOutline([a, b], undone);
    for (let i = 0; i < count; i++) a.editor.redo();
    expectOutline([a, b], redone);
  });

  it.each<[string, (a: Client, b: Client, box: string) => void, string]>([
    ['an image', (_a, b, box) => dragBlock(b, 'image', 0, box), 'Box'],
    [
      'an image that this user had dragged there',
      (a, b, box) => {
        dragBlock(a, 'image', 0, box);
        nest(b, 1, 'Group');
        dragBlock(b, images(b)[0].id, 0, blockAt(b, 2));
      },
      'Group',
    ],
  ])('%s', (_name, play, line) => {
    const [a, b] = open([...lines('Alpha'), { id: 'image', type: ImageBlock, data: { url: 'cat.png' } }]);

    addBlock(a, 0, ToggleListBlock, 'Box');
    play(a, b, blockAt(a, 1));
    for (const step of ['undo', 'undo', 'redo', 'redo'] as const) {
      a.editor[step]();
      for (const client of [a, b]) expect(images(client).map((image) => image.line)).toEqual([line]);
    }
  });

  // What they have only written there goes with it, as with Yjs alone, and so does what is this user’s own.
  it.each<[string, Seed[], (a: Client, b: Client) => void, number, string[], string[] | undefined]>([
    [
      'a new line',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, ToggleListBlock, 'Box');
        nest(b, 1, 'mine');
      },
      1,
      ['Alpha', 'Omega'],
      undefined,
    ],
    [
      'a new line, when this user had nested the one it is in',
      bullets(['Alpha'], ['Omega']),
      (a, b) => {
        addBlock(a, 0, ToggleListBlock, 'Box');
        tab(a, 1);
        addBehind(b, 1, 'mine');
      },
      2,
      ['Alpha', 'Omega'],
      ['Alpha', '- Box', '-- mine', 'Omega'],
    ],
    [
      'text in a line that has been split',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, Paragraph, 'North South');
        enter(a, 1, 5);
        type(b, 2, ' East');
      },
      2,
      ['Alpha', 'Omega'],
      ['Alpha', 'North', ' South East', 'Omega'],
    ],
    [
      'a blank line',
      lines('Alpha', '', 'Omega'),
      (a, b) => {
        addBlock(a, 0, ToggleListBlock, 'Box');
        drag(b, 2, 0, blockAt(b, 1));
      },
      1,
      ['Alpha', 'Omega'],
      undefined,
    ],
  ])('but not %s', (_name, seeds, play, count, undone, redone) => {
    const [a, b] = open(seeds);

    play(a, b);
    for (let i = 0; i < count; i++) a.editor.undo();
    expectOutline([a, b], undone);
    if (!redone) return;
    for (let i = 0; i < count; i++) a.editor.redo();
    expectOutline([a, b], redone);
  });

  it.each<[string, Seed[], (a: Client, b: Client) => void, string[], string[] | undefined]>([
    [
      'they have changed the order of the lines that this user added',
      bullets(['Alpha'], ['Omega']),
      (a, b) => {
        addBlock(a, 0, BulletedListBlock, 'Box');
        enter(a, 1, 3, true);
        tab(a, 2, false, true);
        type(a, 2, 'One', 0, true);
        enter(a, 2, 3, true);
        type(a, 3, 'Two', 0, true);
        drag(b, 3, 0, blockAt(b, 1));
      },
      ['Alpha', 'Omega'],
      undefined,
    ],
    [
      'they have joined two lines that this user added',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, Paragraph, 'One');
        enter(a, 1, 3, true);
        type(a, 2, 'Two', 0, true);
        joinNext(b, 1);
      },
      ['Alpha', 'Omega'],
      ['Alpha', 'OneTwo', 'Omega'],
    ],
    [
      'they have undone the join of a line to it',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, Paragraph, 'New');
        joinNext(b, 1);
        b.editor.undo();
      },
      ['Alpha', 'Omega'],
      ['Alpha', 'New', 'Omega'],
    ],
    [
      'they have erased the line they had joined to it',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, Paragraph, 'New');
        joinNext(b, 1);
        erase(b, 1, 3, 8);
      },
      ['Alpha'],
      ['Alpha', 'New'],
    ],
    [
      'they have dragged a line in and out again',
      lines('Alpha', 'Omega'),
      (a, b) => {
        addBlock(a, 0, ToggleListBlock, 'Box');
        drag(b, 2, 0, blockAt(b, 1));
        drag(b, 2, 2);
      },
      ['Alpha', 'Omega'],
      ['Alpha', 'Box', 'Omega'],
    ],
  ])('and still takes it back when %s', (_name, seeds, play, undone, redone) => {
    const [a, b] = open(seeds);

    play(a, b);
    a.editor.undo();
    expectOutline([a, b], undone);
    if (!redone) return;
    a.editor.redo();
    expectOutline([a, b], redone);
  });

  it('but not a new line in a table that is removed again', () => {
    const [a, b] = open(lines('Alpha', 'Omega'));

    addTable(a);
    const [cell, table] = [1, 3].map((levels) =>
      Array.from({ length: levels }).reduce<string>((id) => parentOf(a, id), blockAt(a, 1))
    );

    expect(getBlock(cell, a.editor.sharedRoot).get(YjsEditorKey.block_type)).toBe(BlockType.SimpleTableCellBlock);
    removeBlock(a, table);
    a.editor.undo();
    addBehind(b, 1, 'new');
    a.editor.redo();
    expectOutline([a, b], ['Alpha', 'Omega']);
  });
});

describe('history brings back what this user has deleted', () => {
  it('keeps the last table edit when undoing a rapid whole-document deletion', () => {
    const [a, b] = open(lines('Before', 'After'));

    addTable(a);
    type(a, 1, 'Item');
    const edited = texts(a);

    expect(edited).toContain('Item');
    Transforms.select(a.editor, Editor.range(a.editor, []));
    run(a, () => CustomEditor.deleteEntireDocument(a.editor), true);
    expectBoth([a, b], ['']);
    type(a, 0, 'New', 0, true);
    a.editor.undo();
    expectBoth([a, b], ['']);
    a.editor.undo();
    expectBoth([a, b], edited);
  });

  it.each<[string, Seed[], (a: Client, b: Client) => void, string[], string[]]>([
    [
      'when the collaborator has removed the empty half since',
      lines('North South', 'End'),
      (a, b) => {
        enter(a, 0, 5);
        erase(a, 1, 0, 6);
        backspace(b, 1);
      },
      ['North South', 'End'],
      ['North', 'End'],
    ],
    [
      'when the collaborator has dragged the line it was joined to',
      lines('Top', 'Milk and eggs', 'End'),
      (a, b) => {
        backspace(a, 1);
        erase(a, 0, 3, 16);
        drag(b, 0, 2);
      },
      ['Milk and eggs', 'End', 'Top'],
      ['End', 'Top'],
    ],
    [
      'when the collaborator has removed the line it was dragged in',
      lines('Top', 'Milk and eggs', 'End'),
      (a, b) => {
        drag(a, 1, 0);
        erase(a, 0, 0, 13);
        remove(b, 0);
      },
      ['Top', 'Milk and eggs', 'End'],
      ['Top', 'End'],
    ],
    [
      'but not what the collaborator had typed next to it',
      lines('North South', 'End'),
      (a, b) => {
        enter(a, 0, 5);
        type(b, 1, ' East');
        erase(a, 1, 0, 11);
        remove(b, 1);
      },
      ['North South', 'End'],
      ['North', 'End'],
    ],
    [
      'but not what the collaborator had deleted next to it',
      lines('North South East', 'End'),
      (a, b) => {
        enter(a, 0, 5);
        erase(b, 1, 0, 6);
        erase(a, 1, 0, 5);
        remove(b, 1);
      },
      ['North East', 'End'],
      ['North', 'End'],
    ],
  ])('%s', (_name, seeds, play, undone, redone) => {
    const [a, b] = open(seeds);

    play(a, b);
    a.editor.undo();
    a.editor.undo();
    expectOutline([a, b], undone);
    a.editor.redo();
    a.editor.redo();
    expectOutline([a, b], redone);
  });
});

describe('history brings back the lines that this user has replaced with Enter', () => {
  const shopping = () => lines('Shopping', 'Milk and butter', 'Eggs', 'Bread', 'Apples and pears', 'End');
  const [milk, middle, end, start]: Place[] = [
    [1, 4],
    [4, 6],
    [4, 16],
    [4, 0],
  ];

  it.each<[string, (a: Client) => void, (b: Client) => void, string[], string[]]>([
    [
      'removed the blank one that was left',
      (a) => enterAcross(a, milk, end),
      (b) => remove(b, 2),
      ['Shopping', 'Milk and butter', 'Eggs', 'Bread', 'Apples and pears', 'End'],
      ['Shopping', 'Milk', 'End'],
    ],
    [
      'typed in the blank one that was left and moved it',
      (a) => enterAcross(a, milk, end),
      (b) => [type(b, 2, 'Cheese'), drag(b, 2, 0)],
      ['Cheese', 'Shopping', 'Milk and butter', 'Eggs', 'Bread', 'Apples and pears', 'End'],
      ['Cheese', 'Shopping', 'Milk', 'End'],
    ],
    [
      'moved the end of the last one',
      (a) => enterAcross(a, milk, middle),
      (b) => drag(b, 2, 0),
      [' and pears', 'Shopping', 'Milk and butter', 'Eggs', 'Bread', 'Apples', 'End'],
      [' and pears', 'Shopping', 'Milk', 'End'],
    ],
    [
      'moved the whole last one',
      (a) => enterAcross(a, milk, start),
      (b) => drag(b, 2, 0),
      ['Apples and pears', 'Shopping', 'Milk and butter', 'Eggs', 'Bread', 'End'],
      ['Apples and pears', 'Shopping', 'Milk', 'End'],
    ],
    [
      'removed the end of the last one, after Delete and a quick Enter',
      (a) => [eraseAcross(a, milk, middle), enter(a, 1, 4, true)],
      (b) => remove(b, 2),
      ['Shopping', 'Milk and butter', 'Eggs', 'Bread', 'Apples and pears', 'End'],
      ['Shopping', 'Milk', 'End'],
    ],
  ])('when the collaborator has %s', (_name, replace, change, undone, redone) => {
    const [a, b] = open(shopping());

    type(a, 0, '!');
    replace(a);
    change(b);
    const withMark = (list: string[]) => list.map((text) => (text === 'Shopping' ? 'Shopping!' : text));

    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectOutline([a, b], withMark(undone));
      a.editor.redo();
      expectOutline([a, b], withMark(redone));
    }
  });

  it.each<[string, (b: Client) => void, (b: Client) => void, string[], string[]]>([
    [
      'removed one of them, and types',
      (b) => remove(b, 2),
      (b) => type(b, 2, ' today'),
      ['Shopping', 'Milk and butter', 'Bread', 'Apples and pears today', 'End'],
      ['Shopping', 'Milk', ' and pears today', 'End'],
    ],
    [
      'removed the last of them, and types',
      (b) => remove(b, 4),
      (b) => type(b, 2, ' today'),
      ['Shopping', 'Milk and butter', 'Eggs', 'Bread today', 'End'],
      ['Shopping', 'Milk', ' and pears today', 'End'],
    ],
    [
      'joined two of them, and types',
      (b) => joinNext(b, 1),
      (b) => type(b, 2, ' today'),
      ['Shopping', 'Milk and butterEggs', 'Bread', 'Apples and pears today', 'End'],
      ['Shopping', 'MilkEggs', ' and pears today', 'End'],
    ],
    [
      'moved one of them away, and nests a line',
      (b) => drag(b, 2, 0),
      (b) => nest(b, 3, 'green'),
      ['Eggs', 'Shopping', 'Milk and butter', 'Bread', 'Apples and pears', '- green', 'End'],
      ['Eggs', 'Shopping', 'Milk', ' and pears', '- green', 'End'],
    ],
  ])('when the collaborator has %s in the new one after a redo', (_name, change, write, undone, redone) => {
    const [a, b] = open(shopping());

    enterAcross(a, milk, middle);
    a.editor.undo();
    change(b);
    a.editor.redo();
    write(b);

    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectOutline([a, b], undone);
      a.editor.redo();
      expectOutline([a, b], redone);
    }
  });
});

describe('history brings back a selection when the collaborator has changed what is left of its first line', () => {
  it.each<[string, (b: Client) => void, string[], string[]]>([
    [
      'removed it',
      (b) => remove(b, 1),
      ['Shopping', 'Eggs', 'Bread', 'Apples and pears', 'End'],
      ['Shopping', ' and pears', 'End'],
    ],
    [
      'removed it and typed in the next one',
      (b) => [remove(b, 1), type(b, 1, ' today')],
      ['Shopping', 'Eggs', 'Bread', 'Apples and pears today', 'End'],
      ['Shopping', ' and pears today', 'End'],
    ],
    [
      'removed it and nested a line in the next one',
      (b) => [remove(b, 1), nest(b, 1, 'green')],
      ['Shopping', 'Eggs', 'Bread', 'Apples and pears', '- green', 'End'],
      ['Shopping', ' and pears', '- green', 'End'],
    ],
    [
      'joined it to the line above',
      (b) => backspace(b, 1),
      ['ShoppingMilk', 'Eggs', 'Bread', 'Apples and pears', 'End'],
      ['ShoppingMilk', ' and pears', 'End'],
    ],
    [
      'moved it',
      (b) => drag(b, 1, 3),
      ['Shopping', 'Eggs', 'Bread', 'Apples and pears', 'Milk', 'End'],
      ['Shopping', ' and pears', 'Milk', 'End'],
    ],
  ])('and has %s', (_name, change, undone, redone) => {
    const [a, b] = open(lines('Shopping', 'Milk and butter', 'Eggs', 'Bread', 'Apples and pears', 'End'));

    enterAcross(a, [1, 4], [4, 6]);
    change(b);
    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectOutline([a, b], undone);
      a.editor.redo();
      expectOutline([a, b], redone);
    }
  });
});

/** What a step has moved has to stay where it is once the collaborator has removed and restored it. */
describe('history gives back what a step has deleted when it cannot take back the rest', () => {
  const shopping = () => lines('Shopping', 'Milk and butter', 'Eggs', 'Bread', 'Apples and pears', 'End');
  const replace = (a: Client) => enterAcross(a, [1, 4], [4, 6]);

  function removeAndRestore(b: Client, row: number) {
    remove(b, row);
    b.editor.undo();
  }

  /** The lines that are listed but not there or the other way round, and the texts and lists that no line has. */
  function leftovers({ editor }: Client) {
    const document = getDocument(editor.sharedRoot);
    const blocks = document.get(YjsEditorKey.blocks) as YBlocks;
    const meta = document.get(YjsEditorKey.meta) as YMeta;
    const [texts, lists] = [YjsEditorKey.text_map, YjsEditorKey.children_map].map(
      (key) => meta.get(key as YjsEditorKey.children_map) as YChildrenMap
    );
    const [ownTexts, ownLists] = [YjsEditorKey.block_external_id, YjsEditorKey.block_children].map((key) =>
      [...blocks.values()].map((block) => block.get(key as YjsEditorKey.block_children))
    );
    const listed = [document.get(YjsEditorKey.page_id), ...[...lists.values()].flatMap((list) => list.toArray())];

    return [
      ...listed.filter((id) => !blocks.has(id)),
      ...[...blocks.keys()].filter((id) => !listed.includes(id)),
      ...[...texts.keys()].filter((id) => !ownTexts.includes(id)),
      ...[...lists.keys()].filter((id) => !ownLists.includes(id)),
    ];
  }

  it.each<[string, (a: Client) => void, number, string[], string[]]>([
    [
      'the second line that Enter has left',
      replace,
      2,
      ['Shopping!', 'Milk and butter', 'Eggs', 'Bread', 'Apples', ' and pears', 'End'],
      ['Shopping!', 'Milk', ' and pears', 'End'],
    ],
    [
      'the first line that Enter has left, with a word typed at once',
      (a) => [replace(a), type(a, 2, 'x', 0, true)],
      1,
      ['Shopping!', 'Milk', 'Eggs', 'Bread', 'Apples', ' and pears', 'End'],
      ['Shopping!', 'Milk', 'x and pears', 'End'],
    ],
    [
      'the second line that Enter in some words has left',
      (a) => enterAcross(a, [1, 4], [1, 9]),
      2,
      ['Shopping!', 'Milk and ', 'butter', 'Eggs', 'Bread', 'Apples and pears', 'End'],
      ['Shopping!', 'Milk', 'butter', 'Eggs', 'Bread', 'Apples and pears', 'End'],
    ],
    [
      'the second line that Enter has left, which has the whole last one',
      (a) => enterAcross(a, [1, 4], [4, 0]),
      2,
      ['Shopping!', 'Milk and butter', 'Eggs', 'Bread', 'Apples and pears', 'End'],
      ['Shopping!', 'Milk', 'Apples and pears', 'End'],
    ],
    [
      'the line that Delete has left',
      (a) => eraseAcross(a, [1, 4], [4, 6]),
      1,
      ['Shopping!', 'Milk and pears', 'Eggs', 'Bread', 'Apples', 'End'],
      ['Shopping!', 'Milk and pears', 'End'],
    ],
    [
      'the line that Delete has left, after a quick Enter and Backspace',
      (a) => [eraseAcross(a, [1, 4], [4, 6]), enter(a, 1, 4, true), backspace(a, 2, true)],
      1,
      ['Shopping!', 'Milk and pears', 'Eggs', 'Bread', 'Apples', 'End'],
      ['Shopping!', 'Milk and pears', 'End'],
    ],
  ])('for %s', (_name, change, row, undone, redone) => {
    const [a, b] = open(shopping());

    type(a, 0, '!');
    change(a);
    expectOutline([a, b], redone);
    removeAndRestore(b, row);
    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectOutline([a, b], undone);
      a.editor.redo();
      expectOutline([a, b], redone);
    }

    // The steps before it are still there.
    a.editor.undo();
    a.editor.undo();
    expectOutline(
      [a, b],
      undone.map((text) => text.replace('!', ''))
    );
  });

  it('without the lines nested in the last one, which it has moved', () => {
    const [a, b] = open(
      bullets(
        ['Milk and butter'],
        ['Eggs'],
        ['Apples and pears'],
        ['green', 'Apples and pears'],
        ['', 'Apples and pears'],
        ['End']
      )
    );

    enterAcross(a, [0, 4], [2, 6]);
    removeAndRestore(b, 1);
    for (let round = 0; round < 2; round++) {
      expect(leftovers(a)).toEqual([]);
      a.editor.undo();
      expectOutline([a, b], ['Milk and butter', 'Eggs', 'Apples', ' and pears', '- green', '- ', 'End']);
      expect(leftovers(a)).toEqual([]);
      a.editor.redo();
      expectOutline([a, b], ['Milk', ' and pears', '- green', '- ', 'End']);
    }
  });

  it('with the line that it was nested in', () => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['One', 'Group'], ['End']));

    joinNext(a, 0);
    const path = [...rows(a.editor)[1][1], 0];

    run(a, () => Transforms.delete(a.editor, { at: { anchor: { path, offset: 0 }, focus: { path, offset: 3 } } }), true);
    expectOutline([a, b], ['TopGroup', '- ', 'End']);
    removeAndRestore(b, 0);
    a.editor.undo();
    expectOutline([a, b], ['TopGroup', '- ', '', '- One', 'End']);
  });

  it('with an image and a blank line', () => {
    const [milk, ...rest] = lines('Milk and butter', '', 'Bread', 'Apples and pears', 'End');
    const [a, b] = open([milk, { id: 'image', type: BlockType.ImageBlock, data: { url: 'cat.png' } }, ...rest]);

    enterAcross(a, [0, 4], [3, 6]);
    removeAndRestore(b, 1);
    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectOutline([a, b], ['Milk and butter', '', 'Bread', 'Apples', ' and pears', 'End']);
      for (const client of [a, b]) expect(images(client).map(({ id }) => id)).toEqual(['image']);
      a.editor.redo();
      expectOutline([a, b], ['Milk', ' and pears', 'End']);
      for (const client of [a, b]) expect(images(client)).toEqual([]);
    }
  });

  it('also when that is only an image', () => {
    const [milk, ...rest] = lines('Milk', 'Eggs', 'End');
    const [a, b] = open([milk, { id: 'image', type: BlockType.ImageBlock, data: { url: 'cat.png' } }, ...rest]);

    eraseAcross(a, [0, 4], [1, 0]);
    expectOutline([a, b], ['MilkEggs', 'End']);
    removeAndRestore(b, 0);
    a.editor.undo();
    expectOutline([a, b], ['MilkEggs', 'End']);
    for (const client of [a, b]) expect(images(client).map(({ id }) => id)).toEqual(['image']);
  });

  it('but only where it finds the lines again that they were nested in', () => {
    const [a, b] = open(
      bullets(['Top'], ['Group'], ['One', 'Group'], ['', 'Group'], ['Bread'], ['Apples and pears'], ['End'])
    );

    eraseAcross(a, [2, 0], [5, 6]);
    expectOutline([a, b], ['Top', 'Group', '-  and pears', 'End']);
    removeAndRestore(b, 1);
    a.editor.undo();
    expectOutline([a, b], ['Top', 'Group', '-  and pears', 'Bread', 'Apples', 'End']);
    expect(leftovers(a)).toEqual([]);
  });

  it('but not into a line that is new to it', () => {
    const [top, group, one, ...rest] = bullets(
      ['Top'],
      ['Group'],
      ['One', 'Group'],
      ['', 'Group'],
      ['North South', 'Group'],
      ['End']
    );
    const image: Seed = { id: 'image', type: BlockType.ImageBlock, parent: 'Group', data: { url: 'cat.png' } };
    const [a, b] = open([top, group, one, image, ...rest]);
    const seen = ['Top', 'Group', '-  South', 'End'];

    eraseAcross(a, [2, 0], [4, 5]);
    expectOutline([a, b], seen);
    removeAndRestore(b, 1);
    a.editor.undo();
    // Nothing would list these lines, so they would be in the editor until the next reload.
    expectOutline([a, b], seen);
    for (const client of [a, b]) expect(images(client)).toEqual([]);
    expect(getBlock('image', a.editor.sharedRoot)).toBeUndefined();
    expect(leftovers(a)).toEqual([]);
  });

  it('but not text that has no line to go back to', () => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['One', 'Group'], ['Two and more', 'Group'], ['End']));

    backspace(a, 3);
    enterAcross(a, [3, 3], [4, 3], true);
    expectOutline([a, b], ['Top', 'Group', '- One', 'Two', '']);
    remove(b, 1);
    a.editor.undo();
    expectOutline([a, b], ['Top', 'Two', 'End', '']);
  });

  it.each<[string, (a: Client) => void]>([
    ['after a selection', (a) => [eraseAcross(a, [0, 4], [2, 5]), type(a, 0, '!', undefined, true)]],
    [
      'when it has moved nothing',
      (a) => [
        erase(a, 0, 4, 15),
        type(a, 0, '!', undefined, true),
        run(a, () => ['Eggs', 'Bread'].forEach((id) => CustomEditor.deleteBlock(a.editor, id)), true),
      ],
    ],
  ])('and keeps a line that it has added and the collaborator has nested one in, %s', (_name, replaceLines) => {
    const [a, b] = open(bullets(['Milk and butter'], ['Eggs'], ['Bread'], ['Apples'], ['End']));

    type(a, 4, '!');
    removeAndRestore(b, 1);
    replaceLines(a);
    run(
      a,
      () => CustomEditor.addBelowBlock(a.editor, blockAt(a, 0), BlockType.BulletedListBlock, {} as BlockData),
      true
    );
    type(a, 1, 'Cheese', 0, true);
    tab(b, 2);
    for (let round = 0; round < 2; round++) {
      expectOutline([a, b], ['Milk!', 'Cheese', '- Apples', 'End!']);
      a.editor.undo();
      expectOutline([a, b], ['Milk and butter', 'Eggs', 'Bread', 'Cheese', '- Apples', 'End!']);
      a.editor.redo();
    }
  });

  it('without a blank line whose parent it has moved', () => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['', 'Group'], ['Milk and butter'], ['Eggs'], ['Bread'], ['End']));

    joinNext(a, 1);
    tab(a, 1, false, true);
    eraseAcross(a, [2, 4], [4, 5], true);
    expectOutline([a, b], ['Top', '- Group', 'Milk', 'End']);
    removeAndRestore(b, 1);
    a.editor.undo();
    expectOutline([a, b], ['Top', '- Group', 'Milk and butter', 'Eggs', 'Bread', 'End']);
    for (const client of [a, b]) expect(leftovers(client)).toEqual([]);
  });

  it('without a line that has no place any more when it is undone again', () => {
    const [a, b] = open(bullets(['Group'], ['One', 'Group'], ['Two', 'Group'], ['Last line']));

    eraseAcross(a, [1, 1], [3, 2]);
    removeAndRestore(b, 1);
    a.editor.undo();
    expectOutline([a, b], ['Group', '- Ost line', '- Two', 'La']);
    a.editor.redo();
    removeAndRestore(b, 0);
    a.editor.undo();
    expectOutline([a, b], ['Group', '- Ost line', 'La']);
    for (const client of [a, b]) expect(leftovers(client)).toEqual([]);
  });

  it('and leaves the step before it out when that has moved a line within one that is new to it', () => {
    const [a, b] = open(bullets(['Group'], ['One', 'Group'], ['Two', 'Group'], ['Last line']));

    tab(a, 2);
    eraseAcross(a, [0, 2], [3, 4]);
    removeAndRestore(b, 0);
    a.editor.undo();
    a.editor.undo();
    expectOutline([a, b], ['Gr line', 'Last']);
    for (const client of [a, b]) expect(leftovers(client)).toEqual([]);
  });

  it('without columns that all their lines have been moved out of', () => {
    const [a, b] = open(columns.filter(({ id }) => id !== 'two'));

    enterAcross(a, [0, 1], [1, 0]);
    expectOutline([a, b], ['T', 'One', 'North South', 'End']);
    removeAndRestore(b, 1);
    a.editor.undo();
    expectOutline([a, b], ['Top', 'One', 'North South', 'End']);
    expect(a.editor.children.map((node) => (node as Element).type)).not.toContain(BlockType.ColumnsBlock);
  });

  it.each<[string, (step: () => void, restore: () => void) => void, string[]]>([
    [
      'back into a line that the collaborator had restored before',
      (step, restore) => [restore(), step()],
      ['Top!', 'Group', '- One', 'Milk', 'New', '- End'],
    ],
    [
      'but not into one that they have restored since',
      (step, restore) => [step(), restore()],
      // The step is skipped, and the one before it is taken back.
      ['Top', 'Group', 'Milk', 'New', '- End'],
    ],
  ])('%s, when it has moved nothing', (_name, play, undone) => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['One', 'Group'], ['Milk'], ['End']));

    type(a, 0, '!');
    play(
      () => {
        run(a, () => CustomEditor.addBelowBlock(a.editor, blockAt(a, 3), BlockType.BulletedListBlock, {} as BlockData));
        type(a, 4, 'New', 0, true);
        run(a, () => CustomEditor.deleteBlock(a.editor, 'One'), true);
        drag(b, 4, 0, blockAt(b, 3));
      },
      () => removeAndRestore(b, 1)
    );
    a.editor.undo();
    expectOutline([a, b], undone);
    for (const client of [a, b]) expect(leftovers(client)).toEqual([]);
  });

  it('but skips a step whose text cannot come back', () => {
    const [a, b] = open(shopping());
    const seen = ['Shopping', 'Milk', 'xbutter', 'Eggs', 'Bread', 'Apples and pears', 'End'];

    type(a, 0, '!');
    enterAcross(a, [1, 4], [1, 9]);
    type(a, 2, 'x', 0, true);
    removeAndRestore(b, 1);
    a.editor.undo();
    expectOutline([a, b], seen);
  });

  it('but skips a step that has only joined a line whose type the collaborator has changed at the same moment', () => {
    const [a, b] = open(lines('Red', 'Blue', 'End'));

    atOnce(
      () => backspace(a, 1),
      () => run(b, () => CustomEditor.turnToBlock(b.editor, 'line-1', BlockType.HeadingBlock, { level: 1 }))
    );
    removeAndRestore(b, 0);
    a.editor.undo();
    expectOutline([a, b], ['RedBlue', 'End']);
  });

  it('but skips a step that has only moved an image', () => {
    const [a, b] = open([
      ...lines('Alpha', 'Beta'),
      { id: 'image', type: BlockType.ImageBlock, data: { url: 'cat.png' } },
    ]);

    dragBlock(a, 'image', 0, 'page');
    removeBlock(b, images(b)[0].id);
    b.editor.undo();
    a.editor.undo();
    expectOutline([a, b], ['Alpha', 'Beta']);
    for (const client of [a, b]) expect(images(client)).toHaveLength(1);
  });

  it('but skips a step that has only dissolved the columns', () => {
    const [a, b] = open(columns);

    drag(a, 3, 0);
    removeAndRestore(b, 0);
    a.editor.undo();
    expectOutline([a, b], ['North South', 'Top', 'One', 'Two', 'End']);
    expect(a.editor.children.map((node) => (node as Element).type)).not.toContain(BlockType.ColumnsBlock);
  });

  it.each<[string, (b: Client) => void, string[]]>([
    ['typed in it', (b) => type(b, 2, '!'), ['Eggs!']],
    ['nested a line in it', (b) => nest(b, 2, 'brown'), ['Eggs', '- brown']],
    ['nested a blank line in it', (b) => nest(b, 2, ''), ['Eggs', '- ']],
  ])('and leaves a line that is back alone when the collaborator has %s since', (_name, write, eggs) => {
    const [a, b] = open(shopping());

    replace(a);
    removeAndRestore(b, 2);
    a.editor.undo();
    write(b);
    a.editor.redo();
    expectOutline([a, b], ['Shopping', 'Milk and butter', ...eggs, 'Bread', 'Apples', ' and pears', 'End']);
  });

  it('and leaves such lines whole when it gives back a typed word', () => {
    const [a, b] = open(shopping());

    replace(a);
    type(a, 2, 'x', 0, true);
    removeAndRestore(b, 1);
    a.editor.undo();
    type(b, 2, '!');
    a.editor.redo();
    expectOutline([a, b], ['Shopping', 'Milk', 'Eggs!', 'Bread', 'Apples', 'x and pears', 'End']);
  });

  it('and leaves lines whole that an undo has brought back when a redo cannot replace them again', () => {
    const [a, b] = open(shopping());

    replace(a);
    type(a, 2, 'x', 0, true);
    a.editor.undo();
    removeAndRestore(b, 1);
    a.editor.redo();
    expectOutline([a, b], ['Shopping', 'Milk and butter', 'Eggs', 'Bread', ' and pears', 'x', 'End']);
    a.editor.undo();
    expectOutline([a, b], ['Shopping', 'Milk and butter', 'Eggs', 'Bread', 'Apples and pears', 'End']);
  });

  it('and deletes a line again that the collaborator had typed in before', () => {
    const [a, b] = open(shopping());

    type(b, 2, '!');
    replace(a);
    removeAndRestore(b, 2);
    a.editor.undo();
    expectOutline([a, b], ['Shopping', 'Milk and butter', 'Eggs!', 'Bread', 'Apples', ' and pears', 'End']);
    a.editor.redo();
    expectOutline([a, b], ['Shopping', 'Milk', ' and pears', 'End']);
  });

  it('with the step before it, when the line it was in has gone', () => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['One', 'Group'], ['Last one'], ['End']));

    tab(a, 3);
    enterAcross(a, [1, 2], [3, 8]);
    tab(b, 1);
    expectOutline([a, b], ['Top', '- Gr', '', 'End']);
    a.editor.undo();
    expectOutline([a, b], ['Top', '- Gr', 'Last one', '', 'End']);
  });
});

describe('history does not bring back once more what it has only moved', () => {
  it('when a later step has moved the same text on', () => {
    const [a, b] = open(bullets(['Top'], ['Group'], ['One', 'Group'], ['Two', 'Group'], ['End']));

    joinNext(a, 2);
    tab(a, 2, true);
    a.editor.undo();
    a.editor.undo();
    remove(b, 2);
    a.editor.redo();
    a.editor.redo();
    expectOutline([a, b], ['Top', 'Group', '- Two', 'End']);
  });

  it('when an undo has moved it out of the columns that it had restored', () => {
    const [a, b] = open(columns);

    backspace(a, 3);
    tab(b, 2);
    a.editor.undo();
    type(b, 2, '!');
    remove(b, 2);
    b.editor.undo();
    a.editor.redo();
    expectOutline([a, b], ['Top', 'One', '- TwoNorth South!', 'End']);
  });
});

describe('history finds a line again that the collaborator has put into another one', () => {
  it.each<[string, Seed[], (a: Client, b: Client) => void, string[]]>([
    [
      'of three letters, by undoing the line it was joined to',
      lines('Alpha', 'Yes'),
      (a, b) => {
        enter(b, 0, 5);
        joinNext(a, 1);
        b.editor.undo();
      },
      ['AlphaYes'],
    ],
    [
      'when they had typed in that line',
      lines('Groceries', 'Milk and eggs', 'End'),
      (a, b) => {
        enter(b, 0, 9);
        type(b, 1, 'Buy ', 0, true);
        backspace(a, 2);
        b.editor.undo();
      },
      ['GroceriesMilk and eggs', 'End'],
    ],
    [
      'when they have deleted the start of that line together with the end of the one above',
      lines('Groceries', 'Milk and eggs', 'End'),
      (a, b) => {
        enter(b, 0, 9);
        type(b, 1, 'Buy ', 0, true);
        backspace(a, 2);
        eraseAcross(b, [0, 7], [1, 4]);
      },
      ['GroceriMilk and eggs', 'End'],
    ],
    [
      'of two letters, as a word of its own',
      lines('Top', 'A', 'B', 'End'),
      (a, b) => {
        joinNext(a, 1);
        offline(
          b,
          a,
          () => type(b, 0, ' so '),
          () => joinNext(b, 0),
          () => type(b, 0, '!')
        );
      },
      ['Top so AB!', 'End'],
    ],
    [
      'but not in the middle of a word',
      lines('A', 'B', 'End'),
      (a, b) => {
        joinNext(a, 0);
        offline(
          b,
          a,
          () => remove(b, 0),
          () => type(b, 0, ' CABLE')
        );
      },
      ['B', 'End CABLE'],
    ],
    [
      'but not at the end of a number',
      lines('1', '2', 'Year'),
      (a, b) => {
        joinNext(a, 0);
        offline(
          b,
          a,
          () => remove(b, 0),
          () => type(b, 0, ' 2012')
        );
      },
      ['2', 'Year 2012'],
    ],
    [
      'but not at the start of a number',
      lines('2', '0', 'Year'),
      (a, b) => {
        joinNext(a, 0);
        offline(
          b,
          a,
          () => remove(b, 0),
          () => type(b, 0, ' 2012')
        );
      },
      ['0', 'Year 2012'],
    ],
    [
      'but not when they have removed it and then typed its only letter',
      lines('', 'x', 'End'),
      (a, b) => {
        joinNext(a, 0);
        remove(b, 0);
        type(b, 0, 'x');
      },
      ['x', 'Endx'],
    ],
  ])('%s', (_name, seeds, play, undone) => {
    const [a, b] = open(seeds);

    play(a, b);
    a.editor.undo();
    expectOutline([a, b], undone);
  });
});

describe('history of a document that is not in order', () => {
  /** Another client with the document of this one, and a function that sends others what it has done since. */
  function third(client: Client): [Client, (...others: Client[]) => void] {
    const doc = new Y.Doc() as YDoc;

    // When two write the same value at once, Yjs keeps the one of the client with the higher id.
    doc.clientID = 1;
    client.doc.clientID = 4294967295;
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(client.doc), CollabOrigin.Remote);
    const state = Y.encodeStateVector(doc);
    const send = (...others: Client[]) =>
      others.forEach((other) => Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(doc, state), CollabOrigin.Remote));

    return [edit(doc), send];
  }

  it('goes on when a line is nested in one that is gone', () => {
    const [a, b] = open([...bullets(['Bullet']), ...lines('North South', 'End')]);

    atOnce(
      () => {
        tab(a, 1);
        enter(a, 1, 5);
      },
      () => remove(b, 0)
    );
    a.editor.undo();
    expectOutline([a, b], ['End']);
    a.editor.undo();
    expectOutline([a, b], ['North South', 'End']);
  });

  it('goes on when two others have nested two lines in each other', () => {
    const [a, b] = open(lines('Top', 'North South', 'Other', 'End'));

    enter(a, 1, 5);
    nest(b, 2, 'child');
    const [c, send] = third(b);

    moveInPlace(b, 'line-1', 0, 'line-2');
    moveInPlace(c, 'line-2', 0, 'line-1');
    send(a, b);
    a.editor.undo();
    expect(String(getTestingDocData(a.doc).textMap.get('line-1-text'))).toBe('North South');
  });

  it('goes on with a redo when they have nested two lines in each other that the step has added', () => {
    const [a, b] = open(lines('Top', 'North South', 'End'));

    enter(a, 1, 5);
    enter(a, 2, 3, true);
    const [first, second] = [blockAt(b, 2), blockAt(b, 3)];
    const [c, send] = third(b);

    moveInPlace(b, first, 0, second);
    moveInPlace(c, second, 0, first);
    send(a, b);
    a.editor.undo();
    type(b, 0, '!');
    a.editor.redo();
    expect(a.editor.undoManager.redoStack).toHaveLength(0);
  });

  it('leaves a new line in the only place it is shown in, when two others have moved it at once', () => {
    const [a, b] = open(bullets(['Top'], ['Item'], ['Quote'], ['End']));

    tab(a, 1);
    addBehind(b, 1, 'new');
    const line = blockAt(b, 2);
    const [c, send] = third(b);

    moveInPlace(c, line, 1, 'Top');
    remove(c, 3);
    moveInPlace(b, line, 0, 'Quote');
    send(a, b);
    expectOutline([a, b], ['Top', '- Item', '- new', 'End']);

    for (let round = 0; round < 2; round++) {
      a.editor.undo();
      expectOutline([a, b], ['Top', '- new', 'Item', 'End']);
      a.editor.redo();
      expectOutline([a, b], ['Top', '- Item', '- new', 'End']);
    }
  });

  it('keeps a new line that is nested in the moved one, and by its own account in one that is gone', () => {
    const [a, b] = open(bullets(['Top'], ['Item'], ['Quote'], ['End']));

    tab(a, 1);
    const item = blockAt(b, 1);

    nest(b, 1, 'new');
    const line = blockAt(b, 2);
    const [c, send] = third(b);

    moveInPlace(c, line, 0, item);
    remove(c, 3);
    moveInPlace(b, line, 0, 'Quote');
    send(a, b);
    a.editor.undo();
    expectOutline([a, b], ['Top', 'Item', '- new', 'End']);
  });

  it('goes on when a line behind the second half is nested in one that is gone', () => {
    const [a, b] = open(lines('Top', 'North South', 'Quote', 'End'));

    enter(a, 1, 5);
    enter(b, 2, 3);
    addBehind(b, 5, 'new');
    const line = blockAt(b, 6);
    const [c, send] = third(b);

    moveInPlace(c, line, 3, 'page');
    remove(c, 5);
    moveInPlace(b, line, 0, 'line-2');
    send(a, b);
    a.editor.undo();
    expect(texts(a).slice(0, 3)).toEqual(['Top', 'North So', 'uth']);
    a.editor.redo();
    expect(texts(a).slice(0, 3)).toEqual(['Top', 'North', ' So']);
  });

  it('goes on when the collaborator has nested a moved line in the one that was nested in it', () => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['Child', 'Item']));

    tab(a, 1);
    drag(b, 2, 0, blockAt(b, 0));
    drag(b, 2, 0, blockAt(b, 1));
    a.editor.undo();
    expectOutline([a, b], ['Parent', '- Child', '-- Item']);
    a.editor.redo();
    expectOutline([a, b], ['Parent', '- Child', '-- Item']);
  });

  it('starts with a deletion across a line that is only listed', () => {
    const [a, b] = open(lines('North', 'South', 'East', 'End'));

    // On Desktop, a line that is moved while someone removes it stays in the list.
    atOnce(
      () => remove(a, 2),
      () => moveInPlace(b, 'line-2', 1, 'page')
    );
    a.editor.disconnect();
    const reopened = edit(a.doc);

    expect(texts(reopened)).toEqual(['North', '', 'South', 'End']);
    eraseAcross(reopened, [0, 3], [2, 2]);
    expect(texts(reopened)).toEqual(['Noruth', '', 'End']);
    reopened.editor.undo();
    expect(texts(reopened)).toEqual(['North', '', 'South', 'End']);
  });
});

describe('history of a page that is opened again', () => {
  it('is not mixed up with that of the closed editor', () => {
    const [closed, b] = open(lines('Old', 'Keep', 'Notes'));

    closed.editor.disconnect();
    const a = edit(closed.doc);

    type(a, 1, 'Really ', 0);
    erase(a, 1, 5, 7);
    erase(a, 1, 3, 5);
    // This makes the deletions one step for the closed editor, which nothing tells where a step ends.
    backspace(a, 1);
    type(b, 0, '!');
    expectBoth([a, b], ['OldReaKeep!', 'Notes']);
    a.editor.undo();
    expectBoth([a, b], ['Old', 'ReaKeep!', 'Notes']);
    a.editor.undo();
    expectBoth([a, b], ['Old', 'ReallKeep!', 'Notes']);
    expect(closed.editor.undoManager.undoStack).toHaveLength(0);
  });
});

describe('history of a document that is open twice', () => {
  it('keeps a collaborator’s text after the other editor undoes a different split', () => {
    const [a, b] = open(lines('North South', 'Red Blue'));

    enter(a, 0, 5);
    const second = edit(a.doc);

    enter(second, 2, 3);
    second.editor.undo();
    type(b, 1, ' East');
    expectBoth([a, b], ['North', ' South East', 'Red Blue']);
    a.editor.undo();
    expectBoth([a, b], ['North South East', 'Red Blue']);
    a.editor.redo();
    expectBoth([a, b], ['North', ' South East', 'Red Blue']);
  });

  it('skips the split already undone in the other editor without losing the earlier one', () => {
    const [a, b] = open(lines('North South', 'Red Blue'));
    const second = edit(a.doc);

    enter(a, 0, 5);
    second.editor.undoManager.stopCapturing();
    enter(a, 2, 3);
    second.editor.undo();
    type(b, 1, ' East');
    a.editor.undo();
    expectBoth([a, b], ['North South East', 'Red Blue']);
  });

  it('follows two rapid splits captured together by both editors', () => {
    const [a, b] = open(lines('North South', 'Red Blue'));
    const second = edit(a.doc);

    enter(a, 0, 5);
    enter(a, 2, 3, true);
    type(b, 1, ' East');
    a.editor.undo();
    expectBoth([a, second, b], ['North South East', 'Red Blue']);
    a.editor.redo();
    type(b, 1, ' West');
    second.editor.undo();
    expectBoth([a, second, b], ['North South East West', 'Red Blue']);
  });

  it.each(['split', 'join'])('follows a %s redone in another editor after a collaborator types', (operation) => {
    const split = operation === 'split';
    const [a, b] = open(split ? lines('North South', 'Red') : lines('North', ' South', 'Red'));

    // Only the first editor sees this earlier exchange.
    type(a, split ? 1 : 2, ' Blue');
    type(b, split ? 1 : 2, '!');
    const second = edit(a.doc);

    if (split) enter(a, 0, 5);
    else joinNext(a, 0);
    type(b, split ? 1 : 0, ' East');
    a.editor.undo();
    a.editor.redo();
    type(b, split ? 1 : 0, ' West');
    second.editor.undo();
    const before = split ? ['North South East West'] : ['North', ' South East West'];
    const after = split ? ['North', ' South East West'] : ['North South East West'];

    expectBoth([a, second, b], [...before, 'Red Blue!']);
    second.editor.redo();
    expectBoth([a, second, b], [...after, 'Red Blue!']);
    a.editor.undo();
    expectBoth([a, second, b], [...before, 'Red Blue!']);
  });

  it('takes back this editor’s own steps one by one', () => {
    const [a, b] = open(bullets(['One'], ['Two'], ['Three']));
    const steps = [
      ['One', 'Two', 'Three'],
      ['One', '- Two', 'Three'],
      ['One', '- Two', '- Three'],
      ['One', '- Two', '-- Three'],
    ];

    edit(a.doc);
    tab(a, 1);
    tab(a, 2);
    tab(a, 2);
    for (const step of [2, 1, 0]) {
      a.editor.undo();
      expectOutline([a, b], steps[step]);
    }

    for (const step of [1, 2, 3]) {
      a.editor.redo();
      expectOutline([a, b], steps[step]);
    }
  });

  it.each<[string, (client: Client) => void]>([
    ['a split', (client) => enter(client, 0, 5)],
    ['an indent', (client) => tab(client, 1)],
  ])('changes nothing more when %s was already undone in the other editor', (_name, change) => {
    const [a, b] = open(bullets(['North South'], ['Item']));
    const second = edit(a.doc);

    change(second);
    second.editor.undo();
    expectBoth([second, b], ['North South', 'Item']);
    a.editor.undo();
    expectBoth([b], ['North South', 'Item']);
  });

  it('goes on to the step before when the other editor has undone the latest one', () => {
    const [a, b] = open(bullets(['One'], ['Two'], ['Three']));
    const second = edit(a.doc);

    tab(a, 1);
    tab(a, 2);
    a.editor.undo();
    expect(outline(b)).toEqual(['One', '- Two', 'Three']);
    second.editor.undo();
    expect(outline(b)).toEqual(['One', 'Two', 'Three']);
  });

  it('restores a word once when both take the deletion back and the line has moved in between', () => {
    const [a, b] = open(bullets(['Top'], ['North South'], ['End']));
    const second = edit(a.doc);

    erase(a, 1, 5, 11);
    a.editor.undo();
    tab(a, 1);
    second.editor.undo();
    second.editor.undo();
    expectOutline([a, b], ['Top', 'North South', 'End']);
  });

  it('starts a new step after the other editor has taken one back', () => {
    const [a, b] = open(bullets(['Parent'], ['Item'], ['Red Blue']));
    const second = edit(a.doc);

    tab(second, 1);
    second.editor.undo();
    second.editor.redo();
    enter(second, 2, 3, true);
    a.editor.undo();
    expect(outline(b)).toEqual(['Parent', '- Item', 'Red Blue']);
  });

  it('keeps a collaborator’s text when the other editor has undone a part of the same step', () => {
    const [a, b] = open(bullets(['Parent'], ['Item']));
    // This editor has not been told where the steps of the first one end.
    const second = edit(a.doc);

    type(a, 1, '!');
    tab(a, 1);
    a.editor.undo();
    type(b, 1, ' East');
    second.editor.undo();
    expectBoth([b], ['Parent', 'Item East']);
  });

  it.each(['first', 'second'])('keeps a collaborator’s text through an undo in the %s editor', (which) => {
    const [a, b] = open(lines('North South'));
    const second = edit(a.doc);
    const actor = which === 'first' ? a : second;

    enter(actor, 0, 5);
    type(b, 1, ' East');
    actor.editor.undo();
    expectBoth([actor, b], ['North South East']);
    actor.editor.redo();
    expectBoth([actor, b], ['North', ' South East']);
  });

  it.each(['first', 'second'])('takes formatting back and makes it again with one step each in the %s editor', (which) => {
    const [a, b] = open(lines('North South'));
    const second = edit(a.doc);
    const [actor, other] = which === 'first' ? [a, second] : [second, a];
    const delta = () => (getTestingDocData(a.doc).textMap.get('line-0-text') as Y.Text).toDelta();
    const isBold = [{ insert: 'North South', attributes: { bold: true } }];

    bold(actor, 0, 0, 5);
    // Yjs has more marks than it needs now, and tidies up when an editor shows what an undo has changed.
    bold(b, 0, 0, 6, 1);
    expect(delta()).toEqual(isBold);
    actor.editor.undo();
    expect(delta()).toEqual([{ insert: 'North South' }]);
    actor.editor.redo();
    expect(delta()).toEqual(isBold);
    other.editor.undo();
    expect(delta()).toEqual([{ insert: 'North South' }]);
    expect(other.editor.undoManager.undoStack).toHaveLength(0);
  });
});

describe('history of a single editor', () => {
  it('is unchanged', () => {
    const [a, b] = open([{ id: 'one', type: BlockType.Paragraph, text: 'North South' }]);

    enter(a, 0, 5);
    type(a, 1, ' East');
    a.editor.undo();
    expectBoth([a, b], ['North', ' South']);
    a.editor.undo();
    expectBoth([a, b], ['North South']);
    expect(a.editor.undoManager.undoStack).toHaveLength(0);
    expect(a.editor.undoManager.redoStack).toHaveLength(2);
    a.editor.redo();
    a.editor.redo();
    expectBoth([a, b], ['North', ' South East']);
    expect(a.editor.undoManager.redoStack).toHaveLength(0);
  });

  it('goes back and forth over a duplicate that the same step has indented, whatever others type elsewhere', () => {
    const [a, b] = open(bullets(['One'], ['Two'], ['Nested', 'Two'], ['End']));

    run(a, () => CustomEditor.duplicateBlock(a.editor, blockAt(a, 1)));
    expectOutline([a, b], ['One', 'Two', '- Nested', 'Two', '- Nested', 'End']);
    tab(a, 3, false, true);

    for (const end of ['End', 'End!', 'End!!']) {
      expectOutline([a, b], ['One', 'Two', '- Nested', '- Two', '-- Nested', end]);
      a.editor.undo();
      expectOutline([a, b], ['One', 'Two', '- Nested', end]);
      a.editor.redo();
      type(b, 5, '!');
    }
  });

  it('keeps quick typing in one step while others type', () => {
    const [a, b] = open(lines('One', 'Two'));

    type(a, 0, '1');
    type(b, 1, '2');
    type(a, 0, '!', undefined, true);
    a.editor.undo();
    expectBoth([a, b], ['One', 'Two2']);
  });

  it('takes one step back at a time when a step added no text', () => {
    const [a] = open(lines('One', '', 'Two'));

    enter(a, 1, 0);
    joinNext(a, 1);
    a.editor.undo();
    expect(texts(a)).toEqual(['One', '', '', 'Two']);
    expect(a.editor.undoManager.undoStack).toHaveLength(1);
    a.editor.undo();
    expect(texts(a)).toEqual(['One', '', 'Two']);
  });

  it('does not keep a character that Yjs only drops for one step', () => {
    const [a] = open([{ id: 'one', type: BlockType.Paragraph, text: 'abcd' }]);

    type(a, 0, 'x', 3);
    enter(a, 0, 4);
    type(a, 1, 'x', 0);
    enter(a, 1, 1);
    backspace(a, 1);
    expect(texts(a)).toEqual(['abcxx', 'd']);

    while (a.editor.undoManager.undoStack.length) a.editor.undo();
    expect(texts(a)).toEqual(['abcd']);
  });
});

/** One user edits and steps through history at random while the other types and moves lines. */
describe.each([1, 2, 3, 4, 5, 6, 7, 8])('random session %i', (seed) => {
  let state = seed;
  const pick = (count: number) => {
    state = (state * 48271) % 2147483647;
    return state % count;
  };

  const seeds: Seed[] = [
    { id: 'one', type: BlockType.Paragraph, text: 'alpha beta' },
    { id: 'two', type: BlockType.BulletedListBlock, text: 'gamma' },
    { id: 'three', type: BlockType.BulletedListBlock, text: 'delta epsilon' },
    { id: 'nested', type: BlockType.BulletedListBlock, text: 'zeta', parent: 'three' },
    { id: 'four', type: BlockType.HeadingBlock, text: 'eta theta', data: { level: 1 } },
  ];

  // Quick actions extend the latest history step.
  const isQuick = () => pick(2) === 0;
  const place = (client: Client) => {
    const lines = texts(client);
    const row = pick(lines.length);

    return { row, offset: pick(lines[row].length + 1) };
  };

  function act(client: Client, history: Pick<YHistoryEditor, 'undo' | 'redo'>) {
    const { row, offset } = place(client);
    const action = pick(8);
    const quickly = isQuick();

    if (action === 0) type(client, row, 'x', offset, quickly);
    else if (action === 1) history.redo();
    else if (action < 4) history.undo();
    else if (action === 4) enter(client, row, offset, quickly);
    else if (action === 5) backspace(client, row, quickly);
    else tab(client, row, action === 6, quickly);
  }

  it('keeps every character while the collaborator types and moves lines', () => {
    const [a, b] = open(seeds);
    let text = texts(a).join('');

    for (let step = 0; step < 40; step++) {
      const { row, offset } = place(b);
      const change = pick(12);

      if (change < 8) act(a, a.editor);
      else if (change === 8) enter(b, row, offset);
      else if (change === 9) joinNext(b, row);
      else if (change === 10) tab(b, row, Boolean(pick(2)));
      else {
        const character = String.fromCharCode(0x4e00 + step);

        type(b, row, character, offset);
        text += character;
      }

      // Only the user stepping through history types an `x`.
      expect(texts(a).join('').replace(/x/g, '').split('').sort()).toEqual(text.split('').sort());
      expectBoth([a, b], texts(a));
    }
  });

  it('matches the history of Yjs while nobody else edits', () => {
    const [a] = open(seeds);
    const [plain] = open(seeds);
    const start = state;

    for (let step = 0; step < 40; step++) {
      state = start + step;
      act(a, a.editor);
      state = start + step;
      act(plain, plain.editor.undoManager as unknown as YHistoryEditor);
      expect(texts(a)).toEqual(texts(plain));
      expect(a.editor.undoManager.undoStack).toHaveLength(plain.editor.undoManager.undoStack.length);
    }
  });
});
