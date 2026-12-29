import { act, fireEvent, render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';

import en from '@/@types/translations/en.json';
import { databaseDoc, VIEW_ID } from '@/application/database-yjs/__tests__/database-documents';
import { DatabaseContext } from '@/application/database-yjs/context';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { SERVER_INFO_LOADING, updateServerInfo } from '@/utils/server-info';

import { ColorRulesSettings, ColorRulesSheetHost } from '../ColorRulesSettings';

/** A view whose settings menu, still closed, has conditional color and one other setting. */
export async function showView({ readOnly = false, onOtherSetting = () => undefined } = {}) {
  const i18n = createInstance();
  const doc = databaseDoc({ view: {}, fields: {} });

  await i18n.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } } });
  updateServerInfo(getCloudBaseURL(), {
    status: 'available',
    info: { enable_conditional_colors: true },
  } as Parameters<typeof updateServerInfo>[1]);

  return render(
    <I18nextProvider i18n={i18n}>
      <DatabaseContext.Provider
        value={{
          databaseDoc: doc,
          databasePageId: VIEW_ID,
          activeViewId: VIEW_ID,
          readOnly,
          rowMap: {},
          workspaceId: 'workspace',
        }}
      >
        <ColorRulesSheetHost>
          <DropdownMenu>
            <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={onOtherSetting}>Other setting</DropdownMenuItem>
              <ColorRulesSettings />
            </DropdownMenuContent>
          </DropdownMenu>
        </ColorRulesSheetHost>
      </DatabaseContext.Provider>
    </I18nextProvider>
  );
}

// A menu finds its place a moment after it opens.
export const openSettingsMenu = () =>
  act(async () => void fireEvent.keyDown(screen.getByText('Settings'), { key: 'Enter' }));

export const openColorRules = () => act(async () => void fireEvent.click(screen.getByTestId('color-rules-trigger')));

/** Makes the window as narrow as that of a phone, until the returned function is called. */
export function narrowWindow() {
  const { innerWidth } = window;
  const resize = (width: number) => {
    window.innerWidth = width;
    window.dispatchEvent(new Event('resize'));
  };

  resize(400);
  return () => resize(innerWidth);
}

export const forgetServer = () => {
  updateServerInfo(getCloudBaseURL(), { status: 'unsupported' });
  updateServerInfo(getCloudBaseURL(), SERVER_INFO_LOADING);
};
