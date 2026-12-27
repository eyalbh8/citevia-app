// @vitest-environment jsdom
import { act, StrictMode, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  useApi: vi.fn(),
  logout: vi.fn(),
  reloadExpiredSession: vi.fn(),
  clearSessionRecovery: vi.fn(),
  signIn: vi.fn(),
}));
vi.mock('@descope/react-sdk', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  Descope: ({ onSuccess }: { onSuccess?: () => void }) => <button data-testid="sign-in-flow" onClick={() => onSuccess?.()}>Sign in</button>,
  useDescope: () => ({ logout: mocks.logout }),
  useSession: () => ({ isAuthenticated: true, isSessionLoading: false, claims: { sub: 'user-a' } }),
}));
vi.mock('./auth', () => ({
  authConfigured: true,
  descopeProjectId: 'test-project',
  descopeBaseUrl: 'https://api.descope.com',
  descopeFlowId: 'sign-in',
  reloadExpiredSession: mocks.reloadExpiredSession,
  clearSessionRecovery: mocks.clearSessionRecovery,
  signIn: mocks.signIn,
}));
vi.mock('./api', async () => ({
  ApiError: (await import('./api-error')).ApiError,
  useApi: mocks.useApi,
  query: () => '',
}));
import App from './App';
import { ApiError } from './api-error';
import { defaultSocialAutomationSettings } from '@citevia/core';
import { project as fixtureProject } from '../../scanner/test/fixtures';

let root: Root, container: HTMLDivElement;
let account: { data?: unknown; error?: Error; loading: boolean };
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  mocks.logout.mockReset().mockResolvedValue(undefined);
  mocks.reloadExpiredSession.mockReset().mockReturnValue(true);
  mocks.clearSessionRecovery.mockReset();
  mocks.signIn.mockReset();
  account = { error: new ApiError('Your Descope session is invalid or expired. Sign in again.', 401), loading: false };
  mocks.useApi.mockImplementation((path: string | null) => path === '/me'
    ? account : { data: undefined, error: undefined, loading: false });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => root.render(<StrictMode><App /></StrictMode>));
}

describe('workspace session recovery', () => {
  it('shows skeletons and automatically reloads an expired session without flashing the error card', async () => {
    await render();
    expect(container.querySelector('.content-skeleton-workspace')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).not.toContain('Workspace access unavailable');
    expect(container.textContent).not.toContain('invalid or expired');
    expect(mocks.reloadExpiredSession).toHaveBeenCalledOnce();
    expect(mocks.logout).not.toHaveBeenCalled();
  });

  it('opens sign-in after a failed reload instead of repeating recovery', async () => {
    mocks.reloadExpiredSession.mockReturnValue(false);
    let finish!: () => void;
    mocks.logout.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    await render();
    expect(container.querySelector('.content-skeleton-workspace')).not.toBeNull();
    expect(mocks.logout).toHaveBeenCalledOnce();
    await act(async () => finish());
    expect(container.querySelector('[data-testid="sign-in-flow"]')).not.toBeNull();
    expect(container.textContent).toContain('Sign in to Citevia');
    expect(container.textContent).not.toContain('Workspace access unavailable');
  });

  it('still opens sign-in if clearing the invalid session fails', async () => {
    mocks.reloadExpiredSession.mockReturnValue(false);
    mocks.logout.mockRejectedValue(new Error('Offline'));
    await render();
    expect(container.querySelector('[data-testid="sign-in-flow"]')).not.toBeNull();
    expect(mocks.logout).toHaveBeenCalledOnce();
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="sign-in-flow"]')!.click());
    expect(mocks.clearSessionRecovery).toHaveBeenCalledOnce();
    expect(mocks.signIn).toHaveBeenCalledOnce();
  });

  it.each([403, 500])('retains the retry UI for a %s account error', async (status) => {
    account.error = new ApiError('Account access failed', status);
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Account access failed');
    expect(container.textContent).toContain('Try again');
    expect(mocks.reloadExpiredSession).not.toHaveBeenCalled();
    expect(mocks.logout).not.toHaveBeenCalled();
  });

  it('resets the reload guard once account access is restored', async () => {
    account = { data: { id: 'user-a', name: 'Test user' }, loading: false };
    await render();
    expect(mocks.clearSessionRecovery).toHaveBeenCalled();
    expect(mocks.reloadExpiredSession).not.toHaveBeenCalled();
  });
});

describe('project owner publishing navigation', () => {
  afterEach(() => window.history.replaceState({}, '', '/'));
  it.each(['owner', 'viewer'] as const)('grants the publishing form to a project owner and restricts it for role %s', async role => {
    const project = { ...fixtureProject, id: 'coffee-project', role };
    account = { data: { id: 'user-a', name: 'Test user', isSystemAdmin: false }, loading: false };
    mocks.useApi.mockImplementation((endpoint: string | null) => {
      if (endpoint === '/me') return account;
      const data = endpoint === '/projects' ? { items: [project] } : endpoint?.endsWith('/settings') ? project :
        endpoint?.endsWith('/social') ? { settings: defaultSocialAutomationSettings(), version: project.version, connections: [],
          publishingAvailable: true, generationAvailable: true, blogAvailable: true } : undefined;
      return { loading: false, data };
    });
    window.history.replaceState({}, '', role === 'owner' ? '/#integrations' : '/#settings?section=publishing');
    await render();
    const publishing = [...container.querySelectorAll<HTMLButtonElement>('nav[aria-label="Project configuration"] button')]
      .find(button => button.textContent === 'Publishing');
    if (role === 'owner') {
      expect(publishing).toBeDefined();
      await act(async () => publishing!.click());
      expect(container.querySelector('form[aria-label="Social automation settings"]')).not.toBeNull();
      expect(container.textContent).toContain('Add brand');
      expect(mocks.useApi).toHaveBeenCalledWith('/projects/coffee-project/social', project.version);
    } else {
      expect(publishing).toBeUndefined();
      expect(container.querySelector('form[aria-label="Social automation settings"]')).toBeNull();
      expect(container.textContent).toContain('Owner access required');
    }
    expect(container.querySelector('nav[aria-label="System admin"]')).toBeNull();
    expect(container.querySelector('form[aria-label="Weekly scan frequency"]')).toBeNull();
  });
});

describe('user management navigation', () => {
  afterEach(() => window.history.replaceState({}, '', '/'));

  it.each([true, false, undefined])('gates the Users link and direct route when canManageUsers is %s', async canManageUsers => {
    account = { data: { id: 'admin', name: 'Admin', isSystemAdmin: true, canManageUsers }, loading: false };
    mocks.useApi.mockClear();
    window.history.replaceState({}, '', '/#users');
    await render();

    const links = [...container.querySelectorAll('nav[aria-label="System admin"] button')];
    expect(links.some(link => link.textContent === 'Settings')).toBe(true);
    expect(links.some(link => link.textContent === 'Users')).toBe(canManageUsers === true);
    expect(container.textContent?.includes('Users and account access')).toBe(canManageUsers === true);
    expect(mocks.useApi.mock.calls.some(([path]) => path?.startsWith('/admin/users'))).toBe(canManageUsers === true);
  });
});
