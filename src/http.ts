import { FoboApiError, FoboConnectionError, FoboError, FoboTimeoutError, type RateLimit } from './errors'
import type { ApiErrorBody } from './types'
import { VERSION } from './version'

/*
 * One request to the partner API: the key, the timeout, the retries, the error mapping and the rate-limit headers. Every
 * method of the client (client.ts) goes through `request`.
 */

/** Where the API lives. */
export const DEFAULT_BASE_URL = 'https://fobo.fun/api/v1'
/** How long one attempt waits for its answer. */
export const DEFAULT_TIMEOUT_MS = 30_000
/** Attempts after the first. */
export const DEFAULT_MAX_RETRIES = 2
/** The longest a Retry-After is waited out; a longer one (a launch cap's) is thrown to the caller. */
export const DEFAULT_MAX_RETRY_AFTER_SECONDS = 60

/** The first wait between attempts with no Retry-After; it doubles each time. */
const BACKOFF_BASE_MS = 500
/** Statuses that say "not now" rather than "no": the origin or its proxy is briefly down. */
const TRANSIENT_STATUSES: readonly number[] = [502, 503, 504, 520, 521, 522, 523, 524]

/** What a client is made with. */
export interface FoboOptions {
    /**
     * A partner API key (console.fobo.fun). A secret: anyone who has it launches as you and spends your limits. Keep
     * it on your server, in an environment variable or a secret store. Never in a web page, a mobile or desktop app,
     * a public repository or a log. If one leaks, revoke it in the console and make another.
     */
    apiKey: string
    /** Default DEFAULT_BASE_URL. */
    baseUrl?: string
    /** Default DEFAULT_TIMEOUT_MS, per attempt. */
    timeoutMs?: number
    /**
     * Attempts after the first (default DEFAULT_MAX_RETRIES). A rate limit's 429 is waited out and tried again; a read
     * (GET) is also tried again after a network failure, a timeout or a transient 5xx. A POST is never sent twice
     * unless FOBO refused it with 429 before doing anything. 0 switches retries off.
     */
    maxRetries?: number
    /** The longest Retry-After that is waited out (default DEFAULT_MAX_RETRY_AFTER_SECONDS); past it the error is thrown. */
    maxRetryAfterSeconds?: number
    /** The fetch to use (default: the runtime's own). */
    fetch?: typeof globalThis.fetch
}

/** A query's values: left out when undefined, lists joined by commas. */
export type Query = Record<string, string | number | boolean | readonly string[] | undefined>

/** One call. */
export interface RequestOptions {
    query?: Query
    /** A JSON body (an object) or a form. */
    body?: Record<string, unknown> | FormData
    /** Stops the call, its waits included. */
    signal?: AbortSignal
}

interface Settings {
    apiKey: string
    baseUrl: string
    timeoutMs: number
    maxRetries: number
    maxRetryAfterSeconds: number
    fetch: typeof globalThis.fetch
}

/** A whole number of at least `min` from an option, or its default. @throws FoboError for anything else */
function wholeOption(name: string, value: number | undefined, fallback: number, min: number): number {
    if (value === undefined) return fallback
    if (!Number.isInteger(value) || value < min) throw new FoboError(`${name} must be a whole number of at least ${min}`)
    return value
}

/** What a client made in a web page is told: a key in a page is a key anyone can read. */
export const BROWSER_REFUSAL = 'This package is for servers only. An API key in a web page or an app can be read by anyone who opens it, and whoever has it launches as you. Call FOBO from your backend and send your page only what it needs.'

/** Whether this is a web page (a window with a document): never a server, a Worker, Deno or Bun. */
const isBrowserPage = (): boolean => {
    const scope = globalThis as { window?: unknown, document?: unknown }
    return typeof scope.window !== 'undefined' && typeof scope.document !== 'undefined'
}

/**
 * The settings a client runs on.
 * @throws FoboError in a web page (BROWSER_REFUSAL), for a missing key or fetch, or an option it can't take
 */
export function readSettings(options: FoboOptions): Settings {
    // before anything else: a key must never be built into a page, and the API sends no CORS headers to one anyway
    if (isBrowserPage()) throw new FoboError(BROWSER_REFUSAL)
    if (!options || typeof options.apiKey !== 'string' || !options.apiKey.trim()) throw new FoboError('apiKey is required: make one on console.fobo.fun')
    const fetcher = options.fetch ?? globalThis.fetch
    if (typeof fetcher !== 'function') throw new FoboError('This runtime has no fetch: pass one as `fetch`')
    return {
        apiKey: options.apiKey.trim(),
        baseUrl: (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, ''),
        timeoutMs: wholeOption('timeoutMs', options.timeoutMs, DEFAULT_TIMEOUT_MS, 1),
        maxRetries: wholeOption('maxRetries', options.maxRetries, DEFAULT_MAX_RETRIES, 0),
        maxRetryAfterSeconds: wholeOption('maxRetryAfterSeconds', options.maxRetryAfterSeconds, DEFAULT_MAX_RETRY_AFTER_SECONDS, 0),
        // called bare: a browser's fetch refuses any other `this`
        fetch: (input, init) => fetcher(input, init),
    }
}

/** A call's URL: the base, the path, and the query's set values. */
export function buildUrl(baseUrl: string, path: string, query: Query = {}): string {
    const params = new URLSearchParams()
    for (const [name, value] of Object.entries(query)) {
        if (value === undefined) continue
        params.set(name, typeof value === 'object' ? value.join(',') : String(value))
    }
    const search = params.toString()
    return `${baseUrl}${path}${search ? `?${search}` : ''}`
}

