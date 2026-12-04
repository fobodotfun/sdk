# Changelog

## 1.0.0

The first release. Every endpoint of the partner API (`https://fobo.fun/api/v1`):

- `pairs.list`
- `tokens.list`, `tokens.iterate`, `tokens.get`, `tokens.floor`, `tokens.warnings`, `tokens.holders`, `tokens.trades`, `tokens.iterateTrades`
- `tickers.check`
- `theses.list`, `theses.iterate`
- `launches.create`
- `locks.create`
- `earnings.get`

Typed answers, typed errors (`FoboApiError`, `FoboConnectionError`, `FoboTimeoutError`), retries on rate limits, and `request` for anything else.
