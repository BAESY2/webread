# WebRead — web pages → clean Markdown, metadata, links & SEO audits for AI agents

Live: **https://webread.sbae36175.workers.dev** · Docs: [/docs](https://webread.sbae36175.workers.dev/docs) · MCP: `https://webread.sbae36175.workers.dev/mcp`

A Cloudflare Worker that exposes 4 read-only tools both as a **remote MCP server** (Streamable HTTP, stateless JSON) and a **REST API**:

| Tool | REST | Cost | What it returns |
|---|---|---|---|
| read_url | GET/POST /v1/read | 1 | Main content as clean Markdown (nav/footer/cookie banners/scripts stripped), title, description, lang, word count |
| get_metadata | GET/POST /v1/metadata | 1 | Title, description, canonical, Open Graph, Twitter card, icons, feeds, hreflang, dates, parsed JSON-LD |
| extract_links | GET/POST /v1/links | 1 | Deduplicated absolute links with anchor text, rel, internal/external |
| inspect_seo | GET/POST /v1/seo | 2 | Status/redirects, robots.txt rules (Googlebot & *), sitemaps, noindex, title/description/H1/canonical/hreflang/OG/JSON-LD checks, issues + 0-100 score |

Discovery: /.well-known/mcp/server-card.json, /openapi.json, /llms.txt, GET /v1/tools.

## Tiers & metering

| Tier | Daily | Burst | How |
|---|---|---|---|
| anon | 50 / IP | 10/min | no key |
| free | 500 | 60/min | POST /v1/keys |
| pro | 25,000 | 600/min | US$9/mo, flipped manually (admin endpoint) |

* Daily quota is authoritative in **D1** (usage_daily, one upsert … RETURNING per call). Burst limit is a per-isolate sliding window (best effort, zero writes).
* Keys look like wr_ + 40 hex; only the SHA-256 hash is stored (api_keys). Key lookups are cached in-isolate for 60 s.
* Anonymous callers are counted by a salted SHA-256 of the IP (raw IP never stored).
* Key creation is capped at 5 per IP per day.
* Per-tool daily totals in tool_daily.
* Response headers: X-RateLimit-Limit / -Remaining / -Reset, X-Tier.

### Get a key

```bash
curl -X POST https://webread.sbae36175.workers.dev/v1/keys -H 'content-type: application/json' -d '{"email":"you@example.com"}'
```

### Use it

```bash
curl 'https://webread.sbae36175.workers.dev/v1/read?url=https://example.com' -H 'Authorization: Bearer wr_...'
claude mcp add --transport http webread https://webread.sbae36175.workers.dev/mcp --header "Authorization: Bearer wr_..."
```

### Upgrade a key to Pro (admin)

```bash
curl -X POST https://webread.sbae36175.workers.dev/admin/tier -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H 'content-type: application/json' -d '{"prefix":"wr_1a2b3c4d","tier":"pro"}'
curl https://webread.sbae36175.workers.dev/admin/stats -H "Authorization: Bearer $ADMIN_TOKEN"
```
(or SQL in D1: UPDATE api_keys SET tier='pro' WHERE prefix='wr_1a2b3c4d';)

## Safety

Public http(s) only; ports 80/443/8080/8443; private/loopback/link-local/CGNAT/internal hostnames and credentials-in-URL refused; every redirect hop (max 5) re-validated; 3 MB / 12 s cap; no JS execution; fetched content is not stored.

## Develop / test / deploy

```bash
npm install
npm test          # node:test, real lol-html engine via html-rewriter-wasm (18 tests)
npm run typecheck
npx wrangler d1 execute webread --remote --file=schema.sql   # first time only
npx wrangler secret put SALT && npx wrangler secret put ADMIN_TOKEN
npx wrangler deploy
```

Layout: src/parse.ts (HTMLRewriter → Markdown/metadata), src/fetcher.ts (SSRF-safe fetch), src/tools.ts (tool logic + schemas), src/meter.ts (keys, quotas, D1 store), src/app.ts (router, REST, MCP JSON-RPC, admin), src/pages.ts (landing/docs/terms/privacy/OpenAPI/server card/llms.txt).

## MCP Registry

server.json is ready (io.github.BAESY2/webread). Publish either with the manual workflow .github/workflows/publish-mcp-registry.yml (GitHub OIDC, no interactive login) or locally: mcp-publisher login github && mcp-publisher publish.
