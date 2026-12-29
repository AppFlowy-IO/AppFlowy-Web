/** Presentation UI projections. The original evidence and immutable plan are retained verbatim. */
import { presentationMessage } from './presentation-errors';
import { presentationCapabilities } from './presentation-policy';
import { PresentationAPIError } from './server-client';

import type {
  Artifact, GenerationRequest, Json, PresentationScope, PresentationStatus, ReviewedStyle, ServerGenerationOptions,
  ServerSlidePlan, ServerSourceBlock, SourceEnvelope, SourceSelection, SourceValue, Theme, VersionedId,
} from './server-contract';
import type { DeckScene } from './server-scene';
import type { GenerationOptions, MindMap, PageSnapshot, PresentationStyle, SavedDeck, SourceBlock, SourceProperty } from './types';

export interface PresentationEntitlement {
  isPro: boolean; canGenerate: boolean; canGenerateMap: boolean;
  aiResponsesUsed: number | null; aiResponsesRemaining: number | null; aiAccountingReady: boolean;
  maxSlides: number; generatedSlides: number; remainingSlides: number;
}
export function entitlementForStatus(status: PresentationStatus): PresentationEntitlement {
  const ai = status.aiResponses;
  const ready = ai.metered === false || ai.accountingReady === true;
  const aiAvailable = ready && (ai.unlimited === true || ai.metered === false || ai.limit === null || (ai.remaining !== null && ai.remaining !== undefined && ai.remaining > 0));

  return {
    isPro: presentationCapabilities(status)!.isPro,
    canGenerate: status.remainingSlides > 0, canGenerateMap: aiAvailable,
    aiResponsesUsed: ai.committed ?? null, aiResponsesRemaining: ai.remaining ?? null, aiAccountingReady: ready,
    maxSlides: status.maxSlides, generatedSlides: status.generatedSlides ?? status.usage.freeSlides, remainingSlides: status.remainingSlides,
  };
}

/** A .potx file can have pages for new slides and no sample slides. */
export function isTemplate({ look, templateSlides }: ReviewedStyle): boolean {
  return !!look || templateSlides.length > 0;
}

/** The style of a deck whose template could not be read. It names the template, but has no slides and no pages of it. */
export function isUnreadTemplate({ serverStyle }: PresentationStyle): boolean {
  return !!serverStyle && !isTemplate(serverStyle);
}

/** What is left of a style after its template was deleted. Slides that use it have a copy of their own. */
export function withoutTemplate(style: PresentationStyle): PresentationStyle {
  return { ...style, serverStyle: undefined, templateName: undefined, templateDeleted: true };
}

export function serverOptions(options?: Partial<GenerationOptions>, style?: PresentationStyle): ServerGenerationOptions {
  const template = Boolean(style?.serverStyle && isTemplate(style.serverStyle));

  return {
    allowWebSearch: options?.allowWebSearch ?? false,
    design: options?.designMode === 'template' || (!options?.designMode && template) ? 'template' : 'auto',
    themeId: style?.serverStyle?.theme.id || null,
    // The model infers length from the brief. A saved deck's count only describes that deck.
    slideCountMode: 'auto',
    slideCount: null,
    instructions: options?.instructionsEnabled === false ? '' : options?.instructions ?? '',
    audience: options?.preconfigure === false ? null : options?.audience || null, tone: options?.preconfigure === false ? 'auto' : options?.tone ?? 'auto', contentDensity: options?.preconfigure === false ? 'auto' : options?.contentDensity ?? 'auto',
    reviewOutline: false, includeProperties: options?.includeProperties ?? false,
    templateReuse: options?.templateReuse ?? 'auto',
    layoutPreference: options?.layoutPreference === 'auto' ? null : options?.layoutPreference ?? null,
    purpose: options?.purpose || null, preconfigure: options?.preconfigure, instructionsEnabled: options?.instructionsEnabled,
  };
}

