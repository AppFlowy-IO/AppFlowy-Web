import './init-presentation-i18n';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { useState } from 'react';

import PresentationShell from '../PresentationShell';
import PresentationStudio from '../PresentationStudio';

import { MARKED_LANGUAGE, untranslated } from './marked-language';

import type { PresentationSession, Theme, VersionedId } from '../server-contract';
import type { PageSnapshot } from '../types';
import type { AxiosRequestConfig } from 'axios';

const mockRequest = jest.fn();

jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => ({ request: mockRequest }) }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: 0, userId: 'member' }),
  isTokenSessionCurrent: () => true,
}));
jest.mock('../ServerSlideCanvas', () => ({
  __esModule: true,
  default: () => null,
  ServerSlideSceneProvider: ({ children }: { children: React.ReactNode }) => children,
}));

interface Template {
  version: number;
  name: string;
  /** It was imported, and nobody has approved it yet. */
  open?: boolean;
  /** The AI has not described it yet. */
  unread?: boolean;
}

const page: PageSnapshot = { pageId: 'page', title: 'Page', revision: 'revision', kind: 'document', blocks: [], properties: [], warnings: [] };
const theme = (name: string): Theme => ({
  id: `theme-${name}`, name, description: '', color: '#112233', background: '#FFFFFF', textColor: '#112233',
  font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
});
const options = {
  allowWebSearch: false, design: 'auto', slideCountMode: 'auto', slideCount: null, instructions: '', tone: 'auto',
  contentDensity: 'auto', reviewOutline: false, includeProperties: false, templateReuse: 'auto',
};
const refusal = (status: number, reason?: string) => ({
  isAxiosError: true,
  response: { status, headers: {}, data: reason ? { code: 1008, message: reason, reason, retryable: false } : '' },
});

const source = {
  schemaVersion: 1, revision: 'source', title: 'Page', references: {}, assets: [], coverage: [], databaseViews: [],
  sources: [{ pageId: 'page', title: 'Page', kind: 'document', revision: 'native' }],
  blocks: [{ id: 'text', pageId: 'page', kind: 'paragraph', text: 'We open in May.', sourceIds: ['text'], children: [] }],
};
const slide = { id: 'slide', title: 'We open in May', layout: 'title', message: '', points: [], sourceIds: [], notes: '', warnings: [] };
const assessment = { condition: 'concise', recommendedSlideCount: 1 };
const job = { id: 'job', kind: 'slides', state: 'succeeded', artifactId: 'deck', resultVersion: 1 };

/** The templates of the workspace by their id. */
let templates: Record<string, Template>;
/** What the saved slides of the page were made with. */
let madeWith: (VersionedId & { name: string }) | undefined;
/** What the server says about new work with a template that is deleted. */
let reason: string;
let session: { revision: number; payload: PresentationSession };
/** Answers a request instead of the server, if it returns something. */
let instead: (method: string, path: string) => unknown;

