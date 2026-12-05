/*
 * The partner API's contract (https://fobo.fun/api/v1): every answer's shape and what each request may ask. One source
 * for both sides: the site answers in these types (apps/web lib/partnerTokenRules.ts, partnerThesisRules.ts,
 * partnerLaunch.ts, hoodlockPrepare.ts, partnerPayouts.ts), and the client hands them to the caller unchanged.
 *
 * Amounts and prices are decimal strings, never floats: "0.0000012" stays exact. Times are unix seconds. Addresses in
 * answers are lowercase.
 */

/** The most rows one page answers (tokens, holders, trades, theses). */
export const PAGE_LIMIT_MAX = 100
/** The rows a page answers when no limit is asked. */
export const PAGE_LIMIT_DEFAULT = 20
/** The deepest a token list pages (skip): past it, narrow with q, pair or mine. */
export const TOKENS_SKIP_MAX = 10_000
/** The most tokens one theses request filters by. */
export const THESES_TOKENS_MAX = 50

/** The orders tokens are listed in: newest launched, biggest market cap, most USD volume in the last 24 hours. */
export const TOKEN_LIST_SORTS = ['newest', 'mcap', 'volume'] as const
export type TokenListSort = (typeof TOKEN_LIST_SORTS)[number]

/** The orders theses are listed in, by when they were posted. */
export const THESIS_LIST_SORTS = ['newest', 'oldest'] as const
export type ThesisListSort = (typeof THESIS_LIST_SORTS)[number]

/** The kinds of link a coin can carry. */
export const LINK_KINDS = ['x', 'telegram', 'discord', 'github', 'website'] as const
export type LinkKind = (typeof LINK_KINDS)[number]
/** A coin's links by kind. In answers: https URLs. In a launch: handles or URLs. */
export type TokenLinks = Partial<Record<LinkKind, string>>

/** Months a launch's initial buy can vest over; 0 is no vesting. */
export const VEST_MONTHS = [0, 1, 3, 6, 12] as const
export type VestMonths = (typeof VEST_MONTHS)[number]

/** Months a HoodLock lock or vesting schedule can run. */
export const LOCK_MONTHS = [1, 3, 6, 12] as const
export type LockMonths = (typeof LOCK_MONTHS)[number]

/** lock: everything unlocks at the end. vest: released bit by bit until the end. */
export const LOCK_KINDS = ['lock', 'vest'] as const
export type LockKind = (typeof LOCK_KINDS)[number]

/** A warning's code. */
export const WARNING_CODES = [
    'launchCluster', 'insiders', 'linked', 'creatorSold', 'automated', 'paddedHolders', 'creatorHistory', 'concentrated',
    'creatorHeavy', 'lowActivity', 'unverifiedLinks',
] as const
export type WarningCode = (typeof WARNING_CODES)[number]

/** info: a fact, not a risk. caution: worth a look. warning: a strong signal. */
export const WARNING_LEVELS = ['info', 'caution', 'warning'] as const
export type WarningLevel = (typeof WARNING_LEVELS)[number]

/** A coin's risk read as one word: the strongest level among its warnings, 'clear' for none above info. */
export const WARNING_RATINGS = ['clear', 'caution', 'warning'] as const
export type WarningRating = (typeof WARNING_RATINGS)[number]

// ---------------------------------------------------------------------------------------------------------------------
// GET /pairs

