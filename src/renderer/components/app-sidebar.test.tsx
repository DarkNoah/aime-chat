import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { AppSidebar } from './app-sidebar';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: '/chat' }),
  useNavigate: () => jest.fn(),
}));

let mockFeatureFlags: Record<string, boolean> = {};
let mockAuthEnabled = false;
let mockAuthUser: {
  name: string;
  email: string;
  image?: string | null;
} | null = null;
const mockOpenLogin = jest.fn();
const mockSignOut = jest.fn().mockResolvedValue(undefined);

jest.mock('../hooks/use-global', () => ({
  useGlobal: () => ({
    appInfo: {
      name: 'Aime Chat',
      version: '0.0.0',
      isPackaged: true,
      featureFlags: mockFeatureFlags,
      authEnabled: mockAuthEnabled,
    },
  }),
}));

jest.mock('../hooks/use-auth', () => ({
  useAuth: () => ({
    enabled: mockAuthEnabled,
    user: mockAuthUser,
    openLogin: mockOpenLogin,
    signOut: mockSignOut,
  }),
}));

jest.mock('../hooks/use-update-state', () => ({
  useUpdateState: () => ({
    status: 'downloaded',
    updateInfo: {
      version: '1.2.3',
    },
  }),
}));

const renderedNavTitles: string[] = [];

jest.mock('./nav-items', () => ({
  NavItems: ({ items }: { items: { title: string }[] }) => {
    renderedNavTitles.splice(
      0,
      renderedNavTitles.length,
      ...items.map((item) => item.title),
    );
    return <div data-testid="nav-items" />;
  },
}));

jest.mock('./threads-list', () => () => <div data-testid="threads-list" />);
jest.mock('./project-list', () => () => <div data-testid="projects-list" />);
jest.mock('./chat-project/chat-project-dialog', () => ({
  ChatProjectDialog: () => <div data-testid="project-dialog" />,
}));
jest.mock('./ui/scroll-area', () => ({
  ScrollArea: ({ children }: React.PropsWithChildren) => (
    <div data-testid="sidebar-scroll-area">{children}</div>
  ),
}));

jest.mock('./ui/sidebar', () => ({
  Sidebar: ({ children }: React.PropsWithChildren) => <aside>{children}</aside>,
  SidebarContent: ({ children }: React.PropsWithChildren) => (
    <div>{children}</div>
  ),
  SidebarFooter: ({ children }: React.PropsWithChildren) => (
    <footer>{children}</footer>
  ),
  SidebarGroup: ({ children }: React.PropsWithChildren) => (
    <div>{children}</div>
  ),
  SidebarGroupContent: ({ children }: React.PropsWithChildren) => (
    <div>{children}</div>
  ),
  SidebarHeader: ({ children }: React.PropsWithChildren) => (
    <header>{children}</header>
  ),
  SidebarMenu: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  SidebarMenuButton: ({
    children,
    isActive,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & {
    isActive?: boolean;
  }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  SidebarMenuItem: ({ children }: React.PropsWithChildren) => (
    <div>{children}</div>
  ),
  SidebarSeparator: () => <hr />,
}));

describe('AppSidebar', () => {
  beforeEach(() => {
    mockFeatureFlags = {};
    mockAuthEnabled = false;
    mockAuthUser = null;
    mockOpenLogin.mockClear();
    mockSignOut.mockClear();
    renderedNavTitles.length = 0;
  });

  it('shows a red dot on the update menu item', () => {
    render(<AppSidebar />);

    expect(screen.getByText('update.downloadedReady')).toBeInTheDocument();
    expect(screen.getByTestId('update-ready-dot')).toHaveClass('bg-red-500');
  });

  it('shows every navigation entry when no feature is disabled', () => {
    render(<AppSidebar />);

    expect(renderedNavTitles).toEqual([
      'sidebar.new_chat',
      'sidebar.new_project',
      'sidebar.tools',
      'sidebar.market',
      'sidebar.crons',
      'sidebar.evals',
      'sidebar.knowledge_base',
    ]);
    expect(screen.getByTestId('threads-list')).toBeInTheDocument();
    expect(screen.getByTestId('projects-list')).toBeInTheDocument();
    expect(screen.queryByText('common.chat')).not.toBeInTheDocument();
    expect(screen.queryByText('common.project')).not.toBeInTheDocument();
  });

  it('hides the navigation entries turned off by feature flags', () => {
    mockFeatureFlags = {
      marketDisabled: true,
      cronsDisabled: true,
      evalsDisabled: true,
      knowledgeBaseDisabled: true,
    };

    render(<AppSidebar />);

    expect(renderedNavTitles).toEqual([
      'sidebar.new_chat',
      'sidebar.new_project',
      'sidebar.tools',
    ]);
  });

  it('hides the new project entry and the project list when projects are disabled', () => {
    mockFeatureFlags = { projectsDisabled: true };

    render(<AppSidebar />);

    expect(renderedNavTitles).not.toContain('sidebar.new_project');
    expect(screen.queryByTestId('projects-list')).not.toBeInTheDocument();
    expect(screen.queryByText('common.project')).not.toBeInTheDocument();
    expect(screen.getByTestId('threads-list')).toBeInTheDocument();
  });

  it('hides login when auth is not configured', () => {
    render(<AppSidebar />);

    expect(screen.queryByText('auth.sign_in')).not.toBeInTheDocument();
    expect(screen.queryByText('auth.sign_out')).not.toBeInTheDocument();
  });

  it('shows login when auth is configured and the user is signed out', () => {
    mockAuthEnabled = true;

    render(<AppSidebar />);

    expect(screen.getByText('auth.sign_in')).toBeInTheDocument();
    expect(screen.queryByText('auth.sign_out')).not.toBeInTheDocument();
  });

  it('shows profile and sign out when the user is signed in', async () => {
    mockAuthEnabled = true;
    mockAuthUser = { name: 'Ada', email: 'ada@example.com' };

    render(<AppSidebar />);

    expect(screen.getByText('Ada')).toBeInTheDocument();
    expect(screen.queryByText('ada@example.com')).not.toBeInTheDocument();
    expect(screen.queryByText('auth.sign_out')).not.toBeInTheDocument();
    expect(screen.queryByText('auth.sign_in')).not.toBeInTheDocument();

    const footerText = screen.getByRole('contentinfo').textContent || '';
    expect(footerText.indexOf('sidebar.settings')).toBeLessThan(
      footerText.indexOf('Ada'),
    );
    expect(footerText.indexOf('Ada')).toBeLessThan(footerText.indexOf('0.0.0'));

    fireEvent.keyDown(screen.getByRole('button', { name: /Ada/ }), {
      key: 'Enter',
    });

    expect(await screen.findByText('auth.profile')).toBeInTheDocument();
    expect(screen.getByText('auth.sign_out')).toBeInTheDocument();
    expect(screen.getByText('ada@example.com')).toBeInTheDocument();
  });
});
