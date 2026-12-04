import assert from 'node:assert/strict'
import {
    Fobo,
    FoboApiError,
    LINK_KINDS,
    PAGE_LIMIT_DEFAULT,
    THESIS_LIST_SORTS,
    TOKEN_LIST_SORTS,
    WARNING_CODES,
    WARNING_LEVELS,
    WARNING_RATINGS,
    type Token,
} from '../src/index'

/*
 * The client against a running API: every endpoint is called through its method and each answer is held, field by
 * field, to the shape the package's types say (types.ts). Read-only by default; with FOBO_E2E_CREATOR it also asks for
 * a launch for that wallet (nothing is sent on chain: the wallet would have to send it).
 *
 *   FOBO_API_KEY=fpk_… [FOBO_API_URL=http://localhost:3000/api/v1] [FOBO_E2E_CREATOR=0x…] pnpm --filter @fobo/sdk e2e
 */

const apiKey = process.env.FOBO_API_KEY
if (!apiKey) throw new Error('FOBO_API_KEY is required')
const fobo = new Fobo({ apiKey, baseUrl: process.env.FOBO_API_URL })

const ADDRESS = /^0x[0-9a-f]{40}$/
const HEX = /^0x[0-9a-f]*$/
/** A decimal string as the API writes a number: plain digits, never an exponent. */
const DECIMAL = /^-?\d+(\.\d+)?$/
const WHOLE = /^\d+$/

type Kind = 'string' | 'number' | 'boolean' | 'address' | 'decimal' | 'whole' | 'hex' | 'url' | 'time'
/** What a field must be: a kind, a list it is one of, a nested shape, a list of a shape, or any of them or null. */
type Check = Kind | readonly (string | number)[] | Shape | { list: Check } | { orNull: Check } | ((value: unknown, at: string) => void)
interface Shape { [field: string]: Check }

const orNull = (check: Check) => ({ orNull: check })
const list = (check: Check) => ({ list: check })

/** Holds a value to a check, naming where it fails. */
function hold(value: unknown, check: Check, at: string): void {
    if (typeof check === 'function') return check(value, at)
    if (typeof check === 'string') {
        const ok = {
            string: () => typeof value === 'string',
            number: () => typeof value === 'number' && Number.isFinite(value),
            boolean: () => typeof value === 'boolean',
            address: () => typeof value === 'string' && ADDRESS.test(value),
            decimal: () => typeof value === 'string' && DECIMAL.test(value),
            whole: () => typeof value === 'string' && WHOLE.test(value),
            hex: () => typeof value === 'string' && HEX.test(value),
            url: () => typeof value === 'string' && /^https?:\/\//.test(value),
            time: () => typeof value === 'number' && Number.isInteger(value) && value > 1_600_000_000,
        }[check]()
        return assert.ok(ok, `${at} must be ${check}, got ${JSON.stringify(value)}`)
    }
    if (Array.isArray(check)) return assert.ok(check.includes(value as string | number), `${at} must be one of ${check.join(', ')}, got ${JSON.stringify(value)}`)
    if ('orNull' in check && Object.keys(check).length === 1) {
        if (value !== null) hold(value, (check as { orNull: Check }).orNull, at)
        return
    }
    if ('list' in check && Object.keys(check).length === 1) {
        assert.ok(Array.isArray(value), `${at} must be a list`)
        return (value as unknown[]).forEach((item, i) => hold(item, (check as { list: Check }).list, `${at}[${i}]`))
    }
    assert.ok(value && typeof value === 'object' && !Array.isArray(value), `${at} must be an object, got ${JSON.stringify(value)}`)
    const shape = check as Shape
    const fields = value as Record<string, unknown>
    // exactly the fields the types name: one more or one fewer is the two drifting apart
    assert.deepEqual(Object.keys(fields).sort(), Object.keys(shape).sort(), `${at} has exactly the fields the types name`)
    for (const [field, inner] of Object.entries(shape)) hold(fields[field], inner, `${at}.${field}`)
}

const links: Check = (value, at) => {
    assert.ok(value && typeof value === 'object', `${at} must be an object`)
    for (const [kind, url] of Object.entries(value as object)) {
        assert.ok((LINK_KINDS as readonly string[]).includes(kind), `${at}.${kind} is a link kind`)
        hold(url, 'url', `${at}.${kind}`)
    }
}

