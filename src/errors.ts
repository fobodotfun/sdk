/** Where a call stands against the limit closest to running out (the answer's X-RateLimit-* headers). */
export interface RateLimit {
    /** Requests the window allows. */
    limit: number
    /** Requests left in it. */
    remaining: number
    /** Unix seconds the window ends. */
    resetAt: number
}

/** Every error this package throws. */
export class FoboError extends Error {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options)
        this.name = 'FoboError'
    }
}

/** The API answered with an error status. */
export class FoboApiError extends FoboError {
    /** The HTTP status: 400 a bad field, 401 the key, 403, 404, 409 a taken ticker, 413, 429 a limit, 5xx FOBO's side. */
    readonly status: number
    /** Seconds to wait before trying again (the Retry-After header); null when the answer names none. */
    readonly retryAfter: number | null
    /**
     * On 409, when the ticker frees up: unix seconds, or null for never. Undefined on every other error.
     */
    readonly freeAt: number | null | undefined
    /** The limit the answer's headers describe; null without them. */
    readonly rateLimit: RateLimit | null
    /** The answer's body as it was read: the parsed JSON, or its text when it isn't JSON. */
    readonly body: unknown

    constructor(status: number, message: string, details: { retryAfter: number | null, freeAt?: number | null, rateLimit: RateLimit | null, body: unknown }) {
        super(message)
        this.name = 'FoboApiError'
        this.status = status
        this.retryAfter = details.retryAfter
        this.freeAt = details.freeAt
        this.rateLimit = details.rateLimit
        this.body = details.body
    }

    /** A rate limit or a launch cap was reached: wait `retryAfter` seconds. */
    get isRateLimited(): boolean {
        return this.status === 429
    }
}

/** No answer came: the network failed. `cause` is what fetch threw. */
export class FoboConnectionError extends FoboError {
    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options)
        this.name = 'FoboConnectionError'
    }
}

/** No answer came within the client's `timeoutMs`. */
export class FoboTimeoutError extends FoboConnectionError {
    constructor(timeoutMs: number) {
        super(`No answer within ${timeoutMs} ms`)
        this.name = 'FoboTimeoutError'
    }
}
