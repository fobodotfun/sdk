import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BROWSER_REFUSAL, Fobo, FoboApiError, FoboConnectionError, FoboError, FoboTimeoutError, VERSION, imageFile } from './index'

/*
 * The client against a fetch that stands in for the API: what each method asks (method, URL, headers, body), what it
 * hands back, how errors are thrown and what is tried again. The answers' shapes are held to the real API elsewhere:
 * the site answers in this package's types (apps/web), and e2e/run.ts reads every endpoint of a running one.
 */

const KEY = 'fpk_test'
const TOKEN = '0x00000000000000000000000000000000000000aa'

interface Call {
    method: string
    url: URL
    headers: Record<string, string>
    body: unknown
}

type Answer = { status?: number, body?: unknown, headers?: Record<string, string> } | Error

/** A fetch answering from a list, in order (the last one again once it runs out), and the calls it got. */
function fakeFetch(answers: Answer[]) {
    const calls: Call[] = []
    const fetch = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
        calls.push({ method: init.method ?? 'GET', url: new URL(String(input)), headers: init.headers as Record<string, string>, body: init.body })
        const answer = answers[Math.min(calls.length - 1, answers.length - 1)]
        if (!answer) throw new Error('no answer set')
        if (answer instanceof Error) throw answer
        const body = typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body ?? {})
        return new Response(body, { status: answer.status ?? 200, headers: answer.headers })
    }
    return { calls, fetch: fetch as typeof globalThis.fetch }
}

const client = (answers: Answer[], options: { maxRetries?: number, maxRetryAfterSeconds?: number, timeoutMs?: number } = {}) => {
    const fake = fakeFetch(answers)
    return { ...fake, fobo: new Fobo({ apiKey: KEY, fetch: fake.fetch, maxRetries: 0, ...options }) }
}

describe('the client', () => {
    it('needs a key', () => {
        assert.throws(() => new Fobo({ apiKey: '' }), FoboError)
        assert.throws(() => new Fobo({ apiKey: KEY, timeoutMs: 0 }), /timeoutMs/)
        assert.throws(() => new Fobo({ apiKey: KEY, maxRetries: -1 }), /maxRetries/)
    })

    it('refuses to be made in a web page, where a key is anyone\'s to read', () => {
        const scope = globalThis as { window?: unknown, document?: unknown }
        scope.window = scope
        scope.document = {}
        try {
            assert.throws(() => new Fobo({ apiKey: KEY }), (err: FoboError) => err instanceof FoboError && err.message === BROWSER_REFUSAL)
        } finally {
            delete scope.window
            delete scope.document
        }
        assert.ok(new Fobo({ apiKey: KEY }))
    })

    it('says its version as package.json has it', () => {
        const pkg: { version: string } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
        assert.equal(VERSION, pkg.version)
    })

    it('sends the key, and the package as the user agent, to the base URL', async () => {
        const { fobo, calls } = client([{ body: { pairs: [] } }])
        assert.deepEqual(await fobo.pairs.list(), [])
        assert.equal(calls[0]?.url.href, 'https://fobo.fun/api/v1/pairs')
        assert.equal(calls[0]?.method, 'GET')
        assert.equal(calls[0]?.headers.Authorization, `Bearer ${KEY}`)
        assert.equal(calls[0]?.headers['User-Agent'], `fobo-sdk/${VERSION}`)
    })

    it('takes another base URL, with or without a trailing slash', async () => {
        const fake = fakeFetch([{ body: { pairs: [] } }])
        await new Fobo({ apiKey: KEY, fetch: fake.fetch, baseUrl: 'http://localhost:3000/api/v1/' }).pairs.list()
        assert.equal(fake.calls[0]?.url.href, 'http://localhost:3000/api/v1/pairs')
    })
})

