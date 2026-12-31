'use client';

import {
  MemoryRouter as Router,
  Routes,
  Route,
  Navigate,
  useLocation,
  useMatch,
  Link,
} from 'react-router-dom';
import icon from '../../assets/icon.svg';
import './styles/globals.css';
import { useChat } from '@ai-sdk/react';
import {
  ChatTransport,
  DefaultChatTransport,
  HttpChatTransportInitOptions,
  PrepareReconnectToStreamRequest,
  PrepareSendMessagesRequest,
  ToolUIPart,
  UIMessage,
  UIMessageChunk,
  UIMessagePart,
} from 'ai-v5';

import Home from './pages/Home';
import { AppSidebar } from './components/app-sidebar';
import React, { ReactNode, useMemo, createContext, useEffect } from 'react';
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from './components/ui/sidebar';
import { Button } from './components/ui/button';
import { ThemeProvider } from 'next-themes';
import { Separator } from './components/ui/separator';
import LanguageToggle from './components/language-toggle';
import { I18nProvider } from './components/provider/i18n-provider';
import { ModeToggle } from './components/mode-toggle';
// import { Toaster } from './components/ui/sonner';
import { HeaderProvider } from './contexts/header-provider';
import { useHeader } from './hooks/use-title';
// import { t } from 'i18next';
import { useTranslation } from 'react-i18next';
import { GlobalProvider, useGlobal } from './hooks/use-global';
import { AppHeader } from './components/app-header';
import Settings from './pages/Settings';
import Tools from './pages/Tools';
import ChatPage from './pages/ChatPage';
import KnowledgeBasePage from './pages/KnowledgeBase';
import { Toaster } from 'react-hot-toast';
import { isArray, isString } from '@/utils/is';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from './components/ui/breadcrumb';
import ProjectsPage from './pages/projects';
import { ChatProvider } from './hooks/use-chat';
import SetupPage from './pages/Setup';
import { TaskBadge, TaskManagerPanel } from './components/task-manager';
import { BashOutputPanel, BashStatusBar } from './components/bash-status';
import { AgentOutputPanel, AgentStatusBar } from './components/agent-status';
import { initTaskQueueIpcListeners } from './store/use-task-queue-store';
import { initProgressIpcListeners } from './store/use-progress-store';
import { initBashSessionIpcListeners } from './store/use-bash-session-store';
import { initAgentSessionIpcListeners } from './store/use-agent-session-store';
import MarketPage from './pages/market';
import CronsPage from './pages/crons';
import { GlobalMcpBundleImport } from './components/mcp-bundle-import';
import { ThemeConfigApplier } from './components/theme-config-applier';
import EvalsPage from './pages/Evals';
import ProfilePage from './pages/Profile';
import { AuthProvider } from './hooks/use-auth';
import { LoginDialog } from './components/auth/login-dialog';
import { FloatingAssistantBridge } from './components/floating-assistant-bridge';

function Hello() {
  const { setTitle } = useHeader();
  const { appInfo } = useGlobal();
  const { t, i18n } = useTranslation();
  useEffect(() => {
    setTitle(t('hello'));
  }, [setTitle, t, i18n.language]);
  return (
    <div>
      Hello<Button variant="outline">{t('hello')}</Button>
    </div>
  );
}

export function SiteHeader() {
  // const pathname = usePathname();
  // const pageTitle = usePageTitle(pathname);
  const { title, titleAction, setTitle, setTitleAction } = useHeader();
  const { appInfo } = useGlobal();
  const isCompactWindow = appInfo?.windowMode?.current === 'compact';

  const location = useLocation();
  useEffect(() => {
    setTitle('');
    setTitleAction('');
  }, [location.pathname]);

  const renderTitle = () => {
    if (isString(title)) {
      return (
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to={location.pathname}>{title}</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      );
    } else if (
      isArray(title) &&
      title.length > 0 &&
      'title' in title[0] &&
      'path' in title[0]
    ) {
      return (
        <Breadcrumb>
          <BreadcrumbList>
            {title.map((item, index) => {
              return (
                <>
                  <BreadcrumbItem key={item.path}>
                    <BreadcrumbLink asChild>
                      <Link to={item.path}>{item.title}</Link>
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  {title.length > index + 1 && <BreadcrumbSeparator />}
                </>
              );
            })}
          </BreadcrumbList>
        </Breadcrumb>
      );
    } else {
      return title as ReactNode;
    }
  };

  return (
    <header className="@container/header flex h-(--header-height) shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-(--header-height)">
      <div className="flex w-full min-w-0 items-center gap-1 px-4 lg:gap-2 lg:px-6">
        {!isCompactWindow ? (
          <>
            <SidebarTrigger className="-ml-1 shrink-0" />
            <Separator
              orientation="vertical"
              className="mx-2 shrink-0 data-[orientation=vertical]:h-4"
            />
          </>
        ) : null}
        <h1 className="flex-1 text-base font-medium">{renderTitle()}</h1>
        <div className="ml-auto flex min-w-0 items-center gap-2">{titleAction}</div>
      </div>
    </header>
  );
}

