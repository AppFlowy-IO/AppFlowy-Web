import { forwardRef, memo } from 'react';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { EditorElementProps, DividerNode as DividerBlock } from '@/components/editor/editor.type';

export const DividerNode = memo(
  forwardRef<HTMLDivElement, EditorElementProps<DividerBlock>>(({ node, children, className, ...attributes }, ref) => {
    const editor = useSlateStatic();
    const readOnly = useReadOnly() || editor.isElementReadOnly(node);

    return (
      <div
        {...attributes}
        contentEditable={readOnly ? false : undefined}
        ref={ref}
        className={`${className ?? ''} divider-node relative w-full rounded`}
      >
        <div contentEditable={false} className={'w-full py-2'}>
          <hr className={'border-line-border'} />
        </div>
        <div className='absolute h-full w-full caret-transparent opacity-0'>{children}</div>
      </div>
    );
  })
);

export default DividerNode;
