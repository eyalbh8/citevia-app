// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { User } from '@citevia/core';
import { ApiError } from './api-error';
import UsersView from './UsersView';

const { useApi, request } = vi.hoisted(() => ({ useApi: vi.fn(), request: vi.fn() }));
vi.mock('./api', async original => ({ ...await original<object>(), useApi, request }));

const email = 'new@example.com';
const assignment = { projectId: 'account-1', projectName: 'Account One', role: 'viewer' };
const manager: User = {
  id: 'admin', name: 'Manager', lastName: null, isSystemAdmin: true, disabled: false, version: 1,
  createdAt: '', updatedAt: '', lastSeenAt: null, subject: 'admin', descopeUserId: 'admin', email: 'manager@example.com',
};
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function button(label: string) {
  return [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === label)!;
}

async function openPending(error?: ApiError) {
  const detail = { accounts: [] };
  useApi.mockImplementation((path: string) => {
    if (path.startsWith('/admin/pending-assignments')) return { data: error ? undefined : detail, error };
    if (path.startsWith('/projects')) return { data: { items: [{ id: 'account-1', name: 'Account One' }] } };
    return { data: { items: [], total: 0 } };
  });
  await act(async () => root.render(<UsersView self={manager} onChanged={vi.fn()} notify={vi.fn()} />));
  const input = host.querySelector<HTMLInputElement>('[type=email]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'New@Example.COM');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Manage pending access').click());
  expect(useApi).toHaveBeenCalledWith('/admin/pending-assignments?email=new%40example.com', 0);
}

async function select(control: HTMLSelectElement, value: string) {
  await act(async () => {
    control.value = value;
    control.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

it('adds, changes and removes a pending role with the role currently displayed for the verified-email claim', async () => {
  await openPending();
  expect(host.textContent).not.toContain('Make system admin');
  const path = '/admin/pending-assignments/account-1';
  request.mockResolvedValueOnce({ accounts: [assignment] });
  await select(host.querySelector('select')!, 'account-1');
  await act(async () => button('Assign account').click());
  expect(request).toHaveBeenLastCalledWith(path, { method: 'PUT', body: JSON.stringify({ email, expectedRole: null, role: 'viewer' }) });

  request.mockResolvedValueOnce({ accounts: [{ ...assignment, role: 'restricted-viewer' }] });
  await select(host.querySelector('select[aria-label="Access to Account One"]')!, 'restricted-viewer');
  expect(request).toHaveBeenLastCalledWith(path, { method: 'PUT', body: JSON.stringify({ email, expectedRole: 'viewer', role: 'restricted-viewer' }) });

  request.mockResolvedValueOnce({ accounts: [] });
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove access to Account One"]')!.click());
  expect(request).toHaveBeenLastCalledWith(path, { method: 'DELETE', body: JSON.stringify({ email, expectedRole: 'restricted-viewer' }) });
  expect(host.querySelector('select[aria-label="Access to Account One"]')).toBeNull();
});

it('opens user search when the email has already been linked', async () => {
  await openPending(new ApiError('Manage the linked user.', 409, 'USER_ALREADY_LINKED'));
  expect(host.querySelector('[role=dialog] select')).toBeNull();
  await act(async () => button('Find linked user').click());
  expect(host.querySelector('[role=dialog]')).toBeNull();
  expect(host.querySelector<HTMLInputElement>('[aria-label="Search users"]')!.value).toBe(email);
  expect(request).not.toHaveBeenCalled();
});

it('shows an identity conflict without directing the manager to a linked user', async () => {
  await openPending(new ApiError('Existing identity mapping requires review.', 409, 'IDENTITY_CONFLICT'));
  expect(host.textContent).toContain('Existing identity mapping requires review.');
  expect(button('Find linked user')).toBeUndefined();
});
