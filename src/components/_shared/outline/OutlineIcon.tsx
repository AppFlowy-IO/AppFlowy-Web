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
        // Indent is margin, not padding: the button itself stays exactly
        // 24x28px (w-6/h-7) inside its slot, so it never overlaps the
        // neighbouring control and fits the 30px row.
        marginLeft: 1.125 * level + 'em',
      }}
      onClick={(e) => {
        e.stopPropagation();
        setIsExpanded(!isExpanded);
      }}
      className={
        'flex h-7 w-6 shrink-0 items-center justify-center opacity-50 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
      }
    >
      <ToggleListIcon
        className={`${isExpanded ? 'rotate-90 transform ' : ''}rounded-[2px] hover:bg-fill-content-hover`}
      />
    </button>
  );
}

export default OutlineIcon;
