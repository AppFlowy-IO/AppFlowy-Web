import { DatabaseViewLayout } from '@/application/types';
import { ColorRulesSettings } from '@/components/database/components/conditional-color/settings/ColorRulesSettings';
import GridSettingGroup from '@/components/database/components/settings/GridSettingGroup';
import Layout from '@/components/database/components/settings/Layout';
import Properties from '@/components/database/components/settings/Properties';
import { GridSettingsMenu } from './GridSettingsMenu';

import type { ReactNode } from 'react';

/**
 * The Grid settings rows: properties, layout and grouping (desktop's order).
 * Also rendered by a dashboard widget's settings host.
 */
export function GridSettingsItems() {
  return (
    <>
      <Properties />
      <Layout currentLayout={DatabaseViewLayout.Grid} />
      <GridSettingGroup />
      <ColorRulesSettings />
    </>
  );
}

function GridSettings({ children }: { children: ReactNode }) {
  return (
    <GridSettingsMenu trigger={children}>
      <GridSettingsItems />
    </GridSettingsMenu>
  );
}

export default GridSettings;
