import type { SourceDetails } from './slide-sources';
import type { MindMap, PageSnapshot } from './types';

/**
 * The server cites a block as `page:<page>:block:<block>:rev:<page revision>`, and a finer
 * location, such as the lines of a code block, may follow. Without the revision the citation
 * names the block itself, whichever revision of the page it was read from.
 */
const blockCitation = /^(page:[^:]+:block:[^:]+):rev:[^:]+/;

/**
 * Finds what a saved map or deck cites in the page as it is now: each cited ID with the ID the
 * current read has for the same evidence. A map or deck made before the page was edited still
 * cites the same rows, images and blocks. A database cell keeps its ID; a block is cited by
 * the page revision it was read at, so its ID changes with every edit of the page.
 *
 * Evidence is matched by what it is, never by its text or its position. A citation of another
 * page, or of a block or row that has since been removed, is left out.
 */
export function resolveCitations(ids: Iterable<string>, snapshot: PageSnapshot): Map<string, string> {
  const references = snapshot.serverSource?.references ?? {};
  const resolved = new Map<string, string>();
  let blocks: Map<string, string> | undefined;

  for (const id of new Set(ids)) {
    if (Object.prototype.hasOwnProperty.call(references, id)) {
      resolved.set(id, id);
      continue;
    }

    const block = blockCitation.exec(id);

    if (!block) continue;
    blocks ??= new Map(
      Object.keys(references)
        .filter((current) => blockCitation.test(current))
        .map((current) => [current.replace(blockCitation, '$1'), current])
    );
    // The cited lines of a code block, or the block itself once its lines have changed.
    const current = blocks.get(id.replace(blockCitation, '$1')) ?? blocks.get(block[1]);

    if (current) resolved.set(id, current);
  }

  return resolved;
}

/**
 * What a page read knows about its sources, also under the IDs a saved map or deck cites them
 * by: one made from an earlier revision cites a block by that revision.
 */
export function citedBy<T>(known: ReadonlyMap<string, T>, citations: ReadonlyMap<string, string>): Map<string, T> {
  const cited = new Map(known);

  for (const [id, current] of citations) {
    const value = known.get(current);

    if (id !== current && value !== undefined) cited.set(id, value);
  }

  return cited;
}

/** A citation ID, wherever one is written into a sentence. */
const writtenCitation = /\b(?:page|cell|media|attachment|property|web):[\w-]+(?::[\w-]+)*/g;
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/**
 * Text that can only be a citation ID: a block at a revision, or one of the server's kinds
 * followed by the UUID or the hash it names. "page:2" in a sentence is not one.
 */
const certainCitation = new RegExp(
  `^(?:page:[^:]+:block:[^:]+:rev:|(?:page|cell|media|attachment|property):${uuid}(?::|$)|web:[0-9a-f]{64}$)`,
  'i'
);

/**
 * A map or a deck cites through its `sourceIds`. Now and then the model also writes a citation
 * ID into a sentence it wrote for people, such as a warning or a summary. Returns the sentence
 * with each such ID replaced by the name of what it cites in the page as it is now: the section
 * of a block or an image, the row and field of a cell, the title of the page or of a web result.
 *
 * `details` describes the sources of the page read by their current IDs. A citation the page
 * read does not have is called unavailable, and text that only resembles a citation is kept.
 */
export function nameWrittenCitations(
  text: string,
  snapshot: PageSnapshot,
  details: ReadonlyMap<string, SourceDetails>
): string {
  const written = text.match(writtenCitation);

  if (!written) return text;
  const citations = resolveCitations(written, snapshot);

  return text.replace(writtenCitation, (id) => {
    const current = citations.get(id);
    const saved = details.get(id);
    const source = saved?.saved ? saved : current === undefined ? undefined : details.get(current);
    const name = source && ((!id.startsWith('web:') && source.section) || source.documentTitle);

    if (name) return `“${name}”`;
    return current !== undefined || certainCitation.test(id) ? '[source unavailable]' : id;
  });
}

/**
 * The map as it is shown. Where the model wrote a citation ID into a warning or a summary, the
 * reader gets the name of what it cites. The saved map keeps its text.
 */
export function readableMap(map: MindMap, snapshot: PageSnapshot, details: ReadonlyMap<string, SourceDetails>): MindMap {
  const readable = (text: string) => nameWrittenCitations(text, snapshot, details);

  return {
    ...map,
    warnings: map.warnings.map(readable),
    nodes: map.nodes.map((node) => ({ ...node, summary: readable(node.summary) })),
  };
}