function serve({ method = 'GET', url, params = {}, data }: AxiosRequestConfig): unknown {
  const path = url!.replace('/api/presentation/workspace', '');
  const [, id] = /^\/(?:artifacts|styles)\/([^/]+)/.exec(path) ?? [];
  const deck = { id: 'deck', version: 1, kind: 'deck', createdAt: '2026-12-20T09:00:00Z', own: true };

  if (path === '/status') return {
    plan: 'paid', isPro: true, promptBundleVersion: 'bundle', remainingSlides: 20, maxSlides: 20, themes: [], slideSchemas: [1],
    usage: { freeSlides: 0, reservedSlides: 0, freeExports: 0, reservedExports: 0 }, aiResponses: { accountingReady: true, limit: null, remaining: null },
  };
  if (path === '/styles') return { items: Object.entries(templates).map(([id, { version }]) => ({ id, version, kind: 'style' })), nextCursor: null };
  if (path === '/decks') return { items: madeWith ? [deck] : [], nextCursor: null };
  if (path === '/slides/history') return { items: [], nextCursor: null };
  if (path === '/sources') return source;
  if (['/reusable', '/slides/assess', '/generate'].includes(path)) {
    if (data.style && !templates[data.style.id]) throw refusal(404, reason);
    if (path === '/reusable') return null;
    if (path === '/slides/assess') return { assessment, sourceRevision: 'source', promptBundleVersion: 'bundle', coverage: [] };
    madeWith = data.style && { ...data.style, name: templates[data.style.id].name };
    return job;
  }

  if (path === '/artifacts/deck') return {
    ...deck, workspaceId: 'workspace', sourceRevision: 'source', origin: 'ai', assessment, promptBundleVersion: 'bundle',
    options: { ...options, ...(madeWith && { design: 'template', themeId: `theme-${madeWith.name}` }) },
    content: { schemaVersion: 1, title: 'Plans', slides: [slide] },
  };
  if (path === '/artifacts/deck/scene') return {
    schemaVersion: 1, width: 1280, height: 720, title: 'Plans', theme: theme(madeWith?.name ?? 'Automatic'), warnings: [],
    style: madeWith ? { id: madeWith.id, version: madeWith.version } : { id: '00000000-0000-0000-0000-000000000000', version: 1 },
    slides: [{ ...slide, background: 'FFFFFF', elements: [] }],
  };
  if (path === '/artifacts/deck/feedback') return { version: 1, rating: null };
  if (path === '/session') {
    if (method === 'PUT') {
      const selected = (data.session as PresentationSession).style;

      if (selected && !templates[selected.id]) throw refusal(404, 'RESOURCE_NOT_FOUND');
      session = { revision: session.revision + 1, payload: data.session };
    }

    return { workspaceId: 'workspace', actorId: 'member', updatedAt: '', ...session };
  }

  const template = id && templates[id];

  if (!template) throw refusal(404, path.startsWith('/styles/') ? reason : 'RESOURCE_NOT_FOUND');
  if (method === 'DELETE') {
    if (params.expectedVersion !== template.version) throw refusal(409, 'OPERATION_CONFLICT');
    delete templates[id];
    return { deleted: true };
  }

  return {
    id, version: template.version, workspaceId: 'workspace', origin: template.open ? 'imported' : 'reviewed_style', createdAt: '',
    content: {
      reference: { id, version: template.version } satisfies VersionedId, theme: theme(template.name),
      ...(!template.unread && { analysis: { name: template.name, description: `About ${template.name}`, guidelines: '' } }),
      templateSlides: [{ id: 'slide', title: 'Layout', text: '', textSlots: {}, elements: [] }],
    },
  };
}

const requests = (method: string, path = '') => mockRequest.mock.calls.map(([config]) => config as AxiosRequestConfig)
  .filter((config) => (config.method ?? 'GET') === method && config.url!.includes(path));
const deletions = () => requests('DELETE').map(({ url, params }) => [url!.split('/artifacts/')[1], params.expectedVersion]);
const onClose = jest.fn();

/** The dialog of a page as the app shows it. */
function Page({ canWrite = true }: { canWrite?: boolean }) {
  const [setup, setSetup] = useState(false);

  return (
    <PresentationShell setup={setup} preview onClose={onClose}>
      <PresentationStudio workspaceId='workspace' userId='member' snapshot={page} canWrite={canWrite} onSetupChange={setSetup} />
    </PresentationShell>
  );
}

/** Lets the page take in the answers that are there. */
const settle = () => act(async () => undefined);
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
/** The button that opens the list. It shows the chosen template, also behind the question. */
const list = () => screen.queryByRole<HTMLButtonElement>('button', { name: 'Saved templates', hidden: true });
const upload = () => screen.queryByLabelText<HTMLInputElement>('Import presentation template');
const items = () => [...document.querySelectorAll<HTMLElement>('[role=menu] :is([role=menuitemradio], [role=menuitem])')];
const nameOf = (item: Element) => item.getAttribute('aria-label') ?? item.textContent!;
const question = () => document.querySelector<HTMLElement>('[data-slot=dialog-content]');
const answer = (name: string) => within(question()!).getByRole<HTMLButtonElement>('button', { name });
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });

