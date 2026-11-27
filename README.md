# api-testing-postman

[![API tests](https://github.com/ammaralkhatib-qa/api-testing-postman/actions/workflows/api-tests.yml/badge.svg)](https://github.com/ammaralkhatib-qa/api-testing-postman/actions/workflows/api-tests.yml)

API test suite for the public practice REST API [dummyjson.com](https://dummyjson.com), built as a **Postman collection (v2.1)** and run headlessly with **Newman** locally and in **GitHub Actions** (on every push, pull request and nightly).

![htmlextra report](docs/htmlextra-report.png)

## What this shows

- **Test design, not just calls:** positive, negative and boundary cases for every resource, each with a clear expected result.
- **Layered assertions in every request:** status code, response-time budget, content type, JSON schema, and field-level checks (for example cart line totals equal price x quantity, sorted results really are sorted).
- **Request chaining:** the login saves the token and user id; later requests use them. Ids for single-item calls come from the previous list response, not from hard-coded values.
- **Data-driven runs:** login and search cases live in `data/login-cases.json` and `data/search-cases.csv`, so adding a case means adding a row.
- **CI and monitoring mindset:** Newman runs in GitHub Actions on push/PR and on a nightly cron, and the HTML report is uploaded as an artifact.

## Test inventory (real counts from a local run)

| Run | Folder(s) | Requests | Assertions |
|---|---|---|---|
| Functional | Auth (7), Products (14), Carts (8), Users (8), Negative & edge (15) | 52 | 281 |
| Data-driven login | 1 request x 7 rows in `login-cases.json` | 7 | 28 |
| Data-driven search | 1 request x 6 rows in `search-cases.csv` | 6 | 36 |
| **Total** | | **65 executed** (54 distinct in the collection) | **345** |

Result of the last local runs: `npm test` executed twice in a row, 0 failures both times. The suite runs against a live third-party service, so a failure can also mean the service is down; the nightly run is there to show that.

What is covered:

- **Auth:** valid login (token saved), `/auth/me` with Bearer, token refresh, wrong password (400), missing password (400), no token (401), malformed token (401).
- **Products:** list, pagination (two pages, no overlap), search (hit and miss), sort by price, category filter, category list, single product, 404, simulated add / update / delete.
- **Carts:** list, single, carts of the logged-in user, simulated add / update / delete, 404, missing `userId` (400).
- **Users:** paged list, single, filter, no-match filter, sort by number and by text, search, 404.
- **Negative & edge:** text and negative ids, negative and text `limit`/`skip`, `limit=0`, `limit=1000`, `limit=1`, `skip` past the end, unknown `sortBy`, injection-style search text, writes to unknown ids.

## Quick start

Prerequisites: Node 18+ (developed on Node 24).

```bash
npm install
npm test                  # functional + both data-driven runs, HTML reports in reports/
```

Run one part:

```bash
npm run test:api          # functional folders only
npm run test:login        # data-driven login (data/login-cases.json)
npm run test:search       # data-driven search (data/search-cases.csv)
npm run screenshot        # Playwright screenshot of the functional report -> docs/
```

On a network with TLS inspection (corporate proxy) set `NODE_OPTIONS=--use-system-ca` before `npm install` / `npm test`. Do not disable certificate checks.

Reports: `reports/functional.html`, `reports/data-driven-login.html`, `reports/data-driven-search.html`.

## Import into Postman

1. Postman > **Import** > select `collections/dummyjson.postman_collection.json` and `environments/dummyjson.postman_environment.json`.
2. Select the environment **DummyJSON - public** (top right).
3. Run the folders **Auth, Products, Carts, Users, Negative & edge** with the Collection Runner (keep the order, later requests reuse saved values).
4. For the two *Data-driven* folders, choose the matching file under **Select File** in the runner (`data/login-cases.json` or `data/search-cases.csv`).

The environment only holds the base URL, the public demo credentials (`emilys` / `emilyspass`, published by DummyJSON) and the response-time budget (`maxResponseMs`, 3000). No secrets are stored; tokens are created at run time.

## Project structure

```
collections/dummyjson.postman_collection.json   the Postman collection (the deliverable)
environments/dummyjson.postman_environment.json base URL, demo credentials, time budget
data/login-cases.json, search-cases.csv          data files for the data-driven runs
scripts/build-collection.js                      generates the collection (keeps shared checks and schemas DRY)
scripts/screenshot-report.js                     Playwright screenshot of the HTML report
.github/workflows/api-tests.yml                  CI: push, PR, nightly, report artifact
```

The collection JSON is committed and is what Postman and Newman use. `npm run build:collection` regenerates it from `scripts/build-collection.js`; edit the script, not the JSON, to keep the two in sync.

## Design notes

- **Positive / negative / boundary:** every resource has happy-path checks plus error cases (404 for unknown ids, 400 for bad input, 401 for missing or bad tokens). Pagination is tested at 0, 1, a normal value, above the total and past the end.
- **Chaining:** `Login -> accessToken -> /auth/me`, `list products -> productId -> single product -> update -> delete`, `list carts -> cartId`, `login -> userId -> carts of that user`. Page 2 of the pagination test asserts it does not overlap with page 1 ids saved from page 1.
- **Schemas:** shared JSON schemas (draft-04) are checked with `pm.response.to.have.jsonSchema`, and list items are validated one by one with `tv4`. Error bodies are checked against a message schema, so a change in error shape is caught.
- **Time budget:** one threshold from the environment (`maxResponseMs`), not a number repeated in each test. Typical responses are around 100 ms on this setup.
- **Simulated writes:** DummyJSON accepts POST/PUT/DELETE but does not store anything. Write tests therefore assert the echoed response, and one test proves the "created" product is not retrievable afterwards.

### Behaviours I found while writing the tests

These are asserted as they are today; they are not necessarily what I would accept in a production API.

- `limit=0` returns the whole collection (it means "no limit") instead of an empty page.
- `GET /users/abc` returns **400**, but `GET /products/abc` returns **404**: inconsistent handling of invalid ids.
- A successful login sets an auth cookie that `/auth/me` also accepts. The "no token" test therefore runs before login; run later in the same cookie jar it would get 200.
- `/auth/me` with a token whose signature was altered returned **500** (`invalid signature`) when I tried it manually, while a plainly malformed token returns 401. The suite uses the malformed token for its 401 check.
- Usernames are matched case-insensitively at login (`EMILYS` logs in).
- A product update (`PUT`) returns only the changed fields plus a few others, not the full product, so it is checked with a smaller schema than `GET`.

## CI

`.github/workflows/api-tests.yml` runs `npm ci` and `npm test` on push, pull request, manual dispatch and every night at 03:00 UTC, then uploads `reports/` (the three HTML reports) as the `newman-htmlextra-reports` artifact.

## License

MIT. Test target: the public DummyJSON demo API; credentials used are the ones DummyJSON publishes for it.
