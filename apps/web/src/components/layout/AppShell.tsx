import React, { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Sun,
  Moon,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  Server,
  FlaskConical,
  Route,
  Timer,
  Layers,
} from 'lucide-react';
import { useUiStore } from '@/stores/ui-store.js';
import { NetDojoMark } from '@/components/brand/NetDojoMark.js';
import { tone, type LabColorName } from '@/components/lab/tokens.js';
import { getEnv } from '@/lib/api.js';
import { queryKeys } from '@/lib/query-keys.js';
import { cn } from '@/lib/utils.js';
import type { EnvState } from '@net-dojo/shared';
import { Button } from '@/components/ui/button.js';
import { IconButton } from '@/components/ui/icon-button.js';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  useSidebar,
} from '@/components/ui/sidebar.js';
import { Toaster } from '@/components/ui/sonner.js';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.js';
import { formatCountdown, timerSeverity, type TimerSeverity } from '@/pages/Exam/format.js';
import { useExamSession, useRemainingSeconds } from '@/pages/Exam/use-exam-session.js';

export interface NavItemConfig {
  path: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}

export const navItemsConfig: NavItemConfig[] = [
  { path: '/environment', label: 'Environment', icon: Server, description: 'Sandbox checks and lifecycle' },
  { path: '/labs', label: 'Labs', icon: FlaskConical, description: 'Hands-on networking labs' },
  { path: '/path', label: 'Path', icon: Route, description: 'Curriculum modules and next lab' },
  { path: '/exam', label: 'Exam', icon: Timer, description: 'Timed incident exam' },
];

const BrandLink: React.FC<{ markOnly?: boolean }> = ({ markOnly = false }) => (
  <NavLink
    to="/path"
    aria-label={markOnly ? 'Net Dojo' : undefined}
    title={markOnly ? 'Net Dojo' : undefined}
    className="flex min-h-11 items-center gap-2 rounded-sm px-1 py-0.5 text-sm font-semibold tracking-tight text-foreground hover:opacity-90 lg:min-h-0"
  >
    <NetDojoMark className="size-7 shrink-0" />
    {!markOnly && <span className="font-display whitespace-nowrap font-bold">Net Dojo</span>}
  </NavLink>
);

type SandboxBadgeState = { text: string; cue: string; dot: LabColorName };

const SANDBOX_STATES: Record<EnvState['state'], SandboxBadgeState> = {
  running: { text: 'Running', cue: 'R', dot: 'envDotReady' },
  stopped: { text: 'Stopped', cue: 'S', dot: 'envDotIdle' },
  absent: { text: 'Not created', cue: '—', dot: 'envDotIdle' },
  creating: { text: 'Creating', cue: '…', dot: 'envDotIdle' },
  error: { text: 'Failed', cue: '!', dot: 'envDotFailed' },
};
const SANDBOX_FAILED: SandboxBadgeState = { text: 'Failed', cue: '!', dot: 'envDotFailed' };
const SANDBOX_CHECKING: SandboxBadgeState = { text: 'Checking', cue: '…', dot: 'envDotIdle' };

const STALE_AFTER_MS = 30_000;