async function open(canWrite?: boolean) {
  render(<Page canWrite={canWrite} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Import template' }));
  await settle();
}

/** Opens the list with the keyboard, because jsdom does not know the pointer events that open it. */
async function openList() {
  list()!.focus();
  press('Enter');
  await waitFor(() => expect(items()).not.toEqual([]));
}

async function choose(name: string) {
  await openList();
  fireEvent.click(items().find((item) => nameOf(item) === name)!);
  await waitFor(() => expect(items()).toEqual([]));
  await settle();
}

const ask = (name: string) => choose(`Delete ${name}`);

async function confirm() {
  fireEvent.click(answer('Delete'));
  await waitFor(() => expect(question()).toBeNull());
  await settle();
}

const rows = async () => {
  await openList();
  const names = items().map(nameOf);

  press('Escape');
  await waitFor(() => expect(items()).toEqual([]));
  return names;
};

beforeAll(() => {
  window.ResizeObserver = class { observe() { /* jsdom has no layout. */ } unobserve() { /* jsdom has no layout. */ } disconnect() { /* jsdom has no layout. */ } };
  Element.prototype.scrollIntoView = jest.fn();
  Object.assign(crypto, { randomUUID: () => '00000000-0000-4000-8000-000000000001' });
});

beforeEach(() => {
  sessionStorage.clear();
  onClose.mockClear();
  instead = () => undefined;
  madeWith = undefined;
  reason = 'TEMPLATE_DELETED';
  templates = {
    harbour: { version: 2, name: 'Harbour' }, attic: { version: 4, name: 'Attic' }, meadow: { version: 1, name: 'Meadow', open: true },
  };
  session = {
    revision: 1,
    payload: { artifact: null, narrative: null, style: null, options, mapStyle: { structure: 'two-sided', branchLine: 'curved' } } as PresentationSession,
  };
  mockRequest.mockReset().mockImplementation(async (config: AxiosRequestConfig) => {
    const data = (await instead(config.method ?? 'GET', config.url!.replace('/api/presentation/workspace', ''))) ?? serve(config);

    return { status: 200, headers: {}, data: { code: 0, data } };
  });
});

describe('the list', () => {
  test('has a button that deletes it beside each template, but not beside the upload', async () => {
    await open();
    expect(await rows()).toEqual([
      'Upload a new template', 'Harbour', 'Delete Harbour', 'Attic', 'Delete Attic', 'Meadow · Review required', 'Delete Meadow',
    ]);
    expect(list()!.textContent).toBe('Upload a new template');
  });

  test('has none for somebody who cannot import templates', async () => {
    await open(false);
    expect(await rows()).toEqual(['Upload a new template', 'Harbour', 'Attic', 'Meadow · Review required']);
  });

  test('gives them to the keyboard, and Escape closes only the question', async () => {
    await open();
    await openList();
    for (const next of ['Upload a new template', 'Harbour', 'Delete Harbour']) {
      await waitFor(() => expect(nameOf(document.activeElement!)).toBe(next));
      if (next !== 'Delete Harbour') press('ArrowDown');
    }

    const back = jest.fn();

    list()!.addEventListener('focus', back);
    press('Enter');
    await waitFor(() => expect(question()?.contains(document.activeElement)).toBe(true));
    // The closing menu does not pull the focus out of the question.
    await act(() => new Promise((resolve) => { setTimeout(resolve, 20); }));
    expect(back).not.toHaveBeenCalled();
    press('Escape');
    await waitFor(() => expect(question()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(list()));
    expect(onClose).not.toHaveBeenCalled();
    expect(deletions()).toEqual([]);
  });
});

describe('a deletion', () => {
  test('asks first, and says what is lost and what stays', async () => {
    await open();
    await ask('Harbour');
    expect(screen.getByRole('dialog', { name: 'Delete this template?' })).toBe(question());
    expect(question()!.textContent).toContain(
      '“Harbour” will be deleted for everyone in this workspace. Slides that already use it keep their design. This can’t be undone.'
    );
    // The button does not choose the template.
    expect(list()!.textContent).toBe('Upload a new template');
    fireEvent.click(answer('Cancel'));
    await waitFor(() => expect(question()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(list()));
    expect(deletions()).toEqual([]);
    expect(await rows()).toContain('Harbour');
  });

  test('takes the row away at once, and the chosen template stays', async () => {
    await open();
    await choose('Harbour');
    await ask('Attic');
    mockRequest.mockClear();
    await confirm();
    expect(deletions()).toEqual([['attic', 4]]);
    expect(await rows()).toEqual(['Upload a new template', 'Harbour', 'Delete Harbour', 'Meadow · Review required', 'Delete Meadow']);
    expect(list()!.textContent).toBe('Harbour');
    expect(requests('GET')).toEqual([]);
  });

  test('of the chosen template goes back to the upload, and the settings forget it', async () => {
    await open();
    await choose('Harbour');
    await waitFor(() => expect(session.payload.style).toEqual({ id: 'harbour', version: 2 }));
    expect(upload()).toBeNull();
    await ask('Harbour');
    await confirm();
    expect(list()!.textContent).toBe('Upload a new template');
    expect(upload()).toBeTruthy();
    expect(button('Generate presentation').disabled).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(list()));
    await waitFor(() => expect(session.payload).toMatchObject({ style: null, options: { design: 'template', themeId: null } }));
  });

  test('of the template under review goes back to the upload as well', async () => {
    await open();
    await choose('Meadow · Review required');
    expect(screen.getByText('About Meadow')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'Another name' } });
    // The list and the question have the name that everybody knows.
    await ask('Meadow');
    expect(question()!.textContent).toContain('“Meadow” will be deleted');
    await confirm();
    expect(screen.queryByText('About Meadow')).toBeNull();
    expect(upload()).toBeTruthy();
    expect(list()!.textContent).toBe('Upload a new template');
  });

  test('of the chosen template keeps another one that is under review', async () => {
    await open();
    await choose('Harbour');
    await waitFor(() => expect(session.payload.style).toEqual({ id: 'harbour', version: 2 }));
    await choose('Meadow · Review required');
    await ask('Harbour');
    await confirm();
    expect(screen.getByText('About Meadow')).toBeTruthy();
    await waitFor(() => expect(session.payload.style).toBeNull());
    expect(list()!.textContent).toBe('Meadow · Review required');
  });

  test('of the last template takes the list away', async () => {
    templates = { harbour: templates.harbour };
    await open();
    await ask('Harbour');
    await confirm();
    expect(list()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(upload()));
  });

  test('deletes the version that somebody saved meanwhile, and one that is gone is deleted', async () => {
    await open();
    templates.harbour.version = 5;
    delete templates.attic;
    await ask('Harbour');
    await confirm();
    expect(deletions()).toEqual([['harbour', 2], ['harbour', 5]]);
    await ask('Attic');
    await confirm();
    expect(await rows()).toEqual(['Upload a new template', 'Meadow · Review required', 'Delete Meadow']);
  });

  test('that fails says why in the question, and can be tried again', async () => {
    let failure: unknown = refusal(409, 'ARTIFACT_IN_USE');

    instead = (method) => { if (failure && method === 'DELETE') throw failure; };

    await open();
    await choose('Harbour');
    await ask('Harbour');
    const problem = async () => {
      fireEvent.click(answer('Delete'));
      await waitFor(() => expect(answer('Delete').disabled).toBe(false));
      return within(question()!).getByRole('alert').textContent;
    };

    expect(await problem()).toBe('Slides use this template, so this server can’t delete it.');
    failure = refusal(403, 'SOURCE_ACCESS_DENIED');
    expect(await problem()).toMatch(/^You don’t have permission to delete this template\. Ask a workspace owner/);
    failure = { isAxiosError: true };
    expect(await problem()).toMatch(/^We couldn’t connect/);
    expect(list()!.textContent).toBe('Harbour');
    failure = undefined;
    await confirm();
    expect(list()!.textContent).toBe('Upload a new template');
  });

  test('that is still running when another page opens changes nothing there', async () => {
    let finish: (value?: unknown) => void = () => undefined;
    const studio = (pageId: string) => (
      <PresentationStudio workspaceId='workspace' userId='member' snapshot={{ ...page, pageId }} canWrite />
    );
    const { rerender } = render(studio('page'));

    fireEvent.click(await screen.findByRole('button', { name: 'Import template' }));
    await choose('Harbour');
    await waitFor(() => expect(session.payload.style).toEqual({ id: 'harbour', version: 2 }));
    await ask('Harbour');
    instead = (method) => (method === 'DELETE' ? new Promise((resolve) => { finish = resolve; }) : undefined);
    fireEvent.click(answer('Delete'));
    rerender(studio('other'));
    await waitFor(() => expect(list()?.textContent).toBe('Harbour'));
    expect(question()).toBeNull();
    await act(async () => finish());
    expect(list()!.textContent).toBe('Harbour');
  });
});

