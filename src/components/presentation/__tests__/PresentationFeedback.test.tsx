import './init-presentation-i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import * as React from 'react';

import { getDeckFeedback, PresentationAPIError, saveDeckFeedback } from '../server-client';
import SlidesWorkflow from '../SlidesWorkflow';

import { MARKED_LANGUAGE, untranslated } from './marked-language';

import type { DeckFeedback } from '../server-contract';
import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { Slide } from '../types';

jest.mock('../server-client', () => ({
  ...jest.requireActual('../server-client'),
  getDeckFeedback: jest.fn(),
  saveDeckFeedback: jest.fn(),
}));
jest.mock('../ServerSlideCanvas', () => ({
  __esModule: true,
  default: () => null,
  ServerSlideSceneProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../SlideGenerationSetup', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: React.ReactNode }) => <div role='tooltip'>{children}</div>,
}));

const load = getDeckFeedback as jest.MockedFunction<typeof getDeckFeedback>;
const save = saveDeckFeedback as jest.MockedFunction<typeof saveDeckFeedback>;
const source = { pageId: 'page', title: '1', revision: '1', kind: 'document' as const, blocks: [], properties: [], warnings: [] };
const style = { id: '1', name: '1', description: '', color: '#000000', background: '#ffffff', font: '', footer: '', guidelines: '' };
const plan = {
  title: '1',
  slides: ['1', '2', '3'].map((id): Slide => ({ id, title: id, message: '', layout: 'title', points: [], sourceIds: [], notes: '', warnings: [] })),
};
const deck = (version: number) => ({ id: 'deck', version, plan, style, sourceRevision: '1', createdAt: '', source });
const scope = { workspaceId: 'workspace', pageId: 'page' };
const signedOut = () => new DOMException('Sign in again.', 'AbortError');

/** The finished deck, with the elements that MUI puts around it. */
const preview = (props: Partial<SlidesWorkflowProps> = {}) => (
  <div role='presentation' tabIndex={-1}>
    <div role='dialog'>
      <SlidesWorkflow
        snapshot={source} options={{ audience: '', instructions: '', includeProperties: false, allowWebSearch: false }} onOptions={jest.fn()}
        styles={[style]} style={style} onStyle={jest.fn()} plan={plan} activeDeck={deck(3)} scope={scope} stage='preview'
        onStage={jest.fn()} onGenerate={jest.fn()} onSource={jest.fn()} onStyles={jest.fn()} onUpgrade={jest.fn()}
        canGenerate sourceChanged={false} origin='1' {...props}
      />
    </div>
  </div>
);

/** An answer of the server that comes when the test wants it. */
function answer(request: typeof load | typeof save) {
  let settle!: { resolve: (value: DeckFeedback) => void; reject: (error: Error) => void };

  request.mockReturnValueOnce(new Promise((resolve, reject) => { settle = { resolve, reject }; }));
  return {
    give: (rating: DeckFeedback['rating'], version = 3) => act(async () => settle.resolve({ version, rating })),
    fail: (error: Error) => act(async () => settle.reject(error)),
  };
}

async function open(rating: DeckFeedback['rating']) {
  const stored = answer(load);
  const view = render(preview());

  await stored.give(rating);
  return view;
}

const row = () => screen.queryByRole('group', { name: 'Rate this presentation' });
const thumb = (name: 'Good' | 'Bad') => screen.getByRole<HTMLButtonElement>('button', { name: `${name} presentation` });
const pressed = () => screen.queryAllByRole('button', { pressed: true }).map((button) => button.getAttribute('aria-label'));
const label = () => screen.getByRole('status').textContent;

beforeEach(() => {
  load.mockReset().mockReturnValue(new Promise(() => undefined));
  save.mockReset().mockImplementation(async (_scope, _id, vote) => vote);
});

test('the member’s own vote on the shown version is pressed once it is known', async () => {
  const stored = answer(load);

  render(preview());
  expect(load).toHaveBeenCalledWith('workspace', 'deck', 3, expect.any(AbortSignal));
  expect(row()).toBeNull();
  await stored.give('down');
  expect(pressed()).toEqual(['Bad presentation']);
  expect(label()).toBe('Rate this presentation');
  expect(screen.getAllByRole('tooltip').map((tooltip) => tooltip.textContent)).toEqual(['Good presentation', 'Bad presentation']);
});

test('a vote shows at once and waits for the server, and can be changed and taken back', async () => {
  await open(null);
  expect(pressed()).toEqual([]);
  const votes: Array<['Good' | 'Bad', DeckFeedback['rating'], string[], string]> = [
    ['Good', 'up', ['Good presentation'], 'Thanks for your feedback'],
    ['Bad', 'down', ['Bad presentation'], 'Thanks for your feedback'],
    ['Bad', null, [], 'Rate this presentation'],
  ];

  for (const [name, rating, shown, text] of votes) {
    const saved = answer(save);

    fireEvent.click(thumb(name));
    expect(pressed()).toEqual(shown);
    expect([thumb('Good').disabled, thumb('Bad').disabled]).toEqual([true, true]);
    fireEvent.click(thumb('Good'));
    expect(save.mock.calls.splice(0)).toEqual([['workspace', 'deck', { version: 3, rating }]]);
    await saved.give(rating);
    expect(pressed()).toEqual(shown);
    expect([thumb('Good').disabled, thumb('Bad').disabled]).toEqual([false, false]);
    expect(label()).toBe(text);
  }
});

