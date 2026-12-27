import SharedSocialReviewPage from './SharedSocialReviewPage';
import { reportReference } from './report-reference';
import { reportExcerpt } from './report-excerpt';
import {
  AuthProvider,
  Descope,
  useDescope,
  useSession,
} from '@descope/react-sdk';
import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Bot,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronRight,
  Clock3,
  Cloud,
  Globe2,
  Info,
  LayoutDashboard,
  ListChecks,
  Link2,
  LoaderCircle,
  LogIn,
  LogOut,
  Menu,
  MessageSquareText,
  Play,
  Plug,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Users,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  Dashboard,
  Page,
  Project,
  ScanRun,
  OnboardingJob,
  User,
  ScanProvider,
} from '@citevia/core';
import {
  analysisProvider,
  projectProviders,
  PROVIDER_LABELS,
  SCAN_PROVIDERS,
  snapshotProvider,
} from '@citevia/core';
import { ApiError, idempotentPost, query, useApi } from './api';
import ApiSessionProvider from './ApiSessionProvider';
import { invalidateApiQueries } from './query-cache';
import {
  authConfigured,
  descopeProjectId,
  descopeBaseUrl,
  descopeFlowId,
  clearSessionRecovery,
  reloadExpiredSession,
  signIn,
} from './auth';
import UsersView from './UsersView';
import { Empty, ErrorNotice, formatDate, Logo } from './components';
import { Skeleton } from './Loading';
import { DashboardView } from './DashboardView';
import MentionsView from './MentionsView';
import TrackingView from './TrackingView';
import GeoBacklinksView from './GeoBacklinksView';
import TrafficView from './TrafficView';
import WebsiteHealthView from './WebsiteHealthView';
import SourcesView from './SourcesView';
import SettingsView from './SettingsView';
import SocialAutomationSettings from './SocialAutomationSettings';
import CompetitorsView from './CompetitorsView';
import PromptsView from './PromptsView';
import { previewProgress } from './prospect-preview';
import ResponseDrawer from './ResponseDrawer';
import AccountsView from './AccountsView';
import BrandbookView from './BrandbookView';
import FilterDropdown from './FilterDropdown';
import AccountSwitcher from './AccountSwitcher';
import McpView from './McpView';
import McpConsent from './McpConsent';
import AgentsView from './AgentsView';
import IntegrationsView from './IntegrationsView';
import DemoContentView, { readDemoContentPath } from './DemoContentView';
import './onboarding.css';

type View =
  | 'dashboard'
  | 'mentions'
  | 'tracking'
  | 'geo-backlinks'
  | 'traffic'
  | 'website-health'
  | 'sources'
  | 'settings'
  | 'competitors'
  | 'accounts'
  | 'brandbook'
  | 'prompts'
  | 'agents'
  | 'integrations'
  | 'mcp'
  | 'users';
const views = {
  competitors: { title: 'Competitors', description: 'Choose the brands you compare with in AI answers.', icon: Users },
  'geo-backlinks': { title: 'GEO Backlink Strategy', description: 'Plan monthly outreach and track your AI visibility.', icon: Link2 },
  'website-health': { title: 'Website Health', description: 'Find what to improve on mobile and desktop.', icon: Activity },
  agents: { title: 'Agents', description: 'Create content with your AI agents.', icon: Bot },
  integrations: { title: 'Integrations', description: 'Connect your analytics, social agents and workflow tools.', icon: Plug },
  mcp: {
    title: 'MCP connections',
    description: 'Connect your AI assistant to Citevia with your account permissions.',
    icon: Plug,
  },
  traffic: { title: 'AI Traffic', description: 'See the visits AI sends to your website.', icon: ChartNoAxesCombined },
  tracking: { title: 'Tracking', description: 'Track your content in AI answers.', icon: Link2 },
  users: {
    title: 'Users',
    description: 'Manage users and assign access to customer accounts.',
    icon: Users,
  },
  prompts: {
    title: 'Prompts',
    description:
      'Manage your questions and track their weekly visibility, sentiment and rank.',
    icon: ListChecks,
  },
  accounts: {
    title: 'Accounts',
    description:
      'Create brands, prepare their prompts, and follow their setup.',
    icon: ShieldCheck,
  },
  brandbook: {
    title: 'Brandbook',
    description:
      'Your company identity, audience, voice and research evidence.',
    icon: Info,
  },
  dashboard: {
    title: 'Dashboard',
    description: 'Your brand in AI answers. The full picture, at a glance.',
    icon: LayoutDashboard,
  },
  mentions: {
    title: 'Mentions',
    description:
      'Every prompt. Every answer. See exactly how your brand shows up.',
    icon: MessageSquareText,
  },
  sources: {
    title: 'Sources',
    description: 'Explore the websites and pages behind your AI answers.',
    icon: Globe2,
  },
  settings: {
    title: 'Project settings',
    description: 'Manage project schedules and publishing.',
    icon: Settings2,
  },
};
const restrictedViews = new Set<View>(['accounts', 'integrations', 'mcp', 'users', 'settings', 'website-health']);

