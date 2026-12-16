import type { AccountRole } from './users.js';

export type Sentiment =
  | 'positive'
  | 'neutral'
  | 'negative'
  | 'mixed'
  | 'unknown'
  | 'not_applicable';
export type ScanProvider = 'openai' | 'perplexity' | 'gemini';
export type AccountType = 'standard' | 'prospect';
export interface ScanProviderConfig {
  provider: ScanProvider;
  model: string;
}
export interface Brand {
  id: string;
  name: string;
  aliases: string[];
  domains: string[];
}
export type JourneyStage = 'understand' | 'prefer' | 'trust' | 'convert';
export interface Prompt {
  id: string;
  text: string;
  version: number;
  active: boolean;
  branded: boolean;
  createdAt: string;
  updatedAt: string;
  stage?: JourneyStage;
  topic?: string;
  generationId?: string;
  intent?: import('./prompt-policy.js').PromptIntent;
  seoKeyword?: string;
  tags?: string[];
}
export interface Project {
  /** Missing on accounts created before prospect previews. Defaults to standard. */
  accountType?: AccountType;
  /** Read projection of the one-time preview run. */
  previewScan?: PreviewScan;
  promptFocus?: string;
  /** Explicit synthetic scenario; never dispatches paid scans or records real visits. */
  demo?: DemoConfig;
  id: string;
  name: string;
  brand: Brand;
  competitors: Brand[];
  /** Records an explicit owner choice, including choosing no competitors. */
  competitorsConfiguredAt?: string;
  competitorResearch?: Pick<import('./competitors.js').DiscoveredCompetitor, 'name' | 'domain' | 'relevance'>[];
  country: string;
  language: string;
  timezone: string;
  scheduleExpression: string;
  /** Requested weekly frequency; older projects default to their saved slots or two. */
  scanRunsPerWeek?: number;
  /** Stable weekly UTC slots. Version fences events from an obsolete configuration. */
  scanSchedule?: { version: number; slotsUtcMinutes: number[]; activatedAt?: string };
  /** Enables scheduled and manual scanning; pausing preserves saved data. */
  enabled: boolean;
  /** The single scheduled UTC occurrence armed for a private identity comparison. */
  identityPilotScheduledAt?: string;
  /** The analyzer approved for that occurrence; a model change requires a new opt-in. */
  identityPilotModel?: string;
  /** Monthly GEO planning is an independent, system-admin-managed opt-in. */
  geoBacklinks?: import('./geo-backlinks.js').GeoBacklinkSettings;
  /** Social publishing has a separate opt-in; absent settings are disabled. */
  socialAutomation?: import('./social-automation.js').SocialAutomationSettings;
  /** Private server-owned publishing profile. Never accept this value from client settings. */
  socialProfileId?: string;
  socialDestinationOptions?: Record<string, { boardId?: string; subreddit?: string; flairId?: string }>;
  generationModel: string;
  extractionModel: string;
  parserVersion: string;
  version: number;
  prompts: Prompt[];
  createdAt: string;
  updatedAt: string;
  scheduleStatus?: 'pending' | 'synced' | 'error';
  nextScanAt?: string;
  role?: AccountRole;
  lastManualRequest?: {
    runId: string;
    requestId: string;
    requestedAt: string;
    /** Server-owned permit for one run group on a paused account. */
    whilePaused?: { runIds: string[]; expiresAt: string; promptDigest: string };
  };
  brandbook?: Brandbook;
  onboardingJobId?: string;
  onboardingAppliedJobId?: string;
  activePromptCount?: number;
  onboardingSummary?: Pick<
    OnboardingJob,
    'status' | 'step' | 'error' | 'firstRunId'
  >;
  scanProviders?: ScanProviderConfig[];
  portfolioRefresh?: {
    id: string;
    status: 'generating' | 'completed' | 'failed';
    requestedAt: string;
    promptHash: string;
    brandbookHash: string;
    error?: string;
  };
}
export interface DemoConfig {
  version: 1;
  source: 'igeo-nayax' | 'igeo-dr-roof' | 'website-demo';
  /** Company-discovery scenarios always name and cite at least one researched provider. */
  companyDiscovery?: true;
  /** Compare demo dashboard growth with the first scenario capture. */
  dashboardComparison?: 'scenario_start';
  publicationAlignment?: 'scans';
  /** Enables daily collections, period growth, and a sector-specific source catalog. */
  reportingProfile?: 'uk_investing' | 'merchant_payments' | 'residential_roofing' | 'unattended_payments'
    | 'home_bedding' | 'yacht_chartering' | 'hair_restoration' | 'luxury_hospitality' | 'immigration_law' | 'fertility_care'
    | 'luxury_real_estate' | 'dental_care' | 'locksmith_services'
    | 'gutter_protection' | 'solar_and_storage' | 'replacement_windows';
  /** An explicitly labeled illustration layered over preserved source observations. */
  presentation?: { label: string; targetRank: number; mentionCount: number; reportingOnly: true };
  anchorDate: string;
  startDate: string;
  endDate: string;
  sourceAccountId: string;
  sourceCopiedAt: string;
  /** Optional, bounded variations on the original Nayax scenario. */
  profile?: {
    visibilityAdjustment?: number;
    growthCurve?: number;
    trafficScale?: number;
    monthlyGrowth?: number;
  };
  /** Public-website scenarios use this context instead of payment/roofing defaults. */
  industry?: { label: string; audience: string; services: string[]; criteria: string[] };
  copy?: {
    introduction: string;
    /** Sentence suffix after the company name; include its initial space. */
    positiveCompany: string;
    neutralCompany?: string;
    fallback: string;
  };
  samples?: {
    promptId?: string;
    promptText?: string;
    answerText: string;
    citations?: { url: string; title?: string }[];
    companies?: string[];
  }[];
  /** Additional researched publications alongside the evidence attached to saved samples. */
  referenceSources?: { url: string; title?: string }[];
  /** Verified release dates for legacy enrollments which lacked that metadata when saved. */
  sourcePublicationDates?: Record<string, string>;
  traffic?: {
    /** Modeled entries over the 30 days ending at the anchor date. */
    monthlyVisits?: number;
    /** Optional traffic-only growth override, independent of visibility and rank. */
    monthlyGrowth?: number;
    pages?: string[]; countries?: string[]; browsers?: string[]; devices?: string[];
  };
  trackedUrls?: {
    url: string;
    title: string;
    publishedAt: string;
    createdAt?: string;
    contentType?: 'BLOG' | 'WEBSITE' | 'SOCIAL';
    imageUrl?: string;
    sourcePublishedAt?: string;
    sourceTrackedAt?: string;
    trackingPeriods?: { start: string; end: string | null }[];
    /** Drafts are hosted by Citevia and never imply publication on the brand website. */
    demoPost?: true;
    body?: string;
    provenance?: { kind: 'demo-draft'; sourceUrls: string[] };
  }[];
}
export interface Membership {
  projectId: string;
  userId: string;
  role: AccountRole;
}
export interface RunSnapshot {
  /** Tenant scope for private analysis caches and usage attribution. */
  projectId?: string;
  analysisMode?: 'realtime' | 'batch';
  /** Selects the prompt for evaluating a saved capture outside a worker execution. */
  analysisPromptId?: string;
  identityPilotScheduledAt?: string;
  identityPilotParserVersion?: string;
  extractionFallbackModel?: string;
  /** Server validation feedback for a bounded retry of a completed analysis. */
  analysisFeedback?: { code: string; message: string };
  /** Per-call attribution, never part of the frozen measurement methodology. */
  execution?: { runId: string; promptId: string; attempt: number; stage?: 'identity-shadow' };
  projectName: string;
  brand: Brand;
  competitors: Brand[];
  prompts: Prompt[];
  country: string;
  language: string;
  timezone: string;
  generationModel: string;
  extractionModel: string;
  parserVersion: string;
  configVersion: number;
  provider?: ScanProvider;
  scanProviders?: ScanProviderConfig[];
}
export type RunStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'failed';
export interface ScanRun {
  /** Retained manifest prevents delayed kickoff deliveries from recreating a deleted scan. */
  cancelledAt?: string;
  /** Preserve this scan and its evidence while omitting it from aggregate reporting. */
  reportingExcludedAt?: string;
  reportingExclusionReason?: string;
  reanalysisOf?: string;
  groupId?: string;
  projectId: string;
  id: string;
  scheduledAt: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  status: RunStatus;
  trigger: 'scheduled' | 'manual';
  snapshot: RunSnapshot;
  totalCount: number;
  terminalCount: number;
  succeededCount: number;
  capturedCount: number;
  resultVersion: number;
  summaryKey?: string;
  summaryVersion?: number;
  deadlineAt: string;
  expiresAt: number;
}
export type PreviewScan = Pick<ScanRun, 'id' | 'status' | 'succeededCount' | 'terminalCount' | 'totalCount' | 'scheduledAt' | 'createdAt' | 'completedAt'>;

