import { act, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import * as React from 'react';

import { analyzePresentationTemplate, importPresentationTemplate, assessPresentation, getStyleAsset, reviewPresentationTemplate } from '../presentation-client';
import { AUTOMATIC_STYLE } from '../automatic-style';
import { reviewedStyleToStyle } from '../server-adapter';
import SlideGenerationSetup from '../SlideGenerationSetup';

import { templateLook } from './fixtures/template-look';
import { MARKED_LANGUAGE, untranslated } from './marked-language';

import type { Theme } from '../server-contract';
import type { SlidesWorkflowProps } from '../SlidesWorkflow';
import type { PresentationStyle } from '../types';

jest.mock('../presentation-client', () => ({
  analyzePresentationTemplate: jest.fn(), assessPresentation: jest.fn(), getStyleAsset: jest.fn(), importPresentationTemplate: jest.fn(),
  reviewPresentationTemplate: jest.fn(),
}));
jest.mock('../PresentationSettingsDropdown', () => ({
  __esModule: true,
  default: ({ label, value, options, onValueChange, disabled }: {
    label: string; value: string; options: { value: string; label: string }[];
    onValueChange: (value: string) => void; disabled: boolean;
  }) => <label>{label}<select aria-label={label} value={value} disabled={disabled}
    onChange={(event) => onValueChange(event.target.value)}>
    {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select></label>,
}));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => children,
  TooltipTrigger: ({ children }: { children: React.ReactNode }) => children,
  TooltipContent: () => null,
}));

const theme: Theme = {
  id: 'builtin', name: 'Built-in', description: '', color: '#123456', background: '#ffffff',
  textColor: '#111111', font: 'Arial', bodyFont: 'Arial', footer: '', palette: [], guidelines: '',
};
const saved = reviewedStyleToStyle({
  reference: { id: 'brand', version: 2 }, theme: { ...theme, name: 'Brand template' },
  analysis: { name: 'Brand', description: 'A calm teal theme.', guidelines: 'Use spacious headings.' },
  templateSlides: [{ id: 'slide', title: 'Layout', text: '', textSlots: {}, elements: [] }],
});
const pending = reviewedStyleToStyle({ ...saved.serverStyle!, reference: { id: 'draft', version: 1 } }, true);
const selected = jest.fn();

function Setup({ initialStyle = AUTOMATIC_STYLE, styles = [saved, pending], title = 'Source', ...plan }: {
  initialStyle?: PresentationStyle; styles?: PresentationStyle[]; title?: string;
} & Partial<Pick<SlidesWorkflowProps, 'maxTemplateBytes' | 'companyStyles' | 'remainingSlides'>>) {
  const [style, setStyle] = React.useState(initialStyle);
  const [options, setOptions] = React.useState({
    designMode: 'template' as const, slideCountMode: 'auto' as const, slideCount: 6,
    audience: '', instructions: '', allowWebSearch: false, includeProperties: false,
  });
  const props = {
    snapshot: { pageId: 'page', revision: 'revision', title, blocks: [], properties: [], serverSource: {} },
    options, onOptions: setOptions, style, styles,
    onStyle: (next: PresentationStyle) => { selected(next); setStyle(next); },
    canGenerate: true, remainingSlides: 100, maxSlides: 100, onGenerate: jest.fn(), ...plan,
  } as unknown as SlidesWorkflowProps;

  return <SlideGenerationSetup props={props} scope={{ workspaceId: 'workspace', pageId: 'page' }} />;
}

const settle = async () => {
  await act(async () => undefined);
  await act(async () => { await jest.advanceTimersByTimeAsync(500); });
};

const choose = (id: string) => fireEvent.change(screen.getByLabelText('Saved templates'), { target: { value: id } });
const generate = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Generate presentation' });

beforeEach(async () => {
  await i18next.changeLanguage('en');
  jest.useFakeTimers();
  jest.clearAllMocks();
  jest.mocked(assessPresentation).mockResolvedValue({ assessment: { condition: 'clear', recommendedSlideCount: 6 } } as never);
});
afterEach(() => jest.useRealTimers());

