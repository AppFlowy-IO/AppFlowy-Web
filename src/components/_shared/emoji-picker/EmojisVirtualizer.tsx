import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { PER_ROW_EMOJI_COUNT } from '@/components/_shared/emoji-picker/const';
import EmojiItem from '@/components/_shared/emoji-picker/EmojiItem';
import { Emoji } from '@/components/_shared/emoji-picker/EmojiPicker.hooks';

// The avatar picker is narrower than the page picker. Match the row grouping
// without reserving fixed gaps that clip the final column.
const rowStyle = { gridTemplateColumns: `repeat(${PER_ROW_EMOJI_COUNT}, minmax(0, 1fr))` };

function EmojisVirtualizer ({
  onSelected,
  data,
}: {
  data: {
    id: string
    type: 'category' | 'emojis'
    emojis?: Emoji[] | undefined
    category?: string | undefined
  }[];
  onSelected: (emoji: string) => void;
}) {
  const { t } = useTranslation();
  const parentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: data.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 36,
    overscan: 5,
  });

  const getCategoryName = useCallback(
    (id: string) => {
      const i18nName: Record<string, string> = {
        frequent: t('emoji.categories.frequentlyUsed'),
        people: t('emoji.categories.people'),
        nature: t('emoji.categories.nature'),
        foods: t('emoji.categories.food'),
        activity: t('emoji.categories.activities'),
        places: t('emoji.categories.places'),
        objects: t('emoji.categories.objects'),
        symbols: t('emoji.categories.symbols'),
        flags: t('emoji.categories.flags'),
      };

      return i18nName[id];
    },
    [t],
  );

  const items = virtualizer.getVirtualItems();

  return (
    <div
      ref={parentRef}
      className="List"
      style={{
        height: '100%',
        overflowY: 'auto',
        contain: 'strict',
      }}
    >
      <div
        style={{
          height: virtualizer.getTotalSize(),
          width: '100%',
          position: 'relative',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            transform: `translateY(${items[0]?.start ?? 0}px)`,
          }}
        >
          {items.map((virtualRow) => (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              className="grid w-full justify-items-center pb-2"
              style={rowStyle}
            >
              {data[virtualRow.index].type === 'category' ? (
                <div className="col-span-full w-full text-text-secondary font-medium">
                  {getCategoryName(
                    data[virtualRow.index].id,
                  )}
                </div>
              ) : (
                data[virtualRow.index].emojis?.map((emoji) => (
                  <EmojiItem
                    key={emoji.id}
                    isFlag={data[virtualRow.index].category === 'flags'}
                    emoji={emoji}
                    onClick={() => {
                      onSelected(emoji.native);
                    }}
                  />
                ))
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default EmojisVirtualizer;