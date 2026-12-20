import dayjs from 'dayjs';
import { memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RowComment } from '@/application/row-comment.type';
import { ReactComponent as AddEmojiIcon } from '@/assets/icons/add_emoji.svg';
import { ReactComponent as CheckCircleIcon } from '@/assets/icons/check_circle.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as EditIcon } from '@/assets/icons/edit.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { EmojiPicker } from '@/components/_shared/emoji-picker';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import AddCommentInput from './AddCommentInput';
import { CommentDraftContext } from './CommentDraftContext';
import DeleteCommentConfirm from './DeleteCommentConfirm';
import MemberAvatar, { getMemberDisplayName } from './MemberAvatar';
import { RowCommentAttachments } from './RowCommentAttachments';
import { useRowCommentDispatch, useRowCommentState } from './RowCommentContext';
import RowCommentReactions from './RowCommentReactions';

import type { ReactNode } from 'react';

const DESKTOP_PERSON_MENTION_PATTERN = /@\[([^\]\n]+)\]\(([^)\s]+)\)/g;

function renderCommentContent(content: string): ReactNode {
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  DESKTOP_PERSON_MENTION_PATTERN.lastIndex = 0;

  while ((match = DESKTOP_PERSON_MENTION_PATTERN.exec(content)) !== null) {
    const [raw, name, personId] = match;

    if (match.index > lastIndex) {
      parts.push(content.slice(lastIndex, match.index));
    }

    parts.push(
      <span
        key={`${personId}-${match.index}`}
        data-mention-id={personId}
        className={'inline-flex max-w-full items-baseline align-baseline'}
      >
        <span className={'mr-0.5 text-text-tertiary'}>@</span>
        <span className={'truncate text-text-secondary'}>{name}</span>
      </span>
    );

    lastIndex = match.index + raw.length;
  }

  if (parts.length === 0) {
    return content;
  }

  if (lastIndex < content.length) {
    parts.push(content.slice(lastIndex));
  }

  return parts;
}