export function previewScanSummary(run: ScanRun): PreviewScan {
  const { id, status, succeededCount, terminalCount, totalCount, scheduledAt, createdAt, completedAt } = run;
  return { id, status, succeededCount, terminalCount, totalCount, scheduledAt, createdAt, completedAt };
}
export type ResultStatus =
  | 'queued'
  | 'collecting'
  | 'captured'
  | 'extracting'
  | 'analysis_pending'
  | 'succeeded'
  | 'refused'
  | 'incomplete'
  | 'failed_collection'
  | 'failed_extraction';
export interface EvidenceSpan {
  blockId: string;
  quote: string;
  start: number;
  end: number;
}
export interface BrandAnalysis {
  brandId: string;
  identity?: {
    status: 'confirmed' | 'unresolved' | 'absent';
    reason: string;
    evidence: EvidenceSpan[];
    citationIds: string[];
  };
  mentioned: boolean;
  explicitRank: number | null;
  /** iGEO rank among all identified companies, including untracked alternatives. */
  appearanceRank?: number | null;
  sentimentScore?: number | null;
  mentionOrder: number | null;
  sentiment: Sentiment;
  evidence: EvidenceSpan[];
  rankEvidence: EvidenceSpan | null;
  sentimentEvidence: EvidenceSpan | null;
}
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  searchCalls?: number;
  searchQueries?: number;
}
export interface CompanyAnalysis {
  name: string;
  /** Null records an explicitly untracked company, including a namesake. */
  brandId?: string | null;
  rank: number;
  evidence: EvidenceSpan;
  /** Optional on older captures, which did not assess untracked companies. */
  sentiment?: Exclude<Sentiment, 'not_applicable'>;
  sentimentScore?: number | null;
  sentimentEvidence?: EvidenceSpan | null;
}
export interface Analysis {
  /** Binds a saved identity decision to the evidence and the scoring rules used. */
  identityInputHash?: string;
  /** Reference to an exact compatible saved analysis reused without a model call. */
  reusedFrom?: string;
  brands: BrandAnalysis[];
  validationVersion?: string;
  validationWarnings?: string[];
  companies?: CompanyAnalysis[];
  parserVersion: string;
  model: string;
  createdAt: string;
  usage: Usage;
  raw?: unknown;
}
export interface TextBlock {
  id: string;
  text: string;
}
export interface Citation {
  id: string;
  blockId: string;
  url: string;
  title: string;
  start: number | null;
  end: number | null;
}
export interface RetrievedSource {
  url: string;
  title?: string;
  type?: string;
}
export interface CapturedAnswer {
  provider?: ScanProvider;
  providerResponseId: string;
  requestId?: string;
  model: string;
  status: 'completed' | 'refused' | 'incomplete';
  blocks: TextBlock[];
  text: string;
  citations: Citation[];
  sources: RetrievedSource[];
  usage: Usage;
  createdAt: string;
  raw: unknown;
  refusal?: string;
  searchSuggestions?: string[];
}
export interface ScanError {
  code: string;
  message: string;
  retryable: boolean;
  kind?: 'rate_limit' | 'quota' | 'transient' | 'permanent' | 'uncertain' | 'deferred';
  safeToRetry?: boolean;
  retryAfterMs?: number;
  providerCode?: string;
}
export interface PromptResult {
  projectId: string;
  runId: string;
  promptId: string;
  responseId: string;
  prompt: Prompt;
  status: ResultStatus;
  version: number;
  attempts: number;
  /** Durable paid-call budgets: the initial call plus at most three retries per stage. */
  collectionAttempts?: number;
  analysisAttempts?: number;
  /** A checkpoint written before a provider call; an interrupted call is never replayed blindly. */
  pendingCallStage?: 'collection' | 'analysis';
  /** A definitive rejection, saved invalid analysis, or explicit retry permits another paid call. */
  safeRetryStage?: 'collection' | 'analysis';
  analysisFeedback?: { code: string; message: string };
  retryNotBefore?: string;
  captureGeneration?: number;
  lastRetryRequestId?: string;
  lastRetryRequestedAt?: string;
  retryRequestIds?: string[];
  leaseOwner?: string;
  leaseExpiresAt?: string;
  captureKey?: string;
  analysisKey?: string;
  target?: BrandAnalysis;
  brands?: BrandAnalysis[];
  citationCount: number;
  sourceCount: number;
  capturedAt?: string;
  completedAt?: string;
  error?: ScanError;
  model?: string;
  usage?: Usage;
  extractionUsage?: Usage;
  expiresAt: number;
}
export interface Metric {
  value: number | null;
  numerator: number;
  denominator: number;
}
export interface Metrics {
  visibility: Metric;
  averageRank: Metric;
  sentimentScore: Metric;
  captured: number;
  analyzed: number;
  mentioned: number;
  ranked: number;
  citations: number;
  uniqueDomains: number;
  uniqueUrls: number;
  sentiment: Record<Sentiment, number>;
}
export interface SourceRow {
  id: string;
  domain: string;
  url?: string;
  title?: string;
  kind: 'cited' | 'consulted';
  owned: boolean;
  answerCount: number;
  citationCount: number;
  uniqueUrlCount: number;
  coverage: number | null;
  responseIds: string[];
  promptCount: number;
  /** Citation occurrences / captured answers; may exceed 100%, unlike coverage. */
  usedPercent: number | null;
  avgCitations: number | null;
  firstSeenAt: string;
  lastSeenAt: string;
}
export interface ReportingGroup {
  key: string;
  promptCount: number;
  metrics: Pick<
    Metrics,
    | 'visibility'
    | 'averageRank'
    | 'sentimentScore'
    | 'captured'
    | 'analyzed'
    | 'mentioned'
    | 'ranked'
    | 'sentiment'
  >;
}
export interface ReportingGroups {
  stages: ReportingGroup[];
  topics: ReportingGroup[];
  branding: ReportingGroup[];
  intents: ReportingGroup[];
}
export interface RunSummary {
  reportingVersion: number;
  groups: ReportingGroups;
  metrics: Metrics;
  domains: SourceRow[];
  urls: SourceRow[];
  consultedDomains: SourceRow[];
  consultedUrls: SourceRow[];
  createdAt: string;
  resultVersion: number;
}
export interface ResponseDetail {
  result: PromptResult;
  run: ScanRun;
  answer: CapturedAnswer | null;
  analysis: Analysis | null;
}
export interface PromptAnswerRow {
  responseId: string;
  promptText: string;
  promptVersion: number;
  provider: ScanProvider;
  model: string;
  date: string;
  country: string;
  status: ResultStatus;
  answerPreview: string | null;
  visibility: number | null;
  rank: number | null;
  sentimentScore: number | null;
  brands: string[];
  citationCount: number;
}
export interface TrendPoint {
  runId: string;
  date: string;
  visibility: number | null;
  averageRank: number | null;
  sentimentScore: number | null;
  citations: number;
  status: RunStatus;
  analyzed: number;
  total: number;
  comparable: boolean;
}
export interface Dashboard {
  project: Project;
  run: ScanRun | null;
  metrics: Metrics;
  trend: TrendPoint[];
  topSources: SourceRow[];
  groups: ReportingGroups;
  comparison: {
    visibilityDelta: number | null;
    previousRunId: string | null;
    comparableCount: number;
    reason: string | null;
  };
  nextScanAt: string | null;
  mode: 'live';
}
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
  total: number;
}
export type ScanMessage =
  | { kind: 'geo-backlinks-reconcile' }
  | { kind: 'geo-backlinks'; projectId: string; month: string }
  | { kind: 'geo-backlinks-progress'; projectId: string; date: string }
  | import('./social-automation.js').SocialReconcileMessage
  | import('./social-automation.js').SocialGenerationMessage
  | import('./social-automation.js').SocialOccurrenceMessage
  | { kind: 'social-publication'; projectId: string; publicationId: string }
  | { kind: 'website-health'; projectId: string; auditId: string }
  | { kind: 'agent-post'; projectId: string; postId: string }
  | {
      kind: 'kickoff';
      projectId: string;
      scheduledAt: string;
      requestId?: string;
      trigger?: 'scheduled' | 'manual';
      scheduleVersion?: number;
      scheduleSlotUtcMinute?: number;
    }
  | { kind: 'prompt'; projectId: string; runId: string; promptId: string; dispatchToken?: string }
  | { kind: 'retry'; projectId: string; runId: string; requestId: string }
  | { kind: 'onboard'; projectId: string; jobId: string }
  | { kind: 'reconcile' }
  | { kind: 'reconcile-run'; projectId: string; runId: string }
  | { kind: 'identity-shadow'; projectId: string; runId: string; promptId: string; attempt?: number }
  | { kind: 'dispatch' };
