import { type KeyboardEvent, useRef, useState } from 'react';

export function useNavigationKey(rowIds: string[], onToggleSelectedRowId: (rowId: string) => void) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [activeId, setSelectedId] = useState<string | null>(null);
  // A filter or a peer edit can remove the active row between keystrokes.
  // Highlight and activate the same visible result in this render.
  const selectedId = activeId && rowIds.includes(activeId) ? activeId : rowIds[0] ?? null;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    const { key } = event;

    if (key !== 'Enter' && key !== 'ArrowDown' && key !== 'ArrowUp') return;

    event.preventDefault();
    event.stopPropagation();

    if (!selectedId) return;
    if (key === 'Enter') {
      onToggleSelectedRowId(selectedId);
      return;
    }

    const step = key === 'ArrowDown' ? 1 : -1;
    const nextId = rowIds[(rowIds.indexOf(selectedId) + step + rowIds.length) % rowIds.length];

    setSelectedId(nextId);
    const rows = menuRef.current?.querySelectorAll<HTMLElement>('[data-row-id]');

    Array.from(rows ?? []).find((row) => row.dataset.rowId === nextId)?.scrollIntoView?.({ block: 'nearest' });
  };

  return { menuRef, selectedId, setSelectedId, onKeyDown };
}
