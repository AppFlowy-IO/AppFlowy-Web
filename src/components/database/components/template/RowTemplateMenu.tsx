import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as TableIcon } from '@/assets/icons/table.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';

interface Action {
  rowId: string;
  open: (trigger: HTMLButtonElement) => void;
}

const ActionContext = createContext<Action | null>(null);
const RegisterContext = createContext<Dispatch<SetStateAction<Action | null>> | null>(null);

// A peek can sit on top of another editable row. Only its own editor may
// supply the action, even when both surfaces show the same row ID.
export function RowTemplateMenuProvider({ children }: { children: ReactNode }) {
  const [action, setAction] = useState<Action | null>(null);

  return (
    <RegisterContext.Provider value={setAction}>
      <ActionContext.Provider value={action}>{children}</ActionContext.Provider>
    </RegisterContext.Provider>
  );
}

export function useRegisterRowTemplate(rowId: string, open: Action['open'] | undefined) {
  const register = useContext(RegisterContext);
  const latest = useLatest(open);
  const enabled = !!open;

  useLayoutEffect(() => {
    if (!register || !enabled) return;
    const action: Action = { rowId, open: (trigger) => latest.current?.(trigger) };

    register(action);
    return () => register((current) => (current === action ? null : current));
  }, [enabled, latest, register, rowId]);
}

export function useRowTemplateAction(rowId: string | null | undefined) {
  const action = useContext(ActionContext);

  return action && action.rowId === rowId ? action : null;
}

export function useRowTemplateMenu(rowId: string | null | undefined) {
  const { t } = useTranslation();
  const action = useRowTemplateAction(rowId);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const opening = useRef(false);

  const item = action && (
    <DropdownMenuItem
      data-testid='apply-template'
      onSelect={() => {
        if (!triggerRef.current) return;
        opening.current = true;
        action.open(triggerRef.current);
      }}
    >
      <TableIcon aria-hidden className='h-5 w-5 text-icon-secondary' />
      {t('grid.rowTemplate.applyTemplate', { defaultValue: 'Apply template' })}
    </DropdownMenuItem>
  );

  // The dialog owns focus until it returns it to the persistent menu button.
  const onCloseAutoFocus = (event: Event) => {
    if (opening.current) event.preventDefault();
    opening.current = false;
  };

  return { item, triggerRef, onCloseAutoFocus };
}
