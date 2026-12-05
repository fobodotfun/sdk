import { FoboApiError, FoboError, type RateLimit } from './errors'
import { readSettings, request, type FoboOptions, type Query, type RequestOptions, type Settings } from './http'
import {
    PAGE_LIMIT_MAX,
    TOKENS_SKIP_MAX,
    type CandlesParams,
    type Earnings,
    type HoldersParams,
    type LockInput,
    type Pair,
    type PreparedLaunch,
    type PreparedLock,
    type ThesesParams,
    type Thesis,
    type ThesisPage,
    type TickerCheck,
    type Token,
    type TokenCandles,
    type TokenFloor,
    type TokenHolders,
    type TokenLinks,
    type TokenListParams,
    type TokenPage,
    type TokenTrade,
    type TokenTrades,
    type TokenWarnings,
    type TradesParams,
    type VestMonths,
} from './types'

/*
 * The partner API as methods: new Fobo({ apiKey }), then fobo.tokens.list(), fobo.launches.create(), and so on. Each
 * method is one endpoint, its answer typed (types.ts) and handed over unchanged. Nothing is checked here that FOBO
 * checks: a wrong field comes back as its FoboApiError, with FOBO's own words.
 */

/** Stops a call, its retries and their waits included. */
export interface CallOptions {
    signal?: AbortSignal
}

/** A launch's picture: a File or Blob with its type, or raw bytes (PNG, JPG, WEBP or GIF: the type is read from them). */
export type LaunchImage = Blob | Uint8Array | ArrayBuffer

/** What a launch may ask. */
export interface LaunchInput {
    /** The wallet that will send the launch: the coin and its creator fees are theirs. */
    creator: string
    /** The coin's name, used exactly as sent. */
    name: string
    /** Uppercase letters or digits, without $, used exactly as sent. Check it first: tickers.check(). */
    ticker: string
    /** A pair's key or address (pairs.list()). */
    pair: string
    /** An initial buy for the creator, in whole tokens. */
    devBuyTokens?: number
    /** Months the initial buy vests over; only with a buy. */
    vestMonths?: VestMonths
    description?: string
    /** Handles or URLs. `x` and `website` must be ones the creator's wallet proved on FOBO. */
    links?: TokenLinks
    image?: LaunchImage
}

/** The types a picture's first bytes say it is. */
const IMAGE_SIGNATURES: readonly { type: string, extension: string, bytes: readonly number[], offset: number }[] = [
    { type: 'image/png', extension: 'png', bytes: [0x89, 0x50, 0x4e, 0x47], offset: 0 },
    { type: 'image/jpeg', extension: 'jpg', bytes: [0xff, 0xd8, 0xff], offset: 0 },
    { type: 'image/gif', extension: 'gif', bytes: [0x47, 0x49, 0x46, 0x38], offset: 0 },
    // RIFF....WEBP
    { type: 'image/webp', extension: 'webp', bytes: [0x57, 0x45, 0x42, 0x50], offset: 8 },
]

/**
 * A launch's picture as the form sends it: a file with its type and a name. FOBO takes the type from the file, so raw
 * bytes get theirs from their first bytes here.
 * @throws FoboError for bytes that are none of PNG, JPG, WEBP or GIF
 */
export function imageFile(image: LaunchImage): { file: Blob, name: string } {
    if (image instanceof Blob) {
        const named = (image as Blob & { name?: unknown }).name
        return { file: image, name: typeof named === 'string' && named ? named : 'image' }
    }
    const bytes = image instanceof Uint8Array ? image : new Uint8Array(image)
    const found = IMAGE_SIGNATURES.find((s) => s.bytes.every((byte, i) => bytes[s.offset + i] === byte))
    if (!found) throw new FoboError('image must be a PNG, JPG, WEBP or GIF')
    // a copy on its own buffer: a view's bytes alone, and never a SharedArrayBuffer's
    return { file: new Blob([new Uint8Array(bytes)], { type: found.type }), name: `image.${found.extension}` }
}

/** A launch as POST /launches takes it: a multipart form. @throws FoboError for a picture it can't name */
export function launchForm(input: LaunchInput): FormData {
    const form = new FormData()
    form.set('creator', input.creator)
    form.set('name', input.name)
    form.set('ticker', input.ticker)
    form.set('pair', input.pair)
    if (input.devBuyTokens !== undefined) form.set('devBuyTokens', String(input.devBuyTokens))
    if (input.vestMonths !== undefined) form.set('vestMonths', String(input.vestMonths))
    if (input.description !== undefined) form.set('description', input.description)
    if (input.links !== undefined) form.set('links', JSON.stringify(input.links))
    if (input.image !== undefined) {
        const { file, name } = imageFile(input.image)
        form.set('image', file, name)
    }
    return form
}