test.each([5, 50])('enforces the %i MB upload allowance before upload or analysis, allowing the exact boundary', async (megabytes) => {
  const limit = megabytes * 1024 * 1024;
  const file = (size: number) => Object.defineProperty(new File(['pptx'], 'brand.pptx'), 'size', { value: size });

  jest.mocked(importPresentationTemplate).mockResolvedValueOnce(pending);
  jest.mocked(analyzePresentationTemplate).mockResolvedValueOnce(pending);
  render(<Setup maxTemplateBytes={limit} />);
  expect(screen.getByText(`.pptx or .potx · up to ${megabytes} MB`)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [file(limit + 1)] } });
  await settle();
  expect(screen.getByText(megabytes === 5
    ? 'The Free plan allows PowerPoint templates up to 5 MB.'
    : 'Choose a PowerPoint template up to 50 MB.')).toBeTruthy();
  expect(importPresentationTemplate).not.toHaveBeenCalled();
  expect(analyzePresentationTemplate).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [file(limit)] } });
  await settle();
  expect(importPresentationTemplate).toHaveBeenCalledTimes(1);
  expect(analyzePresentationTemplate).toHaveBeenCalledTimes(1);
  expect(screen.getByLabelText('AI theme analysis')).toBeTruthy();
});

test('self-host uploads above 50 MB reach analysis and show no size cap', async () => {
  const file = Object.defineProperty(new File(['pptx'], 'large.pptx'), 'size', { value: 51 * 1024 * 1024 });

  jest.mocked(importPresentationTemplate).mockResolvedValueOnce(pending);
  jest.mocked(analyzePresentationTemplate).mockResolvedValueOnce(pending);
  render(<Setup maxTemplateBytes={null} />);
  expect(screen.getByText('.pptx or .potx')).toBeTruthy();
  expect(screen.queryByText(/up to .* MB/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [file] } });
  await settle();
  expect(importPresentationTemplate).toHaveBeenCalledWith(expect.anything(), file, expect.any(AbortSignal));
  expect(analyzePresentationTemplate).toHaveBeenCalledTimes(1);
});

test.each([['with', templateLook], ['without', undefined]])('the import and the review of a template %s pages have their texts from the locale files', async (_, look) => {
  const analyzed = {
    ...pending, name: '青', templateName: '青', company: true,
    compatibilityWarnings: [
      '図', general,
      'Imported text is reference content, not evidence for new claims. Review detected tokens, artwork and text slots before saving.',
    ],
    serverStyle: {
      ...pending.serverStyle!, look, analysis: { name: '青', description: '静か', guidelines: '余白' },
      templateSlides: [{ ...pending.serverStyle!.templateSlides[0], title: '表紙' }],
    },
  };
  const uploaded = { ...analyzed, id: 'upload', serverStyle: { ...analyzed.serverStyle, analysis: undefined } };
  const upload = (size: number) => fireEvent.change(screen.getByLabelText(/Import presentation template/), {
    target: { files: [Object.defineProperty(new File(['pptx'], 'brand.pptx'), 'size', { value: size })] },
  });
  const limit = 50 * 1024 * 1024;
  let failAnalysis!: (reason: Error) => void;

  jest.mocked(importPresentationTemplate).mockResolvedValueOnce(uploaded);
  jest.mocked(analyzePresentationTemplate).mockImplementationOnce(() => new Promise((_resolve, reject) => { failAnalysis = reject; }));
  await i18next.changeLanguage(MARKED_LANGUAGE);
  render(<Setup title='頁' styles={[analyzed]} maxTemplateBytes={limit} remainingSlides={0} companyStyles={false} />);
  await settle();
  expect(untranslated()).toEqual([]);
  upload(limit + 1);
  await settle();
  expect(untranslated()).toEqual([]);
  upload(limit);
  await settle();
  expect(screen.getByText(/Analyzing template theme/)).toBeTruthy();
  expect(untranslated()).toEqual([]);
  await act(async () => failAnalysis(new Error('失敗')));
  expect(screen.getByRole('button', { name: /Analyze theme/ })).toBeTruthy();
  expect(untranslated()).toEqual([]);
  fireEvent.change(screen.getByLabelText(/Saved templates/), { target: { value: analyzed.id } });
  await settle();
  expect(screen.getByLabelText(/AI theme analysis/)).toBeTruthy();
  expect(untranslated()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: /Use this template/ }));
  await settle();
  expect(screen.getByText(/company style/)).toBeTruthy();
  expect(untranslated()).toEqual([]);
});

