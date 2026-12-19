/* eslint-disable react/no-unstable-nested-components */
import { Skeleton } from '@/renderer/components/ui/skeleton';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { StorageThreadType } from '@mastra/core/memory';
import { Button } from '@/renderer/components/ui/button';
import {
  IconBriefcase,
  IconChevronRight,
  IconCode,
  IconDots,
  IconEdit,
  IconFolder,
  IconPlus,
  IconTrashX,
} from '@tabler/icons-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/renderer/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/renderer/components/ui/alert-dialog';
import { t } from 'i18next';

import { SidebarMenuButton } from '@/renderer/components/ui/sidebar';
import { useLocation, useNavigate } from 'react-router-dom';
import { cn } from '@/renderer/lib/utils';
import { Item, ItemActions, ItemContent, ItemTitle } from './ui/item';
import {
  ChatChangedType,
  ChatEvent,
  DEFAULT_TITLE,
  ThreadEvent,
} from '@/types/chat';
import { Shimmer } from './ai-elements/shimmer';
import { Project, ProjectEvent } from '@/types/project';
import { ChatProjectDialog } from './chat-project/chat-project-dialog';
import { DeleteThreadDialog } from './delete-thread-dialog';
import type { DeleteThreadOptions } from '@/types/chat';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from './ui/collapsible';
import {
  SIDEBAR_PAGE_SIZE,
  SidebarLoadMore,
  SidebarSection,
} from './sidebar-section';

export type ProjectsListProps = {
  className?: string;
};

type ProjectThread = {
  id: string;
  title: string;
  status?: 'idle' | 'streaming';
};

function projectThreadPath(projectId: string, threadId?: string) {
  return threadId
    ? `/projects/${projectId}?thread=${threadId}`
    : `/projects/${projectId}`;
}

