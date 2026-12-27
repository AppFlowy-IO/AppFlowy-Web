import { useTranslation } from 'react-i18next';

import { BOARD_COLUMN_BASE_COLORS } from '@/application/database-yjs/board-column-color';
import { ShownRule } from '@/application/database-yjs/conditional-color/settings-store';
import { SelectOptionColor } from '@/application/database-yjs/fields';
import { ReactComponent as ConditionalColorIcon } from '@/assets/icons/conditional_color.svg';
import { ColorTile, ColorTileIcon } from '@/components/_shared/color-picker';
import { SelectOptionColorMap } from '@/components/database/components/cell/cell.const';
import type { Translate } from '@/components/database/components/filters/filter-conditions';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { renderColor } from '@/utils/color';

/** The names of the hues, in the order of `BOARD_COLUMN_BASE_COLORS`. */
const HUE_NAMES = ['mauve', 'lilac', 'camellia', 'papaya', 'mango', 'olive', 'grass', 'jade', 'azure', 'iron'];

/** No color, and the hues of select options. */
const COLORS: readonly (string | null)[] = [null, ...BOARD_COLUMN_BASE_COLORS];

type Color = ShownRule['color'];

/** The place of the hue of a color. Every hue has two shades. -1 for none, and for a color of a newer version. */
function hueOf(color: Color): number {
  return Object.values<string>(SelectOptionColor).indexOf(color ?? '') % BOARD_COLUMN_BASE_COLORS.length;
}

function useColorName() {
  const t: Translate = useTranslation().t;

  return (color: Color) => t(`colors.${HUE_NAMES[hueOf(color)] ?? 'default'}`);
}

/** Colored rows show the hue, and not the shade. */
function swatch(color: Color): string {
  const base = BOARD_COLUMN_BASE_COLORS[hueOf(color)];

  return base ? `var(${SelectOptionColorMap[base]})` : renderColor('');
}

/** What tests find a color by. */
const colorId = (color: Color) => color ?? 'default';

export function RuleColorPalette({ selected, onSelect }: { selected: Color; onSelect: (color: string | null) => void }) {
  const colorName = useColorName();

  return (
    <div className='flex flex-wrap gap-2 px-2 py-1.5'>
      {COLORS.map((color) => (
        <Tooltip key={colorId(color)}>
          <TooltipTrigger asChild>
            <ColorTile
              active={color === selected}
              aria-label={colorName(color)}
              data-color={colorId(color)}
              data-testid='color-rule-color'
              onClick={() => onSelect(color)}
              value={swatch(color)}
            />
          </TooltipTrigger>
          <TooltipContent>{colorName(color)}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

/** The color of a rule in a list. */
export function RuleColorIcon({ rule: { color, matches_option: isMatching } }: { rule: ShownRule }) {
  const { t } = useTranslation();
  const colorName = useColorName();
  const name = isMatching ? t('grid.conditionalColor.matchOption') : colorName(color);

  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <span
          aria-label={name}
          className='flex h-5 w-5 shrink-0 items-center justify-center'
          data-color={isMatching ? 'match_option' : colorId(color)}
          data-testid='color-rule-color-icon'
          role='img'
        >
          {isMatching ? (
            <ConditionalColorIcon aria-hidden='true' className='text-icon-secondary' />
          ) : (
            <ColorTileIcon value={swatch(color)} />
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}