test('selects a saved reviewed template without uploading or reviewing it again', async () => {
  render(<Setup />);
  await settle();
  expect(assessPresentation).not.toHaveBeenCalled();
  expect(generate().disabled).toBe(true);
  choose(saved.id);
  await settle();
  expect(selected).toHaveBeenLastCalledWith(saved);
  expect(assessPresentation).not.toHaveBeenCalled();
  fireEvent.click(generate());
  await settle();
  expect(assessPresentation).toHaveBeenCalledWith(expect.objectContaining({ style: saved }), expect.any(AbortSignal));
  expect(reviewPresentationTemplate).not.toHaveBeenCalled();
  expect(generate().disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Remove template' }));
  await settle();
  expect(selected).toHaveBeenLastCalledWith(AUTOMATIC_STYLE);
  expect(screen.getByLabelText('Import presentation template')).toBeTruthy();
  expect(generate().disabled).toBe(true);
});

test('requires review for a saved unfinished upload and keeps it recoverable after a failed save', async () => {
  render(<Setup />);
  choose(pending.id);
  await settle();
  expect(assessPresentation).not.toHaveBeenCalled();
  expect(generate().disabled).toBe(true);
  jest.mocked(reviewPresentationTemplate).mockRejectedValueOnce(new Error('Save unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Use this template' }));
  await settle();
  expect(screen.getByText('Save unavailable')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry analysis' })).toBeNull();
  expect(selected).not.toHaveBeenCalled();
  const approved = { ...pending, requiresReview: false, reviewed: true, serverVersion: 2,
    serverStyle: { ...pending.serverStyle!, reference: { id: pending.id, version: 2 } } };

  jest.mocked(reviewPresentationTemplate).mockResolvedValueOnce(approved);
  fireEvent.click(screen.getByRole('button', { name: 'Use this template' }));
  await settle();
  expect(selected).toHaveBeenLastCalledWith(approved);
  expect(generate().disabled).toBe(false);
});

test('restored unreviewed selections cannot generate and can still be reviewed', async () => {
  render(<Setup initialStyle={pending} />);
  await settle();
  expect(assessPresentation).not.toHaveBeenCalled();
  expect(generate().disabled).toBe(true);
  expect(screen.getByRole('button', { name: 'Use this template' })).toBeTruthy();
});

test('switching from a saved template to automatic design clears its reference', async () => {
  render(<Setup initialStyle={saved} />);
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Let AI choose' }));
  await settle();
  expect(selected).toHaveBeenLastCalledWith(AUTOMATIC_STYLE);
  expect(assessPresentation).not.toHaveBeenCalled();
  fireEvent.click(generate());
  await settle();
  expect(assessPresentation).toHaveBeenLastCalledWith(expect.objectContaining({ style: AUTOMATIC_STYLE }), expect.any(AbortSignal));
});

test('older reviewed templates can still be edited without requiring a new AI analysis', async () => {
  const legacy = { ...saved, serverStyle: { ...saved.serverStyle!, analysis: undefined } };

  render(<Setup initialStyle={legacy} styles={[legacy]} />);
  fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'Updated legacy brand' } });
  await settle();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Use this template' }).disabled).toBe(false);
  expect(screen.queryByRole('button', { name: 'Analyze theme with AI' })).toBeNull();
  expect(analyzePresentationTemplate).not.toHaveBeenCalled();
});


