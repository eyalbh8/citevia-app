import { trafficRoute } from './traffic.js';
import { agentRoute } from './agents.js';
import { clientSocialReview, reviewEndpoint } from './social-review-links.js';
import { socialRoute, type SocialApiOptions } from './social.js';
import { blogPerformanceRoute } from './blog-performance.js';
import { websiteHealthRoute } from './website-health.js';
import { geoBacklinksRoute } from './geo-backlinks.js';
import { monitoringPeriod, monitoringRoute } from './monitoring.js';
import { dashboardOverviewRoute } from './dashboard.js';
import { competitorSuggestions } from './competitors.js';
import { randomUUID, createHash } from 'node:crypto';
import { ZodError } from 'zod';
import {
  buildSummary,
  canManageUsers,
  emptyMetrics,
  identifier,
  metricsFromResults,
  promptMetrics,
  promptPeriodMetrics,
  brandSentimentScore,
  brandRank,
  reportingCompanies,
  nextProjectScan,
  markScheduleSynced,
  resizeScanSchedule,
  promptCreateSchema,
  promptUpdateSchema,
  promptFingerprint,
  trackedPromptLimitFor,
  previewScanSummary,
  normalizeDomain,
  sameCohort,
  sameMethod,
  settingsSchema,
  projectProviders,
  usesModeledReporting,
  analysisProvider,
  snapshotProvider,
  scanProviderSchema,
  SCAN_PROVIDERS,
  PROVIDER_LABELS,
  REPORTING_VERSION,
  usesCompanyAppearanceRank,
  reportingGroups,
  isBrandedPrompt,
  MAX_BRANDED_PROMPTS,
  type ScanProvider,
  type Analysis,
  type CapturedAnswer,
  type Dashboard,
  type Page,
  type Project,
  type PromptResult,
  type PromptAnswerRow,
  type ResponseDetail,
  type RunSummary,
  type ScanRun,
  type SourceRow,
} from '@citevia/core';
import { AccessError, withDemoRuntime, createSocialPublisher, socialPublisherConfigured, SocialPublisherError, type Runtime } from '@citevia/storage';
import { verifiedIdentitySchema, type VerifiedIdentity } from '@citevia/core';
import { AuthenticationError } from './descope.js';
import { adminRoute } from './admin.js';
import { readRequestJson } from './request-body.js';
import { resolveReportInput, resolveReportUrl, restoreReportFields } from './public-report.js';
import { actorFingerprint, auditRoute, enforceApiLimit } from './api-security.js';
import { runIdFor, providerRunIdFor } from '../../scanner/src/engine.js';
import { brandbookUpdateSchema } from '@citevia/core';
import { createAccounts, correctedOnboardingInput, defaultAnalysisModel, getProspectPreview, onboardingScanProviders } from './onboarding.js';
import {
  ANSWER_SORTS,
  promptAnswers,
  type AnswerSort,
} from './prompt-answers.js';

function projectForReporting(project: Project): Project {
  if (project.role !== 'restricted-viewer') return project;
  const { socialAutomation: _automation, socialProfileId: _profile,
    socialDestinationOptions: _destinations, ...reportingProject } = project;
  return reportingProject;
}

class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export interface ApiOptions {
  social?: Partial<SocialApiOptions>;
  lookupUser?: (email: string) => Promise<VerifiedIdentity>;
  mode: 'live';
  providerConfigured?: boolean;
  providerAvailability?: Record<ScanProvider, boolean>;
  agentImagesConfigured?: boolean;
  websiteHealthConfigured?: boolean;
  cruxConfigured?: boolean;
  syncSchedule?: (project: Project) => Promise<void>;
  now?: () => Date;
}
const response = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data, (key, value) => key === 'socialProfileId' ? undefined : value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