describe('the reads', () => {
    it('lists tokens with only the parameters given', async () => {
        const page = { items: [], total: 0, limit: 5, skip: 10 }
        const { fobo, calls } = client([{ body: page }])
        assert.deepEqual(await fobo.tokens.list({ q: '$cat', mine: true, pair: 'eth', sort: 'mcap', limit: 5, skip: 10 }), page)
        assert.equal(calls[0]?.url.pathname, '/api/v1/tokens')
        assert.deepEqual(Object.fromEntries(calls[0]?.url.searchParams ?? []), { q: '$cat', mine: 'true', pair: 'eth', sort: 'mcap', limit: '5', skip: '10' })
        await fobo.tokens.list()
        assert.equal(calls[1]?.url.search, '')
    })

    it('reads a token and its floor, warnings, holders and trades', async () => {
        const { fobo, calls } = client([{ body: {} }])
        await fobo.tokens.get(TOKEN)
        await fobo.tokens.floor(TOKEN)
        await fobo.tokens.warnings(TOKEN)
        await fobo.tokens.holders(TOKEN, { limit: 50, skip: 100 })
        await fobo.tokens.trades(TOKEN, { limit: 10, before: '1764000000:0xabc:3' })
        assert.deepEqual(calls.map((c) => `${c.url.pathname}${c.url.search}`), [
            `/api/v1/tokens/${TOKEN}`,
            `/api/v1/tokens/${TOKEN}/floor`,
            `/api/v1/tokens/${TOKEN}/warnings`,
            `/api/v1/tokens/${TOKEN}/holders?limit=50&skip=100`,
            `/api/v1/tokens/${TOKEN}/trades?limit=10&before=1764000000%3A0xabc%3A3`,
        ])
    })

    it('reads a token\'s candles with only the parameters given', async () => {
        const { fobo, calls } = client([{ body: {} }])
        await fobo.tokens.candles(TOKEN)
        await fobo.tokens.candles(TOKEN, { tf: '1h', from: 1764000000, to: 1764086400, limit: 24, unit: 'usd_historical', measure: 'mcap' })
        assert.deepEqual(calls.map((c) => `${c.url.pathname}${c.url.search}`), [
            `/api/v1/tokens/${TOKEN}/candles`,
            `/api/v1/tokens/${TOKEN}/candles?tf=1h&from=1764000000&to=1764086400&limit=24&unit=usd_historical&measure=mcap`,
        ])
    })

    it('checks a ticker, for a creator when one is named', async () => {
        const { fobo, calls } = client([{ body: { ticker: 'CAT', isAvailable: true, reason: null, freeAt: null } }])
        assert.equal((await fobo.tickers.check('$CAT', { creator: TOKEN })).isAvailable, true)
        assert.equal(`${calls[0]?.url.pathname}${calls[0]?.url.search}`, `/api/v1/tickers/%24CAT?creator=${TOKEN}`)
    })

    it('lists theses, the tokens joined by commas', async () => {
        const { fobo, calls } = client([{ body: { items: [], next: null } }])
        await fobo.theses.list({ tokens: [TOKEN, TOKEN.replace('aa', 'bb')], author: 'satoshi', sort: 'oldest', limit: 3, cursor: '5:7' })
        assert.deepEqual(Object.fromEntries(calls[0]?.url.searchParams ?? []), {
            tokens: `${TOKEN},${TOKEN.replace('aa', 'bb')}`, author: 'satoshi', sort: 'oldest', limit: '3', cursor: '5:7',
        })
    })

    it('answers null earnings for a partner without a fee share, and throws anything else', async () => {
        const none = client([{ status: 404, body: { error: 'Not found' } }])
        assert.equal(await none.fobo.earnings.get(), null)
        const down = client([{ status: 503, body: { error: 'This isn\'t available right now' } }])
        await assert.rejects(down.fobo.earnings.get(), (err: FoboApiError) => err.status === 503)
        const some = client([{ body: { partner: 'p', feeShareBps: 1000 } }])
        assert.equal((await some.fobo.earnings.get())?.feeShareBps, 1000)
    })
})

