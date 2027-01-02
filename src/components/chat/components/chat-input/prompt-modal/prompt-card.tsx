import { useTranslation } from 'react-i18next';

import { AiPrompt } from '@/components/chat/types/prompt';
import { cn } from '@/lib/utils';

export function PromptCard({
  prompt,
  isSelected,
  onPreview,
  onUsePrompt,
}: {
  prompt: AiPrompt;
  isSelected: boolean;
  onPreview: () => void;
  onUsePrompt: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div
      role='group'
      aria-label={prompt.name}
      onMouseEnter={onPreview}
      className={cn(
        'group/prompt flex shrink-0 items-start rounded-[8px] border-[1.5px]',
        isSelected ? 'border-border-theme-thick' : 'border-border-primary',
      )}
    >
      <button
        type='button'
        className='flex min-w-0 flex-1 cursor-pointer flex-col p-2 text-start'
        onMouseDown={(e) => e.preventDefault()}
        onFocus={onPreview}
        onClick={onPreview}
      >
        <span className='truncate text-sm text-text-primary'>
          {prompt.name}
        </span>
        <span className='line-clamp-2 text-xs text-text-secondary'>
          {prompt.content}
        </span>
      </button>
      {/* Keep the action in the layout so hovering never covers or reflows the preview. */}
      <button
        type='button'
        className='me-1.5 mt-1.5 max-w-[50%] shrink-0 cursor-pointer break-words rounded-[8px] border border-border-primary bg-surface-primary px-2 py-1.5 text-sm text-text-primary opacity-0 shadow-md hover:bg-surface-primary-hover group-focus-within/prompt:opacity-100 group-hover/prompt:opacity-100 [@media(hover:none)]:opacity-100'
        onClick={onUsePrompt}
      >
        {t('chat.customPrompt.usePrompt')}
      </button>
    </div>
  );
}