test('a vote that could not be saved gives way to the earlier one, and the next try starts without the failure', async () => {
  await open('up');
  const lost = answer(save);

  fireEvent.click(thumb('Bad'));
  expect(pressed()).toEqual(['Bad presentation']);
  await lost.fail(new PresentationAPIError('PERSISTENCE_UNAVAILABLE', 'PERSISTENCE_UNAVAILABLE', 503));
  expect(pressed()).toEqual(['Good presentation']);
  expect(label()).toBe('Couldn’t save your feedback. Try again.');
  expect(document.body.textContent).not.toContain('PERSISTENCE');

  const saved = answer(save);

  fireEvent.click(thumb('Bad'));
  expect(label()).toBe('Rate this presentation');
  await saved.give('down');
  expect(label()).toBe('Thanks for your feedback');
});

test.each([
  ['a server without votes hides the row', new PresentationAPIError('', '', 404), false],
  ['an outage still lets the member vote', new PresentationAPIError('', '', 503), true],
  ['a lost connection still lets the member vote', new PresentationAPIError('', 'TRANSPORT_ERROR', 0), true],
  ['an answer for somebody who has signed out is dropped', signedOut(), false],
])('%s', async (_case, error, visible) => {
  const stored = answer(load);

  render(preview());
  await stored.fail(error);
  expect(!!row()).toBe(visible);
  expect(pressed()).toEqual([]);
});

test.each([
  ['version', deck(4)],
  ['deck', { ...deck(3), id: 'other' }],
])('another %s starts from its own vote, and late answers for the earlier one change nothing', async (_case, next) => {
  const view = await open('up');
  const late = answer(save);

  fireEvent.click(thumb('Bad'));
  const stored = answer(load);

  view.rerender(preview({ activeDeck: next }));
  expect(row()).toBeNull();
  await late.fail(new Error());
  await stored.give(null, next.version);
  expect(pressed()).toEqual([]);
  expect(label()).toBe('Rate this presentation');
  fireEvent.click(thumb('Good'));
  expect(save).toHaveBeenLastCalledWith('workspace', next.id, { version: next.version, rating: 'up' });
  await act(async () => undefined);
  expect(pressed()).toEqual(['Good presentation']);
});

test('a vote whose member has signed out meanwhile reports no failure', async () => {
  await open(null);
  const dropped = answer(save);

  fireEvent.click(thumb('Good'));
  await dropped.fail(signedOut());
  expect(label()).toBe('Rate this presentation');
});

test('closing the dialog stops the question for the vote', () => {
  const { unmount } = render(preview());

  unmount();
  expect(load.mock.calls[0][3]?.aborted).toBe(true);
});

test.each<[string, Partial<SlidesWorkflowProps>]>([
  ['the settings', { stage: 'setup' }],
  ['the lab', { lab: true }],
  ['a deck that is not saved', { activeDeck: undefined }],
  ['a deck without a workspace', { scope: undefined }],
])('%s cannot be rated', (_view, props) => {
  render(preview(props));
  expect(load).not.toHaveBeenCalled();
});

test('the full-screen presenter has no votes', async () => {
  const stored = answer(load);

  render(preview({ initialAction: 'present' }));
  await stored.give('up');
  expect(document.querySelectorAll('.ps-feedback')).toHaveLength(1);
  expect(document.querySelector('.ps-presenter .ps-feedback')).toBeNull();
});

test('the arrow keys change slides after a vote', async () => {
  const { container } = await open(null);
  const saved = answer(save);

  fireEvent.click(thumb('Good'), { detail: 1 });
  // MUI moves the focus here while the clicked button is disabled.
  fireEvent.keyDown(container.firstElementChild!, { key: 'ArrowRight' });
  expect(screen.getByText('2 / 3')).toBeTruthy();
  await saved.give('up');
  fireEvent.keyDown(thumb('Good'), { key: 'ArrowRight' });
  expect(screen.getByText('3 / 3')).toBeTruthy();
});

test.each([
  ['a vote by keyboard gets its focus back', 0, 'dialog', 'Good presentation'],
  ['a member who has moved on keeps their place', 0, 'Next slide', 'Next slide'],
  // Focus would open the tooltip of the button again.
  ['a vote by mouse leaves the focus alone', 1, 'dialog', 'dialog'],
])('%s', async (_case, detail, meanwhile, focused) => {
  const { container } = await open(null);
  const dialog = container.firstElementChild as HTMLElement;
  const saved = answer(save);

  fireEvent.click(thumb('Good'), { detail });
  // MUI moves the focus to the dialog while the clicked button is disabled.
  act(() => (meanwhile === 'dialog' ? dialog : screen.getByRole('button', { name: meanwhile })).focus());
  await saved.give('up');
  expect(document.activeElement).toBe(focused === 'dialog' ? dialog : screen.getByRole('button', { name: focused }));
});

test('the row has its texts from the locale files', async () => {
  await i18next.changeLanguage(MARKED_LANGUAGE);
  const stored = answer(load);

  render(preview());
  await stored.give(null);
  expect(untranslated()).toEqual([]);
  const lost = answer(save);

  fireEvent.click(screen.getByRole('button', { name: /Good/ }));
  await lost.fail(new Error('technical'));
  expect(untranslated()).toEqual([]);
  await act(async () => { await i18next.changeLanguage('en'); });
});
