import { act, render, screen } from '@testing-library/react';

import { ViewLayout } from '@/application/types';

import { TitleAutoFocusContext } from '../TitleAutoFocusContext';
import ViewMetaPreview from '../ViewMetaPreview';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/cutsom-icon', () => ({ CustomIconPopover: () => null }));
jest.mock('@/components/_shared/view-icon/PageIcon', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/view-meta/AddIconCover', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/view-meta/ViewCover', () => ({ __esModule: true, default: () => null }));

const page = (
  <ViewMetaPreview
    viewId='page'
    name='Cited page'
    layout={ViewLayout.Document}
    readOnly={false}
    workspaceId='workspace'
    visibleViewIds={[]}
  />
);

/** The title takes the cursor in the frame after it appears. */
async function renderUntilNextFrame(ui: JSX.Element) {
  render(ui);
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  return screen.getByTestId('page-title-input');
}

describe('ViewMetaPreview title focus', () => {
  it('takes the cursor as a page opens', async () => {
    const title = await renderUntilNextFrame(page);

    expect(document.activeElement).toBe(title);
  });

  it('leaves the cursor alone in a panel beside other work', async () => {
    const title = await renderUntilNextFrame(
      <TitleAutoFocusContext.Provider value={false}>{page}</TitleAutoFocusContext.Provider>
    );

    expect(title.textContent).toBe('Cited page');
    expect(document.activeElement).toBe(document.body);
  });
});
