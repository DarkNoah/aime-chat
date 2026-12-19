/* eslint-disable react/no-unstable-nested-components */
import { Skeleton } from '@/renderer/components/ui/skeleton';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { StorageThreadType } from '@mastra/core/memory';
import { Button } from '@/renderer/components/ui/button';
import {
  IconDots,
  IconMessageCircle,
  IconShare,
  IconTrashX,
} from '@tabler/icons-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/renderer/components/ui/dropdown-menu';
import { DeleteThreadDialog } from './delete-thread-dialog';
import type { DeleteThreadOptions } from '@/types/chat';
import { DEFAULT_RESOURCE_ID } from '@/types/chat';
import { t } from 'i18next';

import { SidebarMenuButton } from '@/renderer/components/ui/sidebar';
import { useLocation, useNavigate } from 'react-router-dom';
import { cn } from '@/renderer/lib/utils';
import { Item, ItemActions, ItemContent, ItemTitle } from './ui/item';
import { ChatChangedType, ChatEvent, ThreadEvent } from '@/types/chat';
import { Shimmer } from './ai-elements/shimmer';
import {
  SIDEBAR_PAGE_SIZE,
  SidebarLoadMore,
  SidebarSection,
} from './sidebar-section';

export type ThreadsListProps = {
  className?: string;
};