describe('the pages', () => {
    it('walks a token list by skip until the total is reached', async () => {
        const item = (n: number) => ({ address: `0x${n}` })
        const { fobo, calls } = client([
            { body: { items: [item(1), item(2)], total: 5, limit: 2, skip: 0 } },
            { body: { items: [item(3), item(4)], total: 5, limit: 2, skip: 2 } },
            { body: { items: [item(5)], total: 5, limit: 2, skip: 4 } },
        ])
        const seen: string[] = []
        for await (const token of fobo.tokens.iterate({ sort: 'volume', limit: 2 })) seen.push(token.address)
        assert.deepEqual(seen, ['0x1', '0x2', '0x3', '0x4', '0x5'])
        assert.deepEqual(calls.map((c) => c.url.search), ['?sort=volume&limit=2&skip=0', '?sort=volume&limit=2&skip=2', '?sort=volume&limit=2&skip=4'])
    })

    it('asks no page past the total', async () => {
        const { fobo, calls } = client([{ body: { items: [{ address: '0x1' }, { address: '0x2' }], total: 2, limit: 2, skip: 0 } }])
        const seen: string[] = []
        for await (const token of fobo.tokens.iterate({ limit: 2 })) seen.push(token.address)
        assert.equal(seen.length, 2)
        assert.equal(calls.length, 1)
    })

    it('walks trades and theses by each page\'s next', async () => {
        const trades = client([{ body: { address: TOKEN, trades: [{ txHash: '0x1' }], next: 'a' } }, { body: { address: TOKEN, trades: [{ txHash: '0x2' }], next: null } }])
        const hashes: string[] = []
        for await (const trade of trades.fobo.tokens.iterateTrades(TOKEN)) hashes.push(trade.txHash)
        assert.deepEqual(hashes, ['0x1', '0x2'])
        assert.deepEqual(trades.calls.map((c) => c.url.search), ['?limit=100', '?limit=100&before=a'])

        const theses = client([{ body: { items: [{ id: 1 }], next: '9:1' } }, { body: { items: [{ id: 2 }], next: null } }])
        const ids: number[] = []
        for await (const thesis of theses.fobo.theses.iterate({ author: 'satoshi' })) ids.push(thesis.id)
        assert.deepEqual(ids, [1, 2])
        assert.deepEqual(theses.calls.map((c) => c.url.search), ['?author=satoshi&limit=100', '?author=satoshi&limit=100&cursor=9%3A1'])
    })
})

