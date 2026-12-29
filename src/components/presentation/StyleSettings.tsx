import { Check, Palette, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import DeleteTemplateConfirm from './DeleteTemplateConfirm';
import { analyzePresentationTemplate, importPresentationTemplate, reviewPresentationStyle } from './presentation-client';
import { presentationMessage } from './presentation-errors';
import { presentationUpgradeRequired, templateUploadHint, templateUploadSizeMessage } from './presentation-policy';
import PresentationPaywall from './PresentationPaywall';
import SlideCanvas from './SlideCanvas';
import { LAYOUTS, type PresentationStyle } from './types';
import { Action, Notice } from './ui';

import type { PresentationScope, Theme } from './server-contract';

/** Reviews server-owned templates; this screen never creates a local company-style authority. */
export default function StyleSettings({
  styles,
  onChange,
  editable = true,
  scope,
  maxTemplateBytes = 5 * 1024 * 1024,
  companyStyles,
  isPro,
  onUpgrade,
  onStatusRefresh,
}: {
  styles: PresentationStyle[];
  onChange: (styles: PresentationStyle[]) => void | Promise<void>;
  editable?: boolean;
  scope: Pick<PresentationScope, 'workspaceId'>;
  maxTemplateBytes?: number | null;
  companyStyles?: boolean;
  isPro?: boolean;
  onUpgrade?: () => void;
  onStatusRefresh?: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<PresentationStyle>();
  const [status, setStatus] = useState('');
  const [upgradeRequired, setUpgradeRequired] = useState(false);
  const [layout, setLayout] = useState<(typeof LAYOUTS)[number]>('title');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController>();
  const root = useRef<HTMLDivElement>(null);
  const [toDelete, setToDelete] = useState<PresentationStyle>();
  const deleteButton = useRef<HTMLButtonElement>();

  useEffect(() => {
    setDraft(undefined);
    setToDelete(undefined);
    setStatus('');
    setUpgradeRequired(false);
    setBusy(false);
    return () => {
      request.current?.abort();
      request.current = undefined;
    };
  }, [scope.workspaceId]);

  // A color input shows black for a color the template does not define. Save what it shows.
  const textColor = draft?.serverStyle?.theme.textColor || '#000000';

  const updateTheme = (patch: Partial<Theme>) =>
    setDraft((current) =>
      current?.serverStyle
        ? {
            ...current,
            ...patch,
            serverStyle: { ...current.serverStyle, theme: { ...current.serverStyle.theme, ...patch } },
          }
        : current
    );

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (!editable || request.current || !scope.workspaceId) return;
    const controller = new AbortController();

    request.current = controller;
    setBusy(true);
    setStatus('');
    setUpgradeRequired(false);
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus(error instanceof Error ? error.message : 'Unable to update the style.');
        setUpgradeRequired(presentationUpgradeRequired(error));
      }
    } finally {
      if (request.current === controller) {
        if (!controller.signal.aborted) void onStatusRefresh?.();
        request.current = undefined;
        setBusy(false);
      }
    }
  }

  const save = () =>
    run(async (signal) => {
      if (!draft?.serverStyle || !draft.serverVersion) return;
      if (companyStyles === false) {
        setStatus(presentationMessage('companyStyleNeedsPro'));
        setUpgradeRequired(true);
        return;
      }

      if (!draft.name.trim() || ![draft.color, draft.background, textColor].every((color) => /^#[\da-f]{6}$/i.test(color))) {
        setStatus('Enter a style name and valid six-digit colors.');
        return;
      }

      const candidate = {
        ...draft,
        name: draft.name.trim(),
        serverStyle: { ...draft.serverStyle, theme: { ...draft.serverStyle.theme, name: draft.name.trim(), textColor } },
      };
      const saved = await reviewPresentationStyle(scope, candidate, signal, true);

      if (signal.aborted) return;
      await onChange([...styles.filter((style) => style.id !== saved.id), saved]);
      if (signal.aborted) return;
      setDraft(undefined);
      setStatus('Company style saved.');
    });

  async function analyze(candidate: PresentationStyle, signal: AbortSignal) {
    setStatus('Analyzing template theme with AI…');
    const analyzed = await analyzePresentationTemplate(scope, candidate, signal);

    if (signal.aborted) return;
    setDraft(analyzed);
    await onChange([...styles.filter((style) => style.id !== analyzed.id), analyzed]);
    if (!signal.aborted) setStatus('Theme analyzed. Review its appearance before saving.');
  }

  function templateDeleted({ id }: PresentationStyle) {
    setToDelete(undefined);
    if (draft?.id === id) setDraft(undefined);
    setStatus('Company style removed.');
    setUpgradeRequired(false);
    void onChange(styles.filter((style) => style.id !== id));
    void onStatusRefresh?.();
  }

  return (
    <div ref={root} className='ps-page'>
      <div className='ps-page-heading'>
        <div>
          <span className='ps-eyebrow'>AI SETTINGS / PRESENTATION STYLES</span>
          <h1>Presentation styles</h1>
          <p>Import a PowerPoint template, review its appearance, and save it for your workspace.</p>
        </div>
        <Palette size={30} strokeWidth={1.4} />
      </div>
      <div className='ps-inline ps-between'>
        <h2>Company styles</h2>
        <label className={`ps-button ${!editable || busy ? 'ps-disabled' : ''}`}>
          <Upload size={15} /> Import template
          <input
            type='file'
            aria-label='Import template'
            hidden
            accept='.pptx,.potx'
            disabled={!editable || busy}
            onChange={(event) => {
              const file = event.target.files?.[0];

              event.target.value = '';
              if (!file) return;
              if (maxTemplateBytes !== null && file.size > maxTemplateBytes) {
                setStatus(templateUploadSizeMessage(maxTemplateBytes));
                setUpgradeRequired(isPro === false);
                return;
              }

              void run(async (signal) => {
                const candidate = await importPresentationTemplate(scope, file, signal);

                if (signal.aborted) return;
                await onChange([...styles.filter((style) => style.id !== candidate.id), candidate]);
                if (signal.aborted) return;
                setDraft(candidate);
                await analyze(candidate, signal);
              });
            }}
          />
        </label>
      </div>
      <p className='ps-muted'>{templateUploadHint(maxTemplateBytes)}</p>
      {!styles.length && !draft && (
        <div className='ps-empty-style'>
          <Palette size={26} />
          <h3>No company styles yet</h3>
          <p>Import a PowerPoint template to get started.</p>
        </div>
      )}
      {styles.map((style) => (
        <div className='ps-saved-style' key={style.id}>
          <span className='ps-style-dot' style={{ background: style.color }} />
          <strong>{style.name}</strong>
          {style.requiresReview && <span className='ps-tag'>Review required</span>}
          <div className='ps-inline'>
            <Action
              disabled={!editable || busy || !style.serverStyle}
              onClick={() => {
                setDraft(structuredClone(style));
                setStatus('');
              }}
            >
              Edit
            </Action>
            <Action
              disabled={!editable || busy || !style.serverStyle}
              onClick={(event) => {
                deleteButton.current = event.currentTarget;
                setToDelete(style);
              }}
            >
              Remove
            </Action>
          </div>
        </div>
      ))}
      {draft?.serverStyle && (
        <div className='ps-style-editor'>
          <section className='ps-panel'>
            <h2>Review company style</h2>
            {draft.serverStyle.analysis && <p>{draft.serverStyle.analysis.description}</p>}
            {draft.requiresReview && !draft.serverStyle.analysis && (
              <Action disabled={!editable || busy} onClick={() => void run((signal) => analyze(draft, signal))}>
                Analyze theme with AI
              </Action>
            )}
            <fieldset disabled={!editable || busy}>
              <label className='ps-field'>
                Style name
                <input
                  value={draft.name}
                  maxLength={80}
                  onChange={(event) => updateTheme({ name: event.target.value })}
                />
              </label>
              <div className='ps-two-columns'>
                <label className='ps-field'>
                  Brand color
                  <input
                    type='color'
                    value={draft.color}
                    onChange={(event) => updateTheme({ color: event.target.value })}
                  />
                </label>
                <label className='ps-field'>
                  Background color
                  <input
                    type='color'
                    value={draft.background}
                    onChange={(event) => updateTheme({ background: event.target.value })}
                  />
                </label>
                <label className='ps-field'>
                  Text color
                  <input
                    type='color'
                    value={textColor}
                    onChange={(event) => updateTheme({ textColor: event.target.value })}
                  />
                </label>
              </div>
              <label className='ps-field'>
                Typeface
                <select value={draft.font} onChange={(event) => updateTheme({ font: event.target.value })}>
                  {[...new Set([draft.font, 'Arial', 'Georgia', 'Verdana', 'Trebuchet MS'])].map((font) => (
                    <option key={font}>{font}</option>
                  ))}
                </select>
              </label>
              <label className='ps-field'>
                Body typeface
                <select
                  value={draft.serverStyle.theme.bodyFont}
                  onChange={(event) => updateTheme({ bodyFont: event.target.value })}
                >
                  {[...new Set([draft.serverStyle.theme.bodyFont, 'Arial', 'Georgia', 'Verdana', 'Trebuchet MS'])].map(
                    (font) => (
                      <option key={font}>{font}</option>
                    )
                  )}
                </select>
              </label>
              <label className='ps-field'>
                Mandatory footer
                <input value={draft.serverStyle.theme.footer} readOnly />
              </label>
              <label className='ps-field'>
                Writing guidelines
                <textarea
                  rows={3}
                  value={draft.guidelines}
                  onChange={(event) => updateTheme({ guidelines: event.target.value })}
                />
              </label>
            </fieldset>
            {draft.compatibilityWarnings?.map((warning) => (
              <Notice key={warning}>{warning}</Notice>
            ))}
            <p className='ps-muted'>The imported layout, assets, and mandatory footer are preserved.</p>
            <div className='ps-inline'>
              <Action primary disabled={!editable || busy || (!!draft.requiresReview && !draft.serverStyle.analysis)} onClick={() => void save()}>
                <Check size={15} />
                Save style
              </Action>
              <Action disabled={busy} onClick={() => setDraft(undefined)}>
                Cancel
              </Action>
            </div>
          </section>
          <div>
            <label className='ps-field'>
              Sample layout
              <select value={layout} onChange={(event) => setLayout(event.target.value as typeof layout)}>
                {LAYOUTS.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <SlideCanvas
              slide={{
                id: 'sample',
                title: 'A shared vision. A clear direction.',
                message: 'Bring your team’s best thinking to the room.',
                points:
                  layout === 'title'
                    ? []
                    : ['Make progress visible', 'Create space for decisions', 'Leave with clear next steps'],
                layout,
                sourceIds: [],
                notes: '',
                warnings: [],
              }}
              style={draft}
            />
            <p className='ps-muted'>Appearance sample. Existing decks retain their saved style.</p>
          </div>
        </div>
      )}
      {status && (upgradeRequired && onUpgrade ? <PresentationPaywall message={status} onUpgrade={onUpgrade} /> : <Notice>{status}</Notice>)}
      {editable && companyStyles === false && !upgradeRequired && onUpgrade && <PresentationPaywall message={presentationMessage('companyStyleNeedsPro')} onUpgrade={onUpgrade} />}
      {toDelete && (
        <DeleteTemplateConfirm
          scope={scope}
          template={toDelete}
          container={root.current?.closest('[role="dialog"]')}
          onDeleted={() => templateDeleted(toDelete)}
          onClose={() => setToDelete(undefined)}
          // The next style, after the one with this button is gone.
          onCloseAutoFocus={() =>
            (deleteButton.current?.isConnected ? deleteButton.current : root.current?.querySelector<HTMLElement>('.ps-saved-style button'))?.focus()
          }
        />
      )}
    </div>
  );
}

export function StyleSwatch({ style }: { style: PresentationStyle }) {
  return (
    <div className='ps-style-swatch' style={{ background: style.background, color: style.color }}>
      <span className='ps-swatch-title'>
        Ideas into
        <br />
        impact.
      </span>
      <span className='ps-swatch-line' />
      <span className='ps-swatch-bars'>
        <i />
        <i />
        <i />
      </span>
      <span className='ps-swatch-footer'>{style.footer}</span>
    </div>
  );
}