test('upload analyzes the theme, shows its result and requires review before selection', async () => {
  const raw = { ...pending, serverStyle: { ...pending.serverStyle!, analysis: undefined } };
  let finish!: (value: PresentationStyle) => void;

  jest.mocked(importPresentationTemplate).mockResolvedValueOnce(raw);
  jest.mocked(analyzePresentationTemplate).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  render(<Setup />);
  fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [new File(['pptx'], 'brand.pptx')] } });
  await settle();
  expect(screen.getByRole('status').textContent).toContain('Analyzing template theme with AI');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Use this template' }).disabled).toBe(true);
  expect(selected).not.toHaveBeenCalled();
  await act(async () => finish(pending));
  expect(screen.getByLabelText('AI theme analysis').textContent).toContain('A calm teal theme.');
  expect(analyzePresentationTemplate).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace' }), raw, expect.any(AbortSignal));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Use this template' }).disabled).toBe(false);
  expect(generate().disabled).toBe(true);
});

test.each(['Analyze theme with AI', 'Retry analysis'])('%s retries the current upload and a late result cannot replace another design', async (action) => {
  const raw = { ...pending, serverStyle: { ...pending.serverStyle!, analysis: undefined } };

  jest.mocked(importPresentationTemplate).mockResolvedValueOnce(raw);
  jest.mocked(analyzePresentationTemplate).mockRejectedValueOnce(new Error('Analysis unavailable'));
  render(<Setup />);
  fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [new File(['pptx'], 'brand.pptx')] } });
  await settle();
  expect(screen.getByText('Analysis unavailable')).toBeTruthy();
  expect(screen.getByLabelText('Template name')).toBeTruthy();
  let finish!: (value: PresentationStyle) => void;

  jest.mocked(analyzePresentationTemplate).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: action }));
  await settle();
  expect(analyzePresentationTemplate).toHaveBeenCalledTimes(2);
  const signal = jest.mocked(analyzePresentationTemplate).mock.calls.at(-1)![2]!;

  fireEvent.click(screen.getByRole('button', { name: 'Let AI choose' }));
  expect(signal.aborted).toBe(true);
  await act(async () => finish(pending));
  expect(screen.queryByLabelText('AI theme analysis')).toBeNull();
  expect(importPresentationTemplate).toHaveBeenCalledTimes(1);
  expect(selected).not.toHaveBeenCalledWith(pending);
});

test('names the slides whose order a deck on a similar topic follows', async () => {
  const slides = ['Welcome', ' ', 'Next steps'].map((title, index) => ({ ...saved.serverStyle!.templateSlides[0], id: `slide-${index}`, title }));

  render(<Setup initialStyle={{ ...saved, serverStyle: { ...saved.serverStyle!, templateSlides: slides } }} />);
  await settle();
  const list = screen.getByText('Detected slide sequence').closest('details')!;

  expect(Array.from(list.querySelectorAll('li'), (item) => item.textContent)).toEqual(['Welcome', 'Next steps']);
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Follow the order of its slides when the topics are similar' }).checked).toBe(true);
});

