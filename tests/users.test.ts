import { afterEach, describe, expect, it } from 'vitest';
import type { AccountRole, VerifiedIdentity } from '@citevia/core';
import type { Repository } from '@citevia/storage';
import {
  MemoryRepository,
  MemoryArtifacts,
  MemoryQueue,
  PostgresRepository,
} from '@citevia/storage';
import { localPostgres } from '../packages/storage/src/local-postgres.js';
import { createApi } from '../apps/api/src/app.js';
import { testIdentity } from './fixtures/users.js';
import { newProject } from './fixtures/scanner.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close();
});
async function setup(kind: string) {
  let repository: Repository;
  if (kind === 'PostgreSQL') {
    const db = await localPostgres();
    repository = new PostgresRepository(db);
    cleanups.push(() => db.close());
  } else repository = new MemoryRepository();
  const admin = await repository.syncUser(testIdentity('admin'));
  await repository.bootstrapAdmin(admin.id);
  const viewer = await repository.syncUser(testIdentity('viewer'));
  const owner = await repository.syncUser(testIdentity('owner'));
  const alpha = newProject({
      id: 'alpha',
      name: 'Alpha',
      prompts: ['A buyer question for Alpha?'],
    }),
    beta = newProject({
      id: 'beta',
      name: 'Beta',
      prompts: ['A buyer question for Beta?'],
    });
  await repository.saveProject(alpha, null);
  await repository.saveProject(beta, null);
  await repository.putMembership({
    projectId: alpha.id,
    userId: viewer.subject,
    role: 'viewer',
  });
  await repository.putMembership({
    projectId: beta.id,
    userId: owner.subject,
    role: 'owner',
  });
  const api = createApi(
    { repository, artifacts: new MemoryArtifacts(), queue: new MemoryQueue() },
    {
      mode: 'live',
      lookupUser: async (email) => {
        if (email !== 'imported@test.example')
          throw new Error('Unexpected lookup');
        return testIdentity('imported');
      },
    },
  );
  const call = (
    subject: string,
    path: string,
    method = 'GET',
    body?: unknown,
  ) =>
    api(
      new Request(`https://app.test/v1${path}`, {
        method,
        ...(body === undefined
          ? {}
          : {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            }),
      }),
      testIdentity(subject),
    );
  return { repository, admin, viewer, owner, call };
}

