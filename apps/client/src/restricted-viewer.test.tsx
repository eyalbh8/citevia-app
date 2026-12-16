// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@citevia/core';
import App from './App';

vi.mock('./auth', async (original) => ({
  ...(await original<object>()),
  authConfigured: true,
  descopeProjectId: 'test',
}));
vi.mock('@descope/react-sdk', () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useSession: () => ({ isAuthenticated: true, isSessionLoading: false }),
  useDescope: () => ({ logout: vi.fn() }),
}));
const { useApi } = vi.hoisted(() => ({ useApi: vi.fn() }));
vi.mock('./api', async (original) => ({ ...(await original<object>()), useApi }));

const project: Project = {
  id: 'alpha',
  name: 'Alpha',
  brand: { id: 'target', name: 'Alpha', aliases: [], domains: ['alpha.example'] },
  competitors: [],
  country: 'US',
  language: 'en',
  timezone: 'UTC',
  scheduleExpression: '',
  enabled: false,
  generationModel: 'gpt-test',
  extractionModel: 'gpt-test',
  parserVersion: 'test',
  prompts: [],
  createdAt: '',
  updatedAt: '',
  version: 1,
  role: 'restricted-viewer',
};

function render(hash: string) {
  window.history.replaceState(null, '', hash);
  useApi.mockImplementation((path: string) => ({
    loading: false,
    data: ({
      '/me': { id: 'viewer', name: 'Viewer', isSystemAdmin: false },
      '/projects': { items: [project, { ...project, id: 'beta', name: 'Beta' }] },
      '/projects/alpha': project,
      '/projects/alpha/runs': { items: [] },
    } satisfies Record<string, unknown> as Record<string, unknown>)[path],
  }));
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<App />);
  return container;
}

describe('Restricted Viewer workspace', () => {
  it.each(['accounts', 'integrations', 'mcp', 'users', 'settings', 'website-health'])(
    'keeps the reporting workspace open for a direct %s link',
    (view) => {
      const container = render(`#${view}`);
      const navigation = container.querySelector('aside')!;
      expect(navigation.querySelector('button[aria-current=page]')?.textContent).toBe('Dashboard');
      expect(navigation.textContent).not.toMatch(/Accounts|Integrations|MCP connections|Users|Settings|Website Health/);
      expect(navigation.textContent).toContain('Prompts');
      expect(navigation.textContent).toContain('Alpha');
    },
  );

  it('leaves Agents and AI Traffic accessible without links to connection settings', () => {
    const agents = render('#agents');
    expect(agents.textContent).toContain('Meet our Citevia Agents');
    expect(agents.textContent).not.toContain('Manage connections');
    const traffic = render('#traffic');
    expect(traffic.textContent).toContain('AI Traffic');
    expect(traffic.querySelector('.traffic-tabs')).toBeNull();
  });
});
