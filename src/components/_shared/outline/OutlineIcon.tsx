import { ReactComponent as ToggleListIcon } from '@/assets/icons/toggle_list.svg';

function OutlineIcon({
  isExpanded,
  setIsExpanded,
  level,
  label,
}: {
  isExpanded: boolean;
  setIsExpanded: (isExpanded: boolean) => void;
  level: number;
  label?: string;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      aria-expanded={isExpanded}
      data-testid={isExpanded ? 'outline-toggle-collapse' : 'outline-toggle-expand'}
      style={{
        // The extra 0.5rem is hit area to the left of the 20px triangle. The
        // matching -ml-2 keeps the icon and the following content in place,
        // so the target grows into the sidebar padding instead of shifting
        // the row. Height grows from 20px to 28px, within the 30px row.
        paddingLeft: `calc(${1.125 * level}em + 0.5rem)`,
      }}
      onClick={(e) => {
        e.stopPropagation();
        setIsExpanded(!isExpanded);
      }}
      className={
        '-ml-2 flex h-7 items-center justify-end opacity-50 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
      }
    >
      <ToggleListIcon
        className={`${isExpanded ? 'rotate-90 transform ' : ''}rounded-[2px] hover:bg-fill-content-hover`}
      />
    </button>
  );
}

export default OutlineIcon;
