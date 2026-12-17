import axios from 'axios';

import * as runtimeConfig from '@/utils/runtime-config';

import {
  buildSummaryRegeneratePrompt,
  clearSummaryRegenerateTemplateConfigCache,
  fetchSummaryRegenerateTemplateConfig,
  DEFAULT_SUMMARY_DETAIL,
  DEFAULT_SUMMARY_LANGUAGE,
  DEFAULT_SUMMARY_TEMPLATE,
  getSummaryDetailId,
  getSummaryLanguageCode,
  getSummaryTemplateId,
  normalizeGeneratedSummaryMarkdown,
} from '../ai-meeting.summary-regenerate';

describe('ai-meeting.summary-regenerate', () => {
  it('requests history-preview templates from the configured backend when no client is injected', async () => {
    const config = jest.spyOn(runtimeConfig, 'getConfigValue').mockReturnValue('https://workspace.example/cloud');
    const adapter = axios.defaults.adapter;
    const recorded: string[] = [];

    axios.defaults.adapter = async (request) => {
      recorded.push(axios.getUri(request));
      return { data: {}, status: 200, statusText: 'OK', headers: {}, config: request };
    };

    try {
      clearSummaryRegenerateTemplateConfigCache();
      await fetchSummaryRegenerateTemplateConfig();
      expect(recorded).toEqual(['https://workspace.example/cloud/api/meeting/summary_templates']);
    } finally {
      config.mockRestore();
      axios.defaults.adapter = adapter;
      clearSummaryRegenerateTemplateConfigCache();
    }
  });

  describe('getSummaryTemplateId', () => {
    it('falls back to default for invalid values', () => {
      expect(getSummaryTemplateId(undefined)).toBe(DEFAULT_SUMMARY_TEMPLATE);
      expect(getSummaryTemplateId('')).toBe(DEFAULT_SUMMARY_TEMPLATE);
      expect(getSummaryTemplateId('unknown_template')).toBe(DEFAULT_SUMMARY_TEMPLATE);
    });

    it('returns the valid template id', () => {
      expect(getSummaryTemplateId('meeting_minutes')).toBe('meeting_minutes');
    });

    it('matches ids case-insensitively and normalizes labels', () => {
      expect(getSummaryTemplateId('MEETING_MINUTES')).toBe('meeting_minutes');
      expect(getSummaryTemplateId('Meeting Minutes')).toBe('meeting_minutes');
    });
  });

  describe('getSummaryDetailId', () => {
    it('falls back to default for invalid values', () => {
      expect(getSummaryDetailId(undefined)).toBe(DEFAULT_SUMMARY_DETAIL);
      expect(getSummaryDetailId('')).toBe(DEFAULT_SUMMARY_DETAIL);
      expect(getSummaryDetailId('unknown_detail')).toBe(DEFAULT_SUMMARY_DETAIL);
    });

    it('returns the valid detail id', () => {
      expect(getSummaryDetailId('detailed')).toBe('detailed');
    });

    it('matches details case-insensitively and normalizes labels', () => {
      expect(getSummaryDetailId('BALANCED')).toBe('balanced');
      expect(
        getSummaryDetailId('Brief', [
          { id: 'brief', defaultLabel: 'Brief', prompt: 'brief prompt' },
          { id: 'balanced', defaultLabel: 'Balanced', prompt: 'balanced prompt' },
        ])
      ).toBe('brief');
    });
  });

  describe('getSummaryLanguageCode', () => {
    it('falls back to default for invalid values', () => {
      expect(getSummaryLanguageCode(undefined)).toBe(DEFAULT_SUMMARY_LANGUAGE);
      expect(getSummaryLanguageCode('')).toBe(DEFAULT_SUMMARY_LANGUAGE);
      expect(getSummaryLanguageCode('invalid')).toBe(DEFAULT_SUMMARY_LANGUAGE);
    });

    it('accepts case-insensitive supported languages', () => {
      expect(getSummaryLanguageCode('ZH-cn')).toBe('zh-CN');
      expect(getSummaryLanguageCode('en')).toBe('en');
    });

    it('supports flutter parity languages', () => {
      expect(getSummaryLanguageCode('da')).toBe('da');
      expect(getSummaryLanguageCode('sv')).toBe('sv');
    });
  });

  describe('buildSummaryRegeneratePrompt', () => {
    it('includes selected language and summary constraints', () => {
      const prompt = buildSummaryRegeneratePrompt({
        templateId: 'action_focused',
        detailId: 'concise',
        languageCode: 'zh-CN',
      });

      expect(prompt).toContain('Output language: Chinese (Simplified) (zh-CN).');
      expect(prompt).toContain('[BLOCK:block_id]');
      expect(prompt).toContain('{ref:block_id1,block_id2}');
      expect(prompt).toContain('Never invent source IDs');
      expect(prompt).toContain('1. Overview');
      expect(prompt).toContain('5. Action items');
      expect(prompt).toContain('Write the Overview as one cohesive paragraph');
      expect(prompt).toContain('Use sentence case for section headings');
      expect(prompt).toContain('AFTER its final period');
      expect(prompt).toContain('ONLY after the FINAL sentence');
      expect(prompt).toContain('Each block ID should only be used ONCE');
      expect(prompt).not.toContain('1. OVERVIEW');
    });

    it('falls back to defaults when options are invalid', () => {
      const prompt = buildSummaryRegeneratePrompt({
        templateId: 'invalid_template',
        detailId: 'invalid_detail',
        languageCode: 'invalid_language',
      });

      expect(prompt).toContain('Output language: English (en).');
    });

    it('uses remote fixed prompt when template config is provided', () => {
      const prompt = buildSummaryRegeneratePrompt({
        templateId: 'auto',
        detailId: 'brief',
        languageCode: 'zh-CN',
        templateConfig: {
          fixedPrompt: 'Language Code: ${LANGUAGE_CODE}',
          templateOptions: [
            { id: 'auto', defaultLabel: 'Auto', prompt: 'Template prompt text' },
          ],
          detailOptions: [
            { id: 'brief', defaultLabel: 'Brief', prompt: 'Detail prompt text' },
          ],
          templateSections: [
            { id: 's1', title: 'AI Template', options: [{ id: 'auto', defaultLabel: 'Auto', prompt: 'Template prompt text' }] },
          ],
        },
        speakerInfoMap: {
          s1: { name: 'Lucas Xu', email: 'lucas.xu@appflowy.io' },
        },
      });

      expect(prompt).toContain('Language Code: ZH-CN');
      expect(prompt).toContain('Detail Instruction: Detail prompt text');
      expect(prompt).toContain('Meeting Type Template Prompt: Template prompt text');
      expect(prompt).toContain('Meeting Participants:');
      expect(prompt).toContain('- Lucas Xu (email: lucas.xu@appflowy.io)');
      expect(prompt).toContain('{ref:block_id}');
      expect(prompt).toContain('NEVER place a reference in the middle of a paragraph');
      expect(prompt).toContain('Do not create a separate Source References or References section');
      expect(prompt).toContain('Integrate attendees and the detected meeting type naturally');
    });
  });

  describe('normalizeGeneratedSummaryMarkdown', () => {
    it('unwraps fenced markdown output', () => {
      const raw = '```markdown\n# OVERVIEW\n- Item\n```';

      expect(normalizeGeneratedSummaryMarkdown(raw)).toBe('# OVERVIEW\n- Item');
    });

    it('returns trimmed plain text when not fenced', () => {
      expect(normalizeGeneratedSummaryMarkdown('  # Title  ')).toBe('# Title');
    });
  });
});