describe('the writes', () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

    it('asks for a launch as a multipart form', async () => {
        const { fobo, calls } = client([{ body: { token: TOKEN } }])
        await fobo.launches.create({
            creator: TOKEN, name: 'Moon Cat', ticker: 'MCAT', pair: 'eth', devBuyTokens: 1000, vestMonths: 3, description: 'A cat.',
            links: { telegram: 'mooncat' }, image: PNG,
        })
        const call = calls[0]
        assert.equal(call?.method, 'POST')
        assert.equal(call?.url.pathname, '/api/v1/launches')
        // fetch writes a form's own content type, with its boundary
        assert.equal(call?.headers['Content-Type'], undefined)
        const form = call?.body as FormData
        assert.ok(form instanceof FormData)
        const image = form.get('image') as File
        assert.deepEqual(
            { ...Object.fromEntries([...form].filter(([, value]) => typeof value === 'string')), image: [image.name, image.type, image.size] },
            {
                creator: TOKEN, name: 'Moon Cat', ticker: 'MCAT', pair: 'eth', devBuyTokens: '1000', vestMonths: '3', description: 'A cat.',
                links: '{"telegram":"mooncat"}', image: ['image.png', 'image/png', PNG.length],
            },
        )
    })

    it('leaves out a launch\'s optional fields when they aren\'t given', async () => {
        const { fobo, calls } = client([{ body: {} }])
        await fobo.launches.create({ creator: TOKEN, name: 'Moon Cat', ticker: 'MCAT', pair: 'eth' })
        assert.deepEqual([...(calls[0]?.body as FormData).keys()], ['creator', 'name', 'ticker', 'pair'])
    })

    it('names a picture by its bytes, keeps a file as it is, and refuses bytes that are no picture', () => {
        const types = (bytes: number[]) => imageFile(new Uint8Array(bytes)).file.type
        assert.equal(types([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')
        assert.equal(types([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]), 'image/gif')
        assert.equal(types([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), 'image/webp')
        assert.equal(imageFile(PNG.buffer.slice(0)).name, 'image.png')
        const file = new File([PNG], 'cat.png', { type: 'image/png' })
        assert.deepEqual(imageFile(file), { file, name: 'cat.png' })
        assert.throws(() => imageFile(new Uint8Array([1, 2, 3])), /PNG, JPG, WEBP or GIF/)
    })

    it('asks for a lock as JSON, a bigint amount as its decimal string', async () => {
        const { fobo, calls } = client([{ body: { tx: {}, plan: {}, approve: null } }])
        await fobo.locks.create({ token: TOKEN, creator: TOKEN, kind: 'vest', months: 6, amount: BigInt('1000000000000000000000000') })
        assert.equal(calls[0]?.method, 'POST')
        assert.equal(calls[0]?.url.pathname, '/api/v1/hoodlock')
        assert.equal(calls[0]?.headers['Content-Type'], 'application/json')
        assert.deepEqual(JSON.parse(calls[0]?.body as string), { token: TOKEN, creator: TOKEN, kind: 'vest', months: 6, amount: '1000000000000000000000000' })
    })
})

describe('the errors', () => {
    it('throws the API\'s own words with the status', async () => {
        const { fobo } = client([{ status: 400, body: { error: 'limit must be a whole number from 1 to 100' } }])
        await assert.rejects(fobo.tokens.list({ limit: 500 }), (err: FoboApiError) => {
            assert.ok(err instanceof FoboApiError && err instanceof FoboError)
            assert.deepEqual([err.status, err.message, err.retryAfter, err.freeAt, err.isRateLimited], [400, 'limit must be a whole number from 1 to 100', null, undefined, false])
            return true
        })
    })

    it('says when a taken ticker frees up', async () => {
        const taken = client([{ status: 409, body: { error: '$CAT is taken', freeAt: 1764000000 } }])
        await assert.rejects(taken.fobo.launches.create({ creator: TOKEN, name: 'Cat', ticker: 'CAT', pair: 'eth' }), (err: FoboApiError) => err.status === 409 && err.freeAt === 1764000000)
        const forever = client([{ status: 409, body: { error: '$FOBO is taken for good', freeAt: null } }])
        await assert.rejects(forever.fobo.launches.create({ creator: TOKEN, name: 'Fobo', ticker: 'FOBO', pair: 'eth' }), (err: FoboApiError) => err.freeAt === null)
    })

    it('reads a limit\'s wait and the headers\' limit', async () => {
        const headers = { 'Retry-After': '12', 'X-RateLimit-Limit': '300', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1764000060' }
        const { fobo } = client([{ status: 429, body: { error: 'Too many requests', retryAfter: 12 }, headers }])
        await assert.rejects(fobo.pairs.list(), (err: FoboApiError) => {
            assert.deepEqual([err.isRateLimited, err.retryAfter, err.rateLimit], [true, 12, { limit: 300, remaining: 0, resetAt: 1764000060 }])
            return true
        })
        assert.deepEqual(fobo.rateLimit, { limit: 300, remaining: 0, resetAt: 1764000060 })
    })

    it('keeps the last answer\'s limit', async () => {
        const { fobo } = client([{ body: { pairs: [] }, headers: { 'X-RateLimit-Limit': '300', 'X-RateLimit-Remaining': '297', 'X-RateLimit-Reset': '1764000060' } }])
        assert.equal(fobo.rateLimit, null)
        await fobo.pairs.list()
        assert.deepEqual(fobo.rateLimit, { limit: 300, remaining: 297, resetAt: 1764000060 })
    })

    it('throws an answer that isn\'t JSON by its status, the text kept', async () => {
        const { fobo } = client([{ status: 502, body: '<html>Bad gateway</html>' }])
        await assert.rejects(fobo.pairs.list(), (err: FoboApiError) => err.status === 502 && err.message === 'HTTP 502' && err.body === '<html>Bad gateway</html>')
    })

    it('throws a network failure as a connection error, its cause kept', async () => {
        const cause = new TypeError('fetch failed')
        const { fobo } = client([cause])
        await assert.rejects(fobo.pairs.list(), (err: FoboConnectionError) => err instanceof FoboConnectionError && err.cause === cause && /fobo\.fun/.test(err.message))
    })

    it('gives up after its timeout', async () => {
        const hang = ((_input: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        })) as typeof globalThis.fetch
        const fobo = new Fobo({ apiKey: KEY, fetch: hang, timeoutMs: 20, maxRetries: 0 })
        await assert.rejects(fobo.pairs.list(), FoboTimeoutError)
    })

    it('stops when the caller says so, with the caller\'s reason', async () => {
        const hang = ((_input: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })) as typeof globalThis.fetch
        const fobo = new Fobo({ apiKey: KEY, fetch: hang })
        const stop = new AbortController()
        const reason = new Error('page closed')
        setTimeout(() => stop.abort(reason), 10)
        await assert.rejects(fobo.pairs.list({ signal: stop.signal }), (err) => err === reason)
    })
})

describe('the retries', () => {
    const limited = (seconds: number): Answer => ({ status: 429, body: { error: 'Too many requests' }, headers: { 'Retry-After': String(seconds) } })

    it('waits out a rate limit and tries again, a POST too', async () => {
        const read = client([limited(0), { body: { pairs: [] } }], { maxRetries: 2 })
        assert.deepEqual(await read.fobo.pairs.list(), [])
        assert.equal(read.calls.length, 2)
        const write = client([limited(0), { body: { token: TOKEN } }], { maxRetries: 2 })
        await write.fobo.launches.create({ creator: TOKEN, name: 'Cat', ticker: 'CAT', pair: 'eth' })
        assert.equal(write.calls.length, 2)
    })

    it('throws a wait longer than it waits out (a launch cap\'s)', async () => {
        const { fobo, calls } = client([limited(600)], { maxRetries: 2 })
        await assert.rejects(fobo.launches.create({ creator: TOKEN, name: 'Cat', ticker: 'CAT', pair: 'eth' }), (err: FoboApiError) => err.retryAfter === 600)
        assert.equal(calls.length, 1)
    })

    it('tries a read again after a transient failure, and gives up after maxRetries', async () => {
        const back = client([new TypeError('fetch failed'), { status: 502, body: 'Bad gateway' }, { body: { pairs: [] } }], { maxRetries: 2 })
        assert.deepEqual(await back.fobo.pairs.list(), [])
        assert.equal(back.calls.length, 3)
        const down = client([{ status: 503, body: 'down' }], { maxRetries: 1 })
        await assert.rejects(down.fobo.pairs.list(), (err: FoboApiError) => err.status === 503)
        assert.equal(down.calls.length, 2)
    })

    it('never sends a POST twice after a failure that may have been taken', async () => {
        for (const answer of [new TypeError('fetch failed'), { status: 502, body: 'Bad gateway' }, { status: 503, body: { error: 'Launches are paused. Try again later.' } }] satisfies Answer[]) {
            const { fobo, calls } = client([answer], { maxRetries: 2 })
            await assert.rejects(fobo.launches.create({ creator: TOKEN, name: 'Cat', ticker: 'CAT', pair: 'eth' }))
            assert.equal(calls.length, 1)
        }
    })

    it('tries nothing again that is the caller\'s to fix', async () => {
        for (const status of [400, 401, 403, 404, 409, 500]) {
            const { fobo, calls } = client([{ status, body: { error: 'no' } }], { maxRetries: 2 })
            await assert.rejects(fobo.tokens.get(TOKEN))
            assert.equal(calls.length, 1)
        }
    })
})