describe('a template that is gone', () => {
  const message = 'The selected template was deleted. Choose another one, or let AI choose the design.';
  const bodies = (path: string) => requests('POST', path).map(({ data }) => data);

  /** Nothing is chosen, the reader learns why, and the template is not offered any more. */
  async function expectOtherChoice(gone = 'Harbour') {
    expect(await screen.findAllByText(message)).toHaveLength(1);
    expect(list()!.textContent).toBe('Upload a new template');
    expect(upload()).toBeTruthy();
    expect(await rows()).not.toContain(gone);
  }

  describe('leaves the slides that were made with it', () => {
    async function regenerate() {
      madeWith = { id: 'lantern', version: 3, name: 'Lantern' };
      render(<Page />);
      expect(await screen.findByRole('heading', { name: 'Plans' })).toBeTruthy();
      expect(screen.getByText(/^Lantern · 1 slide/)).toBeTruthy();
      expect(screen.queryByText(message)).toBeNull();
      fireEvent.click(button('Regenerate'));
      await settle();
      await expectOtherChoice('Lantern');
      expect(button('Regenerate presentation').disabled).toBe(true);
    }

    test('and Regenerate asks for another one', async () => {
      await regenerate();
      await choose('Harbour');
      expect(screen.queryByText(message)).toBeNull();
      fireEvent.click(button('Regenerate presentation'));
      await waitFor(() => expect(bodies('/generate')).toHaveLength(1));
      expect(bodies('/generate')[0]).toMatchObject({ style: { id: 'harbour', version: 2 }, options: { design: 'template' } });
    });

    test('and an upload is another choice as well', async () => {
      let arrive: () => void = () => undefined;

      await regenerate();
      instead = (_method, path) => (path === '/template' ? new Promise((resolve) => {
        const { content } = serve({ url: '/api/presentation/workspace/artifacts/meadow' }) as { content: unknown };

        arrive = () => resolve({ style: content, requiresReview: true, warnings: [] });
      }) : undefined);
      fireEvent.change(upload()!, { target: { files: [new File(['slides'], 'meadow.pptx')] } });
      await waitFor(() => expect(bodies('/template')).toHaveLength(1));
      expect(screen.queryByText(message)).toBeNull();
      await act(async () => arrive());
      expect(await screen.findByRole('button', { name: 'Use this template' })).toBeTruthy();
      expect(screen.queryByText(message)).toBeNull();
    });

    test('and AI can choose instead', async () => {
      await regenerate();
      fireEvent.click(button('Let AI choose'));
      await settle();
      expect(screen.queryByText(message)).toBeNull();
      fireEvent.click(button('Regenerate presentation'));
      await waitFor(() => expect(bodies('/generate')).toHaveLength(1));
      // The assessment is new, because the saved one was made for the template.
      for (const body of [...bodies('/slides/assess'), ...bodies('/generate')])
        expect(body).toMatchObject({ style: undefined, options: { design: 'auto', themeId: null } });
      expect(bodies('/slides/assess')).toHaveLength(1);
    });
  });

  describe.each([
    ['says so', 'TEMPLATE_DELETED'],
    // An older server.
    ['only says that something is missing', 'RESOURCE_NOT_FOUND'],
  ])('because somebody else deleted it, and the server %s', (_, answered) => {
    beforeEach(() => { reason = answered; });

    test.each(['/reusable', '/slides/assess', '/generate'])('new slides need another choice (%s)', async (refusing) => {
      await open();
      await choose('Harbour');
      await waitFor(() => expect(session.payload.style).toEqual({ id: 'harbour', version: 2 }));
      instead = (_method, path) => { if (path === refusing) delete templates.harbour; };

      fireEvent.click(button('Generate presentation'));
      await expectOtherChoice();
      expect(button('Generate presentation').disabled).toBe(true);
      await choose('Attic');
      expect(screen.queryByText(message)).toBeNull();
      fireEvent.click(button('Generate presentation'));
      expect(await screen.findByRole('heading', { name: 'Plans' })).toBeTruthy();
      expect(bodies('/generate').at(-1).style).toEqual({ id: 'attic', version: 4 });
    });

    test('saved slides that match are not opened with it', async () => {
      await open();
      await choose('Harbour');
      // The attempt that fails has read the page. From then on saved slides are looked for without a click.
      instead = (_method, path) => {
        if (path === '/generate') throw refusal(500, 'INTERNAL');
        return path === '/reusable' && bodies('/generate').length ? job : undefined;
      };

      fireEvent.click(button('Generate presentation'));
      const openSaved = await screen.findByRole('button', { name: 'Open presentation' }, { timeout: 3_000 });

      delete templates.harbour;
      instead = () => undefined;
      fireEvent.click(openSaved);
      await expectOtherChoice();
      expect(bodies('/generate')).toHaveLength(1);
    });

    test('the settings are saved without it', async () => {
      await open();
      await choose('Harbour');
      delete templates.harbour;
      await waitFor(() => expect(requests('PUT', '/session')).toHaveLength(2));
      expect(session.payload).toMatchObject({ style: null, options: { design: 'template', themeId: null } });
      await expectOtherChoice();
    });

    test.each([['approved', false, 'Use this template'], ['analyzed', true, 'Analyze theme with AI']])('a review ends when it is %s', async (_step, unread, step) => {
      templates.meadow.unread = unread;
      await open();
      await choose('Attic');
      await choose('Meadow · Review required');
      delete templates.meadow;
      fireEvent.click(button(step));
      expect(await screen.findAllByText(message)).toHaveLength(1);
      expect(upload()).toBeTruthy();
      expect(await rows()).toEqual(['Upload a new template', 'Harbour', 'Delete Harbour', 'Attic', 'Delete Attic']);
      expect(list()!.textContent).toBe('Upload a new template');
      await choose('Attic');
      expect(screen.queryByText(message)).toBeNull();
    });
  });

  test('a job that runs already finishes with it', async () => {
    let finish: (value?: unknown) => void = () => undefined;

    await open();
    await choose('Harbour');
    fireEvent.click(button('Generate presentation'));
    instead = (_method, path) => (path === '/artifacts/deck/scene' ? new Promise((resolve) => { finish = resolve; }) : undefined);
    await waitFor(() => expect(bodies('/generate')).toHaveLength(1));
    delete templates.harbour;
    // The settings of the click are saved now. They cannot name it, but nothing has to be chosen for this job.
    await waitFor(() => expect(session.payload.options.design).toBe('template'));
    expect(screen.queryByText(message)).toBeNull();
    await act(async () => finish());
    expect(await screen.findByRole('heading', { name: 'Plans' })).toBeTruthy();
    await waitFor(() => expect(session.payload).toMatchObject({ artifact: { id: 'deck', version: 1 }, style: null }));
    expect(document.querySelector('.ps-notice')).toBeNull();
    fireEvent.click(button('Regenerate'));
    await settle();
    await expectOtherChoice();
  });

  test('is not to blame when the page is missing', async () => {
    await open();
    await choose('Harbour');
    instead = (_method, path) => { if (path === '/sources') throw refusal(404, 'RESOURCE_NOT_FOUND'); };

    fireEvent.click(button('Generate presentation'));
    expect(await screen.findByText(/^This page or one of its sources is no longer available/)).toBeTruthy();
    expect(screen.queryByText(message)).toBeNull();
    expect(list()!.textContent).toBe('Harbour');
  });
});

test('the button and the question have their texts from the locale files', async () => {
  templates = { harbour: { version: 2, name: '港' } };
  await act(async () => { await i18next.changeLanguage(MARKED_LANGUAGE); });
  try {
    render(<Page />);
    fireEvent.click(await screen.findByRole('button', { name: '«Import template»' }));
    const trigger = await screen.findByRole('button', { name: '«Saved templates»' });

    fireEvent.keyDown(trigger, { key: 'Enter' });
    await waitFor(() => expect(items()).toHaveLength(3));
    expect(untranslated(items()[0].closest('[role=menu]')!)).toEqual([]);
    fireEvent.click(items()[2]);
    await waitFor(() => expect(question()).toBeTruthy());
    instead = (method) => { if (method === 'DELETE') throw refusal(409, 'ARTIFACT_IN_USE'); };

    fireEvent.click(answer('«Delete»'));
    await within(question()!).findByRole('alert');
    expect(untranslated(question()!)).toEqual([]);
  } finally {
    await act(async () => { await i18next.changeLanguage('en'); });
  }
});