const TOKEN: Shape = {
    address: 'address', name: 'string', ticker: 'string', image: orNull('url'), description: orNull('string'), links, creator: 'address',
    pair: { key: 'string', symbol: 'string', address: 'address' }, launchedAt: 'time', priceUsd: 'decimal', priceQuote: 'decimal',
    mcapUsd: 'decimal', floorPriceUsd: 'decimal', floorMcapUsd: 'decimal', floorQuote: orNull('decimal'), volume24hUsd: 'decimal',
    change24hPct: orNull('decimal'), holders: 'number', isVerified: 'boolean', isYours: 'boolean',
}
const PAGE = (items: Check): Shape => ({ items: list(items), total: 'number', limit: 'number', skip: 'number' })
/** An address as a contract call names it: any case. */
const anyCaseAddress: Check = (value, at) => assert.ok(typeof value === 'string' && ADDRESS.test(value.toLowerCase()), `${at} must be an address`)

let passed = 0
/** One step: its name printed with how it went; a failure ends the run. */
async function step(name: string, run: () => Promise<string | void>): Promise<void> {
    const note = await run()
    passed++
    console.log(`ok  ${name}${note ? `  (${note})` : ''}`)
}

/** That a call is refused with this status, in the API's own words. */
async function refused(status: number, call: () => Promise<unknown>): Promise<string> {
    try {
        await call()
    } catch (err) {
        assert.ok(err instanceof FoboApiError, `a FoboApiError, got ${String(err)}`)
        assert.equal(err.status, status, err.message)
        assert.ok(err.message && err.message !== `HTTP ${status}`, 'the error says why')
        return err.message
    }
    throw new Error(`expected ${status}, got an answer`)
}