function ProjectThreads({
  projectId,
  open,
  activeThreadId,
}: {
  projectId: string;
  open: boolean;
  activeThreadId?: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [threads, setThreads] = useState<ProjectThread[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [visibleCount, setVisibleCount] = useState(SIDEBAR_PAGE_SIZE);
  const [threadPendingDeletion, setThreadPendingDeletion] =
    useState<StorageThreadType | null>(null);
  const pageRef = useRef(0);
  const loadingRef = useRef(false);
  const hasMoreRef = useRef(false);
  const loadedRef = useRef(false);

  useEffect(() => {
    hasMoreRef.current = hasMore;
  }, [hasMore]);

  const loadThreads = useCallback(
    async (refresh: boolean = false) => {
      if (loadingRef.current && !refresh) {
        return;
      }
      if (!refresh && !hasMoreRef.current && pageRef.current !== 0) {
        return;
      }

      const currentPage = refresh ? 0 : pageRef.current;
      if (refresh) {
        pageRef.current = 0;
        setHasMore(false);
      }

      setLoading(true);
      loadingRef.current = true;
      try {
        const data = await window.electron.mastra.getThreads({
          page: currentPage,
          size: 20,
          resourceId: `project:${projectId}`,
        });
        pageRef.current = currentPage + 1;
        const nextItems = data.items.map((item) => ({
          id: item.id,
          title: item.title ?? DEFAULT_TITLE,
        }));
        setThreads((prev) => {
          if (refresh) {
            return nextItems;
          }
          const existing = new Set(prev.map((item) => item.id));
          return [
            ...prev,
            ...nextItems.filter((item) => !existing.has(item.id)),
          ];
        });
        setHasMore(data.hasMore);
      } finally {
        setLoading(false);
        loadingRef.current = false;
      }
    },
    [projectId],
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    if (!loadedRef.current) {
      loadedRef.current = true;
      loadThreads(true);
    }
  }, [open, loadThreads]);

  useEffect(() => {
    const handleThreadCreated = (data: StorageThreadType) => {
      if (data?.resourceId !== `project:${projectId}`) {
        return;
      }
      if (!loadedRef.current) {
        return;
      }
      setVisibleCount(SIDEBAR_PAGE_SIZE);
      loadThreads(true);
    };
    const handleChatChanged = (event) => {
      if (event.data.type === ChatChangedType.TitleUpdated) {
        setThreads((prev) =>
          prev.map((item) =>
            item.id === event.data.chatId
              ? { ...item, title: event.data.title }
              : item,
          ),
        );
        return;
      }
      if (event.data.resourceId !== `project:${projectId}`) {
        return;
      }
      if (event.data.type === ChatChangedType.Start) {
        setThreads((prev) =>
          prev.map((item) =>
            item.id === event.data.chatId
              ? { ...item, status: 'streaming' }
              : item,
          ),
        );
      } else if (event.data.type === ChatChangedType.Finish) {
        setThreads((prev) =>
          prev.map((item) =>
            item.id === event.data.chatId ? { ...item, status: 'idle' } : item,
          ),
        );
      }
    };

    window.electron.ipcRenderer.on(
      ThreadEvent.ThreadCreated,
      handleThreadCreated,
    );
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
  }, [loadThreads, projectId]);

  useEffect(() => {
    if (!activeThreadId) {
      return;
    }
    const index = threads.findIndex((item) => item.id === activeThreadId);
    if (index >= visibleCount) {
      setVisibleCount(
        Math.ceil((index + 1) / SIDEBAR_PAGE_SIZE) * SIDEBAR_PAGE_SIZE,
      );
    }
  }, [activeThreadId, threads, visibleCount]);

  const handleShowMore = async () => {
    const nextCount = visibleCount + SIDEBAR_PAGE_SIZE;
    setVisibleCount(nextCount);
    if (threads.length < nextCount && hasMoreRef.current) {
      await loadThreads();
    }
  };

  const onDeleteThread = async (id: string, options: DeleteThreadOptions) => {
    await window.electron.mastra.deleteThread(id, options);
    setThreads((prev) => prev.filter((item) => item.id !== id));
    const currentThread = new URLSearchParams(location.search).get('thread');
    if (currentThread === id) {
      navigate(projectThreadPath(projectId));
    }
  };

  const visibleThreads = threads.slice(0, visibleCount);
  const canShowMore = threads.length > visibleCount || hasMore;
  const isEmpty = !loading && threads.length === 0;

  return (
    <div className="ml-3 flex flex-col gap-1 pb-1">
      {visibleThreads.map((thread) => {
        const isActive = activeThreadId === thread.id;
        return (
          <div key={thread.id} className="group/item cursor-pointer">
            <SidebarMenuButton
              asChild
              isActive={isActive}
              className="truncate w-full flex flex-row justify-between h-full"
            >
              <Item
                className="truncate w-full flex flex-row justify-between items-center flex-nowrap"
                onClick={() => navigate(projectThreadPath(projectId, thread.id))}
              >
                <div
                  className={cn(
                    'w-1 h-[20px] rounded-full',
                    isActive ? 'bg-blue-500' : 'bg-transparent',
                    'transition-all duration-300 ease-in-out',
                  )}
                ></div>
                <ItemContent className="min-w-0">
                  <ItemTitle className="line-clamp-1 w-auto text-[13px]">
                    {thread.status === 'streaming' && (
                      <Shimmer>{thread.title}</Shimmer>
                    )}
                    {thread.status !== 'streaming' && thread.title}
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
                          variant="destructive"
                          onSelect={() => {
                            setThreadPendingDeletion({
                              id: thread.id,
                              title: thread.title,
                              resourceId: `project:${projectId}`,
                            } as StorageThreadType);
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
      })}
      {loading && (
        <div className="px-2 py-1">
          <div className="p-2 flex flex-col gap-2">
            <Skeleton className="h-4 w-[80%]" />
            <Skeleton className="h-4 w-[60%]" />
          </div>
        </div>
      )}
      {isEmpty && (
        <div className="px-3 py-2 text-xs text-muted-foreground">
          {t('sidebar.empty_project_chats')}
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

export default function ProjectsList({ className }: ProjectsListProps) {
  const [items, setItems] = useState<
    (Project & { status?: 'idle' | 'streaming'; runningThreads?: string[] })[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const loadingRef = useRef(false);
  const initialLoadRef = useRef(false);
  const [openProjectDialog, setOpenProjectDialog] = useState(false);

  const navigate = useNavigate();
  const location = useLocation();
  const activeProjectId = location.pathname.startsWith('/projects/')
    ? location.pathname.split('/')[2]
    : undefined;
  const activeThreadId = new URLSearchParams(location.search).get('thread') ?? undefined;

  const [projectPending, setProjectPending] = useState<Project | null>(null);
  const [projectPendingDeletion, setProjectPendingDeletion] =
    useState<Project | null>(null);

  const loadAll = useCallback(async () => {
    if (loadingRef.current) {
      return;
    }

    setLoading(true);
    loadingRef.current = true;

    try {
      const pageSize = 50;
      let page = 0;
      let allItems: Project[] = [];
      let total = 0;

      do {
        const data = await window.electron.projects.getList({
          page,
          size: pageSize,
        });
        allItems = page === 0 ? data.items : [...allItems, ...data.items];
        total = data.total;
        page += 1;
        if (data.items.length === 0) {
          break;
        }
      } while (allItems.length < total);

      setItems(allItems);
    } finally {
      setLoading(false);
      loadingRef.current = false;
    }
  }, []);

  const onDeleteProject = async (id: string) => {
    await window.electron.projects.deleteProject(id);
    setItems((prev) => prev.filter((item) => item.id !== id));
    const currentIdFromPath = location.pathname.split('/')[2];
    if (currentIdFromPath === id) navigate('/home');
    return true;
  };

  useEffect(() => {
    const handleProjectCreated = (_data: StorageThreadType) => {
      loadAll();
    };
    window.electron.ipcRenderer.on(
      ProjectEvent.ProjectCreated,
      handleProjectCreated,
    );
    const handleProjectUpdated = (_data: Project) => {
      setItems((prev) =>
        prev.map((item) => (item.id === _data.id ? _data : item)),
      );
    };
    window.electron.ipcRenderer.on(
      ProjectEvent.ProjectUpdated,
      handleProjectUpdated,
    );
    if (!initialLoadRef.current) {
      initialLoadRef.current = true;
      loadAll();
    }

    const handleChatChanged = async (event) => {
      if (event.data.type === ChatChangedType.Start) {
        setItems((prev) => {
          const index = prev.findIndex(
            (item) => item.id === event.data.resourceId?.split(':')[1],
          );

          if (index === -1) {
            return prev;
          }
          const next = [...prev];

          const runningThreads = next[index].runningThreads ?? [];
          runningThreads.push(event.data.chatId);
          next[index] = {
            ...next[index],
            status: 'streaming',
            runningThreads: [...runningThreads],
          };
          return next;
        });
      } else if (event.data.type === ChatChangedType.Finish) {
        setItems((prev) => {
          const index = prev.findIndex(
            (item) => item.id === event.data.resourceId?.split(':')[1],
          );
          if (index === -1) {
            return prev;
          }
          const next = [...prev];
          let runningThreads = next[index].runningThreads ?? [];
          runningThreads = runningThreads.filter(
            (thread) => thread !== event.data.chatId,
          );
          next[index] = {
            ...next[index],
            status: runningThreads.length > 0 ? 'streaming' : 'idle',
            runningThreads: [...runningThreads],
          };
          return next;
        });
      }
    };

    window.electron.ipcRenderer.on(ChatEvent.ChatChanged, handleChatChanged);

    return () => {
      window.electron.ipcRenderer.removeListener(
        ProjectEvent.ProjectCreated,
        handleProjectCreated,
      );
      window.electron.ipcRenderer.removeListener(
        ProjectEvent.ProjectUpdated,
        handleProjectUpdated,
      );
      window.electron.ipcRenderer.removeListener(
        ChatEvent.ChatChanged,
        handleChatChanged,
      );
    };
  }, [loadAll]);

  useEffect(() => {
    if (!activeProjectId) {
      return;
    }
    setExpanded((current) =>
      current[activeProjectId] ? current : { ...current, [activeProjectId]: true },
    );
  }, [activeProjectId]);

  const handleEditProject = (item: Project) => {
    setProjectPending(item);
    setOpenProjectDialog(true);
  };

  const handleCreateProjectChat = async (item: Project) => {
    if (!item.id) {
      return;
    }
    const thread = await window.electron.mastra.createThread({
      resourceId: `project:${item.id}`,
    });
    setExpanded((current) => ({ ...current, [item.id!]: true }));
    navigate(projectThreadPath(item.id, thread.id));
  };

  const isExpanded = (id?: string) =>
    Boolean(id && (expanded[id] ?? id === activeProjectId));

  const row = (item: Project & { status?: 'idle' | 'streaming' }) => {
    const isActive = Boolean(
      item.id && location.pathname.startsWith(`/projects/${item.id}`),
    );
    const projectOpen = isExpanded(item.id);
    return (
      <Collapsible
        key={item.id}
        open={projectOpen}
        onOpenChange={(value) => {
          if (!item.id) {
            return;
          }
          setExpanded((current) => ({ ...current, [item.id!]: value }));
        }}
      >
        <div className="group/item mb-1 cursor-pointer">
          <SidebarMenuButton
            asChild
            isActive={isActive}
            className="truncate w-full flex flex-row justify-between h-full"
          >
            <Item className="truncate w-full flex flex-row justify-between items-center flex-nowrap">
              <CollapsibleTrigger
                className="flex size-6 shrink-0 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={item.title}
                onClick={(event) => event.stopPropagation()}
              >
                <IconChevronRight
                  aria-hidden
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none',
                    projectOpen && 'rotate-90',
                  )}
                />
              </CollapsibleTrigger>
              <ItemContent
                className="min-w-0"
                onClick={() => {
                  if (item.id) {
                    setExpanded((current) => ({
                      ...current,
                      [item.id!]: true,
                    }));
                    navigate(projectThreadPath(item.id));
                  }
                }}
              >
                <ItemTitle className="line-clamp-1 w-auto flex flex-row items-center gap-1">
                  {item.tag && (
                    <div>
                      {item.tag === 'code' && <IconCode size={16} />}
                      {item.tag === 'work' && <IconBriefcase size={16} />}
                    </div>
                  )}

                  {item?.status === 'streaming' && (
                    <Shimmer>{item.title}</Shimmer>
                  )}
                  {item?.status !== 'streaming' && item.title}
                </ItemTitle>
              </ItemContent>
              <ItemActions>
                <div className="flex items-center gap-1 opacity-0 group-hover/item:opacity-100 transition-opacity duration-200">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-6 cursor-pointer"
                    aria-label={t('project.new_chat')}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      void handleCreateProjectChat(item);
                    }}
                  >
                    <IconPlus size={14} />
                  </Button>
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
                        onSelect={() => {
                          handleEditProject(item);
                        }}
                      >
                        <IconEdit /> {t('common.edit')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => {
                          setProjectPendingDeletion(item);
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
        {item.id && (
          <CollapsibleContent>
            <ProjectThreads
              projectId={item.id}
              open={projectOpen}
              activeThreadId={isActive ? activeThreadId : undefined}
            />
          </CollapsibleContent>
        )}
      </Collapsible>
    );
  };

  const isEmpty = !loading && items.length === 0;

  return (
    <div className={cn('flex flex-col', className)}>
      <SidebarSection
        title={t('sidebar.project_chat')}
        icon={IconFolder}
        open={open}
        onOpenChange={setOpen}
      >
        <div className="flex flex-col gap-1 px-1 pb-2">
          {items.map((item) => row(item))}
          {loading && (
            <div className="px-2 py-1">
              <div className="p-2 flex flex-col gap-2">
                <Skeleton className="h-4 w-[80%]" />
                <Skeleton className="h-4 w-[60%]" />
              </div>
            </div>
          )}
          {isEmpty && (
            <div className="px-2 py-4 text-center text-xs text-muted-foreground">
              {t('sidebar.empty_projects')}
            </div>
          )}
        </div>
      </SidebarSection>
      <ChatProjectDialog
        open={openProjectDialog}
        onOpenChange={setOpenProjectDialog}
        value={projectPending}
      ></ChatProjectDialog>
      <AlertDialog
        open={projectPendingDeletion !== null}
        onOpenChange={(_open) => {
          if (!_open) {
            setProjectPendingDeletion(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('common.delect_project')}</AlertDialogTitle>
            <AlertDialogDescription>
              {projectPendingDeletion?.title}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              color="red"
              className="bg-destructive"
              onClick={async (event) => {
                event.preventDefault();
                const item = projectPendingDeletion;
                if (!item) {
                  return;
                }
                const success = await onDeleteProject(item.id);
                if (success) {
                  setProjectPendingDeletion(null);
                }
              }}
            >
              <IconTrashX /> {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
