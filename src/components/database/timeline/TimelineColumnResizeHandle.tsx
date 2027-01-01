import { ColumnResizeHandle } from '@/components/database/components/grid/ColumnResizeHandle';

import type { ComponentProps } from 'react';

export function TimelineColumnResizeHandle(props: ComponentProps<typeof ColumnResizeHandle>) {
  return <ColumnResizeHandle {...props} data-testid={`timeline-column-resize-${props.fieldId}`} />;
}
