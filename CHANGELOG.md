# Changelog

## 1.1.0

- `tokens.candles`: a coin's candles with its floor in each (`GET /tokens/{address}/candles`), in USD at today's rate,
  USD at each candle's time, or the pair; per token or as market cap.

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
