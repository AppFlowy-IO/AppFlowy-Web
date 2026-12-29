import { Element, Text } from 'slate';

import { YjsEditor } from '@/application/slate-yjs';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { assertDocExists, deleteBlock, getBlock, getChildrenArray } from '@/application/slate-yjs/utils/yjs';
import { BlockData, BlockType, YjsEditorKey } from '@/application/types';
import { createInitialInstance, requestInterceptor } from '@/components/chat/lib/requets';
import { parseMarkdown } from '@/components/editor/parsers/markdown-parser';
import { ParsedBlock } from '@/components/editor/parsers/types';

import { parseSummaryReferences } from './ai-meeting.references';

import type { AxiosInstance } from 'axios';

export interface SummaryTemplateOption {
  id: string;
  labelKey?: string;
  defaultLabel: string;
  icon?: string;
}

export interface SummaryDetailOption {
  id: string;
  labelKey?: string;
  defaultLabel: string;
}

export interface SummaryLanguageOption {
  code: string;
  labelKey: string;
  defaultLabel: string;
}

export const DEFAULT_SUMMARY_TEMPLATE = 'auto';
export const DEFAULT_SUMMARY_DETAIL = 'balanced';
export const DEFAULT_SUMMARY_LANGUAGE = 'en';

export const SUMMARY_TEMPLATE_OPTIONS: SummaryTemplateOption[] = [
  {
    id: 'auto',
    labelKey: 'document.aiMeeting.regenerate.template.auto',
    defaultLabel: 'Auto',
  },
  {
    id: 'meeting_minutes',
    labelKey: 'document.aiMeeting.regenerate.template.meetingMinutes',
    defaultLabel: 'Meeting minutes',
  },
  {
    id: 'action_focused',
    labelKey: 'document.aiMeeting.regenerate.template.actionFocused',
    defaultLabel: 'Action focused',
  },
  {
    id: 'executive',
    labelKey: 'document.aiMeeting.regenerate.template.executive',
    defaultLabel: 'Executive',
  },
];

export const SUMMARY_DETAIL_OPTIONS: SummaryDetailOption[] = [
  {
    id: 'concise',
    labelKey: 'document.aiMeeting.regenerate.detail.concise',
    defaultLabel: 'Concise',
  },
  {
    id: 'balanced',
    labelKey: 'document.aiMeeting.regenerate.detail.balanced',
    defaultLabel: 'Balanced',
  },
  {
    id: 'detailed',
    labelKey: 'document.aiMeeting.regenerate.detail.detailed',
    defaultLabel: 'Detailed',
  },
];

export const SUMMARY_LANGUAGE_OPTIONS: SummaryLanguageOption[] = [
  { code: 'en', labelKey: 'document.aiMeeting.regenerate.language.english', defaultLabel: 'English' },
  { code: 'zh-CN', labelKey: 'document.aiMeeting.regenerate.language.chineseSimplified', defaultLabel: 'Chinese (Simplified)' },
  { code: 'zh-TW', labelKey: 'document.aiMeeting.regenerate.language.chineseTraditional', defaultLabel: 'Chinese (Traditional)' },
  { code: 'es', labelKey: 'document.aiMeeting.regenerate.language.spanish', defaultLabel: 'Spanish' },
  { code: 'fr', labelKey: 'document.aiMeeting.regenerate.language.french', defaultLabel: 'French' },
  { code: 'de', labelKey: 'document.aiMeeting.regenerate.language.german', defaultLabel: 'German' },
  { code: 'ja', labelKey: 'document.aiMeeting.regenerate.language.japanese', defaultLabel: 'Japanese' },
  { code: 'ko', labelKey: 'document.aiMeeting.regenerate.language.korean', defaultLabel: 'Korean' },
  { code: 'pt', labelKey: 'document.aiMeeting.regenerate.language.portuguese', defaultLabel: 'Portuguese' },
  { code: 'ru', labelKey: 'document.aiMeeting.regenerate.language.russian', defaultLabel: 'Russian' },
  { code: 'th', labelKey: 'document.aiMeeting.regenerate.language.thai', defaultLabel: 'Thai' },
  { code: 'vi', labelKey: 'document.aiMeeting.regenerate.language.vietnamese', defaultLabel: 'Vietnamese' },
  { code: 'da', labelKey: 'document.aiMeeting.regenerate.language.danish', defaultLabel: 'Danish' },
  { code: 'fi', labelKey: 'document.aiMeeting.regenerate.language.finnish', defaultLabel: 'Finnish' },
  { code: 'no', labelKey: 'document.aiMeeting.regenerate.language.norwegian', defaultLabel: 'Norwegian' },
  { code: 'nl', labelKey: 'document.aiMeeting.regenerate.language.dutch', defaultLabel: 'Dutch' },
  { code: 'it', labelKey: 'document.aiMeeting.regenerate.language.italian', defaultLabel: 'Italian' },
  { code: 'sv', labelKey: 'document.aiMeeting.regenerate.language.swedish', defaultLabel: 'Swedish' },
];