export default function ThreadsList({ className }: ThreadsListProps) {
  const [items, setItems] = useState<
    (StorageThreadType & { status?: 'idle' | 'streaming' })[]
  >([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(true);
  const [visibleCount, setVisibleCount] = useState(SIDEBAR_PAGE_SIZE);
  const loadingRef = useRef(false);
  const hasMoreRef = useRef(false);
  const pageRef = useRef(0);
  const initialLoadRef = useRef(false);

  const navigate = useNavigate();
  const location = useLocation();

  const handleNavigation = (url: string) => {
    navigate(url);
  };

  const [threadPendingDeletion, setThreadPendingDeletion] =
    useState<StorageThreadType | null>(null);

  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);

  const loadMore = useCallback(async (refresh: boolean = false) => {
    if (loadingRef.current && !refresh) {
      return;
    }
    if (!refresh && !hasMoreRef.current && pageRef.current !== 0) {
      return;
    }

    const currentPage = refresh ? 0 : pageRef.current;

    if (refresh) {
      pageRef.current = 0;
      setItems([]);
      setHasMore(false);
    }

    setLoading(true);
    loadingRef.current = true;

    try {
      const data = await window.electron.mastra.getThreads({
        page: currentPage,
        size: 20,
      });
      pageRef.current = currentPage + 1;
      setItems((prev) => (refresh ? data.items : [...prev, ...data.items]));
      setHasMore(data.hasMore);
    } finally {
      setLoading(false);
      loadingRef.current = false;
    }
  }, []);

  const onDeleteThread = async (id: string, options: DeleteThreadOptions) => {
    await window.electron.mastra.deleteThread(id, options);
    setItems((prev) => prev.filter((item) => item.id !== id));
    const currentIdFromPath = location.pathname.split('/')[2];
    if (currentIdFromPath === id) handleNavigation('/chat');
  };

  useEffect(() => {
    const handleThreadCreated = (data: StorageThreadType) => {
      if (data?.resourceId && data.resourceId !== DEFAULT_RESOURCE_ID) {
        return;
      }
      setVisibleCount(SIDEBAR_PAGE_SIZE);
      loadMore(true);
    };
    window.electron.ipcRenderer.on(
      ThreadEvent.ThreadCreated,
      handleThreadCreated,
    );
    if (!initialLoadRef.current) {
      initialLoadRef.current = true;
      loadMore(true);
    }

    const handleChatChanged = (event) => {
      if (event.data.type === ChatChangedType.Start) {
        setItems((prev) => {
          const index = prev.findIndex((item) => item.id === event.data.chatId);
          if (index === -1) {
            return prev;
          }
          const next = [...prev];
          next[index] = { ...next[index], status: 'streaming' };
          return next;
        });
      } else if (event.data.type === ChatChangedType.Finish) {
        setItems((prev) => {
          const index = prev.findIndex((item) => item.id === event.data.chatId);
          if (index === -1) {
            return prev;
          }
          const next = [...prev];
          next[index] = { ...next[index], status: 'idle' };
          return next;
        });
      } else if (event.data.type === ChatChangedType.TitleUpdated) {
        setItems((prev) =>
          prev.map((item) =>
            item.id === event.data.chatId
              ? { ...item, title: event.data.title }
              : item,
          ),
        );
      }
    };

    window.electron.ipcRenderer.on(ChatEvent.ChatChanged, handleChatChanged);

    return () => {
      window.electron.ipcRenderer.removeListener(
        ThreadEvent.ThreadCreated,
        handleThreadCreated,
      );
      window.electron.ipcRenderer.removeListener(
        ChatEvent.ChatChanged,
        handleChatChanged,
      );
    };
  }, [loadMore]);

  const activeId = location.pathname.startsWith('/chat/')
    ? location.pathname.split('/')[2]
    : undefined;

  useEffect(() => {
    if (!activeId) {
      return;
    }
    const index = items.findIndex((item) => item.id === activeId);
    if (index >= visibleCount) {
      setVisibleCount(
        Math.ceil((index + 1) / SIDEBAR_PAGE_SIZE) * SIDEBAR_PAGE_SIZE,
      );
    }
  }, [activeId, items, visibleCount]);

  const handleShowMore = async () => {
    const nextCount = visibleCount + SIDEBAR_PAGE_SIZE;
    setVisibleCount(nextCount);
    if (items.length < nextCount && hasMoreRef.current) {
      await loadMore();
    }
  };

  const loader = () => {
    return (
      <div className="px-2 py-1">
        <div className="p-2 flex flex-col gap-2">
          <Skeleton className="h-4 w-[80%]" />
          <Skeleton className="h-4 w-[60%]" />
        </div>
      </div>
    );
  };

  const row = (item: StorageThreadType & { status?: 'idle' | 'streaming' }) => {
    const isActive = location.pathname.startsWith(`/chat/${item.id}`);
    return (
      <div key={item.id} className="group/item mb-1 cursor-pointer">
        <SidebarMenuButton
          asChild
          isActive={isActive}
          className="truncate w-full flex flex-row justify-between h-full"
        >
          <Item
            className="truncate w-full flex flex-row justify-between items-center  flex-nowrap"
            onClick={() => handleNavigation(`/chat/${item.id}`)}
          >
            <div
              className={cn(
                'w-1 h-[20px] rounded-full',
                isActive ? 'bg-blue-500' : 'bg-transparent',
                'transition-all duration-300 ease-in-out',
              )}
            ></div>
            <ItemContent className="min-w-0">
              <ItemTitle className="line-clamp-1 w-auto">
                {item?.status === 'streaming' && (
                  <Shimmer>{item.title}</Shimmer>
                )}
                {item?.status !== 'streaming' && item.title}
              </ItemTitle>
            </ItemContent>
            <ItemActions>
              <div className="opacity-0 group-hover/item:opacity-100 transition-opacity duration-200">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="outline"
                      size="icon"
                      className="size-6 cursor-pointer border"
                    >
                      <IconDots></IconDots>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="bottom"
                    align="end"
                    sideOffset={8}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <DropdownMenuItem
                      onSelect={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                      }}
                    >
                      <IconShare /> {t('common.share')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => {
                        setThreadPendingDeletion(item);
                      }}
                    >
                      <IconTrashX /> {t('common.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </ItemActions>
          </Item>
        </SidebarMenuButton>
      </div>
    );
  };

  const visibleItems = items.slice(0, visibleCount);
  const canShowMore = items.length > visibleCount || hasMore;
  const isEmpty = !loading && items.length === 0;

  return (
    <div className={cn('flex flex-col', className)}>
      <SidebarSection
        title={t('sidebar.personal_chat')}
        icon={IconMessageCircle}
        open={open}
        onOpenChange={setOpen}
      >
        <div className="flex flex-col gap-1 px-1 pb-2">
          {visibleItems.map((item) => row(item))}
          {loading && loader()}
          {isEmpty && (
            <div className="px-2 py-4 text-center text-xs text-muted-foreground">
              {t('sidebar.empty_personal_chats')}
            </div>
          )}
          {canShowMore && (
            <SidebarLoadMore
              loading={loading}
              label={t('sidebar.more_chats')}
              onClick={() => {
                void handleShowMore();
              }}
            />
          )}
        </div>
      </SidebarSection>
      {threadPendingDeletion && (
        <DeleteThreadDialog
          key={threadPendingDeletion.id}
          thread={threadPendingDeletion}
          onDelete={onDeleteThread}
          onClose={() => setThreadPendingDeletion(null)}
        />
      )}
    </div>
  );
}