/** A whole number from a header; null when it is absent or isn't one. */
function wholeHeader(headers: Headers, name: string): number | null {
    const raw = headers.get(name)
    return raw !== null && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : null
}

/** The limit an answer's X-RateLimit-* headers describe; null without all three. */
export function readRateLimit(headers: Headers): RateLimit | null {
    const limit = wholeHeader(headers, 'x-ratelimit-limit')
    const remaining = wholeHeader(headers, 'x-ratelimit-remaining')
    const resetAt = wholeHeader(headers, 'x-ratelimit-reset')
    return limit === null || remaining === null || resetAt === null ? null : { limit, remaining, resetAt }
}

/** An answer's body: its JSON, or its text when it isn't JSON (a proxy's error page). */
async function readBody(res: Response): Promise<unknown> {
    const text = await res.text()
    try {
        return JSON.parse(text)
    } catch {
        // not JSON: the caller gets the text
        return text
    }
}

const isErrorBody = (body: unknown): body is ApiErrorBody => typeof body === 'object' && body !== null && typeof (body as ApiErrorBody).error === 'string'

/** The error an answer with an error status is thrown as. */
function apiError(res: Response, body: unknown): FoboApiError {
    const known = isErrorBody(body) ? body : null
    return new FoboApiError(res.status, known ? known.error : `HTTP ${res.status}`, {
        retryAfter: wholeHeader(res.headers, 'retry-after') ?? known?.retryAfter ?? null,
        freeAt: res.status === 409 ? known?.freeAt ?? null : undefined,
        rateLimit: readRateLimit(res.headers),
        body,
    })
}

/** Waits, or ends early with the signal's reason. */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason)
        const onAbort = () => {
            clearTimeout(timer)
            reject(signal?.reason)
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, ms)
        signal?.addEventListener('abort', onAbort, { once: true })
    })
}

/** One attempt. @throws FoboApiError an error status, FoboTimeoutError, FoboConnectionError; the caller's own abort as it is */
async function attempt(settings: Settings, method: 'GET' | 'POST', url: string, options: RequestOptions): Promise<{ data: unknown, rateLimit: RateLimit | null }> {
    const timeout = new AbortController()
    const onAbort = () => timeout.abort(options.signal?.reason)
    if (options.signal?.aborted) throw options.signal.reason
    options.signal?.addEventListener('abort', onAbort, { once: true })
    let isTimedOut = false
    const timer = setTimeout(() => {
        isTimedOut = true
        timeout.abort()
    }, settings.timeoutMs)
    try {
        const headers: Record<string, string> = { Authorization: `Bearer ${settings.apiKey}`, Accept: 'application/json', 'User-Agent': `fobo-sdk/${VERSION}` }
        let body: string | FormData | undefined
        if (options.body instanceof FormData) {
            // no Content-Type: fetch writes the form's own, with its boundary
            body = options.body
        } else if (options.body) {
            headers['Content-Type'] = 'application/json'
            body = JSON.stringify(options.body)
        }
        const res = await settings.fetch(url, { method, headers, body, signal: timeout.signal })
        const data = await readBody(res)
        if (!res.ok) throw apiError(res, data)
        return { data, rateLimit: readRateLimit(res.headers) }
    } catch (err) {
        if (err instanceof FoboError) throw err
        if (isTimedOut) throw new FoboTimeoutError(settings.timeoutMs)
        // the caller stopped it: theirs to see as they threw it
        if (options.signal?.aborted) throw err
        throw new FoboConnectionError(`Could not reach ${new URL(url).host}: ${(err as Error).message}`, { cause: err })
    } finally {
        clearTimeout(timer)
        options.signal?.removeEventListener('abort', onAbort)
    }
}

/**
 * How long to wait before another attempt, in ms; null when the error is final. A 429 with a Retry-After the client
 * waits out is safe for every method (FOBO refused before doing anything). Anything else is tried again only for a
 * read: a POST that may have been taken is never sent twice.
 */
export function retryDelayMs(err: unknown, method: 'GET' | 'POST', tried: number, settings: Pick<Settings, 'maxRetries' | 'maxRetryAfterSeconds'>): number | null {
    if (tried >= settings.maxRetries) return null
    const backoff = BACKOFF_BASE_MS * 2 ** tried
    if (err instanceof FoboApiError) {
        const isTransient = method === 'GET' && TRANSIENT_STATUSES.includes(err.status)
        if (err.status !== 429 && !isTransient) return null
        // a 429 with no Retry-After names no window: not waited blind
        if (err.retryAfter === null) return isTransient ? backoff : null
        return err.retryAfter <= settings.maxRetryAfterSeconds ? err.retryAfter * 1000 : null
    }
    return method === 'GET' && err instanceof FoboConnectionError ? backoff : null
}

/**
 * A call to the API, tried again as retryDelayMs allows.
 * @param path under the base URL, e.g. "/tokens"
 * @returns the answer's JSON and the limit its headers describe
 * @throws FoboApiError, FoboConnectionError, FoboTimeoutError
 */
export async function request(settings: Settings, method: 'GET' | 'POST', path: string, options: RequestOptions = {}): Promise<{ data: unknown, rateLimit: RateLimit | null }> {
    const url = buildUrl(settings.baseUrl, path, options.query)
    for (let tried = 0; ; tried++) {
        try {
            return await attempt(settings, method, url, options)
        } catch (err) {
            const wait = retryDelayMs(err, method, tried, settings)
            if (wait === null) throw err
            await sleep(wait, options.signal)
        }
    }
}

export type { Settings }
