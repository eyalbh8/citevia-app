import { reportExcerpt } from './report-excerpt';
import { useContext, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getAccessToken } from './auth';
import { ApiError } from './api-error';
import { ApiSessionContext } from './ApiSessionProvider';
import { apiQueryKey, invalidateAfterMutation, queryClient } from './query-cache';
export { ApiError } from './api-error';
import {
  publicSourceUrl, publicReportMarkdown,
  onboardingInputSchema,
  type AccountOnboardingInput,
  type Project,
} from '@citevia/core';

const baseUrl = String(import.meta.env.VITE_API_URL || '/api/v1').replace(
  /\/$/,
  '',
);
export function onboardAccounts(accounts: AccountOnboardingInput[]) {
  const parsed = accounts.map((account) =>
    onboardingInputSchema.parse(account),
  );
  return idempotentPost<{
    items: { project: Project }[];
    limitReached: boolean;
  }>('/onboarding/accounts', { accounts: parsed });
}
// Keep the same key after a lost response or server failure. A retry can repair
// an accepted reservation without accidentally scheduling a second scan.
const pendingKeys = new Map<string, string>();
const inFlightMutations = new Map<string, Promise<unknown>>();
export function idempotentPost<T>(path: string, body?: unknown): Promise<T> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  let fingerprint = 2166136261;
  for (const char of payload || '')
    fingerprint = Math.imul(fingerprint ^ char.charCodeAt(0), 16777619);
  const scope =
    payload === undefined
      ? path
      : `${path}:${(fingerprint >>> 0).toString(16)}`;
  const active = inFlightMutations.get(scope);
  if (active) return active as Promise<T>;
  const storageKey = `citevia.request:${scope}`;
  let key = pendingKeys.get(scope);
  try {
    key ||= sessionStorage.getItem(storageKey) || undefined;
  } catch {
    /* use in-memory fallback */
  }
  key ||= crypto.randomUUID();
  pendingKeys.set(scope, key);
  try {
    sessionStorage.setItem(storageKey, key);
  } catch {
    /* use in-memory fallback */
  }
  const clearKey = () => {
    pendingKeys.delete(scope);
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      /* storage unavailable */
    }
  };
  const operation = request<T>(path, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: payload,
    signal: AbortSignal.timeout(60_000),
  })
    .then((result) => {
      clearKey();
      return result;
    })
    .catch((error) => {
      if (
        error instanceof ApiError &&
        [400, 403, 404, 409].includes(error.status)
      )
        clearKey();
      throw error;
    })
    .finally(() => inFlightMutations.delete(scope));
  inFlightMutations.set(scope, operation);
  return operation;
}

// Keep the domain model used by the report components separate from the public API
// envelope. The optional string profile inside an envelope is a different field.
function unpackReportProfiles(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unpackReportProfiles);
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (record.reportingProfile === true || (record.reportingProfile && typeof record.reportingProfile === 'object')) {
    record.demo = record.reportingProfile;
    delete record.reportingProfile;
  }
  if (record.workspacePost === true) { record.demoPost = true; delete record.workspacePost; }
  if (record.source === 'website-history') record.source = 'website-demo';
  if (record.kind === 'report-draft') record.kind = 'demo-draft';
  for (const key of Object.keys(record)) {
    if (record[key] && typeof record[key] === 'object') unpackReportProfiles(record[key]);
  }
  return record;
}

export async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = await getAccessToken();
  if (!token)
    throw new ApiError(
      'Your session has expired. Sign in again to continue.',
      401,
    );
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  if (!response.ok) {
    let code: string | undefined;
    let message =
      response.status === 401
        ? 'Your session has expired. Sign in again to continue.'
        : `The request could not be completed (${response.status}).`;
    try {
      const body = await response.json();
      if (typeof body.error?.code === 'string') code = body.error.code;
      if (typeof body.error === 'string') message = body.error;
      else if (typeof body.error?.message === 'string')
        message = body.error.message;
      else if (typeof body.message === 'string') message = body.message;
    } catch {
      /* non-JSON gateway failure */
    }
    throw new ApiError(reportExcerpt(message), response.status, code);
  }
  const result = response.status === 204 ? undefined : unpackReportProfiles(await response.json());
  if (!['GET', 'HEAD'].includes((options.method || 'GET').toUpperCase()))
    void invalidateAfterMutation(path);
  return result as T;
}

export function useApi<T>(path: string | null, revision = 0) {
  const sessionId = useContext(ApiSessionContext);
  const result = useQuery<T, Error>({
    queryKey: apiQueryKey(sessionId, path),
    queryFn: ({ signal }) => request<T>(path!, { signal }),
    enabled: Boolean(path),
  });
  const previous = useRef({ path, revision });
  useEffect(() => {
    const shouldRefresh = previous.current.path === path && previous.current.revision !== revision;
    previous.current = { path, revision };
    if (path && shouldRefresh)
      void queryClient.invalidateQueries(
        { queryKey: apiQueryKey(sessionId, path), exact: true },
        { cancelRefetch: false },
      );
  }, [path, revision, sessionId]);
  const forbidden = result.error instanceof ApiError && [401, 403, 404].includes(result.error.status);
  return {
    key: path,
    data: path && !forbidden ? result.data : undefined,
    error: path ? result.error ?? undefined : undefined,
    loading: Boolean(path) && result.isFetching,
  };
}

export function query(
  values: Record<string, string | number | boolean | undefined | null>,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values))
    if (value !== undefined && value !== null && value !== '')
      params.set(key, String(value));
  return params.size ? `?${params}` : '';
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
) {
  const escape = (value: string | number | null | undefined) => {
    const raw = String(value ?? '');
    let text = /^https?:\/\/\S+$/i.test(raw) ? publicSourceUrl(raw) ?? '' : publicReportMarkdown(raw);
    if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const csv =
    '\uFEFF' +
    [headers, ...rows].map((row) => row.map(escape).join(',')).join('\r\n');
  const url = URL.createObjectURL(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = reportExcerpt(filename);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
