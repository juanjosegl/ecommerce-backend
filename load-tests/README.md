# Load tests (k6)

`shop.js` simulates two kinds of visitors at the same time:

| Scenario | What a virtual user does |
|---|---|
| `browse` | Lists the catalog and categories, reads, opens a random product, reads again |
| `checkout` | Logs in, places a one-unit order with a shipping address, lists their orders |

All checkouts buy the same product on purpose: it stresses the row lock that keeps stock from being oversold. `setup()` creates that product (with very deep stock) and 20 customers, so the demo catalog is never drained.

## Profiles

| Profile | Browse VUs | Checkout VUs | Duration | Purpose |
|---|---|---|---|---|
| `smoke` (default) | 2 | 1 | 30 s | Does the script and the API work at all? Runs on every PR. |
| `load` | ramp to 30 | ramp to 5 | 3 min | Expected peak. Runs on every push to `main`. |
| `stress` | ramp to 150 | ramp to 20 | 3.5 min | Where does it start to degrade? |

## Thresholds (SLOs)

The run fails if any of these is missed:

- `http_req_failed` < 1 %
- catalog requests p95 < 500 ms
- `POST /orders` p95 < 1 s
- checks > 99 %

## Run it

The API must run with `THROTTLE_DISABLED=true` (all virtual users share one IP and would hit the rate limit) and the demo seed. See [docs/qa](https://github.com/juanjosegl/ecommerce-frontend/tree/main/docs/qa#run-everything-locally) for starting it locally.

With k6 installed:

```powershell
k6 run load-tests/shop.js
```

```powershell
k6 run -e PROFILE=load load-tests/shop.js
```

With Docker instead (from the repository root):

```powershell
docker run --rm -v "${PWD}/load-tests:/scripts:ro" -v "${PWD}/reports/k6:/reports" -e PROFILE=load -e BASE_URL=http://host.docker.internal:3000 -e REPORT_DIR=/reports -e K6_WEB_DASHBOARD=true -e K6_WEB_DASHBOARD_EXPORT=/reports/load.html grafana/k6 run /scripts/shop.js
```

Outputs in `reports/k6/`: `summary-<profile>.txt` and `.json`, plus an HTML dashboard when `K6_WEB_DASHBOARD_EXPORT` is set.

| Variable | Default | |
|---|---|---|
| `PROFILE` | `smoke` | `smoke`, `load` or `stress` |
| `BASE_URL` | `http://localhost:3000` | Only local hosts are allowed |
| `ALLOW_REMOTE` | — | `true` to target another host you own (a staging environment). Never production. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | seeded admin | Used in `setup()` to create the test product |
| `REPORT_DIR` | `reports/k6` | Where summaries are written |

Latest results are in the [test summary report](https://github.com/juanjosegl/ecommerce-frontend/blob/main/docs/qa/TEST-SUMMARY-REPORT.md#3-performance-results-k6).
