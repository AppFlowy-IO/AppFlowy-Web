import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  getMeetingPolicy,
  type MeetingDatabasePolicy,
  type MeetingPreferences,
  type MeetingSettings,
} from '@/application/integrations/meeting-settings';
import { TRANSCRIPT_LANGUAGES } from '@/application/integrations/transcription-result';
import { ReactComponent as NotesIcon } from '@/assets/icons/ai_notes.svg';
import { ReactComponent as LanguageIcon } from '@/assets/icons/ai_translate.svg';
import { ReactComponent as CalendarIcon } from '@/assets/icons/calendar.svg';
import { ReactComponent as SpeakerIcon } from '@/assets/icons/person.svg';
import { ReactComponent as SettingsIcon } from '@/assets/icons/settings.svg';
import { ReactComponent as ArrowIcon } from '@/assets/icons/triangle_down.svg';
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

import { useMeetingSettings } from '../hooks/useMeetingSettings';

import { MeetingDestinationPicker } from './MeetingDestinationPicker';
import { MeetingFilingSettings } from './MeetingFilingSettings';

const tabStyle =
  'h-8 items-center gap-2 rounded-300 px-3 text-text-primary hover:bg-fill-content-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick data-[state=active]:bg-fill-theme-select data-[state=active]:text-text-action data-[state=active]:after:hidden';

function useMeetingLocationPolicy(workspaceId: string) {
  const [policy, setPolicy] = useState<MeetingDatabasePolicy | 'loading' | 'failed'>('loading');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    void getMeetingPolicy(workspaceId, signal).then(
      (result) => {
        if (!signal.aborted) setPolicy(result ?? { mode: 'disabled' });
      },
      () => {
        if (!signal.aborted) setPolicy('failed');
      }
    );
    return () => controller.abort();
  }, [workspaceId, version]);

  return {
    policy,
    retry: () => {
      setPolicy('loading');
      setVersion((previous) => previous + 1);
    },
  };
}

export default function MeetingNotesPanel({ workspaceId, paused = false }: { workspaceId: string; paused?: boolean }) {
  const { t } = useTranslation();
  const { settings, failed, unsupported, save, reload } = useMeetingSettings(workspaceId);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<MeetingSettings>();
  const [saving, setSaving] = useState(false);
  const disabled = saving || paused;
  const [saveFailed, setSaveFailed] = useState(false);
  const { policy, retry } = useMeetingLocationPolicy(workspaceId);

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
          className='focus-visible:ring-2 focus-visible:ring-border-theme-thick'
          onClick={retry}
          disabled={paused}
        >
          {t('button.retry')}
        </Button>
      </div>
    ) : policy.mode === 'database' && policy.required_for_all ? (
      <p role='status'>{t('settings.meetingNotes.requiredDestination')}</p>
    ) : null;

  const submit = async () => {
    if (!draft || disabled) return;
    setSaving(true);
    try {
      await save(draft);
      setDraft(undefined);
      setSaveFailed(false);
      toast.success(t('settings.meetingNotes.saved'));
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
        {(paused || (!failed && !preferences)) && <Progress variant='primary' />}
        {(failed || saveFailed) && (
          <div className='flex items-center justify-between gap-3' role='alert'>
            <span className='text-text-error'>
              {t(saveFailed ? 'settings.meetingNotes.saveError' : 'settings.meetingNotes.error')}
            </span>
            <Button
              variant='outline'
              className='focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
              disabled={disabled}
              onClick={() => {
                setDraft(undefined);
                setSaveFailed(false);
                reload();
              }}
            >
              {t('settings.meetingNotes.reload')}
            </Button>
          </div>
        )}
        {preferences && (
          <>
            <Tabs defaultValue='preferences' className='gap-5'>
              <TabsList aria-label={t('settings.meetingNotes.title')} className='max-w-full flex-wrap'>
                <TabsTrigger className={tabStyle} value='preferences'>
                  <SettingsIcon aria-hidden='true' />
                  {t('settings.meetingNotes.preferences')}
                </TabsTrigger>
                <TabsTrigger className={tabStyle} value='filing'>
                  <CalendarIcon aria-hidden='true' />
                  {t('settings.meetingNotes.filing')}
                </TabsTrigger>
              </TabsList>
              <TabsContent value='preferences' className='space-y-5'>
                {locationNotice ?? (
                  <div className='flex flex-wrap items-center justify-between gap-3 border-b border-border-primary pb-5'>
                    <div className='flex min-w-48 flex-1 items-start gap-3'>
                      <NotesIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-icon-secondary' />
                      <div>
                        <p id='meeting-destination' className='font-medium'>
                          {t('settings.meetingNotes.destination')}
                        </p>
                        <p className='mt-1 text-xs text-text-secondary'>
                          {t(
                            preferences.defaultDestination?.kind === 'database'
                              ? 'settings.meetingNotes.databaseAccess'
                              : preferences.defaultDestination?.kind === 'page'
                              ? 'settings.meetingNotes.pageAccess'
                              : 'settings.meetingNotes.destinationHint'
                          )}
                        </p>
                      </div>
                    </div>
                    <MeetingDestinationPicker
                      value={preferences.defaultDestination}
                      container={container}
                      disabled={disabled}
                      onChange={(defaultDestination) => change({ defaultDestination })}
                    />
                  </div>
                )}
                <div className='flex flex-wrap items-center justify-between gap-3'>
                  <div className='flex min-w-48 flex-1 items-start gap-3'>
                    <LanguageIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-icon-secondary' />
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
                        className='min-h-12 w-full min-w-0 max-w-sm justify-between focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick sm:w-1/3'
                        disabled={disabled}
                        aria-labelledby='meeting-language meeting-language-value'
                      >
                        <span id='meeting-language-value'>{t(`document.aiMeeting.import.languages.${language}`)}</span>
                        <ArrowIcon className='h-4 w-3 text-icon-secondary' aria-hidden='true' />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align='end' container={container}>
                      <DropdownMenuRadioGroup
                        value={language}
                        onValueChange={(transcriptLanguage) => change({ transcriptLanguage })}
                      >
                        {TRANSCRIPT_LANGUAGES.map((code) => (
                          <DropdownMenuRadioItem key={code} value={code} className='gap-3'>
                            {t(`document.aiMeeting.import.languages.${code}`)}
                            {language === code && <DropdownMenuItemTick />}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <div className='flex items-center gap-3'>
                  <SpeakerIcon aria-hidden='true' className='mt-0.5 h-5 w-5 shrink-0 self-start text-icon-secondary' />
                  <div className='min-w-0 flex-1'>
                    <label htmlFor='meeting-speakers' className='font-medium'>
                      {t('settings.meetingNotes.speakers')}
                    </label>
                    <p className='mt-1 text-xs text-text-secondary'>{t('settings.meetingNotes.speakersHint')}</p>
                  </div>
                  <Switch
                    id='meeting-speakers'
                    checked={preferences.speakerLabels}
                    disabled={disabled}
                    onCheckedChange={(speakerLabels) => change({ speakerLabels })}
                  />
                </div>
              </TabsContent>
              <TabsContent value='filing'>
                {locationNotice ?? (
                  <MeetingFilingSettings
                    workspaceId={workspaceId}
                    rules={preferences.filingRules}
                    onChange={(filingRules) => change({ filingRules })}
                    disabled={disabled}
                    container={container}
                  />
                )}
              </TabsContent>
            </Tabs>
            <Button
              className='self-end focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill'
              disabled={!draft || disabled || saveFailed}
              onClick={() => void submit()}
            >
              {t('button.save')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
