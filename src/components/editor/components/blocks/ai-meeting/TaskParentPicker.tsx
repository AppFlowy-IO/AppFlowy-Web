import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isWritableDestination } from '@/application/integrations/meeting-filing';
import { ViewLayout } from '@/application/types';
import { isDatabaseContainer, isEmbeddedView, isSpaceView } from '@/application/view-utils';
import { TemplateSelect } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';

import { TaskDatabasePicker } from './TaskDatabasePicker';

import type { TaskTarget } from './meeting-task-publish';

const key = 'document.aiMeeting.databaseTasks';

interface Props {
  workspaceId: string;
  spaces: TaskTarget[];
  path: TaskTarget[];
  onChange: (path: TaskTarget[]) => void;
  disabled: boolean;
}

// Fetch only the selected page's immediate children, and only when the user asks to go deeper.
// getView has no AbortSignal, so discard late results after a parent change or dismissal.
function Subpages({ workspaceId, path, onChange, disabled }: Omit<Props, 'spaces'>) {
  const { t } = useTranslation();
  const [browse, setBrowse] = useState(false);
  const [pages, setPages] = useState<TaskTarget[]>();
  const [error, setError] = useState(false);
  const parent = path[path.length - 1];

  useEffect(() => {
    if (!browse) return;
    let current = true;

    void import('@/application/services/js-services/http/view-api')
      .then(({ getView }) => getView(workspaceId, parent.id, 1))
      .then((view) => {
        if (!current) return;
        if (view.view_id !== parent.id || !isWritableDestination(view)) throw new Error('Parent unavailable');
        setPages(view.children.filter((child) =>
          child.layout === ViewLayout.Document && isWritableDestination(child) &&
          !isSpaceView(child) && !isDatabaseContainer(child) && !isEmbeddedView(child) &&
          (!child.parent_view_id || child.parent_view_id === parent.id) &&
          !path.some((part) => part.id === child.view_id)
        ).map((child) => ({ id: child.view_id, name: child.name })));
      })
      .catch(() => {
        if (!current) return;
        setError(true);
        setBrowse(false);
      });

    return () => { current = false; };
  }, [browse, workspaceId, parent.id, path]);

  if (!browse) {
    return (
      <div className='flex flex-wrap items-center gap-1'>
        {error && <span role='alert' className='text-xs text-text-error'>{t(`${key}.pageError`)}</span>}
        <Button type='button' variant='ghost' size='sm' disabled={disabled}
          onClick={() => { setError(false); setBrowse(true); }}>
          {t(error ? `${key}.retry` : `${key}.browse`)}
        </Button>
      </div>
    );
  }

  if (!pages) return <p role='status' className='text-xs text-text-secondary'>{t('loading')}</p>;
  if (!pages.length) return <p role='status' className='text-xs text-text-secondary'>{t(`${key}.noPages`)}</p>;

  return (
    <TemplateSelect
      label={t(`${key}.browse`)}
      testId='task-destination-child'
      disabled={disabled}
      value=''
      choices={[
        { value: '', label: t(`${key}.current`) },
        ...pages.map((page) => ({ value: page.id, label: page.name || t('untitled') })),
      ]}
      onChange={(id) => {
        const chosen = pages.find((page) => page.id === id);

        if (chosen) onChange([...path, chosen]);
      }}
      wrapChoices
    />
  );
}

export function TaskParentPicker({ workspaceId, spaces, path, onChange, disabled }: Props) {
  const { t } = useTranslation();
  const parent = path[path.length - 1];
  const choices = [
    { value: '', label: t(`${key}.location`) },
    ...spaces.map((space) => ({ value: space.id, label: space.name || t('untitled') })),
    ...path.slice(1).map((page, i) => ({
      value: page.id, label: path.slice(0, i + 2).map((part) => part.name || t('untitled')).join(' / '),
    })),
  ];

  return (
    <div className='space-y-1'>
      <TaskDatabasePicker
        label={t(`${key}.parent`)}
        location
        value={parent?.id ?? ''}
        disabled={disabled}
        choices={choices}
        onChange={(id) => {
          const space = spaces.find((item) => item.id === id);

          onChange(space ? [space] : path.slice(0, path.findIndex((item) => item.id === id) + 1));
        }}
      />
      {parent && <Subpages key={parent.id} workspaceId={workspaceId} path={path} onChange={onChange} disabled={disabled} />}
    </div>
  );
}
