# @fobo/sdk

The [fobo.fun](https://fobo.fun) partner API for your server. Launch coins for your users, and read any FOBO coin's price, floor, holders, trades, warnings and theses.

You need an API key. Make one on [console.fobo.fun](https://console.fobo.fun).

> **Backend only.** Your API key is a secret. Never put it in a web page or an app.

## Install

```sh
npm install @fobo/sdk
```

- Types included, no dependencies. `import` and `require` both work.
- Node 20 or newer, Bun, Deno and Workers.
- For your backend only. See [Keep your key safe](#keep-your-key-safe).

## Keep your key safe

Your API key is a secret. Anyone who has it launches as you and uses up your limits.

- **Backend only.** Use this package on your server, never in a web page, a browser extension, or a mobile or desktop app. Anything shipped to a user's device can be read by that user.
- **Load it from the environment** or a secret store: `process.env.FOBO_API_KEY`. Never write it in your code.
- **Never commit it**, and keep it out of logs, error reports and screenshots.
- **Your page talks to your server, your server talks to FOBO.** Send the page only what it needs: a coin's data, or the launch for the wallet to send.
- **Lock it to your servers.** In the console, list the IPs a key may be used from.
- **If it leaks, revoke it** in the console and make another. Up to three keys work at once, so you can swap with no downtime.

Made in a web page, the client throws straight away. The API also sends no CORS headers, so a page couldn't call it anyway.

## Start

```js
import { Fobo } from '@fobo/sdk'

const fobo = new Fobo({ apiKey: process.env.FOBO_API_KEY })

const floor = await fobo.tokens.floor('0x...')
console.log(floor.floorPrice.usd, floor.priceUsd, floor.aboveFloorPct)
```

Every price, amount, USD value and percent is a decimal string such as `"0.00000014461185"`, so nothing is rounded. Times are unix seconds. Addresses in answers are lowercase.

## Read coins

```js
// a page of coins: newest first by default
const page = await fobo.tokens.list({ sort: 'mcap', limit: 50 })
// page.items, page.total, page.limit, page.skip

// search by name, ticker or address prefix; only one pair's coins; only your own launches
await fobo.tokens.list({ q: '$cat' })
await fobo.tokens.list({ pair: 'fobo' })
await fobo.tokens.list({ mine: true })

// every coin a list matches, page after page
for await (const token of fobo.tokens.iterate({ sort: 'volume' })) {
    console.log(token.ticker, token.mcapUsd)
}

const token = await fobo.tokens.get(address)
const floor = await fobo.tokens.floor(address)
const risk = await fobo.tokens.warnings(address) // risk.rating: 'clear' | 'caution' | 'warning'
const top = await fobo.tokens.holders(address, { limit: 100 })
const recent = await fobo.tokens.trades(address, { limit: 100 })

// candles with the floor in each (f), oldest first: USD at today's rate by default
const { candles, floor } = await fobo.tokens.candles(address, { tf: '1h', limit: 168 })
await fobo.tokens.candles(address, { unit: 'quote', measure: 'mcap' }) // in the pair, as market cap

// every trade of a coin, newest first
for await (const trade of fobo.tokens.iterateTrades(address)) {
    console.log(trade.side, trade.usd)
}
```

A coin that isn't a FOBO coin throws a `FoboApiError` with status `404`.

## Theses, pairs and tickers

```js
const theses = await fobo.theses.list({ tokens: [address], sort: 'newest' })
for await (const thesis of fobo.theses.iterate({ author: 'satoshi' })) console.log(thesis.text)

const pairs = await fobo.pairs.list() // what a launch's `pair` takes

const check = await fobo.tickers.check('MCAT', { creator })
if (!check.isAvailable) console.log(check.reason, check.freeAt)
```

## Launch a coin

Your server asks for the launch. Your user's own wallet sends it. The coin and its creator fees are theirs. Nothing is signed or sent by this package, and it never sees a private key.

```js
// on your server
const launch = await fobo.launches.create({
    creator, // the wallet that will send the launch
    name: 'Moon Cat',
    ticker: 'MCAT',
    pair: 'eth',
    description: 'The cat that went to the moon.',
    links: { telegram: 'mooncat' },
    image: pngBytes, // a File, a Blob, or raw PNG, JPG, WEBP or GIF bytes
    devBuyTokens: 1_000_000, // optional: an initial buy for the creator
    vestMonths: 6, // optional: that buy vests over 6 months
})
// hand `launch` to the creator's page
```

```js
// in the creator's browser, with their own wallet (viem)
if (launch.approve) {
    const hash = await wallet.sendTransaction({ account, chain: null, ...launch.approve })
    await chain.waitForTransactionReceipt({ hash })
}
await wallet.sendTransaction({
    account,
    chain: null,
    to: launch.tx.to,
    data: launch.tx.data,
    value: BigInt(launch.tx.value),
})
```

- Send `approve` first when it isn't null, then `tx`, on chain `launch.chainId`, before `launch.deadline`.
- Only `launch.creator` can send it. From any other wallet it fails.
- `launch.token` is the address the coin deploys at.

## Lock or vest

A HoodLock lock or vesting schedule of a creator's own coin. The creator's wallet sends it the same way: `approve` first when it isn't null, then `tx`.

```js
const lock = await fobo.locks.create({
    token,
    creator,
    kind: 'vest', // or 'lock'
    months: 6, // 1, 3, 6 or 12
    amount: 1_000_000n * 10n ** 18n, // the coin's smallest unit
})
```

## Earnings

```js
const earnings = await fobo.earnings.get()
// null for a partner that has never had a fee share
```

## Errors

Every refusal is a `FoboApiError` with FOBO's own message.

```js
import { FoboApiError } from '@fobo/sdk'

try {
    await fobo.launches.create(input)
} catch (err) {
    if (!(err instanceof FoboApiError)) throw err
    err.status // 400, 401, 403, 404, 409, 413, 429, 500, 502, 503
    err.message // e.g. "ticker must be 2–10 letters or digits"
    err.retryAfter // seconds to wait, or null
    err.freeAt // on 409: when the ticker frees up (unix seconds), or null for never
}
```

| Status | When |
|---|---|
| `400` | A parameter or a field is wrong. The message names it. |
| `401` | No key, or one that is unknown or revoked. |
| `403` | The key is used from an IP it doesn't list. On a lock: the wallet isn't the coin's creator. |
| `404` | No such coin. |
| `409` | A launch's ticker is taken. See `freeAt`. |
| `429` | A rate limit or a launch cap. See `retryAfter`. |
| `5xx` | FOBO's side. |

A call that got no answer throws `FoboConnectionError`, or `FoboTimeoutError` after `timeoutMs`. All of them extend `FoboError`.

## Limits and retries

- A rate limit's `429` is waited out and tried again, up to `maxRetries` times.
- A read is also tried again after a network failure, a timeout or a brief `5xx`.
- A launch or a lock is never sent twice, unless FOBO refused it with `429` before doing anything.
- A wait longer than `maxRetryAfterSeconds` (a launch cap's) is thrown to you.

`fobo.rateLimit` is where your last answer stood: `{ limit, remaining, resetAt }`.

## Options

```js
const fobo = new Fobo({
    apiKey, // required
    timeoutMs: 30_000, // per attempt
    maxRetries: 2, // 0 switches retries off
    maxRetryAfterSeconds: 60,
    baseUrl: 'https://fobo.fun/api/v1',
    fetch, // your own fetch
})
```

Every method takes `{ signal }` last, to stop a call:

```js
await fobo.tokens.list({ sort: 'mcap' }, { signal: AbortSignal.timeout(5_000) })
```

An endpoint this version has no method for: `await fobo.request('GET', '/tokens', { query: { limit: 5 } })`.

## Versions

This package follows semver. A change that breaks your code is a new major version. New endpoints and fields come as minor versions.

## More

- The API reference: https://docs.fobo.fun/api
- Questions: [@fobodev](https://x.com/fobodev)
