import { useImperativeHandle, useState, type Ref } from 'react';

import { SelectOption } from '@/application/database-yjs';
import Option from '@/components/database/components/property/select/Option';
import {
  OptionDragContext,
  useOptionDragContextValue,
} from '@/components/database/components/property/select/useOptionDragContext';

function Options({
  fieldId,
  selectedOptionIds,
  onSelectOption,
  hoveredId,
  onHover,
  options,
  revealRef,
}: {
  fieldId: string;
  selectedOptionIds?: string[];
  onSelectOption?: (optionId: string) => void;
  hoveredId?: string;
  onHover?: (id: string) => void;
  options: SelectOption[];
  revealRef?: Ref<(index: number) => void>;
}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  const contextValue = useOptionDragContextValue(fieldId, options, container);

  // Use layout coordinates so an opening scale animation cannot skew the
  // measured row. Only the option list should move, never the page behind it.
  useImperativeHandle(
    revealRef,
    () => (index) => {
      const row = container?.children[index];

      if (!container || !(row instanceof HTMLElement)) return;

      const top = row.offsetTop;
      const bottom = top + row.offsetHeight;

      if (top < container.scrollTop) {
        container.scrollTop = top;
      } else if (bottom > container.scrollTop + container.clientHeight) {
        container.scrollTop = bottom - container.clientHeight;
      }
    },
    [container]
  );

  return (
    <OptionDragContext.Provider value={contextValue}>
      <div
        ref={setContainer}
        className={'appflowy-scroller relative max-h-[260px] min-h-0 w-full overflow-hidden overflow-y-auto pt-1'}
      >
        {options.map((option) => (
          <Option
            key={option.id}
            option={option}
            fieldId={fieldId}
            isSelected={selectedOptionIds?.includes(option.id)}
            onSelect={onSelectOption}
            isHovered={hoveredId === option.id}
            onHover={onHover}
          />
        ))}
      </div>
    </OptionDragContext.Provider>
  );
}

export default Options;