const segment = (value: string): string => encodeURIComponent(value)

/**
 * The partner API's client. One per key; safe to share across requests. For your backend only: the key is a secret, so
 * a client is never made in a web page (it throws there) or shipped inside an app.
 */
export class Fobo {
    readonly pairs: Pairs
    readonly tokens: Tokens
    readonly tickers: Tickers
    readonly theses: Theses
    readonly launches: Launches
    readonly locks: Locks
    readonly earnings: EarningsApi
    #settings: Settings
    #rateLimit: RateLimit | null = null

    /** @throws FoboError in a web page, without an apiKey, or for an option it can't take */
    constructor(options: FoboOptions) {
        this.#settings = readSettings(options)
        this.pairs = new Pairs(this)
        this.tokens = new Tokens(this)
        this.tickers = new Tickers(this)
        this.theses = new Theses(this)
        this.launches = new Launches(this)
        this.locks = new Locks(this)
        this.earnings = new EarningsApi(this)
    }

    /** Where the last answer stood against the limit closest to running out; null before the first answer that says. */
    get rateLimit(): RateLimit | null {
        return this.#rateLimit
    }

    /**
     * Any endpoint, for one this version has no method for.
     * @param path under the base URL, e.g. "/tokens"
     * @returns the answer's JSON
     * @throws FoboApiError, FoboConnectionError, FoboTimeoutError
     */
    async request<T = unknown>(method: 'GET' | 'POST', path: string, options: RequestOptions = {}): Promise<T> {
        try {
            const { data, rateLimit } = await request(this.#settings, method, path, options)
            if (rateLimit) this.#rateLimit = rateLimit
            return data as T
        } catch (err) {
            if (err instanceof FoboApiError && err.rateLimit) this.#rateLimit = err.rateLimit
            throw err
        }
    }
}

/** A group of endpoints on a client. */
class Resource {
    constructor(protected readonly client: Fobo) {}

    protected read<T>(path: string, query: Query | undefined, call: CallOptions | undefined): Promise<T> {
        return this.client.request<T>('GET', path, { query, signal: call?.signal })
    }
}

class Pairs extends Resource {
    /** The pairs a launch can use now, in the launch form's order. */
    async list(call?: CallOptions): Promise<Pair[]> {
        return (await this.read<{ pairs: Pair[] }>('/pairs', undefined, call)).pairs
    }
}

class Tokens extends Resource {
    /** A page of coins: every coin, a search, one pair's, or your own launches. */
    list(params: TokenListParams = {}, call?: CallOptions): Promise<TokenPage> {
        const { q, mine, pair, sort, limit, skip } = params
        return this.read('/tokens', { q, mine, pair, sort, limit, skip }, call)
    }

    /**
     * Every coin a list matches, page after page (PAGE_LIMIT_MAX a page unless `limit` says less), until the list ends
     * or TOKENS_SKIP_MAX is reached.
     */
    async *iterate(params: Omit<TokenListParams, 'skip'> = {}, call?: CallOptions): AsyncGenerator<Token, void, undefined> {
        const limit = params.limit ?? PAGE_LIMIT_MAX
        for (let skip = 0; skip <= TOKENS_SKIP_MAX; skip += limit) {
            const page = await this.list({ ...params, limit, skip }, call)
            yield* page.items
            if (page.items.length < limit || skip + page.items.length >= page.total) return
        }
    }

    /** One coin. @throws FoboApiError 404 when it isn't a FOBO coin */
    get(address: string, call?: CallOptions): Promise<Token> {
        return this.read(`/tokens/${segment(address)}`, undefined, call)
    }

    /** A coin's floor and price. @throws FoboApiError 404 when it isn't a FOBO coin */
    floor(address: string, call?: CallOptions): Promise<TokenFloor> {
        return this.read(`/tokens/${segment(address)}/floor`, undefined, call)
    }

    /**
     * A coin's candles, oldest first, with its floor in each and its floor now: in USD at today's rate by default, or
     * at each candle's own (`unit: 'usd_historical'`), or in the pair (`unit: 'quote'`); per token, or as market cap
     * (`measure: 'mcap'`). A heavy read. @throws FoboApiError 404 when it isn't a FOBO coin
     */
    candles(address: string, params: CandlesParams = {}, call?: CallOptions): Promise<TokenCandles> {
        const { tf, from, to, limit, unit, measure } = params
        return this.read(`/tokens/${segment(address)}/candles`, { tf, from, to, limit, unit, measure }, call)
    }

