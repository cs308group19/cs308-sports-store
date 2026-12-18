# SCRUM-139 · Order history refresh measurement

Measured on 18 December 2026 against RALLY revision `582991ed343f8e5510c77239e8776c945ace6ded`, using Node 24.11.1 and disposable PostgreSQL 17.11.

| Orders | Uncompressed JSON bytes per response | Run 1 median / p95 (ms) | Run 2 median / p95 (ms) |
| ---: | ---: | ---: | ---: |
| 1 | 331 | 1.74 / 7.82 | 1.39 / 2.51 |
| 50 | 16,529 | 2.01 / 19.70 | 1.66 / 2.42 |
| 200 | 66,659 | 3.99 / 15.73 | 3.23 / 5.03 |

Each run sent 75 serial `GET /api/me/orders` requests over loopback using an HTTP keep-alive agent limited to one socket at a time. Each case had five warm-up calls then 20 measured calls, rotating the case order in every round. Timing starts before dispatch and ends after the response body arrives. Headers and transfer framing are outside the byte count. Client JSON parsing and assertions are outside the timed interval. The payload size matched across all samples and both runs. The p95 varied between runs, so these timings describe the local fixture only.

Every run started from a fresh database with all migrations applied. The three synthetic customers shared the same database and product. Each order had one line, one invoice and one delivery. For each customer, the newest order was processing and the rest were delivered. The real Nest route verified synthetic, locally signed bearer tokens and queried PostgreSQL through Prisma. All requests returned HTTP 200, the expected order count, and only the signed-in customer's order numbers.

The payload grows with the customer's order history. At one poll roughly every ten seconds, the 200-order fixture sends about 400,000 uncompressed body bytes per minute for one visible page with an open order. This is an estimate from the payload and polling interval. The benchmark used serial HTTP calls and did not measure concurrent users, browser rendering, or the hosted store. The existing `watchOrderHistory.test.ts` passed all 11 tests separately, including visibility, final delivery, and account switch behavior.

I would keep the current refresh behavior based on this measurement. The larger payload is clear, but the local runs do not establish a user-facing performance problem. If long order histories become common, measure representative order sizes and concurrent traffic in an approved test environment before deciding whether to refresh delivery status separately.

## Reproduce

Use Node 24 and a copy of the stated revision that contains the measurement script at `backend/test/order-history.measurement.mjs`. From the repository root, install the project dependencies, build the backend, and install the embedded database package in a temporary directory.

```sh
(cd backend && npm ci && npm run build)
measurement_tools="$(mktemp -d)"
npm install --prefix "$measurement_tools" --no-save --no-package-lock embedded-postgres@17.11.0-beta.19
env -i PATH="$PATH" \
  RALLY_EMBEDDED_POSTGRES_MODULE="$measurement_tools/node_modules/embedded-postgres/dist/index.js" \
  node backend/test/order-history.measurement.mjs
```

To run the existing polling tests from the repository root:

```sh
(cd frontend && npm ci && npm test -- src/pages/customer/watchOrderHistory.test.ts)
```

The measurement starts its own loopback-only cluster and application port and removes its temporary cluster directory when it exits. It uses generated local test credentials. The separate package installation remains in the directory named by `measurement_tools`, which can be removed after the run.
