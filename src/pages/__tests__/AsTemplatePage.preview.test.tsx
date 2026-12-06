import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { PublishService } from '@/application/services/domains';
import AsTemplateForm from '@/components/as-template/AsTemplateForm';
import AsTemplatePage from '@/pages/AsTemplatePage';

jest.mock('@/application/services/domains', () => ({ PublishService: { getViewInfo: jest.fn() } }));
jest.mock('@/components/as-template', () => ({
  AsTemplate: (props: { viewUrl: string; viewName: string }) => (
    <AsTemplateForm
      viewUrl={props.viewUrl}
      onSubmit={jest.fn()}
      defaultValues={{
        name: props.viewName,
        about: '',
        description: '',
        related_view_ids: [],
      }}
    />
  ),
}));
jest.mock('@/components/as-template/related-template/RelatedTemplates', () => ({
  __esModule: true,
  default: jest.requireActual('react').forwardRef(() => null),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/error/NotFound', () => () => <div>Unknown publication</div>);

const viewId = 'ca72448d-8318-43a4-915c-99020ae25030';
const getInfo = PublishService.getViewInfo as jest.Mock;

it('uses the published view metadata for the preview and safely preserves a literal percent in the name', async () => {
  getInfo.mockResolvedValue({ namespace: 'team', publishName: 'Notes and plans' });
  const search = new URLSearchParams({ viewId, viewName: '100%', viewUrl: 'https://unrelated.example/other/page' });
  const { container } = render(
    <MemoryRouter initialEntries={[`/as-template?${search}`]}>
      <AsTemplatePage />
    </MemoryRouter>
  );

  await waitFor(() =>
    expect(container.querySelector('iframe')?.src).toBe(
      `${location.origin}/team/Notes%20and%20plans?theme=light&template=true`
    )
  );
  expect(getInfo).toHaveBeenCalledWith(viewId);
  expect(screen.getByDisplayValue('100%')).toBeTruthy();
});

it('keeps the frame unmounted if the publication cannot be resolved', async () => {
  getInfo.mockRejectedValue(new Error('unpublished'));
  const { container } = render(
    <MemoryRouter initialEntries={[`/as-template?viewId=${viewId}&viewUrl=https://example.com/team/page`]}>
      <AsTemplatePage />
    </MemoryRouter>
  );

  await screen.findByText('Unknown publication');
  expect(container.querySelector('iframe')).toBeNull();
});