    /** A coin's risk warnings, strongest first. A heavy read. @throws FoboApiError 404 when it isn't a FOBO coin */
    warnings(address: string, call?: CallOptions): Promise<TokenWarnings> {
        return this.read(`/tokens/${segment(address)}/warnings`, undefined, call)
    }

    /** A page of a coin's holders, biggest first. @throws FoboApiError 404 when it isn't a FOBO coin */
    holders(address: string, params: HoldersParams = {}, call?: CallOptions): Promise<TokenHolders> {
        return this.read(`/tokens/${segment(address)}/holders`, { limit: params.limit, skip: params.skip }, call)
    }

    /** A page of a coin's trades, newest first. @throws FoboApiError 404 when it isn't a FOBO coin */
    trades(address: string, params: TradesParams = {}, call?: CallOptions): Promise<TokenTrades> {
        return this.read(`/tokens/${segment(address)}/trades`, { limit: params.limit, before: params.before }, call)
    }

    /** A coin's trades from the newest back to its first, page after page (PAGE_LIMIT_MAX a page unless `limit` says less). */
    async *iterateTrades(address: string, params: Pick<TradesParams, 'limit'> = {}, call?: CallOptions): AsyncGenerator<TokenTrade, void, undefined> {
        const limit = params.limit ?? PAGE_LIMIT_MAX
        let before: string | undefined
        do {
            const page = await this.trades(address, { limit, before }, call)
            yield* page.trades
            before = page.next ?? undefined
        } while (before)
    }
}

class Tickers extends Resource {
    /**
     * Whether a ticker can launch now, as the launch form checks it (launches.create() checks again).
     * @param params creator: the wallet it would launch for (its own reservation doesn't count against it)
     */
    check(ticker: string, params: { creator?: string } = {}, call?: CallOptions): Promise<TickerCheck> {
        return this.read(`/tickers/${segment(ticker)}`, { creator: params.creator }, call)
    }
}

class Theses extends Resource {
    /** A page of the theses written on FOBO: every coin's or the listed coins', everyone's or one author's. */
    list(params: ThesesParams = {}, call?: CallOptions): Promise<ThesisPage> {
        const { tokens, author, sort, limit, cursor } = params
        return this.read('/theses', { tokens, author, sort, limit, cursor }, call)
    }

    /** Every thesis a list matches, page after page (PAGE_LIMIT_MAX a page unless `limit` says less). */
    async *iterate(params: Omit<ThesesParams, 'cursor'> = {}, call?: CallOptions): AsyncGenerator<Thesis, void, undefined> {
        const limit = params.limit ?? PAGE_LIMIT_MAX
        let cursor: string | undefined
        do {
            const page = await this.list({ ...params, limit, cursor }, call)
            yield* page.items
            cursor = page.next ?? undefined
        } while (cursor)
    }
}

class Launches extends Resource {
    /**
     * A launch for one creator's wallet, checked as FOBO's own launch form checks it. Nothing is sent: the creator's
     * wallet sends `approve` first when it isn't null, then `tx` before `deadline`.
     * @throws FoboApiError 400 a field, the picture, an unproved link or a closed pair; 409 a taken ticker (`freeAt`);
     *   429 your launch cap (`retryAfter`); 503 launches are paused
     */
    create(input: LaunchInput, call?: CallOptions): Promise<PreparedLaunch> {
        return this.client.request('POST', '/launches', { body: launchForm(input), signal: call?.signal })
    }
}

class Locks extends Resource {
    /**
     * A HoodLock lock or vesting schedule of a creator's own coin. Nothing is sent: the creator's wallet sends `approve`
     * first when it isn't null, then `tx` within a few minutes.
     * @throws FoboApiError 400 a field; 403 `creator` isn't the coin's creator; 404 no such coin; 429; 502 HoodLock failed
     */
    create(input: LockInput, call?: CallOptions): Promise<PreparedLock> {
        const { token, creator, kind, months, amount } = input
        return this.client.request('POST', '/hoodlock', { body: { token, creator, kind, months, amount: amount.toString() }, signal: call?.signal })
    }
}

class EarningsApi extends Resource {
    /**
     * Your share of the protocol's fees on the coins launched through you.
     * @returns null for a partner that has never had a fee share (the API answers it as an unknown path)
     * @throws FoboApiError 503 until payouts are set up
     */
    async get(call?: CallOptions): Promise<Earnings | null> {
        try {
            return await this.read<Earnings>('/earnings', undefined, call)
        } catch (err) {
            if (err instanceof FoboApiError && err.status === 404) return null
            throw err
        }
    }
}

export type { Pairs, Tokens, Tickers, Theses, Launches, Locks, EarningsApi }
