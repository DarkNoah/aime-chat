import {
  IconCamera,
  IconChartBar,
  IconDashboard,
  IconDatabase,
  IconMessageCircle,
  IconFileAi,
  IconFileDescription,
  IconFileWord,
  IconFolder,
  IconHelp,
  IconInnerShadowTop,
  IconListDetails,
  IconReport,
  IconSearch,
  IconSettings,
  IconUsers,
  IconSparkles,
  IconBrandOpenai,
  IconEdit,
  IconTools,
  IconBook,
  IconFolderPlus,
  IconBrandGithub,
  IconShoppingCart,
  IconCategory,
  IconClock,
  IconDownload,
  IconChartHistogram,
  IconLogin,
  IconLogout,
  IconUser,
  type Icon,
} from '@tabler/icons-react';
// import { NavMain } from '@/app/(pages)/nav-main';
// import { NavSecondary } from '@/app/dashboard/nav-secondary';
// import { NavUser } from '@/components/nav-user';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from './ui/sidebar';
import { Badge } from './ui/badge';
import { useGlobal } from '../hooks/use-global';
import React, { useState } from 'react';
import { NavItems } from './nav-items';
import { useTranslation } from 'react-i18next';
import ThreadsList from './threads-list';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChatProjectDialog } from './chat-project/chat-project-dialog';
import ProjectsList from './project-list';
import { cn } from '../lib/utils';
import { useUpdateState } from '../hooks/use-update-state';
import { AppLogo } from './app-logo';
import { ScrollArea } from './ui/scroll-area';
import { useAuth } from '../hooks/use-auth';
import { Avatar, AvatarFallback, AvatarImage } from './ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const { appInfo } = useGlobal();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const updateState = useUpdateState();
  const { enabled: authEnabled, user, openLogin, signOut } = useAuth();
  const isCompactWindow = appInfo?.windowMode?.current === 'compact';
  const featureFlags = appInfo?.featureFlags;
  const projectsDisabled = featureFlags?.projectsDisabled ?? false;
  const [openProjectDialog, setOpenProjectDialog] = useState(false);

  const navItems: {
    title: string;
    url?: string;
    icon: Icon;
    onClick?: () => void;
    isActive: boolean;
    hidden?: boolean;
  }[] = [
      {
        title: t('sidebar.new_chat'),
        url: '/chat',
        icon: IconEdit,
        isActive: false,
      },
      {
        title: t('sidebar.new_project'),
        icon: IconFolderPlus,
        onClick: () => {
          setOpenProjectDialog(true);
        },
        isActive: false,
        hidden: projectsDisabled,
      },
      {
        title: t('sidebar.tools'),
        url: '/tools',
        icon: IconTools,
        isActive: location.pathname.startsWith('/tools'),
      },
      {
        title: t('sidebar.market'),
        url: '/market',
        icon: IconCategory,
        isActive: location.pathname.startsWith('/market'),
        hidden: featureFlags?.marketDisabled,
      },
      {
        title: t('sidebar.crons'),
        url: '/crons',
        icon: IconClock,
        hidden: featureFlags?.cronsDisabled,
        isActive: location.pathname.startsWith('/crons'),
      },
      {
        title: t('sidebar.evals'),
        url: '/evals',
        icon: IconChartHistogram,
        hidden: featureFlags?.evalsDisabled,
        isActive: location.pathname.startsWith('/evals'),
      },
      {
        title: t('sidebar.knowledge_base'),
        url: '/knowledge-base',
        icon: IconBook,
        isActive: location.pathname.startsWith('/knowledge-base'),
        hidden: featureFlags?.knowledgeBaseDisabled,
      },
    ];
  return (
    <Sidebar
      collapsible={isCompactWindow ? 'icon' : 'offcanvas'}
      {...props}
    >
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem
            className={cn(
              'flex flex-row items-center gap-2',
              isCompactWindow && 'hidden',
            )}
          >
            <AppLogo className="size-5 shrink-0 rounded-sm" />
            <span className="truncate text-base font-semibold">
              {appInfo?.name}
            </span>
            {appInfo?.isPackaged === false && (
              <Badge
                variant="outline"
                className="text-muted-foreground text-xs"
              >
                Dev
              </Badge>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
        <NavItems items={navItems.filter((x) => !x.hidden)}></NavItems>
        <SidebarSeparator className="ml-0"></SidebarSeparator>
      </SidebarHeader>
      <ChatProjectDialog
        open={openProjectDialog}
        onOpenChange={setOpenProjectDialog}
      ></ChatProjectDialog>
      {!isCompactWindow ? (
        <SidebarContent className="gap-1 overflow-hidden">
          <ScrollArea className="min-h-0 flex-1">
            <ThreadsList />
            {!projectsDisabled && <ProjectsList />}
          </ScrollArea>
        </SidebarContent>
      ) : null}
      <SidebarFooter className={cn(isCompactWindow && 'mt-auto')}>
        <SidebarSeparator className="ml-0"></SidebarSeparator>
        <SidebarMenu>
          {updateState.status === 'downloaded' && (
            <SidebarMenuItem className="flex flex-row gap-2">
              <SidebarMenuButton
                tooltip={t('update.downloadedReady')}
                onClick={() => navigate('/settings/about')}
                className="cursor-pointer text-primary hover:text-primary/80 transition-all duration-300 ease-in-out"
              >
                <span className="relative inline-flex shrink-0">
                  <IconDownload size={16}></IconDownload>
                  <span
                    aria-hidden="true"
                    data-testid="update-ready-dot"
                    className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-red-500 ring-2 ring-background"
                  ></span>
                </span>
                <span className="truncate">{t('update.downloadedReady')}</span>
                {updateState.updateInfo?.version && (
                  <Badge variant="outline" className="ml-auto text-xs">
                    v{updateState.updateInfo.version}
                  </Badge>
                )}
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
          <SidebarMenuItem className="flex flex-row gap-2">
            <SidebarMenuButton
              tooltip="GitHub"
              onClick={() =>
                window.open('https://github.com/DarkNoah/aime-chat', '_blank')
              }
              className="cursor-pointer"
            >
              <IconBrandGithub></IconBrandGithub>
              GitHub
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem className="flex flex-row gap-2">
            <SidebarMenuButton
              tooltip={t('sidebar.settings')}
              isActive={location.pathname === '/settings'}
              onClick={() => navigate('/settings')}
              className="cursor-pointer"
            >
              <IconSettings></IconSettings>
              {t('sidebar.settings')}
            </SidebarMenuButton>
          </SidebarMenuItem>
          {authEnabled && !user ? (
            <SidebarMenuItem className="flex flex-row gap-2">
              <SidebarMenuButton
                tooltip={t('auth.sign_in')}
                onClick={openLogin}
                className="cursor-pointer"
              >
                <IconLogin></IconLogin>
                {t('auth.sign_in')}
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
          {authEnabled && user ? (
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton
                    tooltip={user.name || user.email || t('auth.profile')}
                    isActive={location.pathname.startsWith('/profile')}
                    className="cursor-pointer data-[state=open]:bg-sidebar-accent"
                  >
                    <Avatar className="size-5">
                      {user.image ? (
                        <AvatarImage src={user.image} alt={user.name} />
                      ) : null}
                      <AvatarFallback className="text-[10px]">
                        <IconUser size={12} />
                      </AvatarFallback>
                    </Avatar>
                    <span className="truncate">
                      {user.name || user.email || t('auth.profile')}
                    </span>
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="w-56">
                  <div className="flex items-center gap-2 px-2 py-1.5">
                    <Avatar className="size-8">
                      {user.image ? (
                        <AvatarImage src={user.image} alt={user.name} />
                      ) : null}
                      <AvatarFallback>
                        {(user.name || user.email || '?')
                          .slice(0, 1)
                          .toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">
                        {user.name || t('auth.profile')}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {user.email}
                      </div>
                    </div>
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="cursor-pointer"
                    onSelect={() => navigate('/profile')}
                  >
                    <IconUser />
                    {t('auth.profile')}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="cursor-pointer"
                    variant="destructive"
                    onSelect={() => {
                      signOut().catch(() => undefined);
                    }}
                  >
                    <IconLogout />
                    {t('auth.sign_out')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          ) : null}
          <span className={cn(isCompactWindow && 'hidden')}>
            {appInfo?.version}
          </span>
        </SidebarMenu>
        {/* <div className="h-[32px]"></div> */}

        {/* <div className="flex flex-col gap-2 ">
          <Button
            variant="ghost"
            size="icon-sm"
            className="w-full"
            onClick={() => navigate('/settings')}
          >
            <IconSettings></IconSettings>
            {t('sidebar.settings')}
          </Button>
        </div> */}
      </SidebarFooter>
    </Sidebar>
  );
}
