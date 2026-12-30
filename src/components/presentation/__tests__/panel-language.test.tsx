import { act, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';

import { PresentationAPIError } from '../presentation-client';
import SlidesWorkflow from '../SlidesWorkflow';

import { MARKED_LANGUAGE, untranslated } from './marked-language';

import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { ReactNode } from 'react';

jest.mock('../ServerSlideCanvas', () => ({
  __esModule: true,
  default: () => null,
  ServerSlideSceneProvider: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../SlideGenerationSetup', () => ({ __esModule: true, default: () => null }));
jest.mock('../PresentationFeedback', () => ({ __esModule: true, default: () => null }));
jest.mock('../presentation-client', () => ({ PresentationAPIError: class extends Error { retryable = true; } }));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const page = { pageId: '1', title: '頁', revision: '1', kind: 'document' as const, blocks: [], properties: [], warnings: [] };
const style = { id: '1', name: '樣式', description: '', color: '#000000', background: '#ffffff', font: '', footer: '', guidelines: '' };
const citation = { documentTitle: '頁', excerpt: '摘錄' };
const plan = {
  title: '簡報',
  slides: [{
    id: '1', title: '標題', message: '訊息', layout: 'title' as const, points: [], sourceIds: ['2', '3', '4', '5'], notes: '', warnings: [],
  }],
};
const deck = {
  id: '1', version: 1, plan, style, sourceRevision: '1', createdAt: '', source: page,
  scene: {
    id: '1', version: 1, workspaceId: '1',
    value: {
      citations: {
        2: { ...citation, retrievedAt: '2026-12-01' },
        3: { ...citation, revision: '1234567890123' },
        4: { ...citation, url: 'https://example.com' },
      },
      slides: [],
    },
  } as unknown as NonNullable<SlidesWorkflowProps['activeDeck']>['scene'],
};

function show(props: Partial<SlidesWorkflowProps> = {}) {
  render(
    <SlidesWorkflow
      snapshot={page} options={{ audience: '', instructions: '', includeProperties: false, allowWebSearch: false }} onOptions={jest.fn()}
      styles={[style]} style={style} onStyle={jest.fn()} plan={plan} activeDeck={deck} scope={{ workspaceId: '1', pageId: '1' }}
      stage='preview' onStage={jest.fn()} onGenerate={jest.fn()} onSource={jest.fn()} onStyles={jest.fn()} onUpgrade={jest.fn()}
      onDownload={jest.fn()} canGenerate canRegenerate exportReady sourceChanged={false} origin='頁' {...props}
    />
  );
}

beforeEach(() => i18next.changeLanguage(MARKED_LANGUAGE));

test.each<[string, Partial<SlidesWorkflowProps>]>([
  ['the preview', {}],
  ['a preview whose page has changed', { sourceChanged: true, loadingSources: true }],
  ['a preview from another page', { sourceStatus: 'other-page', onRetrySources: jest.fn() }],
  ['the presenter', { initialAction: 'present' }],
  ['the export dialog', { initialAction: 'download' }],
  ['the export dialog of a reader', { initialAction: 'download', exportReady: false }],
  ['the export dialog of a free workspace', { initialAction: 'download', isPro: false, exportAvailable: false }],
  ['the export dialog for a deck above the free limit', { initialAction: 'download', isPro: false, maxExportSlides: 0 }],
])('%s has its texts from the locale files', (_view, props) => {
  show(props);
  expect(untranslated()).toEqual([]);
});

test('source descriptions and missing citations follow a language change in an open preview', async () => {
  const slide = { ...plan.slides[0], sourceIds: [page.pageId, 'missing'] };

  show({ plan: { ...plan, slides: [slide] }, activeDeck: { ...deck, scene: undefined } });
  expect(screen.getByText('«Document title»')).toBeTruthy();
  expect(screen.getByText('«Source unavailable»')).toBeTruthy();
  await act(async () => { await i18next.changeLanguage('en'); });
  expect(screen.getByText('Document title')).toBeTruthy();
  expect(screen.getByText('Source unavailable')).toBeTruthy();
});

test('an export says how it goes in the language of the reader', async () => {
  const link = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined);
  let end: { resolve: (file: { blob: Blob; fileName: string }) => void; reject: (error: Error) => void } | undefined;

  URL.createObjectURL = jest.fn(() => 'blob:1');
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => '1' });
  show({ initialAction: 'download', onDownload: () => new Promise((resolve, reject) => { end = { resolve, reject }; }) });
  fireEvent.click(screen.getByRole('button', { name: /pptx/ }));
  expect(untranslated()).toEqual([]);
  end?.reject(new PresentationAPIError('失敗', '', 0));
  expect(await screen.findByText(/Retry resumes/)).toBeTruthy();
  expect(untranslated()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
  expect(untranslated()).toEqual([]);
  end?.resolve({ blob: new Blob(), fileName: '1.pptx' });
  expect(await screen.findByText(/PowerPoint downloaded/)).toBeTruthy();
  expect(untranslated()).toEqual([]);
  link.mockRestore();
});

test('a browser without fullscreen is explained in the language of the reader', () => {
  show({ initialAction: 'present' });
  fireEvent.click(screen.getByRole('button', { name: /fullscreen/ }));
  expect(screen.getByRole('alert').textContent).toMatch(/^«Fullscreen is unavailable/);
});
