import { createRoot } from 'react-dom/client';

import type { PersonCell as PersonCellData } from '@/application/database-yjs/cell.type';
import { FieldType } from '@/application/database-yjs/database.type';
import { initAPIService } from '@/application/services/js-services/http/core';
import { AuthInternalContext } from '@/components/app/contexts/AuthInternalContext';
import { PersonCell } from '@/components/database/components/cell/person';
import '@/styles/global.css';

initAPIService({ baseURL: location.origin, gotrueURL: location.origin, wsURL: '' });

const cell: PersonCellData = {
  createdAt: 0,
  lastModified: 0,
  fieldType: FieldType.Person,
  data: JSON.stringify(['harbor', '00000000-0000-0000-0000-000000000000', 'ada']),
};

createRoot(document.getElementById('root')!).render(
  <AuthInternalContext.Provider
    value={{ currentWorkspaceId: 'test', isAuthenticated: true, onChangeWorkspace: async () => undefined }}
  >
    {[133, 360].map((width) =>
      [false, true].map((wrap) => (
        <div key={`${width}-${wrap}`} style={{ width }}>
          <PersonCell cell={cell} fieldId='respondent' rowId={`${width}-${wrap}`} wrap={wrap} readOnly />
        </div>
      ))
    )}
  </AuthInternalContext.Provider>
);
