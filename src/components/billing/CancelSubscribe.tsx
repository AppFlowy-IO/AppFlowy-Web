import { Divider } from '@mui/material';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { BillingService } from '@/application/services/domains';
import { SubscriptionPlan } from '@/application/types';
import { ConfirmModal, NormalModal } from '@/components/_shared/modal';
import { notify } from '@/components/_shared/notify';
import { useCurrentWorkspaceId } from '@/components/app/app.hooks';
import { fillNamedPlaceholder, workspacePlanLabel } from '@/components/app/settings/billing/labels';

type CancelActions = { onClose: () => void; onCanceled: () => void };

function CancelSubscribe({ open, ...actions }: CancelActions & { open: boolean }) {
  const workspaceId = useCurrentWorkspaceId();

  // A confirmation and its survey answers belong to one workspace and one visit.
  if (!open || !workspaceId) return null;

  return <DowngradeFlow key={workspaceId} currentWorkspaceId={workspaceId} {...actions} />;
}

function DowngradeFlow({ currentWorkspaceId, onClose, onCanceled }: CancelActions & { currentWorkspaceId: string }) {
  const { t } = useTranslation();
  const [page, setPage] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [answers, setAnswers] = useState<
    {
      questionIndex: number;
      answer: string;
    }[]
  >([]);

  const questions = useMemo(() => {
    return [
      {
        title: t('subscribe.cancelPlan.questionOne.question'),
        choices: [
          {
            value: 'A',
            label: t('subscribe.cancelPlan.questionOne.answerOne'),
          },
          {
            value: 'B',
            label: t('subscribe.cancelPlan.questionOne.answerTwo'),
          },
          {
            value: 'C',
            label: t('subscribe.cancelPlan.questionOne.answerThree'),
          },
          {
            value: 'D',
            label: t('subscribe.cancelPlan.questionOne.answerFour'),
          },
          {
            value: 'E',
            label: t('subscribe.cancelPlan.questionOne.answerFive'),
          },
        ],
      },
      {
        title: t('subscribe.cancelPlan.questionTwo.question'),
        choices: [
          {
            value: 'A',
            label: t('subscribe.cancelPlan.questionTwo.answerOne'),
          },
          {
            value: 'B',
            label: t('subscribe.cancelPlan.questionTwo.answerTwo'),
          },
          {
            value: 'C',
            label: t('subscribe.cancelPlan.questionTwo.answerThree'),
          },
          {
            value: 'D',
            label: t('subscribe.cancelPlan.questionTwo.answerFour'),
          },
          {
            value: 'E',
            label: t('subscribe.cancelPlan.questionTwo.answerFive'),
          },
        ],
      },
      {
        title: t('subscribe.cancelPlan.questionThree.question'),
        choices: [
          {
            value: 'A',
            label: t('subscribe.cancelPlan.questionThree.answerOne'),
          },
          {
            value: 'B',
            label: t('subscribe.cancelPlan.questionThree.answerTwo'),
          },
          {
            value: 'C',
            label: t('subscribe.cancelPlan.questionThree.answerThree'),
          },
          {
            value: 'D',
            label: t('subscribe.cancelPlan.questionThree.answerFour'),
          },
        ],
      },
      {
        title: t('subscribe.cancelPlan.questionFour.question'),
        choices: [
          {
            value: 'A',
            label: t('subscribe.cancelPlan.questionFour.answerOne'),
          },
          {
            value: 'B',
            label: t('subscribe.cancelPlan.questionFour.answerTwo'),
          },
          {
            value: 'C',
            label: t('subscribe.cancelPlan.questionFour.answerThree'),
          },
          {
            value: 'D',
            label: t('subscribe.cancelPlan.questionFour.answerFour'),
          },
          {
            value: 'E',
            label: t('subscribe.cancelPlan.questionFour.answerFive'),
          },
        ],
      },
    ];
  }, [t]);

  const question = questions[page];

  const handleCancel = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    const plan = SubscriptionPlan.Pro;

    try {
      await BillingService.cancelSubscription(
        currentWorkspaceId,
        plan,
        JSON.stringify(
          answers.map((item) => {
            const question = questions[item.questionIndex];

            return {
              question: question.title,
              answer: question.choices.find((choice) => choice.value === item.answer)?.label ?? item.answer,
            };
          })
        )
      );
      notify.success(t('subscribe.cancelPlan.success'));
      onCanceled();
      onClose();
      // eslint-disable-next-line
    } catch (e: any) {
      notify.error(e.message);
    }

    setLoading(false);
  }, [answers, currentWorkspaceId, loading, onClose, onCanceled, questions, t]);

  const handlePrevious = () => {
    if (page === 0) {
      onClose();
      return;
    }

    setPage((prev) => prev - 1);
  };

  if (!question) {
    const label = t('settings.comparePlanDialog.downgradeDialog.downgradeLabel');

    return (
      <ConfirmModal
        open
        title={label}
        description={
          <div className='flex flex-col gap-3'>
            <p>
              {fillNamedPlaceholder(
                t('settings.billingPage.addons.removeDialog.description'),
                'plan',
                workspacePlanLabel(t, SubscriptionPlan.Pro)
              )}
            </p>
            <p>{t('settings.comparePlanDialog.downgradeDialog.description')}</p>
          </div>
        }
        confirmText={label}
        loading={loading}
        onConfirm={handleCancel}
        onClose={onClose}
      />
    );
  }

  return (
    <NormalModal
      title={<div className={'flex items-center gap-2 text-left font-bold'}>{t('subscribe.cancelPlan.title')}</div>}
      open
      onClose={onClose}
      onCancel={handlePrevious}
      cancelText={page === 0 ? t('button.cancel') : t('button.previous')}
      okText={t('button.next')}
      onOk={() => setPage(page + 1)}
    >
      <div className={'text-text-secondary'}>{t('subscribe.cancelPlan.description')}</div>
      <Divider className={'my-4'} />
      <div className={'flex flex-col gap-4'}>
        <div className={'text-lg font-medium'}>{question.title}</div>
        <div className={'flex flex-col gap-2'}>
          {question.choices.map((choice) => {
            const selected = answers[page]?.answer === choice.value;

            return (
              <div
                onClick={() => {
                  setAnswers((prev) => {
                    const newAnswers = [...prev];

                    newAnswers[page] = {
                      questionIndex: page,
                      answer: choice.value,
                    };

                    return newAnswers;
                  });
                }}
                key={choice.value}
                className={
                  'flex cursor-pointer items-center gap-2 rounded-[8px] border border-fill-content-hover p-1 font-medium hover:bg-fill-content-hover'
                }
              >
                <span
                  style={{
                    backgroundColor: selected ? 'var(--content-blue-300)' : undefined,
                    color: selected ? 'var(--content-on-fill)' : undefined,
                  }}
                  className={'flex h-6 w-6 items-center justify-center rounded bg-fill-content-hover text-sm'}
                >
                  {choice.value}
                </span>
                <span>{choice.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </NormalModal>
  );
}

export default CancelSubscribe;