export interface SummaryTemplateSection {
  id: string;
  title: string;
  options: SummaryTemplateOption[];
}

export interface SummaryRegenerateTemplateConfig {
  templateSections: SummaryTemplateSection[];
  templateOptions: SummaryTemplateOption[];
  detailOptions: SummaryDetailOption[];
  /** Whether the server supplied the options, rather than the built-in list shown offline. */
  isRemote: boolean;
}

interface APIResponse<T> {
  code: number;
  data: T;
  message?: string;
}

interface RemoteSummaryTemplateItem {
  prompt_name?: string;
  icon?: string;
}

interface RemoteSummaryTemplateSectionV2 {
  section_name?: string;
  templates?: RemoteSummaryTemplateItem[];
}

type RemoteSummaryTemplateSectionV1 = Record<string, RemoteSummaryTemplateItem[]>;
type RemoteSummaryInstruction = Record<string, string>;

interface RemoteSummaryTemplatePayload {
  sections?: Array<RemoteSummaryTemplateSectionV1 | RemoteSummaryTemplateSectionV2>;
  instructions?: RemoteSummaryInstruction[];
}

const FALLBACK_TEMPLATE_SECTION_TITLE = 'AI Template';

export const FALLBACK_SUMMARY_REGENERATE_TEMPLATE_CONFIG: SummaryRegenerateTemplateConfig = {
  templateSections: [
    {
      id: 'fallback-ai-template',
      title: FALLBACK_TEMPLATE_SECTION_TITLE,
      options: SUMMARY_TEMPLATE_OPTIONS,
    },
  ],
  templateOptions: SUMMARY_TEMPLATE_OPTIONS,
  detailOptions: SUMMARY_DETAIL_OPTIONS,
  isRemote: false,
};

const TEMPLATE_CONFIG_TTL_MS = 5 * 60 * 1000; // 5 minutes

let remoteTemplateConfigCache: SummaryRegenerateTemplateConfig | null = null;
let remoteTemplateConfigCacheTime = 0;
let remoteTemplateConfigRequest: Promise<SummaryRegenerateTemplateConfig | null> | null = null;

export const clearSummaryRegenerateTemplateConfigCache = () => {
  remoteTemplateConfigCache = null;
  remoteTemplateConfigCacheTime = 0;
  remoteTemplateConfigRequest = null;
};

const normalizeOptionId = (value: string) => value.trim().toLowerCase().replace(/\s+/g, '_');

const createTemplateRequestInstance = (requestInstance?: AxiosInstance | null) => {
  if (requestInstance) return requestInstance;

  const axiosInstance = createInitialInstance();

  axiosInstance.interceptors.request.use(requestInterceptor);
  return axiosInstance;
};

const normalizeRemoteTemplateSections = (
  sections: RemoteSummaryTemplatePayload['sections']
): SummaryTemplateSection[] => {
  if (!Array.isArray(sections)) return [];

  return sections
    .map((section, sectionIndex) => {
      let title = '';
      let templates: RemoteSummaryTemplateItem[] = [];

      if (
        section &&
        typeof section === 'object' &&
        'section_name' in section &&
        Array.isArray((section as RemoteSummaryTemplateSectionV2).templates)
      ) {
        const typedSection = section as RemoteSummaryTemplateSectionV2;

        title = typeof typedSection.section_name === 'string' ? typedSection.section_name.trim() : '';
        templates = typedSection.templates ?? [];
      } else if (section && typeof section === 'object') {
        const [entryKey, entryValue] = Object.entries(section as RemoteSummaryTemplateSectionV1)[0] ?? [];

        title = typeof entryKey === 'string' ? entryKey.trim() : '';
        templates = Array.isArray(entryValue) ? entryValue : [];
      }

      const options = templates
        .map((template) => {
          const defaultLabel = typeof template?.prompt_name === 'string' ? template.prompt_name.trim() : '';

          if (!defaultLabel) return null;

          return {
            id: normalizeOptionId(defaultLabel),
            defaultLabel,
            icon: typeof template?.icon === 'string' ? template.icon : undefined,
          } as SummaryTemplateOption;
        })
        .filter((option): option is SummaryTemplateOption => Boolean(option));

      if (options.length === 0) return null;

      return {
        id: `remote-section-${sectionIndex}`,
        title: title || `Template ${sectionIndex + 1}`,
        options,
      } as SummaryTemplateSection;
    })
    .filter((section): section is SummaryTemplateSection => Boolean(section));
};