export function createApi(runtime: Runtime, options: ApiOptions) {
  runtime = withDemoRuntime(runtime, options.now);
  const { repository, artifacts, queue } = runtime;
  const now = options.now || (() => new Date());
  async function details(
    result: PromptResult,
    run: ScanRun,
  ): Promise<ResponseDetail> {
    const [answer, analysis] = await Promise.all([
      result.captureKey
        ? artifacts.get<CapturedAnswer>(result.captureKey)
        : null,
      result.analysisKey ? artifacts.get<Analysis>(result.analysisKey) : null,
    ]);
    return { result, run, answer, analysis };
  }
  async function summary(run: ScanRun): Promise<RunSummary> {
    if (run.summaryKey && run.summaryVersion === run.resultVersion) {
      const saved = await artifacts.get<RunSummary>(run.summaryKey);
      if (saved?.reportingVersion === REPORTING_VERSION) return saved;
    }
    const results = await repository.listResults(run.projectId, run.id);
    const items: ResponseDetail[] = [];
    // Small batches bound S3 fan-out for unfinished runs.
    for (let i = 0; i < results.length; i += 5)
      items.push(
        ...(await Promise.all(
          results.slice(i, i + 5).map((result) => details(result, run)),
        )),
      );
    return buildSummary(run, results, items);
  }
  function paging(query: URLSearchParams) {
    const raw = query.get('cursor');
    let offset = 0;
    if (raw) {
      try {
        const decoded = Buffer.from(raw, 'base64url').toString();
        if (
          !/^(0|[1-9][0-9]*)$/.test(decoded) ||
          Buffer.from(decoded).toString('base64url') !== raw
        )
          throw new Error('Invalid cursor');
        offset = Number(decoded);
      } catch {
        throw new HttpError(400, 'INVALID_CURSOR', 'Invalid cursor');
      }
    }
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000)
      throw new HttpError(400, 'INVALID_CURSOR', 'Invalid cursor');
    const limit = Number(query.get('limit') || '50');
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new HttpError(
        400,
        'INVALID_LIMIT',
        'Limit must be between 1 and 100',
      );
    return { offset, limit };
  }
  function paginate<T>(items: T[], query: URLSearchParams, page: string | null = null): Page<T> {
    const { offset: cursorOffset, limit } = paging(query);
    let offset = cursorOffset;
    if (page !== null) {
      offset = Number(page) * limit;
      if (query.has('cursor') || !/^(0|[1-9]\d*)$/.test(page) || !Number.isSafeInteger(offset) || offset > 1000000)
        throw new HttpError(400, 'INVALID_PAGE', 'Choose a valid page number or use a cursor');
    }
    return {
      items: items.slice(offset, offset + limit),
      total: items.length,
      nextCursor:
        offset + limit < items.length
          ? Buffer.from(String(offset + limit)).toString('base64url')
          : null,
    };
  }
  async function persistProject(project: Project, previousVersion: number) {
    if (Buffer.byteLength(JSON.stringify(project), 'utf8') > 300000)
      throw new HttpError(
        400,
        'CONFIG_TOO_LARGE',
        'Project configuration is too large. Shorten prompt text or aliases.',
      );
    if (!(await repository.saveProject(project, previousVersion)))
      throw new HttpError(
        409,
        'VERSION_CONFLICT',
        'Settings changed. Refresh and try again.',
      );
  }
  function validateCompetitors(next: Project) {
    if (new Set([next.brand.id, ...next.competitors.map(brand => brand.id)]).size !== next.competitors.length + 1)
      throw new HttpError(400, 'DUPLICATE_BRAND', 'Brand identifiers must be unique');
    const names = new Set([next.brand.name, ...next.brand.aliases].map(promptFingerprint).filter(Boolean));
    const domains = new Set(next.brand.domains.map(normalizeDomain).filter(Boolean));
    return next.competitors.map(competitor => {
      const ownNames = [...new Set([competitor.name, ...competitor.aliases].map(promptFingerprint).filter(Boolean))];
      const ownDomains = [...new Set(competitor.domains.map(domain => normalizeDomain(domain)!))];
      if (ownNames.some(name => names.has(name)) || ownDomains.some(domain => domains.has(domain)))
        throw new HttpError(400, 'DUPLICATE_COMPETITOR', 'Each competitor must have a distinct name and website, different from your brand.');
      ownNames.forEach(name => names.add(name));
      ownDomains.forEach(domain => domains.add(domain));
      return { ...competitor, domains: ownDomains };
    });
  }
  const handle = async (
    request: Request,
    identity: VerifiedIdentity | undefined,
    inputFormat: 'public' | 'native',
  ): Promise<Response> => {
    const body = async (input: Request) => {
      const value = await readRequestJson(input);
      return inputFormat === 'public' ? resolveReportInput(value) : value;
    };
    try {
      const url = inputFormat === 'public' ? resolveReportUrl(request.url) : new URL(request.url);
      if (url.href !== request.url) request = new Request(url, request);
      const query = url.searchParams,
        method = request.method.toUpperCase();
      const path = url.pathname.replace(/\/$/, '');
      if (path === '/health' && method === 'GET')
        return response({ status: 'ok', service: 'citevia-api' });
      const review = reviewEndpoint.exec(path);
      if (review) return await clientSocialReview(runtime, review, request, now(), {
        publisher: socialPublisherConfigured() ? createSocialPublisher : undefined, ...options.social,
      }, body);
      const parsedIdentity = verifiedIdentitySchema.safeParse(identity);
      if (!parsedIdentity.success)
        throw new HttpError(
          401,
          'UNAUTHENTICATED',
          'Sign in through Descope to continue.',
        );
      await enforceApiLimit(repository, parsedIdentity.data.subject, method, now());
      const user = await repository.syncUser(parsedIdentity.data, true);
      if (user.disabled)
        throw new HttpError(
          403,
          'USER_DISABLED',
          'Your access has been disabled. Contact a system administrator.',
        );
      const userId = user.subject;
      if (path === '/v1/me' && method === 'GET')
        return response({ ...user, canManageUsers: canManageUsers(user) });
      if (path.startsWith('/v1/admin/'))
        return await adminRoute(request, path, query, {
          repository,
          user,
          lookup: options.lookupUser,
          body,
          paging,
          json: response,
        });
      if (path === '/v1/onboarding/accounts' && !user.isSystemAdmin)
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Only system administrators can create accounts.',
        );
      const providerAvailable = (provider: ScanProvider) =>
        options.providerAvailability?.[provider] !== false && (provider !== 'openai' || options.providerConfigured !== false);
      if (path === '/v1/runtime' && method === 'GET') {
        const analyzerReady = providerAvailable(analysisProvider(defaultAnalysisModel()));
        return response({
          providerConfigured: options.providerConfigured !== false,
          providers:
            options.providerAvailability ??
            Object.fromEntries(
              SCAN_PROVIDERS.map((provider) => [
                provider,
                options.providerConfigured !== false,
              ]),
            ),
          mode: 'live',
          onboardingReady: {
            standard: analyzerReady && onboardingScanProviders('standard').every(providerAvailable),
            prospect: analyzerReady && onboardingScanProviders('prospect').every(providerAvailable),
          },
        });
      }
      const requireProvider = (providers: ScanProvider[] = ['openai'], model = defaultAnalysisModel()) => {
        const required = [...new Set([analysisProvider(model), ...providers])];
        if (required.includes('openai') && options.providerConfigured === false)
          throw new HttpError(
            503,
            'OPENAI_NOT_CONFIGURED',
            'Configure OPENAI_API_KEY or OPENAI_SECRET_ARN and restart the server to enable generation and scans.',
          );
        const missing = required.filter(
          (provider) => !providerAvailable(provider),
        );
        if (missing.length)
          throw new HttpError(
            503,
            'PROVIDER_NOT_CONFIGURED',
            `Configure API credentials for ${missing.map((provider) => PROVIDER_LABELS[provider]).join(', ')} before scanning. ${PROVIDER_LABELS[analysisProvider(model)]} is used for answer analysis.`,
          );
      };
      if (path === '/v1/projects' && method === 'GET') {
        const q = query.get('q') || '';
        if (q.length > 200)
          throw new HttpError(
            400,
            'INVALID_FILTER',
            'Account search must be at most 200 characters',
          );
        const projects = await repository.listProjectSummaries(userId, {
          ...paging(query),
          query: q,
        });
        return response({ ...projects, items: projects.items.map(projectForReporting), mode: options.mode });
      }
      if (path === '/v1/onboarding/accounts' && method === 'POST') {
        // Research and scoring are required for both account types.
        requireProvider(['openai']);
        const key = request.headers.get('idempotency-key');
        if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(key))
          throw new HttpError(
            400,
            'IDEMPOTENCY_REQUIRED',
            'Supply an Idempotency-Key header',
          );
        try {
          const result = await createAccounts(
            runtime,
            userId,
            key,
            await body(request),
            now(),
            Number(process.env.MAX_ACCOUNTS_PER_OWNER || 100),
            requireProvider,
          );
          return response(result, result.limitReached ? 207 : 202);
        } catch (error) {
          if ((error as { status?: number }).status === 409)
            throw new HttpError(
              409,
              'IDEMPOTENCY_CONFLICT',
              (error as Error).message,
            );
          throw error;
        }
      }
      const match = path.match(/^\/v1\/projects\/([^/]+)(?:\/(.*))?$/);
      if (!match) throw new HttpError(404, 'NOT_FOUND', 'Endpoint not found');
      const projectId = identifier.parse(decodeURIComponent(match[1])),
        tail = match[2] || '';
      const member = user.isSystemAdmin
        ? { projectId, userId, role: 'owner' as const }
        : await repository.getMembership(projectId, userId);
      if (!member) throw new HttpError(404, 'NOT_FOUND', 'Project not found');
      const stored = await repository.getProject(projectId);
      if (!stored) throw new HttpError(404, 'NOT_FOUND', 'Project not found');
      const restricted = member.role === 'restricted-viewer';
      const read = method === 'GET' || method === 'HEAD';
      const section = tail.split('/', 1)[0];
      if (restricted && (!read || ['settings', 'social', 'website-health'].includes(section) || tail === 'traffic/status'))
        throw new HttpError(403, 'FORBIDDEN', 'This feature is unavailable to Restricted Viewers.');
      const project = projectForReporting({
        ...stored, role: stored.demo && !restricted ? 'viewer' : member.role,
      });
      const prospect = stored.accountType === 'prospect';
      const promptLimit = trackedPromptLimitFor(stored.accountType);
      const editingCompetitors = tail === 'competitors' && method === 'PATCH';
      if (stored.demo && !['GET', 'HEAD'].includes(method) && !editingCompetitors)
        throw new HttpError(403, 'ACCOUNT_READ_ONLY', 'This account is read-only. Scans and edits are unavailable.');
      const providerFilter = query.has('provider')
        ? scanProviderSchema.parse(query.get('provider'))
        : undefined;
      if (!['GET', 'HEAD'].includes(method) && member.role !== 'owner' && !editingCompetitors)
        throw new HttpError(
          403,
          'FORBIDDEN',
          'Project owner access is required',
        );
      await enforceApiLimit(repository, userId, method, now(), projectId);
      const agentAvailable =
        (options.providerAvailability?.openai ?? options.providerConfigured ?? Boolean(process.env.OPENAI_API_KEY?.trim() || process.env.OPENAI_SECRET_ARN?.trim())) &&
        (options.agentImagesConfigured ?? Boolean(process.env.UNSPLASH_ACCESS_KEY?.trim() || process.env.UNSPLASH_SECRET_ARN?.trim()));
      const geoBacklinks = await geoBacklinksRoute(runtime, project, user, tail, request, now(), body);
      if (geoBacklinks) return geoBacklinks;
      const social = await socialRoute(runtime, project, userId, tail, request, now(), {
        publisher: socialPublisherConfigured() ? createSocialPublisher : undefined,
        generationAvailable: options.providerAvailability?.openai ?? options.providerConfigured ?? Boolean(process.env.OPENAI_API_KEY?.trim() || process.env.OPENAI_SECRET_ARN?.trim()),
        blogAvailable: agentAvailable,
        unsplashAvailable: options.agentImagesConfigured ?? Boolean(process.env.UNSPLASH_ACCESS_KEY?.trim() || process.env.UNSPLASH_SECRET_ARN?.trim()),
        videoAvailable: process.env.SOCIAL_VIDEO_CONFIGURED === 'true',
        frontendOrigin: process.env.ALLOWED_ORIGIN || 'http://127.0.0.1:5173',
        ...options.social,
      }, body);
      if (social) return social;
      const blogReview = await blogPerformanceRoute(runtime, project, user, tail, request, now(), agentAvailable, body);
      if (blogReview) return blogReview;
      const agent = await agentRoute(runtime, project, userId, tail, request, now(), agentAvailable, body);
      if (agent) return agent;
      const websiteHealth = await websiteHealthRoute(runtime, project, userId, tail, request, now(), {
        auditingAvailable: options.websiteHealthConfigured ?? Boolean(process.env.GOOGLE_PAGESPEED_API_KEY?.trim() || process.env.GOOGLE_PAGESPEED_SECRET_ARN?.trim()),
        cruxAvailable: options.cruxConfigured ?? Boolean(process.env.GOOGLE_CRUX_API_KEY?.trim() || process.env.GOOGLE_CRUX_SECRET_ARN?.trim()),
      }, body);
      if (websiteHealth) return websiteHealth;
      const traffic = await trafficRoute(runtime, project, tail, request, now());
      if (traffic) return traffic;
      const monitoring = await monitoringRoute(
        runtime,
        project,
        tail,
        request,
        now(),
        body,
      );
      if (monitoring) return monitoring;
      if (tail === 'dashboard/overview')
        return await dashboardOverviewRoute(runtime, project, request, now());
      const selectedRun = async (id?: string): Promise<ScanRun> => {
        const runId = id || query.get('runId');
        const run = runId
          ? await repository.getRun(projectId, identifier.parse(runId))
          : (await repository.listRuns(projectId, 180)).find(
              (run) =>
                !providerFilter ||
                snapshotProvider(run.snapshot) === providerFilter,
            );
        if (!run) throw new HttpError(404, 'RUN_NOT_FOUND', 'No scan found');
        if (providerFilter && snapshotProvider(run.snapshot) !== providerFilter)
          throw new HttpError(
            400,
            'PROVIDER_MISMATCH',
            'The selected scan belongs to a different provider.',
          );
        return run;
      };
      if (
        method === 'POST' &&
        (tail === 'runs' ||
          tail === 'onboarding/retry' ||
          /^runs\/[^/]+\/retry-failed$/.test(tail))
      ) {
        if (prospect && tail === 'runs')
          throw new HttpError(409, 'PREVIEW_SCAN_LIMIT', 'Prospect previews include one scan, started during onboarding.');
        if (tail !== 'onboarding/retry' && !stored.enabled)
          throw new HttpError(409, 'SCANNING_PAUSED', 'Scanning is paused. Enable scanning in project settings to run or retry a scan.');
        const retryRun = /^runs\/[^/]+\/retry-failed$/.test(tail)
          ? await selectedRun(tail.split('/')[1]) : undefined;
        if (prospect && retryRun) {
          const job = stored.onboardingJobId && await repository.getOnboarding(projectId, stored.onboardingJobId);
          if (!job || retryRun.id !== job.firstRunId)
            throw new HttpError(409, 'PREVIEW_SCAN_LIMIT', 'Only the original preview scan can be retried.');
        }
        requireProvider(
          tail === 'onboarding/retry' || tail === 'runs'
            ? [...projectProviders(stored).map((config) => config.provider), ...(tail === 'onboarding/retry' ? ['openai' as const] : [])]
            : [snapshotProvider(retryRun!.snapshot)],
          retryRun?.snapshot.extractionModel ?? stored.extractionModel,
        );
      }
      if ((tail === '' || tail === 'settings') && method === 'GET') {
        const preview = await getProspectPreview(repository, stored);
        if (preview) {
          project.onboardingSummary = preview.onboardingSummary;
          if (preview.run) project.previewScan = previewScanSummary(preview.run);
        }
        return response({ ...project, nextScanAt: nextProjectScan(project, now()) });
      }
      if (tail === 'competitors/suggestions' && method === 'GET')
        return response(await competitorSuggestions(runtime, project, now()));
      if (tail === 'onboarding' && method === 'GET')
        return response({
          job: stored.onboardingJobId
            ? await repository.getOnboarding(projectId, stored.onboardingJobId)
            : null,
        });
      if (tail === 'onboarding/stop' && method === 'POST') {
        const job = stored.onboardingJobId
          ? await repository.getOnboarding(projectId, stored.onboardingJobId)
          : null;
        if (!job)
          throw new HttpError(404, 'NOT_FOUND', 'Onboarding job not found');
        if (!['queued', 'running'].includes(job.status))
          return response({ job });
        const stopped = {
          ...job,
          status: 'stopped' as const,
          version: job.version + 1,
          leaseOwner: undefined,
          leaseExpiresAt: undefined,
          updatedAt: now().toISOString(),
          error: {
            code: 'stopped',
            message:
              'Setup stopped. Saved progress is preserved. An API request already in flight may finish; no later setup steps will start.',
          },
        };
        if (!(await repository.saveOnboarding(stopped, job.version)))
          throw new HttpError(
            409,
            'VERSION_CONFLICT',
            'Setup changed. Refresh and stop it again.',
          );
        for (let attempt = 0; attempt < 3; attempt++) {
          const latest = await repository.getProject(projectId);
          if (!latest || latest.onboardingJobId !== job.id || !latest.enabled)
            break;
          const paused = {
            ...latest,
            enabled: false,
            scheduleStatus: prospect ? 'synced' as const : 'pending' as const,
            version: latest.version + 1,
          };
          if (!(await repository.saveProject(paused, latest.version))) continue;
          try {
            if (!prospect) await options.syncSchedule?.(paused);
          } catch {
            /* The persisted stop also gates scanner admission. */
          }
          break;
        }
        return response({ job: stopped });
      }
      if (tail === 'onboarding/retry' && method === 'POST') {
        const key = request.headers.get('idempotency-key');
        if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(key))
          throw new HttpError(
            400,
            'IDEMPOTENCY_REQUIRED',
            'Supply an Idempotency-Key header',
          );
        const job = stored.onboardingJobId
          ? await repository.getOnboarding(projectId, stored.onboardingJobId)
          : null;
        if (!job)
          throw new HttpError(404, 'NOT_FOUND', 'Onboarding job not found');
        if (job.retryRequestIds.includes(key)) {
          await queue.send([{ kind: 'onboard', projectId, jobId: job.id }]);
          return response({ job }, 202);
        }
        if (!['failed', 'stopped'].includes(job.status))
          throw new HttpError(
            409,
            'ONBOARDING_ACTIVE',
            'This account is already being set up or is ready',
          );
        if (job.retryRequestIds.length >= 8)
          throw new HttpError(
            400,
            'RETRY_LIMIT',
            'Account setup reached its retry limit. Contact your administrator.',
          );
        const correctedInput = correctedOnboardingInput(job, stored);
        if (correctedInput && stored.onboardingAppliedJobId === job.id)
          throw new HttpError(409, 'ONBOARDING_ALREADY_APPLIED',
            'This setup already saved its results. Start a new onboarding to research a different identity.');
        const next = {
          ...job,
          status: 'queued' as const,
          attempts: 0,
          version: job.version + 1,
          deadlineAt: new Date(now().getTime() + 86400000).toISOString(),
          retryRequestIds: [...job.retryRequestIds, key],
          automaticPortfolioCorrections: 0,
          ...((job.step === 'research' || job.step === 'brandbook') && job.error &&
            ['onboarding_official_research_missing', 'brandbook_evidence_invalid', 'research_evidence_missing'].includes(job.error.code)
            ? { step: 'research' as const, researchRevision: (job.researchRevision ?? 0) + 1,
                researchFeedback: job.error.message, researchKey: undefined, brandbookKey: undefined }
            : {}),
          ...(job.step === 'activate' && job.error &&
            ['onboarding_portfolio_policy_changed', 'onboarding_portfolio_checkpoint_missing'].includes(job.error.code)
            ? { step: 'prompts' as const, promptsKey: undefined, portfolioRevision: (job.portfolioRevision ?? 0) + 1,
                portfolioFeedback: job.error }
            : {}),
          ...(correctedInput ? {
            input: correctedInput,
            step: 'research' as const,
            researchRevision: (job.researchRevision ?? 0) + 1,
            researchFeedback: 'The owner corrected the account details. Verify the exact business name on the official website; do not translate or invent a trading name.',
            researchKey: undefined, brandbookKey: undefined, promptsKey: undefined,
            verifiedBrandbookKey: undefined, verifiedResearchKey: undefined,
            competitorSearchTerm: undefined, competitorSearchDomains: undefined,
            portfolioRevision: (job.portfolioRevision ?? 0) + 1,
            portfolioFeedback: undefined, rejectedPortfolioKey: undefined,
          } : {}),
          error: undefined,
          leaseOwner: undefined,
          leaseExpiresAt: undefined,
          paidCall: undefined,
        };
        if (!(await repository.saveOnboarding(next, job.version)))
          throw new HttpError(
            409,
            'VERSION_CONFLICT',
            'Account setup changed. Refresh and retry',
          );
        await queue.send([{ kind: 'onboard', projectId, jobId: job.id }]);
        return response({ job: next }, 202);
      }
      if (tail === 'brandbook' && method === 'GET')
        return response({
          brandbook: stored.brandbook || null,
          version: stored.version,
          role: member.role,
        });
      if (tail === 'brandbook' && method === 'PATCH') {
        if (!stored.brandbook)
          throw new HttpError(
            409,
            'BRANDBOOK_MISSING',
            'Complete account setup first',
          );
        const { version, ...input } = brandbookUpdateSchema.parse(
          restoreReportFields(await body(request), { ...stored.brandbook }),
        );
        if (version !== stored.version)
          throw new HttpError(
            409,
            'VERSION_CONFLICT',
            'The account changed. Refresh before saving',
          );
        const brandbook = {
          ...stored.brandbook,
          ...input,
          version: stored.brandbook.version + 1,
        };
        await persistProject(
          {
            ...stored,
            brandbook,
            brand: {
              ...stored.brand,
              aliases: input.names
                .filter((name) => name !== stored.brand.name)
                .slice(0, 20),
            },
            version: stored.version + 1,
            updatedAt: now().toISOString(),
          },
          stored.version,
        );
        return response({
          brandbook,
          version: stored.version + 1,
          role: member.role,
        });
      }
      if (editingCompetitors) {
        const input = settingsSchema.pick({ version: true, competitors: true })
          .extend({ competitors: settingsSchema.shape.competitors.unwrap() }).strict().parse(restoreReportFields(await body(request), { competitors: stored.competitors }));
        if (input.version !== stored.version)
          throw new HttpError(409, 'VERSION_CONFLICT', 'Competitors changed. Refresh and try again.');
        const next = { ...stored, competitors: input.competitors, competitorsConfiguredAt: now().toISOString(),
          version: stored.version + 1, updatedAt: now().toISOString() };
        next.competitors = validateCompetitors(next);
        await persistProject(next, stored.version);
        return response({ ...next, role: project.role });
      }
      if (tail === 'settings' && method === 'PATCH') {
        const input = settingsSchema.parse(restoreReportFields(await body(request), { ...stored }));
        if (prospect && (input.scanRunsPerWeek !== undefined || (input.enabled !== undefined && input.enabled !== stored.enabled) ||
          input.scanProviders?.some(config => config.provider !== 'openai')))
          throw new HttpError(400, 'PREVIEW_SETTINGS', 'Prospect previews use ChatGPT for one scan.');
        if (input.geoBacklinks !== undefined && !user.isSystemAdmin)
          throw new HttpError(403, 'FORBIDDEN', 'Only system administrators can configure GEO Backlink Strategy.');
        if (
          input.enabled &&
          stored.onboardingJobId &&
          (await repository.getOnboarding(projectId, stored.onboardingJobId))
            ?.status !== 'completed'
        )
          throw new HttpError(
            409,
            'ONBOARDING_INCOMPLETE',
            'Finish account setup before enabling scheduled scans.',
          );
        if (input.version !== stored.version)
          throw new HttpError(
            409,
            'VERSION_CONFLICT',
            'Settings changed. Refresh and try again.',
          );
        const next = {
          ...stored,
          ...input,
          ...(input.scanRunsPerWeek !== undefined && stored.scanSchedule
            ? { scanSchedule: resizeScanSchedule(stored.scanSchedule, input.scanRunsPerWeek) }
            : {}),
          ...(input.geoBacklinks ? { geoBacklinks: { ...input.geoBacklinks,
            enabledAt: input.geoBacklinks.enabled ? (stored.geoBacklinks?.enabledAt || now().toISOString()) : stored.geoBacklinks?.enabledAt,
          } } : {}),
          ...(input.competitors !== undefined
            ? { competitorsConfiguredAt: now().toISOString() }
            : {}),
          version: stored.version + 1,
          updatedAt: now().toISOString(),
          scheduleStatus: prospect ? 'synced' as const : 'pending' as const,
        };
        if (input.competitors || input.brand) next.competitors = validateCompetitors(next);
        await persistProject(next, stored.version);
        if (prospect) return response({ ...next, role: member.role, nextScanAt: null });
        try {
          for (let attempt = 0; attempt < 3; attempt++) {
            const latest = await repository.ensureProjectScanSchedule(projectId);
            if (!latest) throw new Error('Project missing');
            await options.syncSchedule?.(latest);
            const synced = markScheduleSynced(latest, now().toISOString());
            if (await repository.saveProject(synced, latest.version))
              return response({ ...synced, role: member.role, nextScanAt: nextProjectScan(synced, now()) });
            // A newer settings write won the race. Apply that version to AWS before reporting success.
          }
          throw new Error('Concurrent schedule updates');
        } catch {
          const latest = await repository.getProject(projectId);
          if (latest)
            await repository.saveProject(
              {
                ...latest,
                scheduleStatus: 'error',
                version: latest.version + 1,
              },
              latest.version,
            );
          throw new HttpError(
            503,
            'SCHEDULE_SYNC_FAILED',
            'Settings saved, but the scan schedule could not be updated. Save again to retry.',
          );
        }
      }
      if (/^prompts(?:\/[^/]+)?$/.test(tail) && ['POST', 'PATCH', 'DELETE'].includes(method) && stored.onboardingJobId) {
        if (!stored.onboardingAppliedJobId)
          throw new HttpError(409, 'ONBOARDING_PENDING', 'Finish account setup in Accounts before changing prompts.');
        if (prospect) {
          // Keep all ten original questions intact until kickoff freezes its snapshot.
          const job = await repository.getOnboarding(projectId, stored.onboardingJobId);
          if (job?.status !== 'failed' && job?.status !== 'stopped' &&
            (!job?.firstRunId || !await repository.getRun(projectId, job.firstRunId)))
            throw new HttpError(409, 'ONBOARDING_PENDING', 'Wait for the preview scan to start before changing prompts.');
        }
      }
      if (tail === 'prompts' && method === 'GET')
        return response({ items: stored.prompts, version: stored.version });
      if (tail === 'prompt-metrics' && method === 'GET') {
        if (!query.has('runId')) {
          // Shared date controls must select the same original answers in every view.
          const period = monitoringPeriod(query, now());
          const start = new Date(period.start),
            end = new Date(period.end);
          const duration = end.getTime() - start.getTime() + 1;
          const previousStart = new Date(start.getTime() - duration);
          const history = await repository.listPromptHistory(
            projectId,
            previousStart.toISOString(),
            end.toISOString(),
          );
          return response(
            promptPeriodMetrics(
              stored,
              history,
              start.toISOString(),
              end.toISOString(),
              providerFilter,
            ),
          );
        }
        const run = await selectedRun();
        const runs = await repository.listRuns(projectId, 180);
        const previous =
          runs.find(
            (candidate) =>
              candidate.id !== run.id &&
              candidate.createdAt < run.createdAt &&
              sameMethod(candidate.snapshot, run.snapshot),
          ) || null;
        const [results, prior] = await Promise.all([
          repository.listResults(projectId, run.id),
          previous
            ? repository.listResults(projectId, previous.id)
            : Promise.resolve([]),
        ]);
        return response({
          items: promptMetrics(stored, run, results, previous, prior),
          runId: run.id,
          previousRunId: previous?.id || null,
          rankDefinition:
            usesCompanyAppearanceRank(run.snapshot.parserVersion)
              ? 'company_appearance'
              : 'explicit_recommendation',
          sentimentScale: { min: 0, max: 100 },
        });
      }
      if (tail === 'prompts' && method === 'POST') {
        const input = promptCreateSchema.parse(await body(request));
        const texts = 'texts' in input ? input.texts : [input.text];
        const active = stored.prompts.filter((p) => p.active);
        if (promptLimit !== null && active.length + texts.length > promptLimit)
          throw new HttpError(
            400,
            'PROMPT_LIMIT',
            `This account can have at most ${promptLimit} active prompts`,
          );
        const known = new Set(active.map((p) => promptFingerprint(p.text)));
        for (const text of texts) {
          if (known.has(promptFingerprint(text)))
            throw new HttpError(
              400,
              'DUPLICATE_PROMPT',
              'This prompt is already active',
            );
          known.add(promptFingerprint(text));
        }
        const at = now().toISOString();
        const added = texts.map((text) => ({
          id: `p_${randomUUID().replaceAll('-', '')}`,
          text,
          version: 1,
          active: true,
          branded: isBrandedPrompt(text, stored.brand),
          ...('stage' in input ? { stage: input.stage } : {}),
          topic: input.topic || undefined,
          intent: input.intent,
          seoKeyword: input.seoKeyword || undefined,
          tags: input.tags || [],
          createdAt: at,
          updatedAt: at,
        }));
        // Archived prompt history lives in immutable run snapshots; bound config item growth.
        const retained = stored.prompts
          .filter((p) => p.active)
          .concat(stored.prompts.filter((p) => !p.active).slice(-50));
        const next = {
          ...stored,
          prompts: [...retained, ...added],
          version: stored.version + 1,
          updatedAt: at,
        };
        if (
          next.prompts.filter(
            (p) => p.active && isBrandedPrompt(p.text, stored.brand),
          ).length > MAX_BRANDED_PROMPTS &&
          added.some((p) => p.branded)
        )
          throw new HttpError(
            400,
            'BRANDED_PROMPT_LIMIT',
            'At most 15 active questions may name the company or an alias.',
          );
        await persistProject(next, stored.version);
        return response({ items: added, version: next.version }, 201);
      }
      const promptMatch = tail.match(/^prompts\/([^/]+)$/);
      if (promptMatch && ['PATCH', 'DELETE'].includes(method)) {
        const id = identifier.parse(promptMatch[1]),
          current = stored.prompts.find((p) => p.id === id);
        if (!current) throw new HttpError(404, 'NOT_FOUND', 'Prompt not found');
        const input =
          method === 'DELETE'
            ? { active: false }
            : promptUpdateSchema.parse(restoreReportFields(await body(request), { ...current }));
        if ('version' in input && input.version !== current.version)
          throw new HttpError(
            409,
            'VERSION_CONFLICT',
            'This prompt changed. Refresh before saving.',
          );
        const updated = {
          ...current,
          ...input,
          version: current.version + 1,
          updatedAt: now().toISOString(),
        };
        updated.branded = isBrandedPrompt(updated.text, stored.brand);
        const prompts = stored.prompts.map((p) => (p.id === id ? updated : p));
        const previousBranded = stored.prompts.filter(
          (p) => p.active && isBrandedPrompt(p.text, stored.brand),
        ).length;
        const nextBranded = prompts.filter(
          (p) => p.active && isBrandedPrompt(p.text, stored.brand),
        ).length;
        if (nextBranded > MAX_BRANDED_PROMPTS && nextBranded > previousBranded)
          throw new HttpError(
            400,
            'BRANDED_PROMPT_LIMIT',
            'At most 15 active questions may name the company or an alias.',
          );
        if (promptLimit !== null && prompts.filter((p) => p.active).length > promptLimit)
          throw new HttpError(
            400,
            'PROMPT_LIMIT',
            `This account can have at most ${promptLimit} active prompts`,
          );
        if (
          updated.active &&
          prompts.some(
            (p) =>
              p.id !== id &&
              p.active &&
              promptFingerprint(p.text) === promptFingerprint(updated.text),
          )
        )
          throw new HttpError(
            400,
            'DUPLICATE_PROMPT',
            'This prompt is already active',
          );
        await persistProject(
          {
            ...stored,
            prompts,
            version: stored.version + 1,
            updatedAt: now().toISOString(),
          },
          stored.version,
        );
        return response(updated);
      }
      if (tail === 'runs' && method === 'GET')
        return response(
          paginate(
            (await repository.listRuns(projectId, 180)).filter(
              (run) =>
                !providerFilter ||
                snapshotProvider(run.snapshot) === providerFilter,
            ),
            query,
          ),
        );
      if (tail === 'runs' && method === 'POST') {
        if (
          stored.onboardingJobId &&
          (await repository.getOnboarding(projectId, stored.onboardingJobId))
            ?.status !== 'completed'
        )
          throw new HttpError(
            409,
            'ONBOARDING_INCOMPLETE',
            'Account setup is incomplete or stopped. Complete setup before starting scans.',
          );
        const key = request.headers.get('idempotency-key');
        if (!key || !/^[A-Za-z0-9_-]{8,100}$/.test(key))
          throw new HttpError(
            400,
            'IDEMPOTENCY_REQUIRED',
            'Send a unique Idempotency-Key header (8–100 letters, numbers, hyphens or underscores)',
          );
        if (!stored.prompts.some((p) => p.active))
          throw new HttpError(
            400,
            'NO_PROMPTS',
            'Add at least one active prompt before scanning',
          );
        const message = {
          kind: 'kickoff' as const,
          projectId,
          scheduledAt: now().toISOString(),
          requestId: key,
          trigger: 'manual' as const,
        };
        const runId = runIdFor(message);
        const existing = await repository.getRun(projectId, runId);
        if (!existing && stored.lastManualRequest?.runId !== runId) {
          const pending = stored.lastManualRequest;
          if (pending) {
            const previous = await repository.getRun(projectId, pending.runId);
            if (
              (!previous || ['queued', 'running'].includes(previous.status)) &&
              now().getTime() - Date.parse(pending.requestedAt) < 3 * 3600000
            )
              throw new HttpError(
                409,
                'RUN_ACTIVE',
                'A scan is already queued or running',
              );
          }
          const active = (await repository.listRuns(projectId)).find((r) =>
            ['queued', 'running'].includes(r.status),
          );
          if (active)
            throw new HttpError(409, 'RUN_ACTIVE', 'A scan is already running');
          // Admission happens before SQS dispatch. The same request ID can repair a failed enqueue.
          await persistProject(
            {
              ...stored,
              version: stored.version + 1,
              lastManualRequest: {
                runId,
                requestId: key,
                requestedAt: now().toISOString(),
              },
            },
            stored.version,
          );
        }
        await queue.send([message]);
        const configs = existing
          ? (existing.snapshot.scanProviders ?? [
              {
                provider: snapshotProvider(existing.snapshot),
                model: existing.snapshot.generationModel,
              },
            ])
          : projectProviders(stored);
        return response(
          {
            runId,
            runs: configs.map((config) => ({
              provider: config.provider,
              runId: providerRunIdFor(
                runId,
                config.provider,
                configs[0].provider,
              ),
            })),
          },
          202,
        );
      }
      const retryMatch = tail.match(/^runs\/([^/]+)\/retry-failed$/);
      if (retryMatch && method === 'POST') {
        const requestId = request.headers.get('idempotency-key');
        if (!requestId || !/^[A-Za-z0-9_-]{8,100}$/.test(requestId))
          throw new HttpError(
            400,
            'IDEMPOTENCY_REQUIRED',
            'Send a unique Idempotency-Key header',
          );
        const run = await selectedRun(retryMatch[1]);
        if (['queued', 'running'].includes(run.status))
          throw new HttpError(
            409,
            'RUN_ACTIVE',
            'This scan is already running',
          );
        const failed = (await repository.listResults(projectId, run.id)).filter(
          (r) => ['failed_collection', 'failed_extraction'].includes(r.status),
        );
        if (!failed.length)
          throw new HttpError(
            400,
            'NO_RETRYABLE_RESULTS',
            'No failed prompt jobs to retry',
          );
        if (
          failed.every(
            (r) =>
              (r.retryRequestIds?.length || 0) >= 32 &&
              !r.retryRequestIds?.includes(requestId),
          )
        )
          throw new HttpError(
            400,
            'RETRY_LIMIT',
            'These results reached the retry limit. Start a new scan.',
          );
        await queue.send([
          { kind: 'retry', projectId, runId: run.id, requestId },
        ]);
        return response({ runId: run.id }, 202);
      }
      const runMatch = tail.match(/^runs\/([^/]+)$/);
      if (runMatch && method === 'GET')
        return response(await selectedRun(runMatch[1]));
      if (tail === 'dashboard' && method === 'GET') {
        const allRuns = await repository.listRuns(projectId, 180);
        const current = query.get('runId')
          ? await selectedRun()
          : allRuns.find(
              (run) =>
                snapshotProvider(run.snapshot) ===
                (providerFilter ?? projectProviders(stored)[0].provider),
            ) || null;
        const selectedProvider = current
          ? snapshotProvider(current.snapshot)
          : (providerFilter ?? projectProviders(stored)[0].provider);
        const runs = allRuns.filter(
          (run) => snapshotProvider(run.snapshot) === selectedProvider,
        );
        const currentSummary = current ? await summary(current) : null;
        const recent = runs.slice(0, 12);
        const trend = [];
        for (const run of recent.slice().reverse()) {
          const s = await summary(run);
          trend.push({
            runId: run.id,
            date: run.scheduledAt,
            visibility: s.metrics.visibility.value,
            averageRank: s.metrics.averageRank.value,
            sentimentScore: s.metrics.sentimentScore.value,
            citations: s.metrics.citations,
            status: run.status,
            analyzed: s.metrics.analyzed,
            total: run.totalCount,
            comparable: current
              ? sameCohort(run.snapshot, current.snapshot)
              : false,
          });
        }
        const previous = current
          ? runs.find(
              (r) =>
                r.scheduledAt < current.scheduledAt &&
                ['completed', 'partial'].includes(r.status),
            )
          : null;
        const comparison: Dashboard['comparison'] = {
          visibilityDelta: null,
          previousRunId: previous?.id || null,
          comparableCount: 0,
          reason: previous ? null : 'No previous scan',
        };
        if (current && previous) {
          if (!sameMethod(current.snapshot, previous.snapshot))
            comparison.reason = 'Model, brand or locale settings changed';
          else {
            const [a, b] = await Promise.all([
              repository.listResults(projectId, current.id),
              repository.listResults(projectId, previous.id),
            ]);
            const eligible = a.filter(
              (x) =>
                x.status === 'succeeded' &&
                b.some(
                  (y) =>
                    y.status === 'succeeded' &&
                    y.promptId === x.promptId &&
                    y.prompt.version === x.prompt.version,
                ),
            );
            const ids = new Set(eligible.map((x) => x.promptId));
            const before = b.filter((x) => ids.has(x.promptId));
            const left = metricsFromResults(eligible),
              right = metricsFromResults(before);
            comparison.comparableCount = eligible.length;
            if (
              left.visibility.value !== null &&
              right.visibility.value !== null
            )
              comparison.visibilityDelta =
                left.visibility.value - right.visibility.value;
            comparison.reason =
              eligible.length === current.totalCount
                ? null
                : eligible.length
                  ? `Compared ${eligible.length} unchanged, successfully analyzed prompts`
                  : 'No comparable analyzed prompts';
          }
        }
        const data: Dashboard = {
          project: prospect && current ? { ...project, previewScan: previewScanSummary(current) } : project,
          run: current,
          metrics: currentSummary?.metrics || emptyMetrics(),
          trend,
          topSources: currentSummary?.domains.slice(0, 5) || [],
          groups: currentSummary?.groups || reportingGroups(null, []),
          comparison,
          nextScanAt: nextProjectScan(project, now()),
          mode: options.mode,
        };
        return response(data);
      }
      const answersMatch = tail.match(/^prompts\/([^/]+)\/responses$/);
      if (answersMatch && method === 'GET') {
        const promptId = identifier.parse(decodeURIComponent(answersMatch[1]));
        if (!stored.prompts.some((prompt) => prompt.id === promptId))
          throw new HttpError(404, 'NOT_FOUND', 'Prompt not found');
        const days = query.get('days') || 'all';
        if (!['all', '7', '30', '90'].includes(days))
          throw new HttpError(
            400,
            'INVALID_PERIOD',
            'Choose all time or a 7, 30 or 90 day period.',
          );
        const sort = query.get('sort') || 'date',
          direction = query.get('direction') || 'desc';
        if (
          !ANSWER_SORTS.includes(sort as AnswerSort) ||
          !['asc', 'desc'].includes(direction)
        )
          throw new HttpError(400, 'INVALID_SORT', 'Invalid answer sort.');
        const { offset, limit } = paging(query);
        const end = days === 'all' && stored.demo && !usesModeledReporting(stored.demo)
          ? new Date(`${stored.demo.endDate}T23:59:59.999Z`) : now(),
          start =
            days === 'all'
              ? new Date(0)
              : new Date(end.getTime() - Number(days) * 86400000 + 1);
        const indexedPage = await repository.listPromptAnswerPage?.(projectId, {
          start: start.toISOString(), end: end.toISOString(), promptId,
          provider: providerFilter, sort: sort as AnswerSort, direction: direction as 'asc' | 'desc', offset, limit,
        });
        const page = indexedPage ? { ...indexedPage, nextCursor: offset + limit < indexedPage.total
          ? Buffer.from(String(offset + limit)).toString('base64url') : null }
          : paginate(promptAnswers(await repository.listPromptHistory(projectId, start.toISOString(), end.toISOString(), promptId),
            projectId, promptId, providerFilter, sort as AnswerSort, direction as 'asc' | 'desc'), query);
        const items: PromptAnswerRow[] = [];
        // Read only this page's immutable evidence, with bounded S3 concurrency.
        for (let i = 0; i < page.items.length; i += 5) {
          items.push(
            ...(await Promise.all(
              page.items.slice(i, i + 5).map(async ({ result, run }) => {
                const { answer, analysis } = await details(result, run);
                const target =
                  result.status === 'succeeded' ? result.target : undefined;
                return {
                  responseId: result.responseId,
                  promptText: result.prompt.text,
                  promptVersion: result.prompt.version,
                  provider: snapshotProvider(run.snapshot),
                  model:
                    answer?.model ||
                    result.model ||
                    run.snapshot.generationModel,
                  date: result.capturedAt || run.createdAt,
                  country: run.snapshot.country,
                  status: result.status,
                  answerPreview: answer?.text
                    ? answer.text.slice(0, 600)
                    : null,
                  visibility: target ? (target.mentioned ? 100 : 0) : null,
                  rank: brandRank(target),
                  sentimentScore: brandSentimentScore(target),
                  brands: reportingCompanies(
                    analysis,
                    run.snapshot,
                    answer,
                  ).map((company) => company.company),
                  citationCount: result.citationCount,
                };
              }),
            )),
          );
        }
        return response({ ...page, items });
      }
      if (tail === 'responses' && method === 'GET') {
        const run = await selectedRun();
        let items = await repository.listResults(projectId, run.id);
        const mentioned = query.get('mentioned'),
          sentiment = query.get('sentiment'),
          status = query.get('status'),
          q = query.get('q')?.toLocaleLowerCase(),
          stage = query.get('stage');
        if (stage)
          items = items.filter((result) => result.prompt.stage === stage);
        if (mentioned !== null) {
          if (!['true', 'false'].includes(mentioned))
            throw new HttpError(
              400,
              'INVALID_FILTER',
              'mentioned must be true or false',
            );
          items = items.filter(
            (r) =>
              r.status === 'succeeded' &&
              r.target?.mentioned === (mentioned === 'true'),
          );
        }
        if (sentiment)
          items = items.filter((r) => r.target?.sentiment === sentiment);
        if (status) items = items.filter((r) => r.status === status);
        if (q)
          items = items.filter((r) =>
            r.prompt.text.toLocaleLowerCase().includes(q),
          );
        return response(
          paginate(
            items.map((item) => ({
              ...item,
              target: item.target
                ? {
                    ...item.target,
                    sentimentScore: brandSentimentScore(item.target),
                  }
                : undefined,
            })),
            query,
          ),
        );
      }
      const detailMatch = tail.match(/^responses\/([^/]+)$/);
      if (detailMatch && method === 'GET') {
        const responseId = decodeURIComponent(detailMatch[1]),
          parts = responseId.split('~');
        if (parts.length !== 2)
          throw new HttpError(404, 'NOT_FOUND', 'Response not found');
        const run = await selectedRun(parts[0]);
        const result = await repository.getResult(
          projectId,
          run.id,
          identifier.parse(parts[1]),
        );
        if (!result || result.responseId !== responseId)
          throw new HttpError(404, 'NOT_FOUND', 'Response not found');
        return response(await details(result, run));
      }
      if (tail === 'sources' && method === 'GET') {
        const run = await selectedRun(),
          data = await summary(run),
          kind = query.get('kind') || 'cited',
          group = query.get('groupBy') || 'domain';
        if (
          !['cited', 'consulted'].includes(kind) ||
          !['domain', 'url'].includes(group)
        )
          throw new HttpError(400, 'INVALID_FILTER', 'Invalid source filter');
        let items: SourceRow[] =
          kind === 'cited'
            ? group === 'domain'
              ? data.domains
              : data.urls
            : group === 'domain'
              ? data.consultedDomains
              : data.consultedUrls;
        const domain = query.get('domain'),
          q = query.get('q')?.toLocaleLowerCase(),
          owned = query.get('owned');
        if (domain) items = items.filter((row) => row.domain === domain);
        if (q)
          items = items.filter((row) =>
            `${row.domain} ${row.url || ''} ${row.title || ''}`
              .toLocaleLowerCase()
              .includes(q),
          );
        if (owned !== null) {
          if (!['true', 'false'].includes(owned))
            throw new HttpError(
              400,
              'INVALID_FILTER',
              'owned must be true or false',
            );
          items = items.filter((row) => row.owned === (owned === 'true'));
        }
        return response(paginate(items, query, query.get('page')));
      }
      const sourceMatch = tail.match(/^sources\/([^/]+)\/responses$/);
      if (sourceMatch && method === 'GET') {
        const run = await selectedRun(),
          data = await summary(run);
        const source = [
          ...data.domains,
          ...data.urls,
          ...data.consultedDomains,
          ...data.consultedUrls,
        ].find((row) => row.id === sourceMatch[1]);
        if (!source) throw new HttpError(404, 'NOT_FOUND', 'Source not found');
        const ids = new Set(source.responseIds);
        return response(
          paginate(
            (await repository.listResults(projectId, run.id)).filter((r) =>
              ids.has(r.responseId),
            ),
            query,
          ),
        );
      }
      throw new HttpError(404, 'NOT_FOUND', 'Endpoint not found');
    } catch (error) {
      if (error instanceof SocialPublisherError)
        // Upstream credentials are unrelated to this user's Descope session.
        return response({ error: { code: error.code, message: error.message } }, error.status && [400, 404, 409, 422, 429].includes(error.status) ? error.status : 503);
      if (
        error instanceof HttpError ||
        error instanceof AccessError ||
        error instanceof AuthenticationError
      )
        return response(
          { error: { code: error.code, message: error.message } },
          error.status,
        );
      if (error instanceof ZodError)
        return response(
          {
            error: {
              code: 'INVALID_INPUT',
              message: error.issues
                .slice(0, 10)
                .map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
                .join(';').slice(0, 2000),
            },
          },
          400,
        );
      if (error instanceof URIError)
        return response(
          { error: { code: 'INVALID_PATH', message: 'Invalid URL encoding' } },
          400,
        );
      const requestId = createHash('sha256')
        .update(randomUUID())
        .digest('hex')
        .slice(0, 12);
      console.error(
        JSON.stringify({
          event: 'api_error',
          requestId,
          type: (error as Error).name,
        }),
      );
      return response(
        {
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Request failed. Please try again.',
            requestId,
          },
        },
        500,
      );
    }
  };
  return async (request: Request, identity?: VerifiedIdentity, inputFormat: 'public' | 'native' = 'native'): Promise<Response> => {
    const started = Date.now();
    const result = await handle(request, identity, inputFormat);
    if (result.status === 429) result.headers.set('Retry-After', '60');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && typeof identity?.subject === 'string') {
      const url = new URL(request.url);
      const projectId = url.pathname.match(/^\/v1\/projects\/([A-Za-z0-9_-]{1,200})(?:\/|$)/)?.[1];
      console.info(JSON.stringify({ event: 'API_AUDIT', actor: actorFingerprint(identity.subject),
        projectId, method: request.method, route: auditRoute(url.pathname), status: result.status,
        durationMs: Date.now() - started }));
    }
    return result;
  };
}
