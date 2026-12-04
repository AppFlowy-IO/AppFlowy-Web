import { cellText } from './server-adapter';
import { numberSourceIds } from './source-numbering';

import type { ServerSourceBlock } from './server-contract';
import type { PageSnapshot, Slide, SourceBlock, StoryPlan } from './types';

export interface SourceDetails {
  documentTitle: string;
  section?: string;
  excerpt: string;
}

export interface SlideSourceReference extends SourceDetails {
  number: number;
}

const excerptLimit = 320;
const excerpt = (text: string) =>
  text.length > excerptLimit ? `${text.slice(0, excerptLimit).trimEnd()}…` : text;

/** Resolve readable passages once per snapshot, including nested table cells and row properties. */
export function describeSlideSources(snapshot: PageSnapshot): ReadonlyMap<string, SourceDetails> {
  const details = new Map<string, SourceDetails>();
  const documentTitle = snapshot.title;

  details.set(snapshot.pageId, { documentTitle, excerpt: 'Document title' });

  function visit(blocks: SourceBlock[], ancestors: { level: number; title: string }[] = []): string {
    const headings = [...ancestors];
    const passages: string[] = [];
    let passageLength = 0;

    for (const block of blocks) {
      if (block.type === 'heading') {
        const level = block.level ?? 1;

        while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
        headings.push({ level, title: block.text || block.headingText || '' });
      }

      const children = visit(block.children, headings);
      const ownText = block.text || block.formula || block.headingText || block.meeting?.title || '';
      const passage = excerpt([excerpt(ownText.trim()), children].filter(Boolean).join('\n'));

      details.set(block.id, {
        documentTitle,
        section: headings.map((heading) => heading.title).filter(Boolean).join(' › '),
        excerpt: passage || 'Open this source to view its content.',
      });
      // Parents only need a short preview; each child's own details remain available.
      if (passageLength <= excerptLimit && passage) {
        passages.push(passage);
        passageLength += passage.length + 1;
      }
    }

    return excerpt(passages.join('\n'));
  }

  visit(snapshot.blocks);
  for (const property of snapshot.properties) {
    details.set(property.id, {
      documentTitle,
      section: property.name,
      excerpt: excerpt(`${property.name}: ${property.value ?? 'Not provided'}`),
    });
  }

  // Use the prepared view's names and typed values, never the opaque IDs in a citation.
  for (const view of snapshot.serverSource?.databaseViews ?? []) {
    const schema = view.schema;
    const fields = schema && typeof schema === 'object' && !Array.isArray(schema) && Array.isArray(schema.fields)
      ? schema.fields.flatMap((field) =>
          field && typeof field === 'object' && !Array.isArray(field) && typeof field.id === 'string' && typeof field.name === 'string'
            ? [{ id: field.id, name: field.name, primary: field.is_primary === true }]
            : [])
      : [];
    const primary = fields.find((field) => field.primary);
    const fieldNames = new Map(fields.map((field) => [field.id, field.name]));

    for (const row of view.rows) {
      const titleCell = primary && row.cells[primary.id];
      const rowTitle = titleCell ? cellText(titleCell.value) : '';

      for (const [fieldId, cell] of Object.entries(row.cells)) {
        const fieldName = fieldNames.get(fieldId);

        details.set(cell.sourceId, {
          documentTitle: view.name || 'Database',
          section: [rowTitle, fieldName].filter(Boolean).join(' › '),
          excerpt: excerpt(cellText(cell.value)),
        });
      }
    }
  }

  // The UI projection keeps only the first source ID per block. Citations may use
  // another canonical ID or a page-root reference, so resolve through the envelope
  // instead of treating a missing projected ID as missing evidence.
  const source = snapshot.serverSource;
  const pageTitles = new Map(source?.sources?.map((page) => [page.pageId, page.title]));
  const blockDetails = new Map<string, Map<string, SourceDetails>>();
  const registerBlocks = (blocks: ServerSourceBlock[]) => {
    for (const block of blocks) {
      // Row properties are separate evidence locations already described above.
      // Their source IDs belong to different fields, not aliases of this container.
      if (block.kind === 'row_properties') continue;
      const projected = details.get(block.sourceIds[0] ?? block.id);

      if (projected) {
        const detail = { ...projected, documentTitle: pageTitles.get(block.pageId) || projected.documentTitle };
        const pageBlocks = blockDetails.get(block.pageId) ?? new Map<string, SourceDetails>();

        pageBlocks.set(block.id, detail);
        blockDetails.set(block.pageId, pageBlocks);
        for (const id of block.sourceIds) details.set(id, detail);
      }

      registerBlocks(block.children);
    }
  };

  registerBlocks(source?.blocks ?? []);

  for (const [id, reference] of Object.entries(snapshot.serverSource?.references ?? {})) {
    const location = reference.location;

    if (location.kind === 'document' || location.kind === 'code') {
      const detail = location.blockId ? blockDetails.get(location.pageId)?.get(location.blockId) : undefined;
      const title = pageTitles.get(location.pageId);

      if (detail) details.set(id, detail);
      else if (location.kind === 'document' && !location.blockId && !location.propertyId && title)
        details.set(id, { documentTitle: title, excerpt: 'Document title' });
      continue;
    }

    if (location.kind !== 'web') continue;
    try {
      const url = new URL(location.url);

      if (url.protocol !== 'https:' && url.protocol !== 'http:') continue;
      details.set(id, {
        documentTitle: url.hostname,
        section: 'External web source',
        excerpt: excerpt(location.quote),
      });
    } catch {
      // Invalid saved URLs retain the unavailable-source fallback.
    }
  }

  return details;
}

export function slideSourceIds(slide: Slide): string[] {
  return [...new Set([
    ...slide.sourceIds,
    ...(slide.table?.sourceIds ?? []),
    ...(slide.chart?.items.map((item) => item.sourceId) ?? []),
  ])];
}

/** One number per document location across the full deck, in order of first citation. */
export function numberSlideSources(
  plan: StoryPlan | undefined,
  details: ReadonlyMap<string, SourceDetails>,
  identities?: ReadonlyMap<string, string>
): ReadonlyMap<string, SlideSourceReference> {
  const numbers = numberSourceIds(plan?.slides.flatMap(slideSourceIds) ?? [], identities);

  return new Map([...numbers].map(([id, number]) => [id, {
    number,
    ...(details.get(id) ?? {
      documentTitle: 'Source unavailable',
      excerpt: 'This location is not available in the saved document snapshot.',
    }),
  }]));
}