export function uiOptions(options: ServerGenerationOptions): GenerationOptions {
  return {
    allowWebSearch: options.allowWebSearch, designMode: options.design === 'template' ? 'template' : 'auto',
    instructions: options.instructions, audience: options.audience ?? '',
    tone: options.tone, contentDensity: options.contentDensity, reviewOutline: false,
    includeProperties: options.includeProperties, templateReuse: options.templateReuse,
    layoutPreference: options.layoutPreference === 'title' || options.layoutPreference === 'kpi' || options.layoutPreference === 'closing'
      ? 'auto' : options.layoutPreference ?? 'auto',
    purpose: options.purpose ?? undefined, preconfigure: options.preconfigure, instructionsEnabled: options.instructionsEnabled,
  };
}

export function styleReference(style?: PresentationStyle): VersionedId | undefined {
  if (style?.requiresReview || style?.reviewed === false) throw new PresentationAPIError(presentationMessage('templateNotReviewed'), 'TEMPLATE_REVIEW_REQUIRED', 400);
  return style?.serverStyle?.reference;
}

export function themeToStyle(theme: Theme): PresentationStyle {
  return { ...theme, id: theme.id, company: false, reviewed: true, requiresReview: false };
}

/**
 * A file can leave colors and fonts of its theme open, and the server saves no template without them. The form then
 * starts with those of the content page, or with neutral ones, so it shows what it saves.
 */
function completeTheme({ theme, look }: ReviewedStyle): Theme {
  const page = look?.content.direction;

  return {
    ...theme,
    color: theme.color || page?.accent || '#20242B',
    background: theme.background || page?.paper || '#FFFFFF',
    textColor: theme.textColor || page?.ink || '#20242B',
    font: theme.font || page?.headingFont || 'Arial',
    bodyFont: theme.bodyFont || page?.bodyFont || 'Arial',
  };
}

export function reviewedStyleToStyle(style: ReviewedStyle, requiresReview = false, warnings?: string[], company = false): PresentationStyle {
  const theme = completeTheme(style);

  return {
    ...themeToStyle(theme), id: style.reference.id, version: String(style.reference.version), serverVersion: style.reference.version,
    serverStyle: { ...style, theme }, reviewed: !requiresReview, requiresReview, compatibilityWarnings: warnings,
    templateName: theme.name, company,
    // Server geometry is rendered through the scene endpoint, never as caller-supplied SVG/image URLs.
  };
}

export function sourceSelections(source: PageSnapshot): SourceSelection[] {
  if (!source.serverSource) throw new PresentationAPIError(presentationMessage('general'), 'SOURCE_NOT_RESOLVED', 409);
  return source.serverSource.sources.map(({ pageId, revision }) => ({ pageId, expectedRevision: revision }));
}

function mapBlock(block: ServerSourceBlock): SourceBlock {
  const semantic = block.semantic && typeof block.semantic === 'object' && !Array.isArray(block.semantic) ? block.semantic : {};

  return {
    id: block.sourceIds[0] ?? block.id, pageId: block.pageId, type: block.kind, text: block.text,
    children: block.children.map(mapBlock),
    language: typeof semantic.language === 'string' ? semantic.language : undefined,
    formula: typeof semantic.formula === 'string' ? semantic.formula : undefined,
  };
}

export function cellText(value: SourceValue): string {
  switch (value.type) {
    case 'unknown': return 'Unknown';
    case 'text': return value.text;
    case 'number': return `${value.value}${value.unit ? ` ${value.unit}` : ''}`;
    case 'boolean': return String(value.value);
    case 'date': return [value.start, value.end].filter(Boolean).join(' – ');
    case 'labels': return value.values.join(', ');
    case 'structured': return structuredText(value.kind, value.value);
  }
}

/** Select evidence carries option ids for filters; people read only the option names. */
function structuredText(kind: string, value: Json): string {
  if (kind === 'select' && Array.isArray(value)) {
    return value
      .flatMap((option) => (option && typeof option === 'object' && !Array.isArray(option) && typeof option.name === 'string' ? [option.name] : []))
      .join(', ');
  }

  return JSON.stringify(value);
}

