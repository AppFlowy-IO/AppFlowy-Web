import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { verificationStore } from '@/application/page-verification/store';
import { PageVerification } from '@/application/page-verification/types';
import * as api from '@/application/services/js-services/http/page-verification-api';
import { UIVariant, View, ViewLayout } from '@/application/types';
import { Breadcrumb } from '@/components/_shared/breadcrumb/Breadcrumb';
import ViewList from '@/components/app/search/ViewList';
import { BreadcrumbBlock } from '@/components/editor/components/blocks/breadcrumb/BreadcrumbBlock';
import { useDocumentPath } from '@/components/editor/components/blocks/breadcrumb/useDocumentPath';

import { VerificationMark } from '../VerificationMark';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: jest.requireActual('@/components/ai-chat/mentions/__tests__/english').inEnglish,
    i18n: { language: 'en' },
  }),
}));
jest.mock('@/application/publish', () => ({ usePublishContext: () => undefined }));
jest.mock('@/application/services/js-services/http/page-verification-api');
jest.mock('@/components/_shared/breadcrumb/useBreadcrumbTitle', () => ({
  useBreadcrumbTitle: (view: View) => view.name,
}));
jest.mock('@/components/_shared/view-icon/PageIcon', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/_shared/view-icon/PublishIcon', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceIdOptional: () => 'workspace',
  useAppOutline: () => [],
  useToView: () => mockToView,
}));
jest.mock('@/components/editor/components/blocks/breadcrumb/useDocumentPath', () => ({ useDocumentPath: jest.fn() }));
jest.mock('@/components/main/app.hooks', () => ({
  useAuthenticatedUserIdOptional: () => 'user',
  useCurrentUserOptional: () => undefined,
}));

const mockToView = jest.fn();

/** Every page but "Draft" is verified. */
const verificationOf = (id: string): PageVerification => ({
  target_id: id,
  database_id: null,
  property: null,
  verification:
    id === 'Draft'
      ? null
      : {
          id: `record of ${id}`,
          verified_by: { uid: 42, name: 'Reviewer' },
          verified_at: '2026-10-15T00:00:00Z',
          expires_at: id === 'Old rules' ? '2026-11-15T00:00:00Z' : null,
        },
  status: id === 'Draft' ? 'unverified' : id === 'Old rules' ? 'expired' : 'verified',
  can_edit: true,
  eligible: true,
});

const page = (name: string) =>
  ({ view_id: name, name, layout: ViewLayout.Document, children: [], extra: null } as unknown as View);

beforeAll(() => {
  window.PointerEvent = MouseEvent as typeof PointerEvent;
  global.ResizeObserver = class {
    observe() {
      return undefined;
    }
    unobserve() {
      return undefined;
    }
    disconnect() {
      return undefined;
    }
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(api.batchPageVerification).mockImplementation(async (_workspace, ids) => ({
    items: ids.map(verificationOf),
    targets: Object.fromEntries(ids.map((id) => [id, id])),
  }));
});

it('says who verified the page, for people who cannot see the icon and with the pointer on it', async () => {
  render(<VerificationMark targetId='Rules' />);
  const mark = await screen.findByRole('img', { name: /^Verified by Reviewer from .* indefinitely$/ });

  fireEvent.pointerMove(mark, { pointerType: 'mouse' });
  await waitFor(() => expect(screen.getByRole('tooltip').textContent).toMatch(/^Verified by Reviewer from/));
});

it('says that a verification has expired', async () => {
  render(<VerificationMark targetId='Old rules' />);

  expect(await screen.findByRole('img', { name: /^Expired — Verified by Reviewer from .* to / })).toBeTruthy();
});

it('shows nothing for a page without a verification', async () => {
  const { container } = render(<VerificationMark targetId='Draft' />);

  await waitFor(() => expect(verificationStore('workspace', 'user').snapshot('Draft').data).toBeTruthy());
  expect(container.childElementCount).toBe(0);
});

it('opens the search result it belongs to', async () => {
  const onClose = jest.fn();

  render(<ViewList title='Best match' items={[{ id: 'Rules', view: page('Rules') }]} loading={false} onClose={onClose} />);
  fireEvent.click(await screen.findByRole('img', { name: /^Verified by/ }));

  expect(mockToView.mock.calls[0][0]).toBe('Rules');
  expect(onClose).toHaveBeenCalled();
});

describe('in the bar', () => {
  const openPage = async (...names: string[]) => {
    render(
      <MemoryRouter>
        <Breadcrumb crumbs={names.map(page)} toView={mockToView} variant={UIVariant.App} />
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: 'Verified' });
  };

  it('opens the page above that it belongs to', async () => {
    await openPage('Handbook', 'Rules');
    await act(async () => {
      fireEvent.click(screen.getByRole('img', { name: /^Verified by/ }));
    });

    expect(mockToView).toHaveBeenCalledWith('Handbook');
  });

  it('is a button with its word for the open page, and opens the details', async () => {
    await openPage('Handbook', 'Rules');
    fireEvent.click(screen.getByRole('button', { name: 'Verified' }));

    expect(await screen.findByRole('dialog', { name: 'Verification' })).toBeTruthy();
    expect(mockToView).not.toHaveBeenCalled();
  });

  it('also stands beside the pages in the list of all pages', async () => {
    await openPage('Handbook', 'Old rules', 'Benefits', 'Travel', 'Rules');
    expect(screen.queryByRole('img', { name: /^Expired/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Breadcrumbs' }));
    fireEvent.click(await screen.findByRole('img', { name: /^Expired/ }));

    expect(mockToView).toHaveBeenCalledWith('Old rules');
  });
});

describe('in the breadcrumb block of a document', () => {
  const navigate = jest.fn();

  beforeEach(() => {
    jest.mocked(useDocumentPath).mockReturnValue({
      views: ['Handbook', 'Draft', 'Rules'].map(page),
      deleted: false,
      rowLabel: undefined,
      currentId: 'Rules',
      currentContainer: undefined,
      variant: UIVariant.App,
      navigate,
    });
    render(<BreadcrumbBlock node={{} as never}>{null}</BreadcrumbBlock>);
  });

  it('stands beside the pages above, and opens the page it belongs to', async () => {
    const [mark, ...others] = await screen.findAllByRole('img', { name: /^Verified by/ });

    expect(others).toEqual([]);
    fireEvent.click(mark);
    expect(navigate).toHaveBeenCalledWith('Handbook');
  });
});
