import { type KeyboardEvent, useRef, useState } from 'react';

export function useNavigationKey(
  properties: ReadonlyArray<{ id: string }>,
  searching: boolean,
  onSelect: (id: string) => void
) {
  const listRef = useRef<HTMLDivElement>(null);
  const [activeId, setSelectedId] = useState<string | null>(null);

  // The search can remove the highlighted row before Enter is pressed.
  const highlighted = activeId === null ? -1 : properties.findIndex((property) => property.id === activeId);
  const index = highlighted === -1 && searching ? 0 : highlighted;
  const selectedId = properties[index]?.id ?? null;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const { key, nativeEvent } = event;

    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Enter') return;
    if (nativeEvent.isComposing || nativeEvent.keyCode === 229 || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    event.preventDefault();
    event.stopPropagation();
    if (!properties.length) return;
    if (key === 'Enter') {
      if (selectedId) onSelect(selectedId);
      return;
    }

    const previous = index <= 0 ? properties.length - 1 : index - 1;
    const next = key === 'ArrowDown' ? (index + 1) % properties.length : previous;

    setSelectedId(properties[next].id);
    listRef.current?.children[next]?.scrollIntoView?.({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
  };

  return { selectedId, setSelectedId, listRef, onKeyDown };
}