test.each([
  ['those of the content page', templateLook, ['#1f5fa8', '#fdfbf7', '#1b2430', 'Georgia', 'Verdana']],
  ['neutral ones without pages', undefined, ['#20242b', '#ffffff', '#20242b', 'Arial', 'Arial']],
])('a file without colors and fonts gets %s, and the form shows what it saves', async (_, look, design) => {
  const open = { ...pending.serverStyle!.theme, color: '', background: '', textColor: '', font: '', bodyFont: '' };
  const plain = look && { ...look, content: { ...look.content, art: undefined } };
  const upload = reviewedStyleToStyle({ ...pending.serverStyle!, look: plain, theme: open }, true);
  const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name).value;

  jest.mocked(reviewPresentationTemplate).mockResolvedValueOnce(saved);
  render(<Setup styles={[upload]} />);
  choose(upload.id);
  await settle();
  expect([
    field('Template accent color'), field('Template background color'), field('Template text color'),
    field('Template heading font'), field('Template body font'),
  ]).toEqual(design);
  fireEvent.click(screen.getByRole('button', { name: 'Use this template' }));
  await settle();
  const { theme: sent } = jest.mocked(reviewPresentationTemplate).mock.calls[0][1].serverStyle!;

  expect([sent.color.toLowerCase(), sent.background.toLowerCase(), sent.textColor.toLowerCase(), sent.font, sent.bodyFont]).toEqual(design);
});

