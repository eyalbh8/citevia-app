import { Skeleton } from './Loading';
import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Plus, Search, ShieldCheck, UserMinus } from 'lucide-react';
import type { AccountRole, Page, Project, User, UserAccount } from '@citevia/core';
import { ApiError, query, request, useApi } from './api';
import {
  Badge,
  Drawer,
  Empty,
  ErrorNotice,
  formatDate,
} from './components';

type AccessTarget = { id: string } | { email: string };

export default function UsersView({
  self,
  notify,
  onChanged,
}: {
  self: User;
  notify: (message: string) => void;
  onChanged: () => void;
}) {
  const [search, setSearch] = useState(''),
    [debounced, setDebounced] = useState(''),
    [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [revision, setRevision] = useState(0),
    [selected, setSelected] = useState<AccessTarget>(),
    [email, setEmail] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<Error>();
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(search);
      setCursors([undefined]);
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);
  const users = useApi<Page<User>>(
    `/admin/users${query({ q: debounced, limit: 25, cursor: cursors.at(-1) })}`,
    revision,
  );
  function refresh() {
    setRevision((v) => v + 1);
    onChanged();
  }
  async function openEmail(event: FormEvent) {
    event.preventDefault();
    const address = email.trim().toLowerCase();
    const button = (event.nativeEvent as SubmitEvent).submitter;
    if (button?.getAttribute('value') !== 'import') {
      setError(undefined);
      setSelected({ email: address });
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const result = await request<{ user: User }>('/admin/users/import', {
        method: 'POST',
        body: JSON.stringify({ email: address }),
      });
      setSelected({ id: result.user.id });
      setEmail('');
      refresh();
      notify('Descope user saved. Assign their accounts below.');
    } catch (error) {
      setError(error as Error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Users and account access</h2>
            <p className="card-description">
              Manage an existing user below, or set up account access by email before their first sign-in.
            </p>
          </div>
          <ShieldCheck size={20} />
        </div>
        <form className="card-content" onSubmit={(e) => void openEmail(e)}>
          <label className="field">
            User email
            <input
              type="email"
              required
              maxLength={320}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
          </label>
          <p className="scan-options">
            Pending roles take effect when the user signs in with this verified email.
            You can also import an existing verified Descope user.
          </p>
          <div className="form-actions">
            <button type="submit" className="button button-primary" disabled={busy || !email.trim()}>
              Manage pending access
            </button>
            <button
              className="button button-outline"
              type="submit"
              value="import"
              disabled={busy || !email.trim()}
            >
              <Plus size={13} />
              {busy ? 'Looking up…' : 'Import user'}
            </button>
          </div>
          <ErrorNotice error={error} />
        </form>
      </section>
      <section className="card" style={{ marginTop: 20 }}>
        <div className="filter-bar">
          <label className="search-field">
            <Search size={14} />
            <input
              aria-label="Search users"
              maxLength={200}
              type="search"
              placeholder="Search by name or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span className="scan-options">{users.data?.total ?? '—'} users</span>
        </div>
        <ErrorNotice error={users.error} retry={() => setRevision((value) => value + 1)} />
        {users.loading && !users.data ? (
          <Skeleton variant="table" label="Loading users…" />
        ) : !users.data && users.error ? null : !users.data?.items.length ? (
          <Empty
            title="No matching users"
            description="Try another search or import an existing Descope identity."
          />
        ) : (
          <>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>System role</th>
                    <th>Status</th>
                    <th>Last seen</th>
                    <th>Access</th>
                  </tr>
                </thead>
                <tbody>
                  {users.data.items.map((user) => (
                    <tr key={user.id}>
                      <td className="user-identity">
                        <strong>
                          {[user.name, user.lastName]
                            .filter(Boolean)
                            .join(' ') || user.email}
                        </strong>
                        <small className="prompt-category">{user.email}</small>
                      </td>
                      <td>
                        <Badge
                          value={user.isSystemAdmin ? 'positive' : 'neutral'}
                          label={user.isSystemAdmin ? 'System admin' : 'User'}
                        />
                      </td>
                      <td>
                        <Badge
                          value={user.disabled ? 'failed' : 'completed'}
                          label={user.disabled ? 'Disabled' : 'Enabled'}
                        />
                      </td>
                      <td>{formatDate(user.lastSeenAt, true)}</td>
                      <td>
                        <button
                          className="button button-outline"
                          aria-label={`Manage access for ${user.email}`}
                          onClick={() => setSelected({ id: user.id })}
                        >
                          Manage access
                          <ArrowRight size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <span>Page {cursors.length}</span>
              <div className="page-buttons">
                <button
                  disabled={cursors.length === 1}
                  onClick={() => setCursors((v) => v.slice(0, -1))}
                >
                  Previous
                </button>
                <button
                  disabled={!users.data.nextCursor}
                  onClick={() =>
                    setCursors((v) => [...v, users.data!.nextCursor!])
                  }
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </section>
      {selected && (
        <UserAccess
          key={'id' in selected ? selected.id : selected.email}
          target={selected}
          onFindUser={(address) => {
            setSelected(undefined);
            const filter = address.slice(0, 200);
            setSearch(filter);
            setDebounced(filter);
            setCursors([undefined]);
            refresh();
          }}
          self={self}
          onClose={() => setSelected(undefined)}
          onChanged={refresh}
          notify={notify}
        />
      )}
    </>
  );
}
type Detail = { user?: User; accounts: UserAccount[] };
function UserAccess({
  target,
  onFindUser,
  self,
  onClose,
  onChanged,
  notify,
}: {
  target: AccessTarget;
  onFindUser: (email: string) => void;
  self: User;
  onClose: () => void;
  onChanged: () => void;
  notify: (message: string) => void;
}) {
  const [revision, setRevision] = useState(0);
  const pendingEmail = 'email' in target ? target.email : undefined;
  const path = 'id' in target ? `/admin/users/${encodeURIComponent(target.id)}` : '/admin/pending-assignments';
  const loaded = useApi<Detail>(pendingEmail ? path + query({ email: pendingEmail }) : path, revision);
  const [record, setRecord] = useState<Detail>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<Error>();
  const [search, setSearch] = useState(''),
    [debounced, setDebounced] = useState(''),
    [projectId, setProjectId] = useState(''),
    [role, setRole] = useState<AccountRole>('viewer');
  useEffect(() => {
    if (loaded.data) setRecord(loaded.data);
  }, [loaded.data]);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const projects = useApi<Page<Project>>(
    `/projects${query({ q: debounced, limit: 25 })}`,
  );
  async function mutate(
    path: string,
    method: string,
    values: Record<string, unknown>,
    message: string,
  ) {
    if (!record) return;
    setBusy(true);
    setError(undefined);
    try {
      const updated = await request<Partial<Detail>>(path, {
        method,
        body: JSON.stringify({ version: record.user?.version, ...values }),
      });
      setRecord({ ...record, ...updated });
      setProjectId('');
      onChanged();
      notify(message);
    } catch (error) {
      setError(error as Error);
      if (error instanceof ApiError && error.status === 409)
        setRevision((value) => value + 1);
    } finally {
      setBusy(false);
    }
  }
  function saveAssignment(projectId: string, nextRole: AccountRole | null, message: string) {
    const expectedRole = record?.accounts.find(account => account.projectId === projectId)?.role ?? null;
    const resource = pendingEmail ? path : `${path}/accounts`;
    return mutate(
      `${resource}/${encodeURIComponent(projectId)}`,
      nextRole ? 'PUT' : 'DELETE',
      {
        ...(pendingEmail ? { email: pendingEmail, expectedRole } : {}),
        ...(nextRole ? { role: nextRole } : {}),
      },
      message,
    );
  }
  const user = record?.user;
  const linked = pendingEmail && loaded.error instanceof ApiError && loaded.error.code === 'USER_ALREADY_LINKED';
  return (
    <Drawer title={pendingEmail ? `Pending access for ${pendingEmail}` : 'User access'} onClose={busy ? () => {} : onClose}>
      <ErrorNotice error={loaded.error || error} retry={() => setRevision((value) => value + 1)} />
      {linked && (
        <button className="button button-primary" onClick={() => onFindUser(pendingEmail)}>
          Find linked user
        </button>
      )}
      {!record || loaded.error ? (
        loaded.loading && <Skeleton variant="form" rows={4} label="Loading access…" />
      ) : (
        <div className="form-stack">
          {user && <div>
            <h2 className="card-title">
              {[user.name, user.lastName].filter(Boolean).join(' ') ||
                user.email}
            </h2>
            <p className="card-description">{user.email}</p>
            <p className="scan-options">Descope ID: {user.descopeUserId}</p>
          </div>}
          <section className="access-section">
            <h3 className="drawer-section-title">{pendingEmail ? 'Pending assignments' : 'Assigned accounts'}</h3>
            <p className="scan-options">
              Viewers can read results and account settings. Restricted Viewers can read
              reports and saved content. Owners can also manage settings, prompts and scans.
            </p>
            {record.accounts.length ? (
              record.accounts.map((account) => (
                <div className="user-account-row" key={account.projectId}>
                  <strong>{account.projectName}</strong>
                  <select
                    aria-label={`Access to ${account.projectName}`}
                    disabled={busy}
                    value={account.role}
                    onChange={(e) =>
                      void saveAssignment(
                        account.projectId, e.target.value as AccountRole,
                        'Account access updated.',
                      )
                    }
                  >
                    <option value="viewer">Viewer</option>
                    <option value="restricted-viewer">Restricted Viewer</option>
                    <option value="owner">Owner</option>
                  </select>
                  <button
                    className="icon-button"
                    disabled={busy}
                    aria-label={`Remove access to ${account.projectName}`}
                    title="Remove account access"
                    onClick={() =>
                      void saveAssignment(
                        account.projectId, null,
                        'Account access removed.',
                      )
                    }
                  >
                    <UserMinus size={15} />
                  </button>
                </div>
              ))
            ) : (
              <p className="scan-options">
                No explicit assignments.
                {user?.isSystemAdmin
                  ? ' This user can still access every account as a system admin.'
                  : ''}
              </p>
            )}
          </section>
          <section className="access-section">
            <h3 className="drawer-section-title">Assign an account</h3>
            <ErrorNotice error={projects.error} />
            <label className="field">
              Find account
              <input
                type="search"
                maxLength={200}
                placeholder="Search by name or domain"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setProjectId('');
                }}
              />
            </label>
            <label className="field">
              Account
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                disabled={busy || projects.loading}
              >
                <option value="">Select an account</option>
                {projects.data?.items
                  .filter(
                    (p) => !record.accounts.some((a) => a.projectId === p.id),
                  )
                  .map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
              <small>
                {projects.data?.nextCursor
                  ? 'Search by account name or domain to find more accounts.'
                  : 'Only accounts without an explicit assignment are listed.'}
              </small>
            </label>
            <label className="field">
              Role
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as AccountRole)}
                disabled={busy}
              >
                <option value="viewer">Viewer</option>
                <option value="restricted-viewer">Restricted Viewer</option>
                <option value="owner">Owner</option>
              </select>
            </label>
            <button
              className="button button-primary"
              disabled={busy || !projectId}
              onClick={() =>
                void saveAssignment(
                  projectId, role,
                  pendingEmail ? 'Pending assignment saved.' : 'Account assigned.',
                )
              }
            >
              <Plus size={13} />
              Assign account
            </button>
          </section>
          {user && <section className="access-section">
            <h3 className="drawer-section-title">System access</h3>
            <p className="scan-options">
              {user.isSystemAdmin
                ? 'System admins can view and manage all accounts.'
                : 'This user can access only their assigned accounts.'}
            </p>
            <div className="form-actions">
              <button
                className="button button-outline"
                disabled={busy || user.id === self.id}
                onClick={() =>
                  void mutate(
                    path,
                    'PATCH',
                    { isSystemAdmin: !user.isSystemAdmin },
                    'System role updated.',
                  )
                }
              >
                {user?.isSystemAdmin
                  ? 'Change to regular user'
                  : 'Make system admin'}
              </button>
              <button
                className="button button-outline"
                disabled={busy || user.id === self.id}
                onClick={() =>
                  void mutate(
                    path,
                    'PATCH',
                    { disabled: !user.disabled },
                    user.disabled
                      ? 'User access enabled.'
                      : 'User access disabled.',
                  )
                }
              >
                {user.disabled ? 'Enable access' : 'Disable access'}
              </button>
            </div>
            {user.id === self.id && (
              <p className="scan-options">
                Ask the other access administrator to change your system access.
              </p>
            )}
          </section>}
        </div>
      )}
    </Drawer>
  );
}