export function sourceToSnapshot(source: SourceEnvelope, pageId?: string): PageSnapshot {
  const blocks = source.blocks.filter((block) => block.kind !== 'row_properties').map(mapBlock);
  const properties: SourceProperty[] = [];

  // Native row properties are typed semantic evidence, not visible document text.
  for (const block of source.blocks) {
    if (block.kind !== 'row_properties' || !Array.isArray(block.semantic)) continue;
    for (const item of block.semantic) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.sourceId !== 'string' || typeof item.name !== 'string') continue;
      const value = item.value as SourceValue | undefined;

      if (!value || typeof value !== 'object' || !('type' in value)) continue;
      properties.push({ id: item.sourceId, name: item.name, type: value.type,
        value: value.type === 'unknown' ? null : value.type === 'number' || value.type === 'boolean' ? value.value : cellText(value) });
    }
  }

  for (const view of source.databaseViews) {
    for (const row of view.rows) {
      for (const [field, cell] of Object.entries(row.cells)) {
        blocks.push({ id: cell.sourceId, type: 'paragraph', pageId: source.references[cell.sourceId]?.location.kind !== 'web'
          ? (source.references[cell.sourceId]?.location as { pageId?: string })?.pageId : undefined,
        text: `${view.name} · ${field}: ${cellText(cell.value)}`, children: [] });
      }
    }
  }

  for (const asset of source.assets) {
    for (const extraction of asset.extractions) {
      for (const id of extraction.sourceIds) blocks.push({ id, type: 'paragraph', pageId: asset.pageId, text: extraction.text, children: [] });
    }
  }

  return {
    pageId: pageId ?? source.sources[0]?.pageId ?? '', title: source.title,
    kind: source.sources[0]?.kind === 'row' ? 'row' : 'document', revision: source.revision,
    blocks, properties, warnings: source.coverage.flatMap((entry) => entry.warning ? [entry.warning] : []), serverSource: source,
  };
}

export interface GenerateInput {
  scope: PresentationScope; requestId?: string; task: 'slides' | 'mindmap'; source: PageSnapshot;
  options: GenerationOptions; style?: PresentationStyle; artifact?: VersionedId;
  targetSlideIds?: string[];
}
export function generationRequest(input: GenerateInput, requestId: string): GenerationRequest {
  // A mind map has no slide design. Cloud would refuse it for a template that is deleted or not chosen yet.
  const { options, style } = input.task === 'slides' ? input
    : { options: { ...input.options, designMode: 'auto' as const }, style: undefined };

  return { requestId, task: input.task, sources: sourceSelections(input.source), options: serverOptions(options, style),
    style: styleReference(style), artifact: input.artifact,
    targetSlideIds: input.targetSlideIds };
}

export function artifactToDeck(artifact: Artifact<ServerSlidePlan>, scene: DeckScene, source?: PageSnapshot, options?: GenerationOptions): SavedDeck {
  return { id: artifact.id, version: artifact.version, serverPlan: artifact.content, plan: artifact.content,
    style: { ...themeToStyle(scene.theme), ...(scene.style.id !== '00000000-0000-0000-0000-000000000000' ? { id: scene.style.id, templateName: scene.theme.name, serverStyle: { reference: scene.style, theme: scene.theme, templateSlides: [] }, serverVersion: scene.style.version } : {}) },
    sourceRevision: artifact.sourceRevision ?? '', createdAt: artifact.createdAt,
    source: source?.revision === artifact.sourceRevision ? source : undefined,
    options: options ?? (artifact.options ? uiOptions(artifact.options) : undefined),
    assessment: artifact.assessment && artifact.promptBundleVersion
      ? { value: artifact.assessment, promptBundleVersion: artifact.promptBundleVersion } : undefined,
    // Previews render this scene; the server rebuilds it on every read.
    scene: { workspaceId: artifact.workspaceId, id: artifact.id, version: artifact.version, value: scene } };
}

export function isMapArtifact(artifact: Artifact): artifact is Artifact<MindMap> { return 'nodes' in artifact.content; }