export const TERMINAL_STATUSES: ResultStatus[] = [
  'succeeded',
  'refused',
  'incomplete',
  'failed_collection',
  'failed_extraction',
];
export const isTerminal = (status: ResultStatus) =>
  TERMINAL_STATUSES.includes(status);
export const RETENTION_DAYS = 400;
export const PARSER_VERSION = 'igeo-evidence-v2';
export const IDENTITY_PARSER_VERSION = 'igeo-identity-v3';

export interface Brandbook {
  about: string;
  industryCategory: string;
  subIndustryCategory: string;
  companyCountry: string;
  language: string;
  names: string[];
  domains: string[];
  keyFeatures: string[];
  toneOfVoice: string[];
  values: string[];
  personality: string[];
  targetAudience: string[];
  knowledgeSources: string[];
  sitemapUrl: string | null;
  caseStudiesSourceUrl: string | null;
  caseStudies: {
    id: string;
    title: string;
    sourceUrl: string;
    content: string;
    importedAt: string;
    enabled: boolean;
  }[];
  postGuidelines: { dos: string[]; donts: string[] };
  evidence: { field: string; quote: string; url: string }[];
  unknowns: string[];
  generatedAt: string;
  model: string;
  version: number;
  generationId: string;
}
export interface AccountOnboardingInput {
  accountType?: AccountType;
  promptFocus?: string;
  name: string;
  region: string;
  language: string;
  website: string;
}
/** Persisted worker context. Older jobs may retain manual prompts and company notes. */
export interface OnboardingInput {
  accountType?: AccountType;
  promptFocus?: string;
  name: string;
  website: string;
  country: string;
  language: string;
  timezone: string;
  description: string;
  manualPrompts: { text: string; stage: JourneyStage }[];
}
export type OnboardingStep =
  | 'research'
  | 'brandbook'
  | 'prompts'
  | 'activate'
  | 'completed';