function MainLayout(props: { children: ReactNode }) {
  const { children } = props;
  const { appInfo } = useGlobal();
  const chatPage = useMatch('/chat/*');
  const projectPage = useMatch('/projects/:id');
  const isCompactWindow = appInfo?.windowMode?.current === 'compact';

  useEffect(() => {
    initTaskQueueIpcListeners();
    initProgressIpcListeners();
    initBashSessionIpcListeners();
    initAgentSessionIpcListeners();
  }, []);

  return (
    <ChatProvider>
      <SidebarProvider
        forceDesktop={isCompactWindow}
        open={isCompactWindow ? false : undefined}
        style={
          {
            '--sidebar-width': 'calc(var(--spacing) * 64)',
            '--header-height': 'calc(var(--spacing) * 12)',
          } as React.CSSProperties
        }
        className="group/layout"
      >
        <HeaderProvider>
          <AppSidebar variant="inset" className="" />

          <SidebarInset>
            <SiteHeader></SiteHeader>
            <div className="@container/main flex-1 min-h-0 flex flex-col max-h-[calc(100vh-var(--header-height)-var(--spacing)*4)]">
              {children}
            </div>
          </SidebarInset>
        </HeaderProvider>
        <LoginDialog />
        {!chatPage && !projectPage && <FloatingAssistantBridge />}
        <Toaster />
        <BashStatusBar />
        <BashOutputPanel />
        <AgentStatusBar />
        <AgentOutputPanel />
        <TaskBadge />
        <TaskManagerPanel />
      </SidebarProvider>
    </ChatProvider>
  );
}

function SetupRedirect({ children }: { children: ReactNode }) {
  const { setupStatus } = useGlobal();
  const location = useLocation();

  // If on setup page, don't redirect
  if (location.pathname.startsWith('/setup')) {
    return <>{children}</>;
  }

  // If needs setup, redirect to setup page
  if (setupStatus?.needsSetup) {
    return <Navigate to="/setup" replace />;
  }

  return <>{children}</>;
}

function LayoutPage(props: { children: ReactNode }) {
  const { children } = props;

  return (
    <GlobalProvider>
      <ThemeProvider
        attribute="class"
        defaultTheme="system"
        enableSystem
        disableTransitionOnChange
      >
        <ThemeConfigApplier />
        <I18nProvider>
          <AuthProvider>
            <GlobalMcpBundleImport />
            <SetupRedirect>{children}</SetupRedirect>
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </GlobalProvider>
  );
}

function AppRoutes() {
  const location = useLocation();
  const isSetupRoute = location.pathname.startsWith('/setup');

  // Setup page has its own layout (no sidebar)
  if (isSetupRoute) {
    return (
      <Routes>
        <Route path="/setup/*" element={<SetupPage />} />
      </Routes>
    );
  }

  // Main app with sidebar layout
  return (
    <MainLayout>
      <Routes>
        <Route path="/" element={<Navigate to="/chat" replace />} />
        <Route path="/chat/*" element={<ChatPage />} />
        <Route path="/settings/*" element={<Settings />} />
        <Route path="/tools/*" element={<Tools />} />
        <Route path="/knowledge-base/*" element={<KnowledgeBasePage />} />
        <Route path="/projects/:id" element={<ProjectsPage />} />
        <Route path="/market" element={<MarketPage />} />
        <Route path="/crons" element={<CronsPage />} />
        <Route path="/evals/*" element={<EvalsPage />} />
        <Route path="/profile" element={<ProfilePage />} />
      </Routes>
    </MainLayout>
  );
}

export default function App() {
  return (
    <Router>
      <LayoutPage>
        <AppRoutes />
      </LayoutPage>
    </Router>
  );
}
