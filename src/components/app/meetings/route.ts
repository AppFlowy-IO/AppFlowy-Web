import { generatePath } from 'react-router-dom';

export const MEETINGS_ROUTE = '/app/:workspaceId/meetings';

export function meetingsPath(workspaceId: string) {
  return generatePath(MEETINGS_ROUTE, { workspaceId });
}