export interface OnboardingJob {
  id: string;
  projectId: string;
  ownerId: string;
  requestId: string;
  inputHash: string;
  input: OnboardingInput;
  /** Operator-approved recovery input, independent of the generated portfolio. */
  approvedPortfolio?: { requestId: string; baseBrandName: string; prompts: OnboardingInput['manualPrompts'] };
  step: OnboardingStep;
  status: 'queued' | 'running' | 'failed' | 'stopped' | 'completed';
  version: number;
  attempts: number;
  leaseOwner?: string;
  leaseExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
  deadlineAt: string;
  researchKey?: string;
  researchRevision?: number;
  researchFeedback?: string;
  verifiedBrandbookKey?: string;
  verifiedResearchKey?: string;
  competitorSearchTerm?: string;
  competitorSearchDomains?: string[];
  brandbookKey?: string;
  promptsKey?: string;
  /** New revisions use a separate checkpoint so a rejected portfolio cannot be reused. */
  portfolioRevision?: number;
  portfolioFeedback?: { code: string; message: string };
  rejectedPortfolioKey?: string;
  automaticPortfolioCorrections?: number;
  firstRunId?: string;
  paidCall?: {
    id: string;
    step: 'research' | 'brandbook' | 'prompts';
    startedAt: string;
  };
  error?: { code: string; message: string };
  retryRequestIds: string[];
}
