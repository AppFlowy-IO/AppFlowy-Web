import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as RegenerateCircleIcon } from '@/assets/icons/ai_regenerate.svg';
import { ReactComponent as RegenerateIcon } from '@/assets/icons/regenerate.svg';
import { ReactComponent as ChevronIcon } from '@/assets/icons/triangle_down.svg';
import { ReactComponent as TryAgainIcon } from '@/assets/icons/undo.svg';
import { FormatGroup } from '@/components/chat/components/ui/format-group';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { useChatMessagesContext } from '@/components/chat/provider/messages-provider';
import { useResponseFormatContext } from '@/components/chat/provider/response-format-provider';
import { OutputContent, OutputLayout } from '@/components/chat/types';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';


export function Regenerations({ id, sideOffset }: { id: number; sideOffset: number }) {
  const { t } = useTranslation();
  const { getQuestionIdForAnswer, getMessage } = useChatMessagesContext();
  const { getMessageResponseFormat } = useResponseFormatContext();

  const { regenerateAnswer } = useMessagesHandlerContext();

  const parentQuestionId = getQuestionIdForAnswer(id);
  const question = parentQuestionId === undefined ? undefined : getMessage(parentQuestionId);
  const textOnly = Boolean(question?.author.meta?.starter_page_context_id);
  const savedFormat = parentQuestionId ? getMessageResponseFormat(parentQuestionId) : undefined;
  const [outputContent, setOutputContent] = useState<OutputContent | undefined>(savedFormat?.output_content);
  const [outputLayout, setOutputLayout] = useState<OutputLayout | undefined>(savedFormat?.output_layout);

  const regenerate = useCallback(() => {
    if (parentQuestionId !== undefined) void regenerateAnswer(parentQuestionId);
  }, [parentQuestionId, regenerateAnswer]);

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            disabled={parentQuestionId === undefined}
            aria-label={t('chat.button.tryAgain')}
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={() => {
              void regenerate();
            }}
            variant={'ghost'}
            size={'icon'}
          >
            <TryAgainIcon className='h-5 w-5 text-icon-secondary' />
          </Button>
        </TooltipTrigger>
        <TooltipContent align={'center'} side={'bottom'}>
          {t('chat.button.tryAgain')}
        </TooltipContent>
      </Tooltip>
      <Popover modal onOpenChange={(open) => {
        if (open) {
          setOutputContent(textOnly ? OutputContent.TEXT : savedFormat?.output_content ?? OutputContent.TEXT);
          setOutputLayout(savedFormat?.output_layout);
        }
      }}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                disabled={parentQuestionId === undefined}
                aria-label={t('chat.button.changeFormat')}
                onMouseDown={(e) => {
                  e.preventDefault();
                }}
                variant={'ghost'}
                size={'icon'}
                className={`!w-10 gap-0`}
              >
                <RegenerateIcon className='h-5 w-5 text-icon-secondary' />
                <ChevronIcon className='h-5 w-3 text-icon-tertiary' />
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent align={'center'} side={'bottom'}>
            {t('chat.button.changeFormat')}
          </TooltipContent>
        </Tooltip>
        <PopoverContent
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          sideOffset={sideOffset}
          className='flex !min-w-[0px] items-center gap-1 !rounded-[8px] border border-border-primary p-0.5'
        >
          <FormatGroup
            textOnly={textOnly}
            outputContent={outputContent}
            outputLayout={outputLayout}
            setOutputContent={(content) => {
              setOutputContent(content);
              setOutputLayout((previous) => previous ?? OutputLayout.Flex);
            }}
            setOutputLayout={setOutputLayout}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={'link'}
                size={'icon'}
                aria-label={t('chat.button.regenerateWithNewFormat')}
                disabled={outputContent === undefined || outputLayout === undefined}
                onClick={() => {
                  if (parentQuestionId === undefined || outputContent === undefined || outputLayout === undefined) {
                    return;
                  }

                  void regenerateAnswer(parentQuestionId, {
                    output_content: outputContent,
                    output_layout: outputLayout,
                  });
                }}
                className='p-0 text-fill-theme-thick'
              >
                <RegenerateCircleIcon className='h-7 w-7' />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('chat.button.regenerateWithNewFormat')}</TooltipContent>
          </Tooltip>
        </PopoverContent>
      </Popover>
    </>
  );
}

export default Regenerations;