/** A pair a launch can use. */
export interface Pair {
    /** Short stable id ("eth", "fobo", "usdg"): what a launch's `pair` takes. */
    key: string
    symbol: string
    /** Lowercase; 0x0…0 for ETH. */
    address: string
    decimals: number
    /** Its logo as the site shows it, a full URL. */
    image: string | null
    /** USD per whole unit now; null while unpriced. */
    priceUsd: string | null
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /tokens, /tokens/{address}

/** A coin (one shape for the list and the single coin). */
export interface Token {
    /** Lowercase. */
    address: string
    name: string
    ticker: string
    /** Its picture as the site shows it, a full URL; null for none. */
    image: string | null
    description: string | null
    /** Its links by kind (x, telegram, discord, github, website): https URLs. */
    links: TokenLinks
    /** The creator now (the pool's creator: a coin launched from X shows its poster's wallet once claimed). */
    creator: string
    pair: { key: string, symbol: string, address: string }
    /** Unix seconds. */
    launchedAt: number
    /** USD per token: the market cap over the 1B minted. */
    priceUsd: string
    /** The pool's price, in the pair per token. */
    priceQuote: string
    /** The price × the 1B minted (fully diluted: burns don't lower it), in USD. */
    mcapUsd: string
    /** The floor's price in USD (the floor's price in the pair at the pair's USD price now). */
    floorPriceUsd: string
    /** The market cap the floor holds: the floor's USD price × the 1B minted. */
    floorMcapUsd: string
    /** The pair held in the floor band, in whole units of the pair; null before the first raise. */
    floorQuote: string | null
    /** USD volume of the last 24 hours (every swap's gross value; FoboBurner's buybacks left out). */
    volume24hUsd: string
    /** The USD price's change over the last 24 hours, in percent (12.3 = +12.3%); null without a price a day ago. */
    change24hPct: string | null
    /** Wallets holding it (the pool, the hook and burn addresses left out). */
    holders: number
    /** It carries the site's seal: $FOBO, or a verified token. */
    isVerified: boolean
    /** It was launched through the calling partner. */
    isYours: boolean
}

/** What a token list may ask. */
export interface TokenListParams {
    /** A search: a name, a ticker (with or without $) or an address prefix, any case. A heavy read. */
    q?: string
    /** Only the coins launched through you. */
    mine?: boolean
    /** Only coins on this pair: its key or address (pairs.list()). */
    pair?: string
    /** Default 'newest'. 'mcap' and 'volume' are heavy reads. */
    sort?: TokenListSort
    /** 1 to PAGE_LIMIT_MAX; default PAGE_LIMIT_DEFAULT. */
    limit?: number
    /** Rows to skip, up to TOKENS_SKIP_MAX. */
    skip?: number
}

/** A page of a token list. */
export interface TokenPage {
    items: Token[]
    /** Every coin the request matches, not only this page's. */
    total: number
    limit: number
    skip: number
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /tokens/{address}/floor

/** A coin's floor and price, small for aggregators. */
export interface TokenFloor {
    address: string
    ticker: string
    pair: { symbol: string, address: string }
    /** The floor's price per token: in the pair (the hook's floor), and in USD. */
    floorPrice: { quote: string, usd: string }
    floorMcapUsd: string
    /** The pair held in the floor band, whole units; null before the first raise. */
    floorQuote: string | null
    priceUsd: string
    mcapUsd: string
    /** How far the price is above the floor, in percent (0 on the floor); null without a known floor. */
    aboveFloorPct: string | null
    /** Unix seconds the figures were read. */
    updatedAt: number
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /tokens/{address}/candles

/** A candle's length: one minute to one day. */
export const CANDLE_TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const
export type CandleTimeframe = (typeof CANDLE_TIMEFRAMES)[number]

/**
 * What a candle's prices and floor are in. `usd`: USD at the pair's USD price now, one rate for the whole series (the
 * floor line never dips). `usd_historical`: USD at the pair's USD price at each candle's time (the floor's USD value
 * dips when the pair's does). `quote`: the pair itself (ETH, $FOBO, USDG…), where the floor never goes down.
 */
export const CANDLE_UNITS = ['usd', 'usd_historical', 'quote'] as const
export type CandleUnit = (typeof CANDLE_UNITS)[number]

/** What a candle measures: the price of one token, or the market cap (the price × the 1B minted). */
export const CANDLE_MEASURES = ['price', 'mcap'] as const
export type CandleMeasure = (typeof CANDLE_MEASURES)[number]

/** The most candles one request answers, and the default. */
export const CANDLES_LIMIT_MAX = 1000
export const CANDLES_LIMIT_DEFAULT = 500

/** What a candles request may ask. */
export interface CandlesParams {
    /** Default '15m'. */
    tf?: CandleTimeframe
    /** Unix seconds: the first candle's time at the earliest. Default: `limit` candles before `to`. */
    from?: number
    /** Unix seconds: the last candle's time at the latest. Default: now. */
    to?: number
    /** 1 to CANDLES_LIMIT_MAX; default CANDLES_LIMIT_DEFAULT. The latest ones in the window. */
    limit?: number
    /** Default 'usd'. */
    unit?: CandleUnit
    /** Default 'price'. */
    measure?: CandleMeasure
}

/** One candle, in the answer's unit and measure. Null where a USD value isn't known. */
export interface TokenCandle {
    /** Unix seconds: the candle's start. */
    t: number
    o: string | null
    h: string | null
    l: string | null
    c: string | null
    /** Volume, tax included: in the pair for unit 'quote', else USD at each candle's own time (never revalued). */
    v: string | null
    /** Trades in the candle. */
    n: number
    /** The floor at the candle's close (the latest candle: the floor now). Null when unknown. */
    f: string | null
}

/** A coin's candles, oldest first, with its floor now in the same unit and measure. */
export interface TokenCandles {
    address: string
    ticker: string
    pair: { symbol: string, address: string }
    tf: CandleTimeframe
    unit: CandleUnit
    measure: CandleMeasure
    /** USD per unit of the pair the candles are valued at, for unit 'usd'; null for the others or when unknown. */
    quoteUsd: string | null
    /** The floor now (as GET /tokens/{address}/floor answers it), in the same unit and measure; null when unknown. */
    floor: string | null
    candles: TokenCandle[]
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /tokens/{address}/warnings

/** One of a coin's warnings. */
export interface TokenWarning {
    code: WarningCode
    level: WarningLevel
    /** The chip's words, in English. */
    title: string
    /** What was seen and how, in English: one to three sentences. */
    text: string
}

/** A coin's risk read: its warnings, strongest first, and the strongest level among them. */
export interface TokenWarnings {
    address: string
    rating: WarningRating
    warnings: TokenWarning[]
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /tokens/{address}/holders

/** What a holders page may ask. */
export interface HoldersParams {
    /** 1 to PAGE_LIMIT_MAX; default PAGE_LIMIT_DEFAULT. */
    limit?: number
    skip?: number
}

/** One holder. */
export interface TokenHolder {
    /** 1 for the biggest. */
    rank: number
    /** Lowercase. */
    address: string
    /** Whole tokens held. */
    balance: string
    /** Share of the 1B supply, in percent (1.5 = 1.5%). */
    sharePct: string
    valueUsd: string
}

/** A page of a coin's holders, biggest first. */
export interface TokenHolders {
    address: string
    /** Wallets holding it (the pool, the hook and burn addresses left out). */
    holderCount: number
    holders: TokenHolder[]
    limit: number
    skip: number
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /tokens/{address}/trades

/** What a trades page may ask. */
export interface TradesParams {
    /** 1 to PAGE_LIMIT_MAX; default PAGE_LIMIT_DEFAULT. */
    limit?: number
    /** The page before's `next`: the trades older than it. */
    before?: string
}

/** One trade. */
export interface TokenTrade {
    side: 'buy' | 'sell'
    /** Whole tokens bought or sold. */
    tokenAmount: string
    /** The pair paid or received, whole units, the tax included (null when unknown). */
    quoteAmount: string | null
    /** USD value, the tax included. */
    usd: string
    /** USD per token right after the trade (0 when unknown). */
    priceUsd: string
    /** The pair per token right after the trade (0 when unknown). */
    priceQuote: string
    /** The trading wallet, lowercase. */
    wallet: string
    txHash: string
    /** Unix seconds. */
    time: number
}

/** A page of a coin's trades, newest first, and the `before` of the page after it (null at the end). */
export interface TokenTrades {
    address: string
    trades: TokenTrade[]
    next: string | null
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /tickers/{ticker}

/** Whether a ticker can launch now. */
export interface TickerCheck {
    ticker: string
    isAvailable: boolean
    /** Why not, in English; null when it is available. */
    reason: string | null
    /** Unix seconds it frees up; null when available, or when it never does. */
    freeAt: number | null
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /theses

/** What a theses page may ask. */
export interface ThesesParams {
    /** Only theses about these coins (addresses, at most THESES_TOKENS_MAX); every coin when left out. */
    tokens?: readonly string[]
    /** Only this author's: a wallet address or a FOBO username. */
    author?: string
    /** Default 'newest'. */
    sort?: ThesisListSort
    /** 1 to PAGE_LIMIT_MAX; default PAGE_LIMIT_DEFAULT. */
    limit?: number
    /** The page before's `next`. */
    cursor?: string
}

/** One thesis. */
export interface Thesis {
    id: number
    /** The token it is about, lowercase. */
    token: string
    text: string
    /** Unix seconds it was posted. */
    createdAt: number
    author: {
        /** Lowercase. */
        address: string
        /** Their FOBO username; null when they set none. */
        username: string | null
        /** The X handle they proved they own, without @; null for none. */
        xHandle: string | null
    }
    /** Its one picture; null without. */
    image: { url: string, width: number, height: number } | null
    /** The token's market cap when it was posted, USD; null when unknown. */
    mcapUsd: string | null
    /** The author's position in the token now, USD; null when they never held it, or when unknown. */
    positionUsd: string | null
    /** Replies under it on FOBO. */
    replyCount: number
    /** Where it shows on fobo.fun. */
    url: string
}

/** A page of theses, and the `cursor` of the page after it (null at the end). */
export interface ThesisPage {
    items: Thesis[]
    next: string | null
}

// ---------------------------------------------------------------------------------------------------------------------
// POST /launches

/** A launch's LaunchParams (FoboFactory.launch), for a server that builds the call itself; amounts as decimal strings. */
export interface LaunchParams {
    name: string
    ticker: string
    metadataURI: string
    salt: string
    quote: string
    devBuyTokens: string
    devBuyMaxCost: string
    tickStart: number
    deadline: number
    signature: string
    vestMonths: number
}

/** A launch, ready for the creator's wallet to send. */
export interface PreparedLaunch {
    /** The address the coin deploys at, lowercase. */
    token: string
    /** The only wallet that can send it, lowercase. */
    creator: string
    /** The chain to send it on. */
    chainId: number
    /** The launch transaction. `value` is wei as a decimal string: the launch fee, plus an initial buy paid in ETH. */
    tx: { to: string, data: string, value: string }
    /**
     * A transaction the creator's wallet sends BEFORE `tx`, or null: an initial buy paid in a pair other than ETH lets
     * FOBO's factory take exactly its cost.
     */
    approve: { to: string, data: string } | null
    /** What the initial buy costs, exactly: `currency` is what it is paid in (0x0…0 for ETH), `amount` its smallest unit. 0 without a buy. */
    devBuy: { currency: string, amount: string }
    params: LaunchParams
    /** Unix seconds: send `tx` before it. After it, ask for the launch again. */
    deadline: number
    /** Market cap in USD the coin starts at. */
    startMcapUsd: number
}

// ---------------------------------------------------------------------------------------------------------------------
// POST /hoodlock

/** What a HoodLock lock or vesting schedule may ask. */
export interface LockInput {
    /** The coin's address. */
    token: string
    /** The coin's creator: the wallet that will send it. */
    creator: string
    kind: LockKind
    months: LockMonths
    /** How much, in the coin's smallest unit: a bigint, or its decimal string. */
    amount: bigint | string
}

/** What a prepared lock does. */
export interface LockPlan {
    kind: LockKind
    token: string
    /** In the token's smallest unit, as a decimal string. */
    amount: string
    /** The creator's wallet: the lock's owner, or the schedule's beneficiary. */
    owner: string
    /** When a schedule starts releasing (unix seconds); a lock's moment of asking. */
    start: number
    /** When a lock unlocks, or a schedule has released everything (unix seconds). */
    end: number
}

/** A HoodLock lock or vesting schedule, ready for the creator's wallet to send. */
export interface PreparedLock {
    /** The transaction. `value` is HoodLock's fee, wei as a decimal string. */
    tx: { to: string, data: string, value: string, chainId: number }
    plan: LockPlan
    /** A transaction the creator's wallet sends BEFORE `tx`, or null: it lets HoodLock's contract take the amount. */
    approve: { to: string, data: string } | null
}

// ---------------------------------------------------------------------------------------------------------------------
// GET /earnings

/** An asset fees are paid in. */
export interface EarningsAsset {
    /** The pair's address (0x0…0 for ETH). */
    asset: string
    symbol: string
    decimals: number
}

/** One asset of a partner's earnings. All amounts are the asset's smallest unit, as decimal strings. */
export interface EarningsLine extends EarningsAsset {
    /** Your share so far. */
    accrued: string
    /** What was paid out. */
    paid: string
    /** Sent and not confirmed yet. */
    inFlight: string
    /** accrued - paid - inFlight. */
    owed: string
}

/** A partner's share of the protocol's fees on the coins launched through it. */
export interface Earnings {
    /** Your partner id. */
    partner: string
    /** Your share now, in basis points (2000 is 20%). */
    feeShareBps: number
    /** Where payouts go; null when none is set. */
    payoutAddress: string | null
    /** A short reason nothing is sent for now (the share still adds up), or null. */
    payoutsOnHold: string | null
    /** One line per pair asset, never converted. */
    assets: EarningsLine[]
    /** Your launched coins, each with the protocol's fees on it per asset: what your share is taken of. */
    tokens: { token: string, name: string, ticker: string, teamFees: (EarningsAsset & { amount: string })[] }[]
    /** The block the amounts are counted up to. */
    throughBlock: number
}

// ---------------------------------------------------------------------------------------------------------------------
// errors

/** What every error answers. A taken ticker adds `freeAt`, a rate limit `retryAfter`. */
export interface ApiErrorBody {
    error: string
    /** On 409: unix seconds the ticker frees up, or null for never. */
    freeAt?: number | null
    /** On a rate limit's 429: seconds to wait. */
    retryAfter?: number
}