const normalizeRemoteDetailOptions = (
  instructions: RemoteSummaryTemplatePayload['instructions']
): SummaryDetailOption[] => {
  if (!Array.isArray(instructions)) return [];

  return instructions
    .map((instruction) => {
      if (!instruction || typeof instruction !== 'object') return null;
      const defaultLabel = Object.keys(instruction)[0]?.trim();

      if (!defaultLabel) return null;

      return {
        id: normalizeOptionId(defaultLabel),
        defaultLabel,
      } as SummaryDetailOption;
    })
    .filter((option): option is SummaryDetailOption => Boolean(option));
};

const normalizeRemoteTemplateConfig = (
  payload: unknown
): SummaryRegenerateTemplateConfig | null => {
  if (!payload || typeof payload !== 'object') return null;

  const templatePayload = payload as RemoteSummaryTemplatePayload;
  const templateSections = normalizeRemoteTemplateSections(templatePayload.sections);
  const detailOptions = normalizeRemoteDetailOptions(templatePayload.instructions);

  if (templateSections.length === 0 || detailOptions.length === 0) return null;

  const templateOptions = templateSections.flatMap((section) => section.options);

  return {
    templateSections,
    templateOptions,
    detailOptions,
    isRemote: true,
  };
};

export const fetchSummaryRegenerateTemplateConfig = async (
  requestInstance?: AxiosInstance | null
): Promise<SummaryRegenerateTemplateConfig | null> => {
  const isCacheValid = remoteTemplateConfigCache && (Date.now() - remoteTemplateConfigCacheTime) < TEMPLATE_CONFIG_TTL_MS;

  if (isCacheValid) return remoteTemplateConfigCache;
  if (remoteTemplateConfigRequest) return remoteTemplateConfigRequest;

  remoteTemplateConfigRequest = (async () => {
    try {
      const axiosInstance = createTemplateRequestInstance(requestInstance);
      const response = await axiosInstance.get<APIResponse<unknown> | unknown>('/api/meeting/summary_templates', {
        // The server writes the prompts; the menu needs only the option names.
        params: { include_prompts: false },
        timeout: 10_000,
      });
      const responseData = response.data;
      const payload =
        responseData &&
        typeof responseData === 'object' &&
        'code' in responseData &&
        'data' in responseData
          ? (responseData as APIResponse<unknown>).data
          : responseData;
      const normalized = normalizeRemoteTemplateConfig(payload);

      if (!normalized) return null;

      remoteTemplateConfigCache = normalized;
      remoteTemplateConfigCacheTime = Date.now();
      return normalized;
    } catch {
      return null;
    } finally {
      remoteTemplateConfigRequest = null;
    }
  })();

  return remoteTemplateConfigRequest;
};

export const getSummaryTemplateId = (
  raw: unknown,
  options: SummaryTemplateOption[] = FALLBACK_SUMMARY_REGENERATE_TEMPLATE_CONFIG.templateOptions
) => {
  const fallbackId = options.find((option) => option.id === DEFAULT_SUMMARY_TEMPLATE)?.id || options[0]?.id || DEFAULT_SUMMARY_TEMPLATE;

  if (typeof raw !== 'string' || !raw.trim()) return fallbackId;
  const normalized = raw.trim();
  const normalizedOptionId = normalizeOptionId(normalized);
  const matched = options.find((option) => {
    const optionId = option.id.trim();

    return optionId.toLowerCase() === normalized.toLowerCase() || optionId.toLowerCase() === normalizedOptionId;
  });

  return matched?.id ?? fallbackId;
};

export const getSummaryDetailId = (
  raw: unknown,
  options: SummaryDetailOption[] = FALLBACK_SUMMARY_REGENERATE_TEMPLATE_CONFIG.detailOptions
) => {
  const fallbackId = options.find((option) => option.id === DEFAULT_SUMMARY_DETAIL)?.id || options[0]?.id || DEFAULT_SUMMARY_DETAIL;

  if (typeof raw !== 'string' || !raw.trim()) return fallbackId;
  const normalized = raw.trim();
  const normalizedOptionId = normalizeOptionId(normalized);
  const matched = options.find((option) => {
    const optionId = option.id.trim();

    return optionId.toLowerCase() === normalized.toLowerCase() || optionId.toLowerCase() === normalizedOptionId;
  });

  return matched?.id ?? fallbackId;
};