function RowCommentItem({
  comment,
  isFirst = false,
  isLast = false,
  showResolveAction = isFirst,
}: {
  comment: RowComment;
  isFirst?: boolean;
  isLast?: boolean;
  showResolveAction?: boolean;
}) {
  const { t } = useTranslation();
  const { editingCommentId, replyingCommentId, currentUserId, currentUserUid, members, canComment } = useRowCommentState();
  const {
    setEditingCommentId,
    setReplyingCommentId,
    updateComment,
    deleteComment,
    resolveComment,
    toggleReaction,
  } = useRowCommentDispatch();

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editContent, setEditContent] = useState(comment.content);
  const [tick, setTick] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [hasOpenedReply, setHasOpenedReply] = useState(false);
  const actionsForceVisible = menuOpen || emojiOpen;

  const isEditing = editingCommentId === comment.id;
  const editDraftId = useId();
  const notifyDraft = useContext(CommentDraftContext);
  const hasEditDraft = isEditing && editContent !== comment.content;

  useLayoutEffect(() => {
    notifyDraft?.(editDraftId, hasEditDraft);
    return () => notifyDraft?.(editDraftId, false);
  }, [editDraftId, hasEditDraft, notifyDraft]);

  // Sync editContent when the underlying comment changes (e.g., external collaborative edit)
  useEffect(() => {
    if (!isEditing) {
      setEditContent(comment.content);
    }
  }, [comment.content, isEditing]);

  // Refresh relative time every 60 seconds
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 60_000);

    return () => clearInterval(id);
  }, []);
  const isOwner = comment.authorId === currentUserId || comment.authorId === currentUserUid;
  const isParent = !comment.parentCommentId;
  const isReplying = replyingCommentId === comment.id;
  const wasEdited = comment.updatedAt > comment.createdAt;
  const renderedContent = useMemo(() => renderCommentContent(comment.content), [comment.content]);

  const relativeTime = useMemo(() => {
    const now = dayjs();
    const created = dayjs.unix(comment.createdAt);
    const diffSec = now.diff(created, 'second');
    const diffMin = now.diff(created, 'minute');
    const diffHour = now.diff(created, 'hour');
    const diffDay = now.diff(created, 'day');

    if (diffSec < 60) {
      return t('globalComment.showSeconds', { count: Math.max(0, diffSec) });
    } else if (diffMin < 60) {
      return t('globalComment.showMinutes', { count: diffMin });
    } else if (diffHour < 24) {
      return t('globalComment.showHours', { count: diffHour });
    } else {
      return t('globalComment.showDays', { count: diffDay });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comment.createdAt, tick, t]);

  const fullTime = useMemo(
    () => dayjs.unix(comment.createdAt).format('YYYY-MM-DD HH:mm:ss'),
    [comment.createdAt]
  );

  const handleStartEdit = useCallback(() => {
    setEditContent(comment.content);
    setEditingCommentId(comment.id);
  }, [comment.content, comment.id, setEditingCommentId]);

  const handleSaveEdit = useCallback(() => {
    if (!editContent.trim()) return;
    updateComment(comment.id, editContent);
  }, [editContent, comment.id, updateComment]);

  const handleCancelEdit = useCallback(() => {
    setEditingCommentId(null);
    setEditContent(comment.content);
  }, [comment.content, setEditingCommentId]);

  const handleDelete = useCallback(() => {
    deleteComment(comment.id);
  }, [comment.id, deleteComment]);

  return (
    <>
      <div
        data-testid={'row-comment-item'}
        className={cn(
          'group relative grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-y-1 rounded-lg p-2 transition-colors hover:bg-fill-content-hover',
          !isParent && 'ml-10'
        )}
      >
        {/* Avatar with connecting lines — negative margin extends lines through parent padding */}
        <div className={'row-span-2 -my-2 flex flex-col items-center'}>
          <div className={cn('w-px flex-1', isFirst || !isParent ? 'bg-transparent' : 'bg-border-primary')} />
          <div className={'flex-shrink-0 py-1'}>
            <MemberAvatar uid={comment.authorId} size={'md'} />
          </div>
          <div className={cn('w-px flex-1', isLast || !isParent ? 'bg-transparent' : 'bg-border-primary')} />
        </div>

        {/* Header: author + time */}
        <div className={'col-start-2 row-start-1 ml-3 flex min-w-0 flex-wrap items-center gap-x-2'}>
          <span className={'min-w-0 break-words text-sm font-semibold text-text-primary'}>
            {getMemberDisplayName(members, comment.authorId)}
          </span>
          <Tooltip>
            <TooltipTrigger asChild>
              <span data-testid='row-comment-time' className={'text-xs text-text-tertiary'}>
                {relativeTime}
              </span>
            </TooltipTrigger>
            <TooltipContent>{fullTime}</TooltipContent>
          </Tooltip>
          {wasEdited && <span className={'text-xs text-text-tertiary'}>{t('rowComment.edited')}</span>}
          {comment.isResolved && <span className='text-xs text-text-tertiary'>{t('rowComment.resolved')}</span>}
        </div>

        <div className={'col-span-2 col-start-2 row-start-2 ml-3 flex min-w-0 flex-col gap-1'}>
          {/* Comment body or edit mode */}
          {isEditing ? (
            <EditCommentForm
              content={editContent}
              setContent={setEditContent}
              onSave={handleSaveEdit}
              onCancel={handleCancelEdit}
            />
          ) : (
            <p data-testid={'row-comment-content'} className={'whitespace-pre-wrap break-words text-sm text-text-primary'}>{renderedContent}</p>
          )}

          {/* Reactions */}
          <RowCommentAttachments attachments={comment.attachments} />
          <RowCommentReactions commentId={comment.id} reactions={comment.reactions} />

          {canComment && isParent && !comment.isResolved && !isReplying ? (
            <button
              className='self-start rounded text-xs text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-fill-theme-thick'
              data-testid={`row-comment-reply-${comment.id}`}
              onClick={() => {
                setHasOpenedReply(true);
                setReplyingCommentId(comment.id);
              }}
              type='button'
            >
              {t('rowComment.reply')}
            </button>
          ) : null}

          {/* Retain drafts and uploads while another thread is selected. */}
          {hasOpenedReply && (
            <div className={'mt-2'} hidden={!isReplying}>
              <AddCommentInput active={isReplying} parentCommentId={comment.id} />
            </div>
          )}
        </div>

        {/* Reserve the toolbar width before hover so long names wrap without moving the timestamp. */}
        {!isEditing && canComment && (
          <div
            data-testid={'row-comment-actions'}
            className={cn(
              'col-start-3 row-start-1 -mt-5 ml-2 flex items-center gap-0.5 self-start rounded-lg border border-border-primary bg-background-primary p-0.5 shadow-sm',
              !actionsForceVisible && 'invisible group-hover:visible'
            )}
          >
            {/* Emoji reaction picker */}
            <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <button
                      data-testid={'row-comment-emoji-button'}
                      aria-label={t('rowComment.addEmoji')}
                      className={'rounded p-1 text-text-secondary hover:bg-fill-content-hover'}
                    >
                      <AddEmojiIcon className={'h-4 w-4'} />
                    </button>
                  </PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent>{t('rowComment.addEmoji')}</TooltipContent>
              </Tooltip>
              <PopoverContent align={'end'} className={'w-auto min-w-0 p-0'}>
                <EmojiPicker
                  onEmojiSelect={(emoji) => {
                    toggleReaction(comment.id, emoji);
                    setEmojiOpen(false);
                  }}
                />
              </PopoverContent>
            </Popover>

            {/* Feed exposes actions per parent; row detail keeps its first-comment action. */}
            {showResolveAction && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    data-testid={'row-comment-resolve-button'}
                    aria-label={comment.isResolved ? t('rowComment.reopen') : t('rowComment.resolve')}
                    onClick={() => resolveComment(comment.id, !comment.isResolved)}
                    className={cn(
                      'rounded p-1 hover:bg-fill-content-hover',
                      comment.isResolved ? 'text-function-success' : 'text-text-secondary'
                    )}
                  >
                    <CheckCircleIcon className={'h-4 w-4'} />
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  {comment.isResolved ? t('rowComment.reopen') : t('rowComment.resolve')}
                </TooltipContent>
              </Tooltip>
            )}

            {/* More actions (Edit / Delete) — owner only */}
            {isOwner && (
              <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <button
                        data-testid={'row-comment-more-button'}
                        aria-label={t('rowComment.moreActions')}
                        className={'rounded p-1 text-text-secondary hover:bg-fill-content-hover'}
                      >
                        <MoreIcon className={'h-4 w-4'} />
                      </button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>{t('rowComment.moreActions')}</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align={'end'} className={'min-w-[160px]'}>
                  <DropdownMenuItem data-testid={'row-comment-edit-action'} onClick={handleStartEdit}>
                    <EditIcon className={'h-4 w-4'} />
                    {t('rowComment.editComment')}
                  </DropdownMenuItem>
                  <DropdownMenuItem data-testid={'row-comment-delete-action'} variant={'destructive'} onClick={() => setDeleteOpen(true)}>
                    <DeleteIcon className={'h-4 w-4'} />
                    {t('rowComment.deleteComment')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>

      {deleteOpen && (
        <DeleteCommentConfirm
          open={deleteOpen}
          onClose={() => setDeleteOpen(false)}
          onConfirm={handleDelete}
        />
      )}
    </>
  );
}

const EditCommentForm = memo(function EditCommentForm({
  content,
  setContent,
  onSave,
  onCancel,
}: {
  content: string;
  setContent: (content: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className={'flex flex-col gap-2'}>
      <div className={'rounded-lg border border-border-theme-thick px-3 py-1.5'}>
        <TextareaAutosize
          variant={'ghost'}
          autoFocus
          minRows={1}
          maxRows={8}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              onSave();
            }

            if (e.key === 'Escape') {
              e.stopPropagation();
              e.preventDefault();
              e.nativeEvent.stopImmediatePropagation();
              onCancel();
            }
          }}
          className={'w-full bg-transparent'}
        />
      </div>
      <div className={'flex justify-end gap-2'}>
        <Button data-testid={'row-comment-edit-cancel'} variant={'outline'} size={'sm'} onClick={onCancel}>
          {t('button.cancel')}
        </Button>
        <Button data-testid={'row-comment-edit-save'} size={'sm'} disabled={!content.trim()} onClick={onSave}>
          {t('button.save')}
        </Button>
      </div>
    </div>
  );
});

export default memo(RowCommentItem);