describe.each(['Memory', 'PostgreSQL'])(
  '%s users and account authorization',
  (kind) => {
    it('persists actual identity fields with no access by default and preserves administrator status on profile refresh', async () => {
      const f = await setup(kind),
        identity = {
          ...testIdentity('new-user'),
          email: 'Real.Profile@Test.Example',
          name: 'Actual supplied name',
          lastName: 'Family',
        };
      const user = await f.repository.syncUser(identity);
      expect(user).toMatchObject({
        email: 'real.profile@test.example',
        name: 'Actual supplied name',
        lastName: 'Family',
        isSystemAdmin: false,
        disabled: false,
      });
      expect(
        (
          await f.repository.listProjectSummaries(user.subject, {
            offset: 0,
            limit: 25,
          })
        ).items,
      ).toEqual([]);
      await expect(
        f.repository.syncUser({
          ...testIdentity('different-identity'),
          email: identity.email,
        }),
      ).rejects.toThrow('already linked');
      await f.repository.syncUser({
        ...testIdentity('admin'),
        name: 'Refreshed administrator name',
      });
      expect((await f.repository.getUser('admin'))?.isSystemAdmin).toBe(true);
      expect(
        (
          await f.repository.listUsers({
            offset: 0,
            limit: 25,
            query: 'supplied',
          })
        ).total,
      ).toBe(1);
    });
    it('shows assigned accounts to users and every account to system administrators, across all project endpoints', async () => {
      const f = await setup(kind);
      expect(
        (await (await f.call('viewer', '/projects')).json()).items.map(
          (p: { id: string }) => p.id,
        ),
      ).toEqual(['alpha']);
      expect(
        new Set(
          (await (await f.call('admin', '/projects')).json()).items.map(
            (p: { id: string }) => p.id,
          ),
        ),
      ).toEqual(new Set(['alpha', 'beta']));
      expect(
        (await (await f.call('unassigned', '/projects')).json()).items,
      ).toHaveLength(0);
      for (const tail of [
        'settings',
        'prompts',
        'dashboard',
        'runs',
        'responses',
        'sources',
        'brandbook',
        'onboarding',
        'responses/foreign~prompt',
        'sources/foreign/responses',
      ]) {
        expect(
          (await f.call('viewer', `/projects/beta/${tail}`)).status,
          tail,
        ).toBe(404);
        expect(
          (await f.call('unassigned', `/projects/alpha/${tail}`)).status,
          tail,
        ).toBe(404);
      }
      expect((await f.call('admin', '/projects/beta/settings')).status).toBe(
        200,
      );
      expect(
        (
          await f.call('viewer', '/projects/alpha/prompts', 'POST', {
            text: 'A forbidden viewer edit?',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await f.call('owner', '/projects/beta/prompts', 'POST', {
            text: 'An allowed owner edit?',
            stage: 'trust',
          })
        ).status,
      ).toBe(201);
      expect(
        (await f.call('owner', '/onboarding/accounts', 'POST', {})).status,
      ).toBe(403);
      expect((await f.call('viewer', '/admin/users')).status).toBe(403);
      expect(
        (
          await f.call('viewer', `/admin/users/${f.viewer.id}`, 'PATCH', {
            version: 1,
            isSystemAdmin: true,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await f.call(
            'viewer',
            `/admin/users/${f.owner.id}/accounts/alpha`,
            'PUT',
            { version: 1, role: 'owner' },
          )
        ).status,
      ).toBe(403);
    });
    it('requires both a designated email and system administrator access to manage users', async () => {
      const f = await setup(kind);
      expect(await (await f.call('admin', '/me')).json()).toMatchObject({
        email: 'eyal@citevia.io', canManageUsers: true,
      });
      const gaby = await (await f.call('admin2', '/me')).json();
      expect(gaby).toMatchObject({ email: 'gaby@citevia.io', isSystemAdmin: false, canManageUsers: false });
      expect((await f.call('admin2', '/admin/users')).status).toBe(403);

      for (const subject of ['admin2', 'another-admin']) {
        const user = await (await f.call(subject, '/me')).json();
        expect((await f.call('admin', `/admin/users/${user.id}`, 'PATCH', {
          isSystemAdmin: true, version: user.version,
        })).status).toBe(200);
      }
      expect(await (await f.call('admin2', '/me')).json()).toMatchObject({ canManageUsers: true });
      expect((await f.call('admin2', '/admin/users')).status).toBe(200);
      expect(await (await f.call('another-admin', '/me')).json()).toMatchObject({
        isSystemAdmin: true, canManageUsers: false,
      });

      const userPath = `/admin/users/${f.viewer.id}`;
      const assignment = `${userPath}/accounts/alpha`;
      const version = f.viewer.version;
      const requests = [
        ['/admin/users', 'GET'],
        ['/admin/pending-assignments?email=future%40test.example', 'GET'],
        ['/admin/pending-assignments/alpha', 'PUT', { email: 'future@test.example', role: 'owner', expectedRole: null }],
        ['/admin/pending-assignments/alpha', 'DELETE', { email: 'future@test.example', expectedRole: 'owner' }],
        ['/admin/users/import', 'POST', { email: 'imported@test.example' }],
        [userPath, 'GET'],
        [userPath, 'PATCH', { disabled: true, version }],
        [assignment, 'PUT', { role: 'owner', version }],
        [assignment, 'DELETE', { version }],
      ] as const;
      for (const [path, method, body] of requests)
        expect((await f.call('another-admin', path, method, body)).status, `${method} ${path}`).toBe(403);
      expect((await f.call('another-admin', '/projects/beta/settings')).status).toBe(200);
      await expect(f.repository.setUserAccount('another-admin', f.viewer.id, 'alpha', 'owner', version))
        .rejects.toMatchObject({ status: 403 });
      await expect(f.repository.updateUserAccess('another-admin', f.viewer.id, version, { disabled: true }))
        .rejects.toMatchObject({ status: 403 });
    });

    it('applies pending roles on verified first sign-in and protects linked accounts from pending edits', async () => {
      const f = await setup(kind);
      const base = '/admin/pending-assignments';
      const email = 'Future@Test.Example';
      const putRole = (id: string, expectedRole: AccountRole | null, role: AccountRole) =>
        f.call('admin', `${base}/${id}`, 'PUT', { email, expectedRole, role });
      const removeRole = (id: string, expectedRole: AccountRole) =>
        f.call('admin', `${base}/${id}`, 'DELETE', { email, expectedRole });
      const lookup = `${base}?email=${encodeURIComponent(email.toLowerCase())}`;
      expect((await (await f.call('admin', lookup)).json()).accounts).toEqual([]);
      expect((await putRole('alpha', null, 'owner')).ok).toBe(true);
      expect((await putRole('beta', null, 'viewer')).ok).toBe(true);
      expect((await removeRole('alpha', 'viewer')).status).toBe(409);
      expect((await removeRole('alpha', 'owner')).ok).toBe(true);
      expect((await (await f.call('admin', lookup)).json()).accounts).toEqual([
        expect.objectContaining({ projectId: 'beta', role: 'viewer' }),
      ]);
      const changes = await Promise.all([
        putRole('alpha', null, 'owner'),
        putRole('alpha', null, 'restricted-viewer'),
      ]);
      expect(changes.filter(result => result.ok)).toHaveLength(1);
      expect(changes.filter(result => result.status === 409)).toHaveLength(1);
      const alphaRole = changes[0].ok ? 'owner' : 'restricted-viewer';
      expect((await (await f.call('different-user', '/projects')).json()).items).toHaveLength(0);
      const unverified = { ...testIdentity('unverified'), email, emailVerified: false };
      await expect(f.repository.syncUser(unverified as unknown as VerifiedIdentity)).rejects.toThrow();
      const linked = await (await f.call('future', '/me')).json();
      expect(linked).toMatchObject({ email: email.toLowerCase(), isSystemAdmin: false });
      const accounts = [
        expect.objectContaining({ projectId: 'alpha', role: alphaRole }),
        expect.objectContaining({ projectId: 'beta', role: 'viewer' }),
      ];
      expect(await f.repository.listUserAccounts(linked.id)).toEqual(expect.arrayContaining(accounts));

      expect((await putRole('beta', 'viewer', 'owner')).status).toBe(409);
      expect((await removeRole('alpha', alphaRole)).status).toBe(409);
      expect(await f.repository.listUserAccounts(linked.id)).toEqual(expect.arrayContaining(accounts));
    });

    it('limits Restricted Viewers to read-only reports on assigned accounts', async () => {
      const f = await setup(kind);
      const project = (await f.repository.getProject('alpha'))!;
      await f.repository.saveProject({ ...project, socialProfileId: 'private-profile' }, project.version);
      const assignment = await f.call('admin', `/admin/users/${f.viewer.id}/accounts/alpha`, 'PUT', {
        version: f.viewer.version,
        role: 'restricted-viewer',
      });
      expect(assignment.status).toBe(200);
      expect((await assignment.json()).accounts).toEqual([
        { projectId: 'alpha', projectName: 'Alpha', role: 'restricted-viewer' },
      ]);
      const list = await (await f.call('viewer', '/projects')).json();
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({ id: 'alpha', role: 'restricted-viewer' });
      expect(list.items[0]).not.toHaveProperty('socialProfileId');
      const summary = await (await f.call('viewer', '/projects/alpha')).json();
      expect(summary).toMatchObject({ id: 'alpha', role: 'restricted-viewer' });
      expect(summary).not.toHaveProperty('socialProfileId');

      for (const report of ['dashboard', 'dashboard/overview', 'prompts', 'brandbook', 'traffic', 'agents/posts', 'competitors/suggestions'])
        expect((await f.call('viewer', `/projects/alpha/${report}`)).status, report).toBe(200);
      for (const restricted of ['settings', 'social', 'traffic/status', 'website-health/audits'])
        expect((await f.call('viewer', `/projects/alpha/${restricted}`)).status, restricted).toBe(403);
      expect((await f.call('viewer', '/projects/alpha/competitors', 'PATCH', {})).status).toBe(403);
      expect((await f.call('viewer', '/projects/beta/dashboard')).status).toBe(404);
      expect((await f.call('viewer', '/admin/users')).status).toBe(403);
      expect((await f.call('admin', '/projects/alpha/settings')).status).toBe(200);
    });

    it('imports verified identities and changes, revokes and disables access without relying on session roles', async () => {
      const f = await setup(kind);
      const imported = await f.call('admin', '/admin/users/import', 'POST', {
        email: 'imported@test.example',
      });
      expect(imported.status).toBe(201);
      const { user } = await imported.json();
      expect(user.isSystemAdmin).toBe(false);
      const assigned = await f.call(
        'admin',
        `/admin/users/${user.id}/accounts/alpha`,
        'PUT',
        { version: user.version, role: 'viewer' },
      );
      const assignedUser = (await assigned.json()).user;
      expect(assigned.status).toBe(200);
      expect(
        (await f.call('imported', '/projects/alpha/settings')).status,
      ).toBe(200);
      const stale = await f.call(
        'admin',
        `/admin/users/${user.id}/accounts/beta`,
        'PUT',
        { version: user.version, role: 'viewer' },
      );
      expect(stale.status).toBe(409);
      const removed = await f.call(
        'admin',
        `/admin/users/${user.id}/accounts/alpha`,
        'DELETE',
        { version: assignedUser.version },
      );
      const removedUser = (await removed.json()).user;
      expect(
        (await f.call('imported', '/projects/alpha/settings')).status,
      ).toBe(404);
      await f.call('admin', `/admin/users/${user.id}`, 'PATCH', {
        version: removedUser.version,
        disabled: true,
      });
      for (const path of ['/me', '/projects', '/runtime', '/admin/users'])
        expect((await f.call('imported', path)).status).toBe(403);
      const access = await (
        await f.call('admin', `/admin/users/${user.id}`)
      ).json();
      expect(access.accounts).toHaveLength(0);
    });
    it('keeps bootstrap explicit and protects administrator changes and concurrent assignment writes', async () => {
      const f = await setup(kind);
      await expect(f.repository.bootstrapAdmin(f.owner.id)).rejects.toThrow();
      expect(
        (
          await f.call('admin', `/admin/users/${f.admin.id}`, 'PATCH', {
            version: 2,
            isSystemAdmin: false,
          })
        ).status,
      ).toBe(409);
      const viewer = (await f.repository.getUser('viewer'))!;
      const changes = await Promise.all(
        ['alpha', 'beta'].map((project) =>
          f.call(
            'admin',
            `/admin/users/${viewer.id}/accounts/${project}`,
            'PUT',
            { version: viewer.version, role: 'owner' },
          ),
        ),
      );
      expect(changes.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await f.repository.getUser('viewer'))?.isSystemAdmin).toBe(false);
    });
  },
);
