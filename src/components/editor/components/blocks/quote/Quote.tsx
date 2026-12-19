import { forwardRef, memo } from 'react';

import { EditorElementProps, QuoteNode } from '@/components/editor/editor.type';

export const Quote = memo(
  forwardRef<HTMLDivElement, EditorElementProps<QuoteNode>>(({ node: _, children, className, ...attributes }, ref) => (
    <div {...attributes} ref={ref} className={`${className ?? ''} quote-block`}>
      <span className='quote-rail' contentEditable={false} aria-hidden='true' />
      <div className='quote-content'>{children}</div>
    </div>
  ))
);

export default Quote;
