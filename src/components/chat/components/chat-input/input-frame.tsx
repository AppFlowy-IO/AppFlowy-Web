import { forwardRef, type ReactNode } from 'react';

export const chatInputTextClassName =
  'h-full min-h-[32px] w-full resize-none !border-none !px-1.5 !py-1 !text-sm caret-primary !shadow-none !outline-none !ring-0';

interface Props {
  children: ReactNode;
  focused: boolean;
  invalid?: boolean;
}

/** The owner measures its input and decides which composer has keyboard focus. */
export const ChatInputFrame = forwardRef<HTMLDivElement, Props>(function ChatInputFrame(
  { children, focused, invalid }, ref
) {
  const ring = focused && !invalid ? 'border-primary ring-1 ring-ring' : 'ring-0';
  const border = invalid ? 'border-border-error-thick' : 'border-border';

  return (
    <div
      ref={ref}
      className={`relative flex flex-col justify-between gap-1 border ${ring} w-full rounded-[12px] ${border} px-2 py-1 focus:border-primary`}
    >
      {children}
    </div>
  );
});
