import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import en from '@/@types/translations/en.json';
import { BillingService } from '@/application/services/domains';
import { SubscriptionPlan } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import CancelSubscribe from '@/components/billing/CancelSubscribe';

let mockWorkspace = 'studio';

jest.mock('@/components/app/app.hooks', () => ({ useCurrentWorkspaceId: () => mockWorkspace }));
jest.mock('@/application/services/domains', () => ({ BillingService: { cancelSubscription: jest.fn() } }));
jest.mock('@/components/_shared/notify', () => ({ notify: { success: jest.fn(), error: jest.fn() } }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      key.split('.').reduce<unknown>((value, part) => (value as Record<string, unknown>)?.[part], en) ?? key,
  }),
}));

const cancel = jest.mocked(BillingService.cancelSubscription);
const labels = en.settings.comparePlanDialog.downgradeDialog;

function reviewDowngrade() {
  for (let i = 0; i < 4; i++) {
    fireEvent.click(screen.getByTestId('modal-ok-button'));
  }

  expect(cancel).not.toHaveBeenCalled();
  expect(screen.getByText(/benefits of Pro immediately/)).toBeTruthy();
  expect(screen.getByText(labels.description)).toBeTruthy();
}

beforeEach(() => {
  mockWorkspace = 'studio';
  jest.mocked(notify.error).mockClear();
  cancel.mockReset().mockResolvedValue(undefined);
});

it('finishing the survey only requests confirmation and preserves the feedback until the owner confirms', async () => {
  const onCanceled = jest.fn();
  const onClose = jest.fn();

  render(<CancelSubscribe open onClose={onClose} onCanceled={onCanceled} />);
  const answer = en.subscribe.cancelPlan.questionOne.answerOne;

  fireEvent.click(screen.getByText(answer));
  reviewDowngrade();
  fireEvent.click(screen.getByRole('button', { name: labels.downgradeLabel }));
  await waitFor(() => expect(onCanceled).toHaveBeenCalledTimes(1));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledWith('studio', SubscriptionPlan.Pro, expect.stringContaining(answer));
});

it('leaves the subscription alone on cancel and starts over after reopening or switching workspaces', () => {
  const props = { onClose: jest.fn(), onCanceled: jest.fn() };
  const { rerender } = render(<CancelSubscribe open {...props} />);

  reviewDowngrade();
  fireEvent.click(screen.getByRole('button', { name: en.button.cancel }));
  expect(props.onClose).toHaveBeenCalledTimes(1);
  rerender(<CancelSubscribe open={false} {...props} />);
  rerender(<CancelSubscribe open {...props} />);
  expect(screen.getByText(en.subscribe.cancelPlan.questionOne.question)).toBeTruthy();
  reviewDowngrade();
  mockWorkspace = 'other';
  rerender(<CancelSubscribe open {...props} />);
  expect(screen.getByText(en.subscribe.cancelPlan.questionOne.question)).toBeTruthy();
  expect(cancel).not.toHaveBeenCalled();
  expect(props.onCanceled).not.toHaveBeenCalled();
});

it('ignores repeated submissions while waiting and lets the owner retry a failed downgrade', async () => {
  const onCanceled = jest.fn();
  const onClose = jest.fn();

  cancel.mockRejectedValueOnce(new Error('Workspace is offline'));
  render(<CancelSubscribe open onClose={onClose} onCanceled={onCanceled} />);
  reviewDowngrade();

  const confirm = screen.getByRole('button', { name: labels.downgradeLabel });

  fireEvent.click(confirm);
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter' });
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Workspace is offline'));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  expect(onCanceled).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: labels.downgradeLabel }));
  await waitFor(() => expect(onCanceled).toHaveBeenCalledTimes(1));
  expect(cancel).toHaveBeenCalledTimes(2);
  expect(onClose).toHaveBeenCalledTimes(1);
});