test('a template that could not be read can be used or removed, but not saved without its slides', async () => {
  render(<Setup initialStyle={{ ...saved, serverStyle: { ...saved.serverStyle!, templateSlides: [] } }} />);
  await settle();
  expect(screen.getByText('Brand template', { selector: 'strong' })).toBeTruthy();
  expect(screen.queryByLabelText('Template name')).toBeNull();
  expect(screen.queryByText(/supported layout/)).toBeNull();
  expect(generate().disabled).toBe(false);
  choose(pending.id);
  expect(screen.getByLabelText('Template name')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove template' }));
  expect(selected).toHaveBeenLastCalledWith(AUTOMATIC_STYLE);
});

const general = 'Font files are not embedded; unavailable fonts require a reviewed fallback.';
const notes = () => screen.getByText('Import notes').closest('details')!;

describe('import notes', () => {
  const loss = 'Slide 3 animations, transitions or active media are not preserved.';

  test('open by themselves for a new template that lost something, until it is approved', async () => {
    const upload = { ...pending, compatibilityWarnings: [general, loss] };

    jest.mocked(reviewPresentationTemplate).mockResolvedValueOnce({ ...upload, requiresReview: false, reviewed: true });
    render(<Setup styles={[upload]} />);
    choose(upload.id);
    await settle();
    expect(notes().open).toBe(true);
    expect(Array.from(notes().querySelectorAll('li'), (item) => item.textContent)).toEqual([
      loss, i18next.t('presentation.template.fontFallback'),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Use this template' }));
    await settle();
    expect(notes().open).toBe(false);
  });

  test('stay closed when they only say what is true for every file', async () => {
    render(<Setup initialStyle={{ ...pending, compatibilityWarnings: [general] }} />);
    await settle();
    expect(notes().open).toBe(false);
  });
});

describe('the pages of a template', () => {
  const version = (style: PresentationStyle, number: number, look = templateLook) =>
    ({ ...style, serverVersion: number, serverStyle: { ...style.serverStyle!, look, reference: { id: style.id, version: number } } });
  const upload = async () => {
    fireEvent.change(screen.getByLabelText('Import presentation template'), { target: { files: [new File(['potx'], 'brand.potx')] } });
    await settle();
  };

  const page = (name: string) => screen.getByText(name).closest('figure')!;
  const color = (name: string) => page(name).querySelector('div')!.style.backgroundColor;
  const picture = (name: string) => page(name).querySelector('img')?.getAttribute('src');
  const png = () => new Blob(['png'], { type: 'image/png' });
  const [navy, cream] = ['rgb(18, 36, 58)', 'rgb(253, 251, 247)'];

  beforeEach(() => {
    let urls = 0;

    URL.createObjectURL = jest.fn(() => `blob:page-${++urls}`);
    URL.revokeObjectURL = jest.fn();
    jest.mocked(getStyleAsset).mockImplementation(async () => png());
  });

  test('stand in the dialog as soon as the file is read, and are read once for the whole review', async () => {
    let finish!: (value: PresentationStyle) => void;
    const analyzed = version(pending, 2);

    jest.mocked(importPresentationTemplate).mockResolvedValueOnce(version({ ...pending, serverStyle: { ...pending.serverStyle!, analysis: undefined } }, 1));
    jest.mocked(analyzePresentationTemplate).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    jest.mocked(reviewPresentationTemplate).mockResolvedValueOnce({ ...version(pending, 3), requiresReview: false, reviewed: true });
    const { unmount } = render(<Setup />);

    await upload();
    expect(screen.getByText('Analyzing template theme with AI…')).toBeTruthy();
    expect(screen.getByText('New slides are designed on these pages. Review the colors and fonts.')).toBeTruthy();
    expect(screen.queryByText(/supported layout/)).toBeNull();
    const pictures = () => ['Opening', 'Content', 'Closing'].map(picture);

    // The opening and the closing page of this file share a picture.
    expect(pictures()).toEqual(['blob:page-1', 'blob:page-2', 'blob:page-1']);
    await act(async () => finish(analyzed));
    fireEvent.click(screen.getByRole('button', { name: 'Use this template' }));
    await settle();
    expect(selected).toHaveBeenCalledTimes(1);
    expect(pictures()).toEqual(['blob:page-1', 'blob:page-2', 'blob:page-1']);
    expect(jest.mocked(getStyleAsset).mock.calls.map(([scope, reference, art]) => [scope, reference, art])).toEqual([
      [expect.objectContaining({ workspaceId: 'workspace' }), { id: 'draft', version: 1 }, templateLook.opening.art],
      [expect.objectContaining({ workspaceId: 'workspace' }), { id: 'draft', version: 1 }, templateLook.content.art],
    ]);
    unmount();
    expect(jest.mocked(URL.revokeObjectURL).mock.calls).toEqual([['blob:page-1'], ['blob:page-2']]);
  });

  test('have their plain color without a picture, while it loads, and when it cannot be read', async () => {
    const { art: _none, ...plain } = templateLook.closing;
    let refuse!: (reason: Error) => void;

    jest.mocked(getStyleAsset).mockImplementation((_scope, _reference, { revision }) => revision === 'cover'
      ? new Promise((_resolve, reject) => { refuse = reject; }) : Promise.resolve(new Blob(['<svg/>'], { type: 'image/svg+xml' })));
    render(<Setup initialStyle={version(saved, 2, { ...templateLook, closing: plain })} />);
    await settle();
    const empty = () => {
      expect(['Opening', 'Content', 'Closing'].map(color)).toEqual([navy, cream, navy]);
      expect(document.querySelectorAll('figure img')).toHaveLength(0);
    };

    empty();
    await act(async () => refuse(new Error('This presentation or template is no longer available.')));
    empty();
    // The design is approved, so nothing stops the member from using it, and nothing tells about a failure.
    expect(screen.queryByText(/no longer available/)).toBeNull();
    expect(generate().disabled).toBe(false);
  });

  test.each([
    ['is a picture', templateLook, ['Template accent color']],
    ['has a plain color', { ...templateLook, content: { ...templateLook.content, art: undefined } }, ['Template accent color', 'Template background color', 'Template text color']],
  ])('leave only the colors that change something when the content page %s', async (_, look, colors) => {
    render(<Setup initialStyle={version(saved, 2, look)} />);
    await settle();
    expect(Array.from(document.querySelectorAll('input[type=color]'), (input) => input.getAttribute('aria-label'))).toEqual(colors);
  });

  test('show a changed background before it is saved, unless they have a picture or a color of their own', async () => {
    const { opening, content } = templateLook;
    const colors = () => ['Opening', 'Content', 'Closing'].map(color);
    const style = version(saved, 2, {
      ...templateLook, opening: { ...opening, art: undefined }, content: { ...content, art: undefined }, closing: content,
    });

    render(<Setup initialStyle={{ ...style, background: content.direction.paper }} />);
    await settle();
    expect(colors()).toEqual([navy, cream, cream]);
    fireEvent.change(screen.getByLabelText('Template background color'), { target: { value: '#ffe9d6' } });
    expect(colors()).toEqual([navy, 'rgb(255, 233, 214)', cream]);
  });

  test('are enough for a template without sample slides, which has no order to follow', async () => {
    const style = version(saved, 2);

    render(<Setup initialStyle={{ ...style, serverStyle: { ...style.serverStyle, templateSlides: [] } }} />);
    await settle();
    expect(page('Content')).toBeTruthy();
    expect(screen.queryByText('Detected slide sequence')).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(generate());
    await settle();
    expect(assessPresentation).toHaveBeenCalledTimes(1);
  });

  test('come from the chosen template', async () => {
    const other = { ...version(saved, 1), id: 'other', name: 'Other template' };

    render(<Setup initialStyle={version(saved, 2)} styles={[version(saved, 2), other]} />);
    await settle();
    choose('other');
    await settle();
    expect(['Opening', 'Content', 'Closing'].map(picture)).toEqual(['blob:page-3', 'blob:page-4', 'blob:page-3']);
  });

  const layouts = /1 supported layout · Review the colors and fonts./;
  const again = 'Import the file again to get new slides on the template’s real design.';

  test('are missing in a template that was imported before, so the dialog asks for the file once more', async () => {
    render(<Setup initialStyle={{ ...saved, compatibilityWarnings: [general] }} />);
    await settle();
    expect(screen.getByText(layouts)).toBeTruthy();
    expect(screen.getByText(again)).toBeTruthy();
    expect(getStyleAsset).not.toHaveBeenCalled();
  });

  test('are unknown to an older server, so the dialog does not ask for the file once more', async () => {
    const imported = { ...pending, compatibilityWarnings: [general], justImported: true };
    const expectLayouts = () => {
      expect(screen.getByText(layouts)).toBeTruthy();
      expect(screen.queryByText(again)).toBeNull();
    };

    jest.mocked(importPresentationTemplate).mockResolvedValueOnce(imported);
    jest.mocked(analyzePresentationTemplate).mockResolvedValueOnce(imported);
    jest.mocked(reviewPresentationTemplate).mockResolvedValueOnce({ ...imported, requiresReview: false, reviewed: true });
    // This server sends no notes with a saved template, only in the answer to the upload.
    render(<Setup initialStyle={saved} />);
    await settle();
    expectLayouts();
    fireEvent.click(screen.getByRole('button', { name: 'Remove template' }));
    await upload();
    expect(notes()).toBeTruthy();
    expectLayouts();
    fireEvent.click(screen.getByRole('button', { name: 'Use this template' }));
    await settle();
    expectLayouts();
  });

  test.each([
    [
      'The pages of this template could not be drawn. New slides will fill its sample slides instead.',
      'presentation.template.previewUnavailable',
    ],
    [
      'The server was busy and could not draw the pages of this template. New slides will fill its sample slides until you import the file again.',
      'presentation.template.previewBusy',
    ],
  ] as const)('show the translated reason below the template name, also after a reload: %s', async (reason, key) => {
    const imported = { ...pending, compatibilityWarnings: [general, reason], justImported: true };
    const expectReason = () => {
      expect(screen.getByText(i18next.t(key)).closest('details')).toBeNull();
      expect(screen.queryByText(layouts)).toBeNull();
      expect(screen.queryByText(again)).toBeNull();
      expect(Array.from(notes().querySelectorAll('li'), (item) => item.textContent)).toEqual([
        i18next.t('presentation.template.fontFallback'),
      ]);
      expect(notes().open).toBe(false);
    };

    jest.mocked(importPresentationTemplate).mockResolvedValueOnce(imported);
    jest.mocked(analyzePresentationTemplate).mockResolvedValueOnce(imported);
    const { unmount } = render(<Setup />);

    await upload();
    expectReason();
    unmount();
    render(<Setup initialStyle={{ ...saved, compatibilityWarnings: [general, reason] }} />);
    await settle();
    expectReason();
  });
});