function useSandboxBadgeState(): SandboxBadgeState {
  const query = useQuery({
    queryKey: queryKeys.env.status(),
    queryFn: getEnv,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  if (query.isError && (!query.data || Date.now() - query.dataUpdatedAt > STALE_AFTER_MS)) {
    return SANDBOX_FAILED;
  }
  if (!query.data) return SANDBOX_CHECKING;
  return SANDBOX_STATES[query.data.sandbox.state];
}

const SandboxStateLink: React.FC<{
  state: SandboxBadgeState;
  compact?: boolean;
  className?: string;
  onClick?: () => void;
}> = ({ state, compact = false, className, onClick }) => {
  const label = `Sandbox · ${state.text}`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to="/environment"
          aria-label={label}
          onClick={onClick}
          className={cn(
            'flex min-h-11 min-w-0 items-center rounded-md px-2 text-xs text-foreground hover:bg-muted lg:min-h-8',
            compact ? 'justify-center py-1' : 'gap-2',
            className
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-2 shrink-0 rounded-full bg-current forced-color-adjust-none',
              tone(state.dot)
            )}
          />
          {compact ? (
            <span aria-hidden="true" className="font-mono text-xs font-medium text-muted-foreground">
              {state.cue}
            </span>
          ) : (
            <span className="min-w-0 font-medium leading-tight">
              Sandbox <span className="text-muted-foreground font-normal">· {state.text}</span>
            </span>
          )}
        </Link>
      </TooltipTrigger>
      <TooltipContent side={compact ? 'right' : 'top'} sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  );
};

const ThemeToggle: React.FC<{ theme: string; onToggle: () => void; className?: string }> = ({
  theme,
  onToggle,
  className,
}) => (
  <IconButton variant="ghost" label="Toggle theme" className={className} onClick={onToggle}>
    {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
  </IconButton>
);

function isRouteActive(pathname: string, itemPath: string): boolean {
  return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
}

export interface AppShellProps {
  children?: React.ReactNode;
}

function useExamNavStatus(): { active: boolean; formatted: string; severity: TimerSeverity } {
  const query = useExamSession(false);
  const session = query.data?.session;
  const active = session?.status === 'active';
  const remaining = useRemainingSeconds(session?.remainingSeconds ?? 0, query.dataUpdatedAt, active);
  return {
    active,
    formatted: active ? formatCountdown(remaining) : '',
    severity: active ? timerSeverity(remaining) : 'normal',
  };
}

const AppShellLayout: React.FC<AppShellProps> = ({ children }) => {
  const { theme, toggleTheme, sidebarCollapsed, toggleSidebar } = useUiStore();
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const { pathname } = useLocation();
  const sandboxState = useSandboxBadgeState();
  const examNav = useExamNavStatus();

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const skipReturnFocusRef = useRef(false);
  const wasMobileRef = useRef(isMobile);

  useEffect(() => {
    if (wasMobileRef.current && !isMobile && openMobile) {
      skipReturnFocusRef.current = true;
      setOpenMobile(false);
    }
    wasMobileRef.current = isMobile;
  }, [isMobile, openMobile, setOpenMobile]);

  const navigateAndCloseMobile = () => {
    skipReturnFocusRef.current = true;
    setOpenMobile(false);
  };

  const dismissMobileMenu = () => {
    skipReturnFocusRef.current = false;
    setOpenMobile(false);
  };

  const mobileDrawerContent = (
    <>
      <div className="flex items-center justify-between border-b border-sidebar-border px-4 pt-4 pb-3">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Layers aria-hidden="true" className="size-4 text-muted-foreground" />
          <span>Navigation</span>
        </div>
        <Button
          ref={closeButtonRef}
          variant="ghost"
          size="icon-sm"
          className="size-11"
          onClick={dismissMobileMenu}
          aria-label="Close navigation menu"
        >
          <X className="size-4" />
        </Button>
      </div>

      <nav aria-label="Mobile navigation links" className="flex-1 overflow-y-auto px-4 py-4">
        <SidebarMenu>
          {navItemsConfig.map((item) => {
            const Icon = item.icon;
            const active = isRouteActive(pathname, item.path);
            const showExamTimer = item.path === '/exam' && examNav.active;
            return (
              <SidebarMenuItem key={item.path}>
                <SidebarMenuButton asChild isActive={active} size="lg" className="min-h-11">
                  <NavLink to={item.path} onClick={navigateAndCloseMobile}>
                    <Icon className="size-4 shrink-0" />
                    {showExamTimer ? (
                      <span className="flex items-center gap-1.5">
                        <span>{item.label}</span>
                        <span
                          className={cn(
                            'font-mono text-xs tabular-nums',
                            examNav.severity === 'warning' && tone('warningPageText'),
                            examNav.severity === 'danger' && tone('dangerPageText')
                          )}
                        >
                          · {examNav.formatted}
                        </span>
                      </span>
                    ) : (
                      <span>{item.label}</span>
                    )}
                  </NavLink>
                </SidebarMenuButton>
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </nav>

      <div className="space-y-2 border-t border-sidebar-border p-4">
        <SandboxStateLink state={sandboxState} onClick={navigateAndCloseMobile} />
        <div className="flex items-center justify-between">
          <span className="text-xs text-muted-foreground">Theme</span>
          <ThemeToggle theme={theme} onToggle={toggleTheme} />
        </div>
      </div>
    </>
  );

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md"
      >
        Skip to content
      </a>

      {/* Sticky 48px top bar below 1024 px */}
      <header className="sticky top-0 z-40 flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-2 lg:hidden">
        <div className="flex min-w-0 shrink-0 items-center gap-1">
          <Button
            ref={menuButtonRef}
            variant="ghost"
            size="icon-sm"
            className="size-11"
            onClick={() => setOpenMobile(!openMobile)}
            aria-label="Toggle navigation menu"
            aria-expanded={openMobile}
          >
            {openMobile ? <X className="size-4" /> : <Menu className="size-4" />}
          </Button>
          <BrandLink />
        </div>
        <SandboxStateLink state={sandboxState} />
      </header>

      <div className="flex w-full flex-1">
        <Sidebar
          collapsible="icon"
          aria-label="Sidebar navigation"
          mobileTitle="Mobile Navigation"
          mobileDescription="Site navigation links, sandbox status, and theme toggle."
          mobileContent={mobileDrawerContent}
          onMobileOpenAutoFocus={(event) => {
            event.preventDefault();
            closeButtonRef.current?.focus();
          }}
          onMobileCloseAutoFocus={(event) => {
            event.preventDefault();
            if (skipReturnFocusRef.current) {
              skipReturnFocusRef.current = false;
              return;
            }
            menuButtonRef.current?.focus();
          }}
        >
          <SidebarHeader
            className={cn(
              'h-14 flex-row items-center border-b border-sidebar-border px-3 py-0',
              sidebarCollapsed && 'justify-center'
            )}
          >
            <BrandLink markOnly={sidebarCollapsed} />
          </SidebarHeader>

          <SidebarContent>
            <nav aria-label="Main navigation" className="flex-1 p-2">
              <SidebarMenu>
                {navItemsConfig.map((item) => {
                  const Icon = item.icon;
                  const active = isRouteActive(pathname, item.path);
                  const showExamTimer = item.path === '/exam' && examNav.active;
                  const labelText = showExamTimer ? `${item.label} · ${examNav.formatted}` : item.label;
                  return (
                    <SidebarMenuItem key={item.path}>
                      <SidebarMenuButton asChild isActive={active} tooltip={labelText}>
                        <NavLink to={item.path} aria-label={sidebarCollapsed ? labelText : undefined}>
                          <Icon className="size-4 shrink-0" />
                          {!sidebarCollapsed &&
                            (showExamTimer ? (
                              <span className="flex min-w-0 items-center gap-1.5 truncate">
                                <span>{item.label}</span>
                                <span
                                  data-testid="sidebar-exam-timer"
                                  className={cn(
                                    'font-mono text-xs tabular-nums',
                                    examNav.severity === 'warning' && tone('warningPageText'),
                                    examNav.severity === 'danger' && tone('dangerPageText')
                                  )}
                                >
                                  · {examNav.formatted}
                                </span>
                              </span>
                            ) : (
                              <span className="truncate">{item.label}</span>
                            ))}
                        </NavLink>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </nav>
          </SidebarContent>

          <SidebarFooter
            className={cn(
              'gap-1 border-t border-sidebar-border p-2',
              sidebarCollapsed && 'items-center'
            )}
          >
            <SandboxStateLink state={sandboxState} compact={sidebarCollapsed} />
            <div
              className={cn(
                'flex gap-1',
                sidebarCollapsed ? 'flex-col items-center' : 'items-center justify-between'
              )}
            >
              <ThemeToggle theme={theme} onToggle={toggleTheme} />
              <IconButton
                variant="ghost"
                label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                onClick={toggleSidebar}
              >
                {sidebarCollapsed ? <ChevronRight aria-hidden="true" /> : <ChevronLeft aria-hidden="true" />}
              </IconButton>
            </div>
          </SidebarFooter>
        </Sidebar>

        <SidebarInset id="main-content" tabIndex={-1} className="outline-none">
          {children}
        </SidebarInset>
      </div>

      <Toaster position="bottom-right" />
    </>
  );
};

export const AppShell: React.FC<AppShellProps> = ({ children }) => {
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useUiStore((s) => s.setSidebarCollapsed);

  return (
    <SidebarProvider open={!sidebarCollapsed} onOpenChange={(open) => setSidebarCollapsed(!open)}>
      <AppShellLayout>{children}</AppShellLayout>
    </SidebarProvider>
  );
};
