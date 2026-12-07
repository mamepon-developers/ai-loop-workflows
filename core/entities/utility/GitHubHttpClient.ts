import {
  DEFAULT_GITHUB_MAX_RETRIES, DEFAULT_GITHUB_RETRY_BASE_DELAY_MS, DEFAULT_GITHUB_RETRY_MAX_DELAY_MS, GITHUB_ACCEPT_HEADER, GITHUB_API_BASE_URL,
  GITHUB_API_VERSION, GITHUB_GRAPHQL_URL, GITHUB_USER_AGENT, HTTP_STATUS_FORBIDDEN, HTTP_STATUS_NO_CONTENT, MAX_GRAPHQL_ERROR_PREVIEW_CHARS,
  MS_PER_SECOND, RETRYABLE_HTTP_STATUS_CODES,
} from "../constants/index.ts";
import { AppError, ErrorCode } from "../errors/index.ts";

export interface IGitHubHttpClient {
  rest<T = unknown>(path: string, init?: RequestInit): Promise<T>;
  graphql<T = Record<string, unknown>>(query: string, variables?: Record<string, unknown>, extraHeaders?: Record<string, string>): Promise<T>;
}

export type GitHubHttpClientOptions = {
  fetchFn?: typeof fetch; sleepFn?: (ms: number) => Promise<void>; randomFn?: () => number;
  maxRetries?: number; baseDelayMs?: number; maxDelayMs?: number;
};

/** Error raised for a non-2xx GitHub REST response (after retries). */
export class GitHubHttpError extends AppError {
  readonly status: number;

  constructor(message: string, status: number) {
    super(ErrorCode.ExternalServiceError, message);
    this.name = "GitHubHttpError";
    this.status = status;
  }
}

const RETRYABLE_STATUSES = new Set<number>(RETRYABLE_HTTP_STATUS_CODES);

export function isRetryableStatus(status: number, bodyText = ""): boolean {
  return RETRYABLE_STATUSES.has(status) || (status === HTTP_STATUS_FORBIDDEN && /secondary rate limit/i.test(bodyText));
}

/** Exponential backoff with jitter; honors a numeric `Retry-After` header (seconds), capped at `maxDelayMs`. */
export function computeRetryDelayMs(attempt: number, baseDelayMs: number, maxDelayMs: number, retryAfter?: string | null, randomFn: () => number = Math.random): number {
  const retryAfterSec = Number(String(retryAfter ?? "").trim());
  if (retryAfter && Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
    return Math.min(retryAfterSec * MS_PER_SECOND, maxDelayMs);
  }
  const jitter = Math.floor(randomFn() * Math.max(1, Math.floor(baseDelayMs / 2)));
  return Math.min(baseDelayMs * 2 ** attempt + jitter, maxDelayMs);
}

/** Low-level GitHub REST / GraphQL transport: auth headers + retries only (no business logic). */
export class GitHubHttpClient implements IGitHubHttpClient {
  private readonly headers: Record<string, string>;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly randomFn: () => number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;

  constructor(token: string, options: GitHubHttpClientOptions = {}) {
    if (!token) throw new AppError(ErrorCode.Unauthorized, "GitHub token is required.");
    this.headers = { Authorization: `Bearer ${token}`, Accept: GITHUB_ACCEPT_HEADER, "Content-Type": "application/json", "X-GitHub-Api-Version": GITHUB_API_VERSION, "User-Agent": GITHUB_USER_AGENT };
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleepFn = options.sleepFn ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    this.randomFn = options.randomFn ?? Math.random;
    this.maxRetries = options.maxRetries ?? DEFAULT_GITHUB_MAX_RETRIES;
    this.baseDelayMs = options.baseDelayMs ?? DEFAULT_GITHUB_RETRY_BASE_DELAY_MS;
    this.maxDelayMs = options.maxDelayMs ?? DEFAULT_GITHUB_RETRY_MAX_DELAY_MS;
  }

  async rest<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
    const method = init.method ?? "GET";
    const url = /^https?:\/\//.test(path) ? path : `${GITHUB_API_BASE_URL}${path}`;
    const headers = { ...this.headers, ...((init.headers as Record<string, string> | undefined) ?? {}) };
    const { res, bodyText } = await this.request(url, { ...init, headers });
    if (!res.ok) throw new GitHubHttpError(`GitHub REST ${method} ${path} failed (${res.status}): ${bodyText}`, res.status);
    if (res.status === HTTP_STATUS_NO_CONTENT || !bodyText) return null as T;
    return JSON.parse(bodyText) as T;
  }

  async graphql<T = Record<string, unknown>>(query: string, variables: Record<string, unknown> = {}, extraHeaders: Record<string, string> = {}): Promise<T> {
    const body = JSON.stringify({ query, variables });
    const { res, bodyText } = await this.request(GITHUB_GRAPHQL_URL, { method: "POST", headers: { ...this.headers, ...extraHeaders }, body });
    let json: { data?: T; errors?: unknown } | null;
    try {
      json = bodyText ? (JSON.parse(bodyText) as { data?: T; errors?: unknown }) : null;
    } catch {
      throw new GitHubHttpError(`GitHub GraphQL error (${res.status}): ${bodyText.slice(0, MAX_GRAPHQL_ERROR_PREVIEW_CHARS)}`, res.status);
    }
    if (res.ok && json?.data && !json.errors) return json.data;
    throw new GitHubHttpError(`GitHub GraphQL error: ${JSON.stringify(json?.errors ?? json ?? bodyText)}`, res.status);
  }

  private async request(url: string, init: RequestInit): Promise<{ res: Response; bodyText: string }> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchFn(url, init);
      } catch (networkErr) {
        if (attempt >= this.maxRetries) throw networkErr;
        await this.sleepFn(computeRetryDelayMs(attempt, this.baseDelayMs, this.maxDelayMs, null, this.randomFn));
        continue;
      }
      const bodyText = res.status === HTTP_STATUS_NO_CONTENT ? "" : await res.text();
      if (res.ok || attempt >= this.maxRetries || !isRetryableStatus(res.status, bodyText)) return { res, bodyText };
      const delayMs = computeRetryDelayMs(attempt, this.baseDelayMs, this.maxDelayMs, res.headers.get("retry-after"), this.randomFn);
      console.warn(`[github-http] Transient HTTP ${res.status} (attempt ${attempt + 1}/${this.maxRetries + 1}); retrying in ${delayMs}ms...`);
      await this.sleepFn(delayMs);
    }
  }
}
