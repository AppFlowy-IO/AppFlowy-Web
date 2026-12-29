import './init-presentation-i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { assessPresentation } from '../presentation-client';
import { AUTOMATIC_STYLE } from '../automatic-style';
import SlideGenerationSetup from '../SlideGenerationSetup';

import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { GenerationOptions } from '../types';

jest.mock('../presentation-client', () => ({ assessPresentation: jest.fn() }));

const upgrade = jest.fn();
const generate = jest.fn();
const openCached = jest.fn();
const prepare = jest.fn();

function Setup({ remaining = 4, cached = false, prepareSource = false, isPro = false }: { remaining?: number; cached?: boolean; prepareSource?: boolean; isPro?: boolean }) {
  const [options, setOptions] = useState<GenerationOptions>({ designMode: 'auto',
    audience: '', instructions: 'Keep this instruction', allowWebSearch: false, includeProperties: false });
  const props = {
    snapshot: { pageId: 'page', revision: 'revision', title: 'Source', blocks: [], properties: [], serverSource: {} },
    options, onOptions: setOptions, style: AUTOMATIC_STYLE, styles: [], onStyle: jest.fn(),
    canGenerate: remaining > 0, canAssess: remaining > 0, remainingSlides: remaining, isPro,
    onUpgrade: upgrade, onGenerate: generate,
    onPrepareGeneration: prepareSource ? prepare : undefined,
    reuse: { available: cached, checking: false, onOpen: openCached },
  } as unknown as SlidesWorkflowProps;

  return <><output aria-label='Saved instructions'>{options.instructions}</output><SlideGenerationSetup props={props} scope={{ workspaceId: 'workspace', pageId: 'page' }} /></>;
}

async function settle() { await act(async () => { await jest.advanceTimersByTimeAsync(500); }); }

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.mocked(assessPresentation).mockResolvedValue({ assessment: { condition: 'clear', recommendedSlideCount: 4 } } as never);
  prepare.mockResolvedValue({ pageId: 'page', revision: 'revision', serverSource: {} });
});
afterEach(() => jest.useRealTimers());

test('a positive allowance leaves the requested length to the server', async () => {
  render(<Setup />);
  await settle();
  expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Upgrade workspace' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Generate presentation' }));
  await settle();
  expect(generate).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status', { name: 'Saved instructions' }).textContent).toBe('Keep this instruction');
});

test('zero slides does not gate opening a reusable result or spend another generation', async () => {
  render(<Setup remaining={0} cached />);
  await settle();
  expect(screen.queryByRole('button', { name: 'Upgrade to Pro' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Upgrade workspace' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Open presentation' }));
  await settle();
  expect(openCached).toHaveBeenCalledTimes(1);
  expect(generate).not.toHaveBeenCalled();
  expect(assessPresentation).not.toHaveBeenCalled();
});

test('zero slides makes workspace upgrade the primary action without requesting analysis', async () => {
  render(<Setup remaining={0} prepareSource />);
  await settle();
  expect(screen.getByText('Slide limit reached')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Upgrade workspace' }));
  expect(upgrade).toHaveBeenCalledTimes(1);
  expect(prepare).not.toHaveBeenCalled();
  expect(assessPresentation).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

test('an exhausted allowance never asks the user to search for an already-checked saved result', async () => {
  render(<Setup remaining={0} prepareSource />);
  await settle();
  expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Find saved presentation' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Upgrade workspace' }));
  expect(upgrade).toHaveBeenCalledTimes(1);
  expect(assessPresentation).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

test('switching away from an oversized template restores generation for the allowed design', async () => {
  render(<Setup remaining={100} />);
  fireEvent.click(screen.getByRole('button', { name: 'Import template', exact: true }));
  const file = Object.defineProperty(new File(['pptx'], 'large.pptx'), 'size', { value: 6 * 1024 * 1024 });

  fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [file] } });
  expect(screen.getByRole('button', { name: 'Upgrade workspace' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Let AI choose' }));
  await settle();
  expect(screen.queryByRole('button', { name: 'Upgrade workspace' })).toBeNull();
  expect(screen.queryByText('The Free plan allows PowerPoint templates up to 5 MB.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Generate presentation' }));
  await settle();
  expect(generate).toHaveBeenCalledTimes(1);
});

test('updated plan access clears an earlier server upgrade denial', async () => {
  jest.mocked(assessPresentation).mockRejectedValueOnce(Object.assign(new Error('Upgrade required'), { status: 402 }));
  const view = render(<Setup remaining={100} />);

  fireEvent.click(screen.getByRole('button', { name: 'Generate presentation' }));
  await settle();
  expect(screen.getByRole('button', { name: 'Upgrade workspace' })).toBeTruthy();
  view.rerender(<Setup remaining={100} isPro />);
  await settle();
  expect(screen.queryByRole('button', { name: 'Upgrade workspace' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Generate presentation' }));
  await settle();
  expect(generate).toHaveBeenCalledTimes(1);
});
