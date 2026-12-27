import { z } from 'zod';
import {
  accountRoleSchema,
  assignmentSchema,
  canManageUsers,
  identifier,
  userAccessSchema,
  type User,
  type VerifiedIdentity,
} from '@citevia/core';
import { AccessError, type Repository } from '@citevia/storage';

const emailSchema = z.string().trim().toLowerCase().email().max(320);
const pendingAssignmentSchema = z.object({
  email: emailSchema,
  expectedRole: accountRoleSchema.nullable(),
}).strict();

export async function adminRoute(
  request: Request,
  path: string,
  query: URLSearchParams,
  context: {
    repository: Repository;
    user: User;
    lookup?: (email: string) => Promise<VerifiedIdentity>;
    body: (request: Request) => Promise<unknown>;
    paging: (query: URLSearchParams) => { offset: number; limit: number };
    json: (data: unknown, status?: number) => Response;
  },
): Promise<Response> {
  const { repository, user, lookup, body, paging, json } = context;
  if (!canManageUsers(user))
    throw new AccessError(
      403,
      'FORBIDDEN',
      'User management permission is required.',
    );
  if (path === '/v1/admin/pending-assignments' && request.method === 'GET') {
    const email = emailSchema.parse(query.get('email'));
    return json({ accounts: await repository.listPendingAssignments(user.subject, email) });
  }
  const pending = path.match(/^\/v1\/admin\/pending-assignments\/([^/]+)$/);
  if (pending && ['PUT', 'DELETE'].includes(request.method)) {
    const projectId = identifier.parse(decodeURIComponent(pending[1]));
    const raw = await body(request);
    const input = request.method === 'PUT'
      ? pendingAssignmentSchema.extend({ role: accountRoleSchema }).parse(raw)
      : { ...pendingAssignmentSchema.parse(raw), role: null };
    return json({ accounts: await repository.setPendingAssignment(
      user.subject, input.email, projectId, input.expectedRole, input.role,
    ) });
  }
  if (path === '/v1/admin/users' && request.method === 'GET') {
    const q = z
      .string()
      .max(200)
      .parse(query.get('q') || '');
    return json(await repository.listUsers({ ...paging(query), query: q }));
  }
  if (path === '/v1/admin/users/import' && request.method === 'POST') {
    const input = z
      .object({ email: emailSchema })
      .strict()
      .parse(await body(request));
    if (!lookup)
      throw new AccessError(
        503,
        'AUTH_NOT_CONFIGURED',
        'Descope lookup is not configured.',
      );
    return json(
      { user: await repository.syncUser(await lookup(input.email)) },
      201,
    );
  }
  const match = path.match(
    /^\/v1\/admin\/users\/([^/]+)(?:\/accounts\/([^/]+))?$/,
  );
  if (!match) throw new AccessError(404, 'NOT_FOUND', 'Endpoint not found');
  const id = z.string().uuid().parse(match[1]);
  const target = await repository.getUserById(id);
  if (!target) throw new AccessError(404, 'USER_NOT_FOUND', 'User not found');
  if (!match[2] && request.method === 'GET')
    return json({
      user: target,
      accounts: await repository.listUserAccounts(id),
    });
  if (!match[2] && request.method === 'PATCH') {
    const { version, ...input } = userAccessSchema.parse(await body(request));
    return json({
      user: await repository.updateUserAccess(user.subject, id, version, input),
    });
  }
  if (match[2] && ['PUT', 'DELETE'].includes(request.method)) {
    const projectId = identifier.parse(decodeURIComponent(match[2]));
    const raw = await body(request);
    const assignment = request.method === 'PUT' ? assignmentSchema.parse(raw) : null;
    const version = assignment?.version ??
      z.object({ version: z.number().int().positive() }).strict().parse(raw).version;
    return json({
      user: await repository.setUserAccount(
        user.subject,
        id,
        projectId,
        assignment?.role ?? null,
        version,
      ),
      accounts: await repository.listUserAccounts(id),
    });
  }
  throw new AccessError(404, 'NOT_FOUND', 'Endpoint not found');
}
