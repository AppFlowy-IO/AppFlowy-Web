import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  ensureDefaultMeetingDatabase,
  getMeetingPolicy,
  saveMeetingPolicy,
  type MeetingDatabasePolicy,
  type MeetingPreferences,
  type MeetingSettings,
} from '@/application/integrations/meeting-settings';
import { TRANSCRIPT_LANGUAGES } from '@/application/integrations/transcription-result';
import { ReactComponent as SpeakerIcon } from '@/assets/icons/ai_meeting_transcript_tab.svg';
import { ReactComponent as LanguageIcon } from '@/assets/icons/ai_translate.svg';
import { ReactComponent as ArrowIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as DatabaseIcon } from '@/assets/icons/database.svg';
import { notify } from '@/components/_shared/notify';
import { focus, rowFocus } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItemTick,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';

import { onMeetingFocus } from '../hooks/meeting-focus';
import { useMeetingSettings } from '../hooks/useMeetingSettings';
import { useServerInfoState } from '../hooks/useServerInfo';

import { MeetingDestinationPicker } from './MeetingDestinationPicker';
import { MeetingFilingSettings } from './MeetingFilingSettings';
import { useWorkspaceMeetingDatabase, WorkspaceMeetingSettings } from './WorkspaceMeetingSettings';

const tabStyle = `h-8 items-center rounded-full px-3 text-text-secondary hover:bg-fill-content-hover hover:text-text-primary focus-visible:bg-fill-content-hover data-[state=active]:bg-fill-content-visible data-[state=active]:after:hidden data-[state=active]:hover:bg-fill-content-visible-hover data-[state=active]:focus-visible:bg-fill-content-visible-hover ${rowFocus}`;

function useMeetingLocationPolicy(workspaceId: string) {
  const [policy, setPolicy] = useState<MeetingDatabasePolicy | undefined | 'loading' | 'failed'>('loading');
  const request = useRef<AbortController>();
  const refresh = useCallback(() => {
    request.current?.abort();
    const controller = new AbortController();

    request.current = controller;
    const { signal } = controller;

    void getMeetingPolicy(workspaceId, signal).then(
      (result) => {
        if (!signal.aborted) setPolicy(result);
      },
      () => {
        if (!signal.aborted) setPolicy('failed');
      }
    );
  }, [workspaceId]);

  useEffect(() => {
    refresh();
    const unsubscribe = onMeetingFocus(refresh);

    return () => {
      request.current?.abort();
      unsubscribe();
    };
  }, [refresh]);

  return {
    policy,
    acceptSavedPolicy: (saved: MeetingDatabasePolicy) => {
      // A focus read started before the assignment may still be in flight.
      request.current?.abort();
      setPolicy(saved);
    },
    retry: useCallback(() => {
      setPolicy('loading');
      refresh();
    }, [refresh]),
  };
}