function readView(): View {
  const hash = window.location.hash.slice(1).split('?')[0];
  return hash in views ? (hash as View) : 'dashboard';
}
function readIntegrationHighlight() {
  return new URLSearchParams(window.location.hash.split('?')[1] || '').get('highlight') || undefined;
}
function storedProject() {
  try {
    return reportReference(localStorage.getItem('citevia.project') || '');
  } catch {
    return '';
  }
}

function reviewHash() {
  return typeof window !== 'undefined' && window.location.hash.startsWith('#social-review/') ? window.location.hash : '';
}
export default function App() {
  const [review, setReview] = useState(reviewHash);
  useEffect(() => {
    const update = () => setReview(reviewHash());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  if (review) return <SharedSocialReviewPage key={review} hash={review} />;
  if (!authConfigured) return <Login />;
  return (
    <AuthProvider
      projectId={descopeProjectId}
      baseUrl={descopeBaseUrl}
      autoRefresh
      persistTokens
    >
      <SessionGate />
    </AuthProvider>
  );
}
function SessionGate() {
  const { isAuthenticated, isSessionLoading, claims } = useSession();
  const authorizationRequest = new URLSearchParams(window.location.search).get('mcp_authorize');
  const demoContent = readDemoContentPath(window.location.pathname);
  if (isSessionLoading)
    return (
      <div className="workspace-loading">
        <Logo />
        <Skeleton variant="workspace" label="Opening your workspace…" />
      </div>
    );
  return isAuthenticated ? (
    <ApiSessionProvider key={String(claims?.sub || 'session')} sessionId={String(claims?.sub || 'session')}>
      {authorizationRequest ? (
        <McpConsent key={authorizationRequest} requestId={authorizationRequest} />
      ) : demoContent ? (
        <DemoContentView {...demoContent} />
      ) : (
        <Workspace />
      )}
    </ApiSessionProvider>
  ) : (
    <Login />
  );
}
function SessionRecovery() {
  const { logout } = useDescope();
  const started = useRef(false);
  const [showLogin, setShowLogin] = useState(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (reloadExpiredSession()) return;
    // The reload could not recover the session. Clear it before opening sign-in.
    void logout().then(
      () => setShowLogin(true),
      () => setShowLogin(true),
    );
  }, [logout]);
  return showLogin ? <Login onSuccess={() => { clearSessionRecovery(); signIn(); }} /> : (
    <div className="workspace-loading">
      <Logo />
      <Skeleton variant="workspace" label="Opening your workspace…" />
    </div>
  );
}
function Login({ onSuccess }: { onSuccess?: () => void } = {}) {
  const [error, setError] = useState<Error>();
  return (
    <div className="login-page login-layout">
      <section className="login-story" aria-label="Welcome to Citevia">
        <Logo />
        <div className="login-story-copy">
          <div className="eyebrow">AI SEARCH INTELLIGENCE</div>
          <h2>Clarity in every<br /><em>AI answer.</em></h2>
          <p>Understand where your brand stands, what shapes the answers, and where to go next.</p>
          <div className="login-features">
            <span><ChartNoAxesCombined size={18} />See your visibility evolve</span>
            <span><MessageSquareText size={18} />Explore the answers that matter</span>
            <span><Link2 size={18} />Find the sources behind the story</span>
          </div>
        </div>
        <a className="login-website" href="https://citevia.io" target="_blank" rel="noopener noreferrer">Discover Citevia <ArrowRight size={15} /></a>
      </section>
      <div className="login-card">
        <div className="eyebrow">YOUR WORKSPACE, CONNECTED</div>
        <h1>Sign in to Citevia</h1>
        <p>
          Welcome back. Sign in to explore your brand’s presence in AI search.
        </p>
        <ErrorNotice error={error} />
        {authConfigured ? (
          <Descope
            flowId={descopeFlowId}
            onSuccess={onSuccess}
            onError={() =>
              setError(
                new Error('Sign-in could not be completed. Please try again.'),
              )
            }
          />
        ) : (
          <div className="setting-note">
            <Info size={16} />
            <span>
              Sign-in is not configured yet. Your administrator needs to finish
              setting up this workspace before you can continue.
            </span>
          </div>
        )}
        <div className="login-footnote">
          <ShieldCheck size={12} />
          Citevia manages account access.
        </div>
      </div>
    </div>
  );
}

function Workspace() {
  const { logout } = useDescope();
  const [requestedView, setView] = useState<View>(readView),
    [mobileOpen, setMobileOpen] = useState(false);
  const [integrationHighlight, setIntegrationHighlight] = useState(readIntegrationHighlight);
  const navigationRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const [projectId, setProjectId] = useState(storedProject),
    [runId, setRunId] = useState('');
  const [provider, setProvider] = useState<ScanProvider>('openai');
  const [selectedResponse, setSelectedResponse] = useState<string>(),
    [toast, setToast] = useState('');
  const [starting, setStarting] = useState(false),
    [pendingRunId, setPendingRunId] = useState<string>(),
    [actionError, setActionError] = useState<Error>();
  const me = useApi<User & { canManageUsers: boolean }>('/me');
  useEffect(() => {
    if (me.data && !me.error) clearSessionRecovery();
  }, [me.data, me.error]);
  useEffect(() => {
    if (!mobileOpen) return;
    if (me.error) { setMobileOpen(false); return; }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const navigation = navigationRef.current;
    const focusable = () => [...(navigation?.querySelectorAll<HTMLElement>('button:not(:disabled),select,a[href]') || [])];
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
      if (event.key !== 'Tab') return;
      const elements = focusable(), first = elements[0], last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    const onResize = () => { if (window.innerWidth > 700) setMobileOpen(false); };
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      menuRef.current?.focus();
    };
  }, [mobileOpen, me.error]);
  const systemAdmin = me.data?.isSystemAdmin === true;
  const canManageUsers = me.data?.canManageUsers === true;
  const projects = useApi<{ items: Project[]; mode: 'live' }>(
    '/projects',
  );
  const selectedId = projectId || projects.data?.items[0]?.id;
  const selectedProject = useApi<Project>(
    selectedId ? `/projects/${encodeURIComponent(selectedId)}` : null,
  );
  const listedProject =
    projects.data?.items.find((project) => project.id === projectId) ||
    selectedProject.data ||
    projects.data?.items[0];
  const currentProject = listedProject?.accountType === 'prospect' && selectedProject.data?.id === listedProject.id
    ? { ...listedProject, ...selectedProject.data, previewScan: selectedProject.data.previewScan ?? listedProject.previewScan,
        onboardingSummary: selectedProject.data.onboardingSummary ?? listedProject.onboardingSummary }
    : listedProject;
  const restricted = !systemAdmin && (currentProject?.role === 'restricted-viewer' ||
    (!currentProject && (projects.loading || selectedProject.loading)));
  const view = restricted && restrictedViews.has(requestedView) ? 'dashboard' : requestedView;
  const prospect = currentProject?.accountType === 'prospect';
  const path = currentProject
    ? `/projects/${encodeURIComponent(currentProject.id)}`
    : null;
  const dashboard = useApi<Dashboard>(
    path && !['agents', 'geo-backlinks', 'integrations', 'mcp', 'website-health'].includes(view) ? `${path}/dashboard${query({ runId: prospect ? currentProject.previewScan?.id : runId, provider: prospect ? 'openai' : provider })}` : null,
  );
  const runs = useApi<Page<ScanRun>>(path ? `${path}/runs` : null);
  const setup = useApi<{ job: OnboardingJob | null }>(
    path ? `${path}/onboarding` : null,
  );
  const settingUp = Boolean(
    setup.data?.job && ['queued', 'running'].includes(setup.data.job.status),
  );
  const project = prospect || view === 'dashboard'
    ? currentProject
    : dashboard.data?.project || currentProject;
  const run = dashboard.data?.run;
  const activeRun = runs.data?.items.find(
    (item) => item.status === 'running' || item.status === 'queued',
  );
  const waitingForFirstRun = Boolean(
    setup.data?.job?.firstRunId &&
      Date.now() - Date.parse(setup.data.job.updatedAt) < 86400000 &&
      !runs.data?.items.some((run) => run.id === setup.data?.job?.firstRunId),
  );
  const hasActiveRun = Boolean(
    activeRun || pendingRunId || settingUp || waitingForFirstRun || (prospect && previewProgress(currentProject).pending),
  );
  const runtime = useApi<{
    providerConfigured: boolean;
    providers: Record<ScanProvider, boolean>;
    onboardingReady?: { standard: boolean; prospect: boolean };
  }>('/runtime');
  const enabledProviders = project
    ? projectProviders(project)
    : SCAN_PROVIDERS.map((provider) => ({ provider, model: '' }));
  const requiredProviders = project ? new Set([...enabledProviders.map(item => item.provider), analysisProvider(project.extractionModel)]) : undefined;
  const providerReady =
    runtime.data?.providerConfigured === true &&
    runtime.data.providers.openai &&
    (requiredProviders ? [...requiredProviders].every(provider => runtime.data!.providers[provider]) : false);
  const standardReady = runtime.data?.providerConfigured === true && SCAN_PROVIDERS.every(provider => runtime.data!.providers[provider]);
  const onboardingReady = runtime.data?.onboardingReady ?? { standard: standardReady, prospect: standardReady };
  const missingProviders = runtime.data && requiredProviders
    ? [...requiredProviders].filter(provider => !runtime.data!.providers[provider])
    : [];
  const activePrompts =
    project?.activePromptCount ?? project?.prompts.filter((prompt) => prompt.active).length ?? 0;
  const owner = project?.role === 'owner' && !project.demo;

  useEffect(() => {
    const handle = () => {
      setView(readView());
      setIntegrationHighlight(readIntegrationHighlight());
      setMobileOpen(false);
    };
    window.addEventListener('hashchange', handle);
    return () => window.removeEventListener('hashchange', handle);
  }, []);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(''), 4500);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  useEffect(() => {
    if (!hasActiveRun) return;
    const timer = setInterval(() => { if (path) void invalidateApiQueries(path); }, 5000);
    return () => clearInterval(timer);
  }, [hasActiveRun, path]);
  useEffect(() => {
    if (
      pendingRunId &&
      runs.data?.items.some((item) => item.id === pendingRunId)
    ) {
      const primary = runs.data.items.find((item) => item.id === pendingRunId)!;
      const enabled =
        primary.snapshot.scanProviders?.some(
          (config) => config.provider === provider,
        ) ?? snapshotProvider(primary.snapshot) === provider;
      const selected = runs.data.items.find(
        (item) =>
          (item.groupId ?? item.id) === pendingRunId &&
          snapshotProvider(item.snapshot) === provider,
      );
      if (enabled && !selected) return;
      setRunId(selected?.id ?? primary.id);
      setProvider(snapshotProvider((selected ?? primary).snapshot));
      setPendingRunId(undefined);
    }
  }, [pendingRunId, runs.data, provider]);
  useEffect(() => {
    document.title = `${views[view].title} · Citevia`;
    window.scrollTo(0, 0);
  }, [view]);
  function navigate(next: View, highlight?: string) {
    window.location.hash = next + (next === 'integrations' && highlight ? `?${new URLSearchParams({ highlight })}` : '');
    setIntegrationHighlight(highlight);
    setView(next);
    setMobileOpen(false);
  }
  function changeProject(id: string) {
    setProjectId(id);
    setRunId('');
    setPendingRunId(undefined);
    setSelectedResponse(undefined);
    setActionError(undefined);
    try {
      localStorage.setItem('citevia.project', id);
    } catch {
      /* storage unavailable */
    }
  }
  function refresh() {
    void invalidateApiQueries();
  }
  function settingsSaved() {
    refresh();
  }
  async function startScan() {
    if (!path || starting || prospect || project?.demo || !project?.enabled) return;
    setStarting(true);
    setActionError(undefined);
    try {
      const result = await idempotentPost<{
        runId: string;
        runs: { provider: ScanProvider; runId: string }[];
      }>(`${path}/runs`);
      setPendingRunId(result.runId);
      refresh();
      setToast('Scan queued. Answers will appear as collection progresses.');
    } catch (error) {
      setActionError(error as Error);
    } finally {
      setStarting(false);
    }
  }
  useEffect(() => {
    const update = () => {
      void invalidateApiQueries();
    };
    window.addEventListener('focus', update);
    const timer = setInterval(update, 60000);
    return () => {
      window.removeEventListener('focus', update);
      clearInterval(timer);
    };
  }, []);
  const scanAction = owner && !prospect ? (
    <button
      className="button button-primary"
      onClick={() => void startScan()}
      disabled={
        !project?.enabled || !providerReady || starting || hasActiveRun || !activePrompts
      }
      title={
        !project?.enabled
          ? 'Enable scanning in project settings to run a scan'
          : !providerReady
          ? 'Configure API credentials for all enabled providers to enable scans'
          : !activePrompts
            ? 'Add an active prompt in Prompts first'
            : hasActiveRun
              ? 'A scan is already in progress'
              : 'Scan active prompts on every enabled provider'
      }
    >
      {starting || hasActiveRun ? (
        <LoaderCircle size={13} className="spinner" />
      ) : (
        <Play size={12} />
      )}
      {starting ? 'Starting…' : hasActiveRun ? 'Scanning…' : 'Run scan'}
    </button>
  ) : null;
  if (me.error instanceof ApiError && me.error.status === 401)
    return <SessionRecovery />;
  if (me.loading && !me.data)
    return (
      <div className="workspace-loading">
        <Logo />
        <Skeleton variant="workspace" label="Loading your account access…" />
      </div>
    );
  if (me.error)
    return (
      <div className="login-page">
        <div className="login-card">
          <Logo />
          <h1>Workspace access unavailable</h1>
          <ErrorNotice error={me.error} retry={refresh} />
          <button
            className="button button-outline"
            onClick={() => void logout()}
          >
            Sign out
          </button>
        </div>
      </div>
    );
  return (
    <div className="app">
      <a className="skip-link" href="#main-content" onClick={(event) => { event.preventDefault(); document.getElementById('main-content')?.focus(); }}>Skip to content</a>
      <button
        className={`sidebar-shade ${mobileOpen ? 'show' : ''}`}
        aria-label="Close navigation"
        aria-hidden="true"
        tabIndex={-1}
        onClick={() => setMobileOpen(false)}
      />
      <aside ref={navigationRef} id="workspace-navigation" className={`sidebar ${mobileOpen ? 'open' : ''}`} role={mobileOpen ? 'dialog' : undefined} aria-modal={mobileOpen || undefined} aria-label="Workspace navigation">
        <button className="icon-button sidebar-mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><X size={18} /></button>
        <Logo />
        <AccountSwitcher
          project={currentProject}
          projects={projects.data?.items || []}
          onChange={changeProject}
        />
        <div className="nav-caption">WORKSPACE</div>
        <nav aria-label="Main navigation" className="nav-list">
          {(
            [
              'accounts',
              'dashboard',
              'prompts',
              'mentions',
              'tracking',
              'sources',
              'traffic',
              'agents',
              'brandbook',
              'competitors',
            ] as View[]
          ).filter(key => !restricted || !restrictedViews.has(key)).map((key) => {
            const Icon = views[key].icon;
            return (
              <button
                key={key}
                className={`nav-item ${view === key ? 'active' : ''}`}
                aria-current={view === key ? 'page' : undefined}
                onClick={() => navigate(key)}
              >
                <Icon />
                {views[key].title}
              </button>
            );
          })}
        </nav>
        {!restricted && <>
        <div className="nav-rule" />
        <nav aria-label="Project configuration">
          {!systemAdmin && currentProject?.role === 'owner' && !currentProject.demo && (
            <button className={`nav-item ${view === 'settings' ? 'active' : ''}`} aria-current={view === 'settings' ? 'page' : undefined}
              onClick={() => navigate('settings')}><CalendarDays />Publishing</button>
          )}
          <button
            className={`nav-item ${view === 'integrations' ? 'active' : ''}`}
            aria-current={view === 'integrations' ? 'page' : undefined}
            onClick={() => navigate('integrations')}
          >
            <Plug />
            Integrations
          </button>
          <button
            className={`nav-item ${view === 'mcp' ? 'active' : ''}`}
            aria-current={view === 'mcp' ? 'page' : undefined}
            onClick={() => navigate('mcp')}
          >
            <Plug />
            MCP connections
          </button>
        </nav>
        </>}
        {systemAdmin && (
          <>
            <div className="nav-rule" />
            <div className="nav-caption">SYSTEM ADMIN</div>
            <nav aria-label="System admin" className="nav-list">
              {([...(canManageUsers ? ['users'] : []), 'settings', 'website-health', ...(currentProject?.geoBacklinks?.enabled ? ['geo-backlinks'] : [])] as View[]).map((key) => {
                const Icon = views[key].icon;
                return (
                  <button
                    key={key}
                    className={`nav-item ${view === key ? 'active' : ''}`}
                    aria-current={view === key ? 'page' : undefined}
                    onClick={() => navigate(key)}
                  >
                    <Icon />
                    {key === 'settings' ? 'Settings' : views[key].title}
                  </button>
                );
              })}
            </nav>
          </>
        )}
        <div className="sidebar-bottom">
          <div className="plan-card">
            <div className="plan-title">
              <Sparkles size={13} />
              Your weekly pulse
            </div>
            <p className="plan-caption">
              A clearer view of your brand<br />across AI search.
            </p>
            <div className="meter">
              <span style={{ width: `${(activePrompts / 50) * 100}%` }} />
            </div>
            <div className="plan-meta">
              <span>{activePrompts} active prompts</span>
              <span>50 included</span>
            </div>
          </div>
          <div className="profile">
            <span className="avatar">
              {project?.brand.name.slice(0, 2).toUpperCase() || 'CV'}
            </span>
            <div>
              <div className="profile-name">
                {me.data?.name || me.data?.email || 'Your workspace'}
              </div>
              <div className="profile-sub">
                {systemAdmin
                  ? 'System admin'
                  : owner
                    ? 'Account owner'
                    : restricted ? 'Restricted Viewer' : 'Viewer'}
              </div>
            </div>
            <button
              aria-label="Sign out"
              title="Sign out"
              onClick={() =>
                void logout()
                  .then(() => {
                    localStorage.removeItem('citevia.project');
                  })
                  .catch(() =>
                    setActionError(
                      new Error('Sign-out failed. Please try again.'),
                    ),
                  )
              }
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>
      <div className="main" inert={mobileOpen}>
        <header className="topbar">
          <button
            ref={menuRef}
            className="icon-button mobile-menu"
            aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={mobileOpen}
            aria-controls="workspace-navigation"
            onClick={() => setMobileOpen((value) => !value)}
          >
            {mobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
          <div className="breadcrumbs">
            <span>Workspace</span>
            <ChevronRight size={11} />
            <strong>{views[view].title}</strong>
          </div>
          <div className="topbar-right">
            {view === 'sources' && !prospect && (
              <FilterDropdown
                label="AI provider"
                value={provider}
                active={false}
                onChange={(value) => {
                  setProvider(value as ScanProvider);
                  setRunId('');
                  setSelectedResponse(undefined);
                  setPendingRunId(undefined);
                }}
                options={SCAN_PROVIDERS.map((value) => ({
                  value,
                  label: PROVIDER_LABELS[value],
                  icon: (
                    <img
                      src={`/providers/${value}.svg`}
                      alt=""
                      width={20}
                      height={20}
                      aria-hidden="true"
                    />
                  ),
                }))}
              />
            )}
            <span className="topbar-divider" />
            <button
              className="icon-button"
              onClick={refresh}
              aria-label="Refresh results"
              title="Refresh results"
            >
              <RefreshCw
                size={15}
                className={view !== 'dashboard' && dashboard.loading && dashboard.data ? 'spinner' : ''}
              />
            </button>
            <span className="avatar">
              {project?.brand.name.slice(0, 2).toUpperCase() || 'CV'}
            </span>
          </div>
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          className={`content ${['dashboard', 'prompts', 'mentions', 'tracking', 'traffic', 'website-health', 'geo-backlinks', 'agents', 'integrations'].includes(view) ? 'prompts-content' : ''}`}
        >
          {!['dashboard', 'prompts', 'mentions', 'tracking', 'traffic', 'website-health', 'geo-backlinks', 'agents', 'integrations'].includes(view) && (
            <div className="page-heading">
              <div>
                <div className="eyebrow">AI VISIBILITY INTELLIGENCE</div>
                <h1>{views[view].title}</h1>
                <p>{prospect && view === 'settings' ? 'Manage this prospect’s brand details and view its ChatGPT scan.' : views[view].description}</p>
              </div>
              <div className="heading-actions">
                {view === 'sources' && !prospect && (
                  <FilterDropdown
                    label="Select scan"
                    value={runId}
                    active={false}
                    icon={<CalendarDays size={16} />}
                    onChange={(value) => {
                      setRunId(value);
                      setSelectedResponse(undefined);
                    }}
                    options={[
                      { value: '', label: 'Latest scan' },
                      ...(runs.data?.items ?? [])
                        .filter(
                          (item) =>
                            snapshotProvider(item.snapshot) === provider,
                        )
                        .map((item) => ({
                          value: item.id,
                          label: `${formatDate(item.createdAt, true)} · ${item.status}${item.reanalysisOf ? ' · Reanalysis' : ''}`,
                        })),
                    ]}
                  />
                )}
                {!['accounts', 'users', 'mcp'].includes(view) && scanAction}
              </div>
            </div>
          )}
          {!prospect && !project?.demo && !['accounts', 'mcp', 'agents', 'integrations', 'website-health'].includes(view) && missingProviders.length > 0 && (
            <div className="provider-banner" role="status">
              <Info size={16} />
              <span>
                <strong>
                  Provider setup needed:{' '}
                  {missingProviders
                    .map((value) => PROVIDER_LABELS[value])
                    .join(', ')}
                  .
                </strong>{' '}
                Ask your administrator to connect these providers before starting a scan.
              </span>
            </div>
          )}
          {!currentProject && !systemAdmin && !projects.loading && (
            <div className="setting-note">
              <Info size={14} />
              <span>
                Signed in as {me.data?.email}. Contact Citevia to request account access. Your database user ID:{' '}
                <code>{me.data?.id}</code>
              </span>
            </div>
          )}
          {!['mcp', 'agents', 'integrations', 'website-health'].includes(view) && <ErrorNotice error={runtime.error} retry={refresh} />}
          <ErrorNotice
            error={projects.error}
            retry={() => void invalidateApiQueries('/projects')}
          />
          {!['dashboard', 'mcp', 'agents', 'integrations', 'website-health'].includes(view) && <ErrorNotice error={dashboard.error} retry={refresh} />}
          <ErrorNotice error={actionError} />
          {view === 'mcp' ? (
            !systemAdmin && projects.loading && !projects.data ? (
              <Skeleton variant="cards" label="Loading your accounts…" />
            ) : (
              <McpView systemAdmin={systemAdmin} project={currentProject} />
            )
          ) : view === 'integrations' ? (
            <IntegrationsView key={systemAdmin ? 'system' : currentProject?.id || 'unassigned'} systemAdmin={systemAdmin} project={currentProject} highlight={integrationHighlight} onMcp={() => navigate('mcp')} onTraffic={() => navigate('traffic')} />
          ) : view === 'users' ? (
            canManageUsers && me.data ? (
              <UsersView
                self={me.data}
                notify={setToast}
                onChanged={settingsSaved}
              />
            ) : (
              <Empty
                title="User management access required"
                description="Contact a Citevia access administrator to change account assignments."
              />
            )
          ) : view === 'accounts' ? (
            <AccountsView
              canCreate={systemAdmin}
              onboardingReady={onboardingReady}
              onOpen={(id) => {
                changeProject(id);
                navigate('dashboard');
              }}
              onChanged={() => void invalidateApiQueries('/projects')}
              notify={setToast}
            />
          ) : projects.loading && !projects.data ? (
            <Skeleton variant={view === 'dashboard' ? 'dashboard' : ['settings', 'brandbook'].includes(view) ? 'form' : 'table'} />
          ) : !currentProject && !projects.error ? (
            <div className="card">
              <Empty
                title={
                  systemAdmin
                    ? 'Create your first account'
                    : 'No accounts assigned'
                }
                description={
                  systemAdmin
                    ? 'Create an account to build its brandbook, generate prompts and start weekly tracking.'
                    : 'Contact Citevia to request access to your customer accounts. Your account list is private to your login.'
                }
              >
                <button
                  className="button button-primary"
                  onClick={() => void invalidateApiQueries('/projects')}
                >
                  <RefreshCw size={13} />
                  Refresh access
                </button>
                {systemAdmin ? (
                  <button
                    className="button button-primary"
                    onClick={() => navigate('accounts')}
                  >
                    Create account
                  </button>
                ) : (
                  <p className="scan-options">
                    Your database user ID: {me.data?.id}
                  </p>
                )}
              </Empty>
            </div>
          ) : (
            path &&
            project && (
              <>
                {!['dashboard', 'settings', 'competitors', 'brandbook', 'prompts', 'mentions', 'tracking', 'traffic', 'website-health', 'geo-backlinks', 'agents', 'integrations'].includes(view) &&
                  run && (
                    <div className="status-strip">
                      <span
                        className={`status-dot ${['running', 'queued'].includes(run.status) ? 'running' : ['partial', 'failed'].includes(run.status) ? 'warning' : ''}`}
                      />
                      <span>
                        <strong>
                          {run.status === 'completed'
                            ? 'Scan complete'
                            : run.status === 'partial'
                              ? 'Scan completed with issues'
                              : run.status === 'failed'
                                ? 'Scan failed'
                                : 'Scan in progress'}
                        </strong>{' '}
                        · {run.succeededCount}/{run.totalCount} prompts analyzed
                        · {formatDate(run.createdAt)}
                      </span>
                      <span className="status-right">
                        <Clock3 size={11} />
                        {prospect ? 'One-time ChatGPT scan' : project.demo
                          ? '2 scans per week'
                          : project.enabled
                          ? `Next scan ${formatDate(dashboard.data?.nextScanAt)}`
                          : 'Schedule paused'}
                      </span>
                    </div>
                  )}
                {dashboard.loading &&
                !dashboard.data &&
                !['dashboard', 'settings', 'competitors', 'brandbook', 'prompts', 'mentions', 'tracking', 'traffic', 'website-health', 'geo-backlinks', 'agents', 'integrations'].includes(view) ? (
                  <Skeleton variant="cards" label="Bringing your results together…" />
                ) : view === 'website-health' ? (
                  systemAdmin ? <WebsiteHealthView key={project.id} project={project} path={path} notify={setToast} />
                    : <Empty title="Administrator access required" description="Website Health is managed by your system administrator." />
                ) : view === 'geo-backlinks' ? (
                  <GeoBacklinksView key={project.id} project={project} systemAdmin={systemAdmin} notify={setToast} />
                ) : view === 'agents' ? (
                  <AgentsView key={project.id} project={project} onIntegrations={(highlight) => navigate('integrations', highlight)} />
                ) : view === 'competitors' ? (
                  <CompetitorsView key={project.id} project={project} path={path} onSaved={settingsSaved} notify={setToast} />
                ) : view === 'settings' ? (
                  systemAdmin ? <SettingsView
                    key={project.id}
                    path={path}
                    systemAdmin={systemAdmin}
                    nextScanAt={dashboard.data?.nextScanAt}
                    onSaved={settingsSaved}
                    notify={setToast}
                  /> : currentProject?.role === 'owner' && !currentProject.demo ? (
                    <SocialAutomationSettings key={currentProject.id} project={currentProject} path={path} onSaved={settingsSaved} notify={setToast} />
                  ) : <Empty title="Owner access required" description="Your project owner manages publishing settings." />
                ) : view === 'prompts' ? (
                  <PromptsView
                    key={project.id}
                    path={path}
                    demo={project.demo}
                    onSaved={settingsSaved}
                    notify={setToast}
                  />
                ) : view === 'mentions' ? (
                  <MentionsView key={project.id} path={path} project={project} onResponse={setSelectedResponse} />
                ) : view === 'traffic' ? (
                  <TrafficView key={project.id} path={path} project={project} notify={setToast} />
                ) : view === 'tracking' ? (
                  <TrackingView key={project.id} path={path} project={project} onResponse={setSelectedResponse} notify={setToast} />
                ) : view === 'brandbook' ? (
                  <BrandbookView
                    path={path}
                    readOnly={Boolean(project.demo)}
                    onSaved={settingsSaved}
                    notify={setToast}
                  />
                ) : view === 'dashboard' ? (
                  <DashboardView
                    key={project.id}
                    project={project}
                    path={path}
                    actions={scanAction}
                    onResponse={setSelectedResponse}
                  />
                ) : (
                  dashboard.data && (
                    <SourcesView
                      key={`${project.id}-${run?.id || 'empty'}`}
                      path={path}
                      dashboard={dashboard.data}
                      onResponse={setSelectedResponse}
                    />
                  )
                )}
                {!['agents', 'website-health'].includes(view) && <footer className="page-footer">
                  <span>
                    <Cloud size={11} />
                    {prospect ? 'ChatGPT preview' : project.demo ? 'ChatGPT, Perplexity and Gemini results' : 'Native ChatGPT, Perplexity and Gemini API answers'}
                  </span>
                  <span>
                    <ShieldCheck size={11} />
                    {prospect ? 'One-time scan · Original answers preserved' : project.demo ? 'Answer history · UTC' : 'Weekly snapshots · Original answers preserved'}
                  </span>
                </footer>}
              </>
            )
          )}
        </main>
      </div>
      {selectedResponse && path && (
        <ResponseDrawer
          path={path}
          id={selectedResponse}
          onClose={() => setSelectedResponse(undefined)}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          {reportExcerpt(toast)}
        </div>
      )}
    </div>
  );
}
