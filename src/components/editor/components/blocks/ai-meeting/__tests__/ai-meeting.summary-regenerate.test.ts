import axios from 'axios';

import * as runtimeConfig from '@/utils/runtime-config';

import {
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
      expect(recorded).toEqual(['https://workspace.example/cloud/api/meeting/summary_templates?include_prompts=false']);
    } finally {
      config.mockRestore();
      axios.defaults.adapter = adapter;
      clearSummaryRegenerateTemplateConfigCache();
    }
  });

  it.each([
    ['a server that leaves the wording out', ''],
    ['an older server that still sends it', 'Private wording'],
  ])('lists option names from %s without keeping instructions', async (_server, prompt) => {
    const adapter = axios.defaults.adapter;

    axios.defaults.adapter = async (request) => ({
      data: {
        code: 0,
        data: {
          sections: [{ Meetings: [{ prompt_name: 'Team Sync', prompt, icon: 'sync' }] }],
          instructions: [{ Brief: prompt }],
          fixed_prompt: prompt,
        },
      },
      status: 200, statusText: 'OK', headers: {}, config: request,
    });

    try {
      clearSummaryRegenerateTemplateConfigCache();
      const option = { id: 'team_sync', defaultLabel: 'Team Sync', icon: 'sync' };

      await expect(fetchSummaryRegenerateTemplateConfig()).resolves.toEqual({
        templateSections: [{ id: 'remote-section-0', title: 'Meetings', options: [option] }],
        templateOptions: [option],
        detailOptions: [{ id: 'brief', defaultLabel: 'Brief' }],
        isRemote: true,
      });
    } finally {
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
          { id: 'brief', defaultLabel: 'Brief' },
          { id: 'balanced', defaultLabel: 'Balanced' },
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
      expect(getSummaryLanguageCode('pt_BR')).toBe('pt');
      expect(getSummaryLanguageCode('en')).toBe('en');
    });

    it('supports flutter parity languages', () => {
      expect(getSummaryLanguageCode('da')).toBe('da');
      expect(getSummaryLanguageCode('sv')).toBe('sv');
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
