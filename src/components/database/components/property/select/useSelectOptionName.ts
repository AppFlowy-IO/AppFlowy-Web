import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { SelectOption } from '@/application/database-yjs';
import { useUpdateSelectOption } from '@/application/database-yjs/dispatch';

export function useSelectOptionName(fieldId: string, option?: SelectOption) {
  const { t } = useTranslation();
  const update = useUpdateSelectOption(fieldId);
  // Until the user types, follow peer renames. An untouched editor must never write back an older name.
  const [draft, setDraft] = useState<string>();

  const reset = () => setDraft(undefined);
  const commit = () => {
    if (option && draft !== undefined && update(option.id, { name: draft }) === 'duplicate') {
      toast.error(t('grid.field.optionAlreadyExist'));
    }

    reset();
  };

  return { value: draft ?? option?.name ?? '', setValue: setDraft, commit, reset };
}