export const getSummaryLanguageCode = (raw: unknown) => {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_SUMMARY_LANGUAGE;
  const normalized = raw.trim();
  const matched = SUMMARY_LANGUAGE_OPTIONS.find(
    (option) => option.code.toLowerCase() === normalized.toLowerCase()
  );

  if (matched) return matched.code;
  const base = normalized.toLowerCase().split('-')[0];

  if (base === 'zh') return /^zh-(?:hant|tw|hk|mo)(?:-|$)/i.test(normalized) ? 'zh-TW' : 'zh-CN';
  return SUMMARY_LANGUAGE_OPTIONS.find((option) => option.code === base)?.code ?? DEFAULT_SUMMARY_LANGUAGE;
};

export const meetingParticipants = (speakerInfoMap?: Record<string, Record<string, unknown>> | null) =>
  Object.values(speakerInfoMap ?? {}).flatMap((participant) => {
    const name = typeof participant?.name === 'string' ? participant.name.trim() : '';
    const email = typeof participant?.email === 'string' ? participant.email.trim() : '';

    return name && email ? [{ name, email }] : [];
  });

const parsedBlockToTextNodes = (block: ParsedBlock): Text[] => {
  const { text, formats } = block;

  if (formats.length === 0) {
    return [{ text }];
  }

  const boundaries = new Set<number>([0, text.length]);

  formats.forEach((format) => {
    boundaries.add(format.start);
    boundaries.add(format.end);
  });

  const positions = Array.from(boundaries).sort((a, b) => a - b);
  const nodes: Text[] = [];

  for (let index = 0; index < positions.length - 1; index += 1) {
    const start = positions[index];
    const end = positions[index + 1];
    const segment = text.slice(start, end);

    if (!segment) continue;

    const activeFormats = formats.filter((format) => format.start <= start && format.end >= end);
    const attributes: Record<string, unknown> = {};

    activeFormats.forEach((format) => {
      switch (format.type) {
        case 'bold':
          attributes.bold = true;
          break;
        case 'italic':
          attributes.italic = true;
          break;
        case 'underline':
          attributes.underline = true;
          break;
        case 'strikethrough':
          attributes.strikethrough = true;
          break;
        case 'code':
          attributes.code = true;
          break;
        case 'link':
          attributes.href = format.data?.href;
          break;
        case 'color':
          attributes.font_color = format.data?.color;
          break;
        case 'bgColor':
          attributes.bg_color = format.data?.bgColor;
          break;
      }
    });

    nodes.push({ text: segment, ...attributes } as Text);
  }

  return nodes;
};

const parsedBlockToSlateElement = (block: ParsedBlock, references?: { blockIds: ReadonlySet<string>; counter: Map<string, number> }): Element => {
  const formattedNodes = parsedBlockToTextNodes(block);
  const textNodes = references ? parseSummaryReferences(formattedNodes, references.blockIds, references.counter) : formattedNodes;
  const slateChildren: Element[] = [
    { type: YjsEditorKey.text, children: textNodes } as Element,
    ...block.children.map((child) => parsedBlockToSlateElement(child, references)),
  ];

  return {
    type: block.type,
    data: block.data,
    children: slateChildren,
  } as Element;
};

const buildFallbackParagraph = (): Element => {
  return {
    type: BlockType.Paragraph,
    data: {} as BlockData,
    children: [
      {
        type: YjsEditorKey.text,
        children: [{ text: '' }],
      } as Element,
    ],
  } as Element;
};

export const normalizeGeneratedSummaryMarkdown = (content: string) => {
  const trimmed = content.trim();
  const match = trimmed.match(/^```(?:markdown|md)?\s*([\s\S]*?)\s*```$/i);

  if (match) return match[1].trim();
  return trimmed;
};

export const replaceBlockChildrenWithMarkdown = ({
  editor,
  blockId,
  markdown,
  referenceBlockIds,
}: {
  editor: YjsEditor;
  blockId: string;
  markdown: string;
  referenceBlockIds?: ReadonlySet<string>;
}) => {
  const parsedBlocks = parseMarkdown(markdown);
  const references = referenceBlockIds ? { blockIds: referenceBlockIds, counter: new Map<string, number>() } : undefined;
  const slateNodes = parsedBlocks.map((block) => parsedBlockToSlateElement(block, references));
  const nodesToInsert = slateNodes.length > 0 ? slateNodes : [buildFallbackParagraph()];

  const parentBlock = getBlock(blockId, editor.sharedRoot);

  if (!parentBlock) return false;

  const childrenArray = getChildrenArray(parentBlock.get(YjsEditorKey.block_children), editor.sharedRoot);

  if (!childrenArray) return false;

  const existingChildIds = childrenArray.toArray();
  const doc = assertDocExists(editor.sharedRoot);

  doc.transact(() => {
    existingChildIds.forEach((childId) => deleteBlock(editor.sharedRoot, childId));
    slateContentInsertToYData(blockId, 0, nodesToInsert, doc);
  });

  return true;
};