export default function MeetingNotesPanel({
  workspaceId,
  paused = false,
  isOwner = false,
}: {
  workspaceId: string;
  paused?: boolean;
  isOwner?: boolean;
}) {
  const { t } = useTranslation();
  const { settings, failed, unsupported, save, reload } = useMeetingSettings(workspaceId);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<MeetingSettings>();
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const { policy, acceptSavedPolicy, retry } = useMeetingLocationPolicy(workspaceId);
  const workspacePolicy = typeof policy === 'object' ? policy : undefined;
  const server = useServerInfoState();
  const supported = server.info?.supports_meeting_grid === true;
  const [setup, setSetup] = useState<'initial' | 'done' | 'failed'>('initial');
  const ready = !!settings && policy !== 'loading' && policy !== 'failed' && !paused;
  const missing = !settings?.preferences.defaultDestination && workspacePolicy?.mode === 'disabled';
  const provisioning = setup === 'initial' && ready && missing && supported && !draft;
  const disabled = saving || paused || provisioning;

  // Only set up on opening this panel. Clearing a default during this visit
  // must not immediately recreate it, even after a focus refresh.
  useEffect(() => {
    if (setup !== 'initial' || !ready || server.status === 'loading') return;
    if (!provisioning) {
      setSetup('done');
      return;
    }

    const controller = new AbortController();

    void ensureDefaultMeetingDatabase(workspaceId, controller.signal).then(
      () => {
        if (controller.signal.aborted) return;
        setSetup('done');
        reload();
        retry();
      },
      () => {
        if (!controller.signal.aborted) setSetup('failed');
      }
    );
    return () => controller.abort();
  }, [workspaceId, provisioning, ready, setup, reload, retry, server.status]);
  const database = useWorkspaceMeetingDatabase(workspaceId, workspacePolicy);
  const required = workspacePolicy?.mode === 'database' && workspacePolicy.required_for_all;
  const [selected, select] = useState<string>();
  const tab =
    selected === 'workspace' && !workspacePolicy
      ? 'filing'
      : selected ?? (isOwner && workspacePolicy ? 'workspace' : 'preferences');

  const updatePolicy = async (next: MeetingDatabasePolicy) => {
    if (disabled || !isOwner || !workspacePolicy || draft) return;
    setSaving(true);
    try {
      acceptSavedPolicy(await saveMeetingPolicy(workspaceId, next));
      // A new default can clear personal overrides and rotate the owner's revision.
      reload();
      notify.success(t('settings.meetingNotes.saved'));
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  if (unsupported) return null;
  const current = draft ?? settings;
  const preferences = current?.preferences;
  const language = TRANSCRIPT_LANGUAGES.find((code) => code === preferences?.transcriptLanguage) ?? 'auto';
  const change = (patch: Partial<MeetingPreferences>) => {
    if (current) setDraft({ ...current, preferences: { ...current.preferences, ...patch } });
  };

  const locationNotice =
    policy === 'loading' ? (
      <Progress variant='primary' />
    ) : policy === 'failed' ? (
      <div role='alert' className='flex flex-wrap items-center gap-3 text-text-error'>
        {t('settings.meetingNotes.policyError')}
        <Button
          variant='outline'
          className={focus}
          onClick={retry}
          disabled={paused}
        >
          {t('button.retry')}
        </Button>
      </div>
    ) : null;

  const submit = async () => {
    if (!draft || disabled) return;
    setSaving(true);
    try {
      await save(draft);
      setDraft(undefined);
      setSaveFailed(false);
      notify.success(t('settings.meetingNotes.saved'));
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className='flex min-h-0 flex-1 flex-col text-text-primary' ref={setContainer}>
      <div className='mx-6 border-b border-border-primary py-5'>
        <h2 className='text-2xl font-semibold'>{t('settings.meetingNotes.title')}</h2>
        <p className='mt-1 text-xs text-text-secondary'>{t('settings.meetingNotes.description')}</p>
      </div>
      <div className='appflowy-scroller flex flex-col gap-5 overflow-y-auto px-6 py-5 text-sm'>
        {(paused || provisioning || (!failed && !preferences)) && <Progress variant='primary' />}
        {(failed || saveFailed || setup === 'failed') && (
          <div className='flex items-center justify-between gap-3' role='alert'>
            <span className='text-text-error'>
              {t(
                saveFailed
                  ? 'settings.meetingNotes.saveError'
                  : setup === 'failed'
                  ? 'settings.meetingNotes.setupError'
                  : 'settings.meetingNotes.error'
              )}
            </span>
            <Button
              variant='outline'
              className={focus}
              disabled={disabled}
              onClick={() => {
                setDraft(undefined);
                setSaveFailed(false);
                if (setup === 'failed') setSetup('initial');
                select(undefined);
                retry();
                reload();
              }}
            >
              {t('settings.meetingNotes.reload')}
            </Button>
          </div>
        )}
        {preferences && (
          <>
            <Tabs value={tab} onValueChange={select} className='gap-5'>
              <TabsList aria-label={t('settings.meetingNotes.title')} className='max-w-full flex-wrap'>
                {workspacePolicy && (
                  <TabsTrigger className={tabStyle} value='workspace'>
                    {t('settings.meetingNotes.workspace')}
                  </TabsTrigger>
                )}
                <TabsTrigger className={tabStyle} value='preferences'>
                  {t('settings.meetingNotes.preferences')}
                </TabsTrigger>
                <TabsTrigger className={tabStyle} value='filing'>
                  {t('settings.meetingNotes.filing')}
                </TabsTrigger>
              </TabsList>
              {workspacePolicy && (
                <TabsContent value='workspace'>
                  {draft && <p className='mb-3 text-text-secondary'>{t('settings.meetingNotes.saveFirst')}</p>}
                  <WorkspaceMeetingSettings
                    database={database}
                    required={required}
                    owner={isOwner}
                    disabled={disabled || !!draft || saveFailed}
                    container={container}
                    onSave={updatePolicy}
                  />
                </TabsContent>
              )}
              <TabsContent value='preferences' className='flex-col gap-5 data-[state=active]:flex'>
                <div className='flex flex-wrap items-center justify-between gap-3'>
                  <div className='flex min-w-48 flex-1 items-start gap-3'>
                    <LanguageIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-text-secondary' />
                    <div>
                      <p id='meeting-language' className='font-medium'>
                        {t('settings.meetingNotes.language')}
                      </p>
                      <p className='mt-1 text-xs text-text-secondary'>{t('settings.meetingNotes.languageHint')}</p>
                    </div>
                  </div>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant='outline'
                        className='min-h-8 w-full min-w-0 max-w-sm justify-between whitespace-normal text-left focus-visible:border-border-theme-thick focus-visible:ring-1 focus-visible:ring-border-theme-thick sm:w-1/3'
                        disabled={disabled}
                        aria-labelledby='meeting-language meeting-language-value'
                      >
                        <span id='meeting-language-value'>{t(`document.aiMeeting.import.languages.${language}`)}</span>
                        <ArrowIcon className='h-5 w-5 text-text-secondary' aria-hidden='true' />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align='end' container={container}>
                      <DropdownMenuRadioGroup
                        value={language}
                        onValueChange={(transcriptLanguage) => change({ transcriptLanguage })}
                      >
                        {TRANSCRIPT_LANGUAGES.map((code) => (
                          <DropdownMenuRadioItem key={code} value={code} className={`gap-3 ${rowFocus}`}>
                            {t(`document.aiMeeting.import.languages.${code}`)}
                            {language === code && <DropdownMenuItemTick />}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <div className='flex items-center gap-3'>
                  <SpeakerIcon aria-hidden='true' className='mt-0.5 h-5 w-5 shrink-0 self-start text-text-secondary' />
                  <div className='min-w-0 flex-1'>
                    <label htmlFor='meeting-speakers' className='font-medium'>
                      {t('settings.meetingNotes.speakers')}
                    </label>
                    <p id='meeting-speakers-hint' className='mt-1 text-xs text-text-secondary'>
                      {t('settings.meetingNotes.speakersHint')}
                    </p>
                  </div>
                  <Switch
                    id='meeting-speakers'
                    aria-describedby='meeting-speakers-hint'
                    checked={preferences.speakerLabels}
                    disabled={disabled}
                    onCheckedChange={(speakerLabels) => change({ speakerLabels })}
                  />
                </div>
              </TabsContent>
              <TabsContent value='filing'>
                {locationNotice ?? (
                  <div className='flex flex-col gap-5'>
                    <h3 className='border-b border-border-primary pb-3 text-base font-semibold'>
                      {t('settings.meetingNotes.defaults')}
                    </h3>
                    <div className='flex flex-wrap items-center justify-between gap-3 pb-2'>
                      <div className='flex min-w-48 flex-1 items-start gap-3'>
                        <DatabaseIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-text-secondary' />
                        <div>
                          <h3 className='font-medium'>{t('settings.meetingNotes.destination')}</h3>
                          {(required || (database && !preferences.defaultDestination)) && (
                            <p className='mt-1 text-xs text-text-secondary'>{t('settings.meetingNotes.admin')}</p>
                          )}
                          {(required || preferences.defaultDestination || !database) && (
                            <p className='mt-1 text-xs text-text-secondary'>
                              {t(
                                required
                                  ? 'settings.meetingNotes.requiredDestination'
                                  : preferences.defaultDestination?.kind === 'page'
                                  ? 'settings.meetingNotes.pageAccess'
                                  : preferences.defaultDestination?.kind === 'database'
                                  ? 'settings.meetingNotes.databaseAccess'
                                  : 'settings.meetingNotes.destinationHint'
                              )}
                            </p>
                          )}
                        </div>
                      </div>
                      {required ? (
                        <span className='max-w-full break-words'>{database?.name}</span>
                      ) : (
                        <MeetingDestinationPicker
                          allowCreate={supported}
                          value={preferences.defaultDestination}
                          inherited={database}
                          clearLabel={
                            preferences.defaultDestination &&
                            t(
                              database ? 'settings.meetingNotes.workspaceDefault' : 'settings.meetingNotes.clearPersonal'
                            )
                          }
                          container={container}
                          disabled={disabled}
                          onChange={(defaultDestination) => change({ defaultDestination })}
                        />
                      )}
                    </div>
                    {!required && (
                      <MeetingFilingSettings
                        workspaceId={workspaceId}
                        rules={preferences.filingRules}
                        onChange={(filingRules) => change({ filingRules })}
                        disabled={disabled}
                        container={container}
                      />
                    )}
                  </div>
                )}
              </TabsContent>
            </Tabs>
            {(tab !== 'workspace' || draft) && (
              <Button
                className={`self-end ${focus}`}
                disabled={!draft || disabled || saveFailed}
                onClick={() => void submit()}
              >
                {t('button.save')}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