async function main(): Promise<void> {
    let pairKey = ''
    await step('pairs.list', async () => {
        const pairs = await fobo.pairs.list()
        hold(pairs, list({ key: 'string', symbol: 'string', address: 'address', decimals: 'number', image: orNull('url'), priceUsd: orNull('decimal') }), 'pairs')
        assert.ok(pairs.length > 0, 'a launch can use some pair')
        pairKey = pairs[0]?.key ?? ''
        return pairs.map((p) => p.key).join(', ')
    })

    let token: Token | undefined
    await step('tokens.list', async () => {
        const page = await fobo.tokens.list()
        hold(page, PAGE(TOKEN), 'tokens')
        assert.deepEqual([page.limit, page.skip], [PAGE_LIMIT_DEFAULT, 0])
        token = page.items[0]
        assert.ok(token, 'the API has a coin to read')
        return `${page.total} coins`
    })
    if (!token) return
    const { address, ticker } = token

    await step('tokens.list, every sort, a pair, a search, mine', async () => {
        for (const sort of TOKEN_LIST_SORTS) hold(await fobo.tokens.list({ sort, limit: 3 }), PAGE(TOKEN), `tokens(${sort})`)
        const paired = await fobo.tokens.list({ pair: pairKey, limit: 3 })
        assert.ok(paired.items.every((t) => t.pair.key === pairKey), 'only that pair\'s coins')
        const found = await fobo.tokens.list({ q: `$${ticker}` })
        assert.ok(found.items.some((t) => t.address === address), 'a coin is found by its ticker')
        const mine = await fobo.tokens.list({ mine: true })
        hold(mine, PAGE(TOKEN), 'tokens(mine)')
        assert.ok(mine.items.every((t) => t.isYours), 'only this partner\'s coins')
        return `${mine.total} of this partner's`
    })

    await step('tokens.iterate', async () => {
        const first = await fobo.tokens.list({ limit: 2 })
        const seen: string[] = []
        for await (const t of fobo.tokens.iterate({ limit: 2 })) {
            seen.push(t.address)
            if (seen.length === 5) break
        }
        assert.equal(seen.length, Math.min(5, first.total))
        assert.equal(new Set(seen).size, seen.length, 'no coin twice')
        return `${seen.length} coins over pages of 2`
    })

    await step('tokens.get', async () => {
        const one = await fobo.tokens.get(address.toUpperCase().replace('0X', '0x'))
        hold(one, TOKEN, 'token')
        assert.equal(one.address, address)
        return `$${one.ticker}`
    })

    await step('tokens.floor', async () => {
        const floor = await fobo.tokens.floor(address)
        hold(floor, {
            address: 'address', ticker: 'string', pair: { symbol: 'string', address: 'address' }, floorPrice: { quote: 'decimal', usd: 'decimal' },
            floorMcapUsd: 'decimal', floorQuote: orNull('decimal'), priceUsd: 'decimal', mcapUsd: 'decimal', aboveFloorPct: orNull('decimal'), updatedAt: 'time',
        }, 'floor')
        return `floor $${floor.floorPrice.usd}`
    })

    await step('tokens.warnings', async () => {
        const read = await fobo.tokens.warnings(address)
        hold(read, { address: 'address', rating: WARNING_RATINGS, warnings: list({ code: WARNING_CODES, level: WARNING_LEVELS, title: 'string', text: 'string' }) }, 'warnings')
        return `${read.rating}, ${read.warnings.length} warnings`
    })

    await step('tokens.holders', async () => {
        const page = await fobo.tokens.holders(address, { limit: 5 })
        hold(page, {
            address: 'address', holderCount: 'number', limit: 'number', skip: 'number',
            holders: list({ rank: 'number', address: 'address', balance: 'decimal', sharePct: 'decimal', valueUsd: 'decimal' }),
        }, 'holders')
        assert.deepEqual(page.holders.map((h) => h.rank), page.holders.map((_, i) => i + 1))
        return `${page.holderCount} holders`
    })

    await step('tokens.trades and iterateTrades', async () => {
        const page = await fobo.tokens.trades(address, { limit: 2 })
        hold(page, {
            address: 'address', next: orNull('string'),
            trades: list({
                side: ['buy', 'sell'], tokenAmount: 'decimal', quoteAmount: orNull('decimal'), usd: 'decimal', priceUsd: 'decimal', priceQuote: 'decimal',
                wallet: 'address', txHash: 'hex', time: 'time',
            }),
        }, 'trades')
        const times: number[] = []
        for await (const trade of fobo.tokens.iterateTrades(address, { limit: 2 })) {
            times.push(trade.time)
            if (times.length === 5) break
        }
        assert.deepEqual(times, [...times].sort((a, b) => b - a), 'newest first across pages')
        return `${times.length} trades over pages of 2`
    })

    await step('tickers.check', async () => {
        const shape: Shape = { ticker: 'string', isAvailable: 'boolean', reason: orNull('string'), freeAt: orNull('time') }
        const taken = await fobo.tickers.check(`$${ticker.toLowerCase()}`)
        hold(taken, shape, 'ticker')
        assert.deepEqual([taken.ticker, taken.isAvailable], [ticker, false])
        assert.ok(taken.reason, 'a taken ticker says why')
        const free = await fobo.tickers.check('ZQX9E2E7', { creator: token?.creator })
        hold(free, shape, 'ticker')
        return `$${ticker} taken, $${free.ticker} ${free.isAvailable ? 'free' : 'taken'}`
    })

    await step('theses.list and iterate', async () => {
        const shape: Shape = {
            items: list({
                id: 'number', token: 'address', text: 'string', createdAt: 'time', author: { address: 'address', username: orNull('string'), xHandle: orNull('string') },
                image: orNull({ url: 'url', width: 'number', height: 'number' }), mcapUsd: orNull('decimal'), positionUsd: orNull('decimal'), replyCount: 'number', url: 'url',
            }),
            next: orNull('string'),
        }
        for (const sort of THESIS_LIST_SORTS) hold(await fobo.theses.list({ sort, limit: 3 }), shape, `theses(${sort})`)
        const about = await fobo.theses.list({ tokens: [address], limit: 3 })
        assert.ok(about.items.every((t) => t.token === address), 'only that coin\'s theses')
        const ids: number[] = []
        for await (const thesis of fobo.theses.iterate({ limit: 2 })) {
            ids.push(thesis.id)
            if (ids.length === 5) break
        }
        assert.equal(new Set(ids).size, ids.length, 'no thesis twice')
        const author = (await fobo.theses.list({ limit: 1 })).items[0]?.author.address
        if (author) assert.ok((await fobo.theses.list({ author })).items.every((t) => t.author.address === author), 'only that author\'s theses')
        return `${ids.length} theses over pages of 2`
    })

    await step('earnings.get', async () => {
        const earnings = await fobo.earnings.get()
        if (earnings === null) return 'no fee share: null'
        const asset = { asset: 'address', symbol: 'string', decimals: 'number' } satisfies Shape
        hold(earnings, {
            partner: 'string', feeShareBps: 'number', payoutAddress: orNull('address'), payoutsOnHold: orNull('string'),
            assets: list({ ...asset, accrued: 'whole', paid: 'whole', inFlight: 'whole', owed: 'whole' }),
            tokens: list({ token: 'address', name: 'string', ticker: 'string', teamFees: list({ ...asset, amount: 'whole' }) }),
            throughBlock: 'number',
        }, 'earnings')
        return `${earnings.feeShareBps} bps, ${earnings.tokens.length} coins`
    })

    await step('the rate limit is read from the headers', async () => {
        assert.ok(fobo.rateLimit, 'an answer said where the key stands')
        hold(fobo.rateLimit, { limit: 'number', remaining: 'number', resetAt: 'time' }, 'rateLimit')
        return `${fobo.rateLimit.remaining} of ${fobo.rateLimit.limit} left`
    })

    await step('errors are thrown in the API\'s words', async () => {
        const said = [
            await refused(400, () => fobo.tokens.list({ limit: 500 })),
            await refused(400, () => fobo.tokens.get('0x1234')),
            await refused(404, () => fobo.tokens.floor('0x00000000000000000000000000000000000000e2')),
            await refused(400, () => fobo.tickers.check('no spaces')),
            await refused(400, () => fobo.theses.list({ cursor: 'nope' })),
            await refused(404, () => fobo.request('GET', '/no-such-endpoint')),
            await refused(401, () => new Fobo({ apiKey: 'fpk_not_a_key', baseUrl: process.env.FOBO_API_URL }).pairs.list()),
            await refused(400, () => fobo.locks.create({ token: address, creator: address, kind: 'lock', months: 2 as 1, amount: '1' })),
            await refused(400, () => fobo.launches.create({ creator: 'nobody', name: 'E2E', ticker: 'E2E', pair: pairKey })),
        ]
        return `${said.length} refusals, e.g. "${said[0]}"`
    })

    const creator = process.env.FOBO_E2E_CREATOR
    if (creator) {
        await step('launches.create', async () => {
            // a 1x1 PNG
            const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
            const letters = Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('')
            const launch = await fobo.launches.create({
                creator, name: `SDK e2e ${letters}`, ticker: `E${letters}`, pair: pairKey, description: 'Asked for by the SDK\'s e2e. Never sent.',
                links: { telegram: 'fobodotfun' }, image: png,
            })
            hold(launch, {
                token: 'address', creator: 'address', chainId: 'number', tx: { to: anyCaseAddress, data: 'hex', value: 'whole' }, approve: orNull({ to: anyCaseAddress, data: 'hex' }),
                devBuy: { currency: anyCaseAddress, amount: 'whole' },
                params: {
                    name: 'string', ticker: 'string', metadataURI: 'url', salt: 'hex', quote: anyCaseAddress, devBuyTokens: 'whole', devBuyMaxCost: 'whole', tickStart: 'number',
                    deadline: 'time', signature: 'hex', vestMonths: 'number',
                },
                deadline: 'time', startMcapUsd: 'number',
            }, 'launch')
            assert.equal(launch.creator, creator.toLowerCase())
            assert.equal(launch.params.ticker, `E${letters}`)
            const held = await fobo.tickers.check(`E${letters}`)
            assert.equal(held.isAvailable, false, 'the ticker is held for the creator')
            assert.equal((await fobo.tickers.check(`E${letters}`, { creator })).isAvailable, true, 'and free for them')
            if (process.env.FOBO_E2E_PRINT_LAUNCH) console.log(JSON.stringify(launch))
            return `$E${letters} at ${launch.token}, to send before ${launch.deadline}`
        })
    }
    console.log(`\n${passed} steps passed against ${process.env.FOBO_API_URL ?? 'https://fobo.fun/api/v1'}`)
}

try {
    await main()
} catch (err) {
    console.error('FAILED', err)
    process.exit(1)
}
