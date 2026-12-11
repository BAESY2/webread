import { TOOLS } from "./tools";
import { TIERS } from "./meter";

export const NAME = "webread";
export const VERSION = "1.0.0";
export const REGISTRY_NAME = "io.github.BAESY2/webread";
export const CONTACT = "sbae36175-4780zr@mail.grokbot.com";
const TAGLINE = "Web pages to clean Markdown, metadata, links and SEO audits - for AI agents. MCP + REST.";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const CSS = [
  ":root{--fg:#111;--mut:#555;--bg:#fff;--card:#f6f7f9;--acc:#2457f5;--bd:#e3e5ea}",
  "@media(prefers-color-scheme:dark){:root{--fg:#eceef2;--mut:#a3a8b3;--bg:#0f1115;--card:#171a21;--acc:#7c9bff;--bd:#272b35}}",
  "*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--fg);background:var(--bg)}",
  ".w{max-width:880px;margin:0 auto;padding:28px 20px 60px}a{color:var(--acc)}h1{font-size:2.1rem;line-height:1.2;margin:.2em 0}h2{margin-top:2.2em;border-top:1px solid var(--bd);padding-top:1.2em}",
  "nav.top{display:flex;gap:18px;align-items:center;font-size:.95rem}nav.top b{margin-right:auto;font-size:1.1rem}",
  "pre,code{font:13.5px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}pre{background:var(--card);border:1px solid var(--bd);padding:14px;border-radius:8px;overflow:auto}",
  "code{background:var(--card);padding:1px 5px;border-radius:4px}pre code{background:none;padding:0}",
  ".grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}.card{background:var(--card);border:1px solid var(--bd);border-radius:10px;padding:16px}",
  ".card h3{margin:.1em 0 .4em;font-size:1.05rem}.mut{color:var(--mut)}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid var(--bd);padding:8px;text-align:left;vertical-align:top}",
  "button{background:var(--acc);color:#fff;border:0;border-radius:8px;padding:10px 16px;font-size:1rem;cursor:pointer}input{padding:9px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);color:var(--fg);min-width:240px}",
  "#keyout{margin-top:12px}footer{margin-top:50px;font-size:.9rem;color:var(--mut)}",
].join("");

function layout(origin: string, title: string, desc: string, body: string, path = "/") {
  return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
    "<title>" + esc(title) + "</title><meta name=\"description\" content=\"" + esc(desc) + "\"><link rel=\"canonical\" href=\"" + origin + path + "\">" +
    "<meta property=\"og:title\" content=\"" + esc(title) + "\"><meta property=\"og:description\" content=\"" + esc(desc) + "\"><meta property=\"og:type\" content=\"website\"><meta property=\"og:url\" content=\"" + origin + path + "\">" +
    "<link rel=\"alternate\" type=\"application/json\" title=\"MCP server card\" href=\"/.well-known/mcp/server-card.json\"><link rel=\"service-desc\" type=\"application/json\" href=\"/openapi.json\">" +
    "<style>" + CSS + "</style></head><body><div class=\"w\"><nav class=\"top\"><b><a href=\"/\" style=\"color:inherit;text-decoration:none\">WebRead</a></b><a href=\"/docs\">Docs</a><a href=\"/docs#pricing\">Pricing</a><a href=\"/openapi.json\">OpenAPI</a><a href=\"/llms.txt\">llms.txt</a></nav>" +
    body + "<footer>WebRead v" + VERSION + " &middot; <a href=\"/terms\">Terms</a> &middot; <a href=\"/privacy\">Privacy</a> &middot; <a href=\"https://glama.ai/mcp/connectors/io.github.BAESY2/webread\" rel=\"noopener\">Listed on Glama</a> &middot; Contact: <a href=\"mailto:" + CONTACT + "\">" + CONTACT + "</a></footer></div></body></html>";
}

function tierRows() {
  return "<table><tr><th>Tier</th><th>Daily calls</th><th>Burst</th><th>Price</th><th>How</th></tr>" +
    "<tr><td>Anonymous</td><td>" + TIERS.anon.daily + " / IP</td><td>" + TIERS.anon.perMinute + "/min</td><td>Free</td><td>Just call it, no key</td></tr>" +
    "<tr><td>Free key</td><td>" + TIERS.free.daily.toLocaleString("en-US") + "</td><td>" + TIERS.free.perMinute + "/min</td><td>Free</td><td><code>POST /v1/keys</code> (instant)</td></tr>" +
    "<tr><td>Pro</td><td>" + TIERS.pro.daily.toLocaleString("en-US") + "</td><td>" + TIERS.pro.perMinute + "/min</td><td>US$9 / month</td><td>Email your key prefix (e.g. <code>wr_1a2b3c4d</code>) to <a href=\"mailto:" + CONTACT + "?subject=WebRead%20Pro\">" + CONTACT + "</a>; upgrades are applied manually while self-serve checkout is being built.</td></tr></table>" +
    "<p class=\"mut\">Quotas reset daily at 00:00 UTC. <code>inspect_seo</code> counts as 2 calls (it fetches the page and robots.txt). Failed fetches still count, malformed requests do not.</p>";
}

const keyWidget = "<div class=\"card\"><h3>Get a free API key</h3><p class=\"mut\">" + TIERS.free.daily + " calls/day, instant. Email is optional (only used to contact you about your key).</p>" +
  "<input id=\"em\" type=\"email\" placeholder=\"email (optional)\"> <button id=\"gk\">Create key</button><div id=\"keyout\"></div></div>" +
  "<script>document.getElementById('gk').onclick=async function(){var o=document.getElementById('keyout');o.textContent='...';try{var r=await fetch('/v1/keys',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:document.getElementById('em').value||undefined})});var j=await r.json();if(!r.ok)throw new Error(j.error&&j.error.message||r.status);o.innerHTML='';var p=document.createElement('pre');p.textContent=j.api_key;o.appendChild(p);var n=document.createElement('p');n.className='mut';n.textContent='Shown once - copy it now. Use it as: Authorization: Bearer <key>';o.appendChild(n);}catch(e){o.textContent='Error: '+e.message;}};<\/script>";

export function landingPage(origin: string) {
  const tools = TOOLS.map((t) => "<div class=\"card\"><h3><code>" + t.name + "</code></h3><div>" + esc(t.description) + "</div></div>").join("");
  const body = "<h1>Give your agent clean web pages.</h1><p style=\"font-size:1.15rem\" class=\"mut\">" + esc(TAGLINE) + " Runs on Cloudflare's edge. No browser, no SDK - one HTTP call or one MCP tool.</p>" +
    "<pre><code>curl '" + origin + "/v1/read?url=https://en.wikipedia.org/wiki/Markdown'</code></pre>" +
    "<p>Add it to any MCP client (Claude, Cursor, VS Code, custom agents) as a remote server:</p><pre><code>" + esc(JSON.stringify({ mcpServers: { webread: { url: origin + "/mcp", headers: { Authorization: "Bearer YOUR_KEY" } } } }, null, 2)) + "</code></pre>" +
    "<p class=\"mut\">The key is optional to try it: without one you get " + TIERS.anon.daily + " calls/day per IP.</p>" +
    "<h2>Tools</h2><div class=\"grid\">" + tools + "</div>" +
    "<h2 id=\"pricing\">Pricing</h2>" + tierRows() + keyWidget +
    "<h2>Why WebRead</h2><ul><li><b>Token-efficient:</b> nav, footers, cookie banners, scripts and styles are stripped; main/article content is kept.</li><li><b>Agent-native:</b> MCP Streamable HTTP at <code>/mcp</code>, OpenAPI at <code>/openapi.json</code>, server card at <code>/.well-known/mcp/server-card.json</code>, <code>/llms.txt</code>.</li><li><b>Safe by default:</b> public http(s) only; private/internal addresses, credentials-in-URL and odd ports are refused, and every redirect hop is re-checked.</li><li><b>Honest limits:</b> pages are capped at 3 MB and 12 s; JavaScript is not executed (server-rendered HTML only).</li></ul>";
  return layout(origin, "WebRead - web pages to Markdown & metadata for AI agents (MCP + REST)", TAGLINE, body);
}

export function docsPage(origin: string) {
  const ex = (s: string) => "<pre><code>" + esc(s) + "</code></pre>";
  const tools = TOOLS.map((t) => {
    const props = (t.inputSchema.properties || {}) as Record<string, { type?: string; description?: string; default?: unknown; enum?: string[] }>;
    const req = (t.inputSchema.required || []) as string[];
    const rows = Object.entries(props).map(([k, v]) => "<tr><td><code>" + k + "</code>" + (req.includes(k) ? " *" : "") + "</td><td>" + (v.enum ? v.enum.join(" | ") : v.type || "") + "</td><td>" + esc(v.description || "") + (v.default !== undefined ? " Default: <code>" + esc(String(v.default)) + "</code>" : "") + "</td></tr>").join("");
    return "<h3 id=\"" + t.name + "\"><code>" + t.name + "</code> <span class=\"mut\">(" + t.cost + " call" + (t.cost > 1 ? "s" : "") + ")</span></h3><p>" + esc(t.description) + "</p><table><tr><th>Arg</th><th>Type</th><th>Notes</th></tr>" + rows + "</table>";
  }).join("");
  const body = "<h1>Docs</h1><p class=\"mut\">Base URL: <code>" + origin + "</code></p>" +
    "<h2>Authentication</h2><p>Optional. Send your key as <code>Authorization: Bearer wr_...</code> (or <code>X-API-Key</code>, or <code>?api_key=</code> for clients that only accept a URL). No key = anonymous tier, limited per IP.</p>" +
    "<h3>Get a key</h3>" + ex("curl -X POST " + origin + "/v1/keys -H 'content-type: application/json' -d '{\"email\":\"you@example.com\"}'") + "<p>Returns <code>api_key</code> once. Check usage any time with <code>GET /v1/usage</code>.</p>" +
    "<h2>MCP</h2><p>Endpoint: <code>" + origin + "/mcp</code> - Streamable HTTP (stateless, JSON responses). Protocol versions 2024-11-05 through 2025-11-25.</p>" +
    ex("claude mcp add --transport http webread " + origin + "/mcp --header \"Authorization: Bearer YOUR_KEY\"") +
    ex("curl -s " + origin + "/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \\\n  -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"read_url\",\"arguments\":{\"url\":\"https://example.com\"}}}'") +
    "<h2>REST</h2><table><tr><th>Endpoint</th><th>Tool</th></tr><tr><td><code>GET|POST /v1/read</code></td><td>read_url</td></tr><tr><td><code>GET|POST /v1/metadata</code></td><td>get_metadata</td></tr><tr><td><code>GET|POST /v1/links</code></td><td>extract_links</td></tr><tr><td><code>GET|POST /v1/seo</code></td><td>inspect_seo</td></tr><tr><td><code>POST /v1/tools/{name}</code></td><td>any tool by name</td></tr><tr><td><code>GET /v1/tools</code></td><td>list tools + JSON Schemas</td></tr><tr><td><code>POST /v1/keys</code></td><td>create a free key</td></tr><tr><td><code>GET /v1/usage</code></td><td>today's usage for your key/IP</td></tr></table>" +
    "<p>GET takes arguments as query params; POST takes a JSON body.</p>" +
    ex("curl '" + origin + "/v1/metadata?url=https://github.com' -H 'Authorization: Bearer YOUR_KEY'") +
    ex("curl -X POST " + origin + "/v1/read -H 'content-type: application/json' -d '{\"url\":\"https://example.com\",\"max_chars\":5000}'") +
    "<p>Every response carries <code>X-RateLimit-Limit</code>, <code>X-RateLimit-Remaining</code>, <code>X-RateLimit-Reset</code> and <code>X-Tier</code>. Errors are <code>{\"error\":{\"code\",\"message\"}}</code> with codes like <code>invalid_url</code>, <code>blocked_url</code>, <code>upstream_status</code>, <code>unsupported_content</code>, <code>timeout</code>, <code>rate_limited</code>, <code>unauthorized</code>.</p>" +
    "<h2>Tools</h2>" + tools +
    "<h2 id=\"pricing\">Pricing &amp; limits</h2>" + tierRows() +
    "<h2>Limits &amp; behavior</h2><ul><li>Public http(s) URLs only; ports 80/443/8080/8443. Private, loopback, link-local and internal hosts are refused, including via redirects (max 5).</li><li>Max 3 MB downloaded, 12 s timeout. JavaScript is not executed.</li><li>User-Agent: <code>WebReadBot/1.0 (+" + origin + "/docs)</code>.</li><li>Fetched content is not stored.</li></ul>" +
    "<h2>Discovery</h2><ul><li><a href=\"/.well-known/mcp/server-card.json\">/.well-known/mcp/server-card.json</a></li><li><a href=\"/openapi.json\">/openapi.json</a></li><li><a href=\"/llms.txt\">/llms.txt</a></li></ul>";
  return layout(origin, "WebRead docs - MCP + REST API reference", "API reference for WebRead: read_url, get_metadata, extract_links, inspect_seo. MCP endpoint, REST endpoints, keys and limits.", body, "/docs");
}

export function termsPage(origin: string) {
  return layout(origin, "WebRead terms of service", "Terms of service for WebRead.", "<h1>Terms of Service</h1><p class=\"mut\">Effective 2026-12-11</p>" +
    "<p>By calling the WebRead API or MCP server (the \"Service\") you agree to these terms.</p><ol>" +
    "<li><b>What the Service does.</b> It fetches publicly reachable web pages you request and returns derived data (Markdown, metadata, links, audits). It does not execute JavaScript and does not log in anywhere.</li>" +
    "<li><b>Your responsibility.</b> You are responsible for the URLs you submit and for how you use the output, including compliance with the target site's terms, robots policies, copyright and applicable law.</li>" +
    "<li><b>Prohibited use.</b> No use for unlawful purposes; no attacking, overloading or probing systems; no attempts to reach private networks or bypass the Service's protections; no reselling keys; no harvesting personal data for spam or surveillance. We may block keys, IPs or target domains that abuse the Service.</li>" +
    "<li><b>Keys and quotas.</b> Keys are personal to the holder. Quotas and prices are listed in the docs and may change with notice on the docs page. Paid Pro access is billed monthly in advance; cancel any time and it stays active until the end of the paid period.</li>" +
    "<li><b>No warranty.</b> The Service is provided \"as is\" without warranties of accuracy, availability or fitness for a purpose. Extracted content can be incomplete or wrong.</li>" +
    "<li><b>Liability.</b> To the maximum extent permitted by law, our total liability is limited to the amount you paid for the Service in the 3 months before the claim.</li>" +
    "<li><b>Changes &amp; termination.</b> We may update these terms or discontinue the Service; material changes are posted here. Contact: " + CONTACT + ".</li></ol>", "/terms");
}

export function privacyPage(origin: string) {
  return layout(origin, "WebRead privacy policy", "Privacy policy for WebRead.", "<h1>Privacy Policy</h1><p class=\"mut\">Effective 2026-12-11</p><ul>" +
    "<li><b>API keys:</b> we store only a SHA-256 hash of your key, its 11-character prefix, its tier, creation time and, if you provide it, your email and label.</li>" +
    "<li><b>Usage counters:</b> daily call counts per key, and per anonymous caller keyed by a salted hash of the IP address (the raw IP is not stored). Daily per-tool totals.</li>" +
    "<li><b>Content:</b> pages fetched on your behalf and the results are not stored by us. Our host (Cloudflare) may keep short-lived operational logs.</li>" +
    "<li><b>Use:</b> only to operate quotas, prevent abuse and contact you about your key. We do not sell data.</li>" +
    "<li><b>Deletion:</b> email " + CONTACT + " with your key prefix to delete your key and email.</li></ul>", "/privacy");
}

export function openapi(origin: string) {
  const paths: Record<string, unknown> = {};
  const alias: Record<string, string> = { read_url: "/v1/read", get_metadata: "/v1/metadata", extract_links: "/v1/links", inspect_seo: "/v1/seo" };
  for (const t of TOOLS) {
    const props = (t.inputSchema.properties || {}) as Record<string, Record<string, unknown>>;
    const req = (t.inputSchema.required || []) as string[];
    paths[alias[t.name]] = {
      get: { operationId: t.name, summary: t.title, description: t.description, parameters: Object.entries(props).map(([k, v]) => ({ name: k, in: "query", required: req.includes(k), schema: v })), responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object" } } } }, "4XX": { $ref: "#/components/responses/Error" }, "429": { $ref: "#/components/responses/Error" } } },
      post: { operationId: t.name + "_post", summary: t.title, requestBody: { required: true, content: { "application/json": { schema: t.inputSchema } } }, responses: { "200": { description: "OK", content: { "application/json": { schema: { type: "object" } } } }, "4XX": { $ref: "#/components/responses/Error" } } },
    };
  }
  paths["/v1/keys"] = { post: { operationId: "create_key", summary: "Create a free API key", security: [], requestBody: { required: false, content: { "application/json": { schema: { type: "object", properties: { email: { type: "string", format: "email" }, label: { type: "string" } } } } } }, responses: { "201": { description: "Key created (shown once)" } } } };
  paths["/v1/usage"] = { get: { operationId: "get_usage", summary: "Today's usage and limits", responses: { "200": { description: "OK" } } } };
  return {
    openapi: "3.1.0",
    info: { title: "WebRead API", version: VERSION, description: TAGLINE, contact: { email: CONTACT }, termsOfService: origin + "/terms" },
    servers: [{ url: origin }],
    security: [{ bearer: [] }, {}],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Optional. Free key from POST /v1/keys." } }, responses: { Error: { description: "Error", content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } } } } } } },
    paths,
  };
}

export function serverCard(origin: string) {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json",
    version: "1.0",
    protocolVersion: "2025-06-18",
    serverInfo: { name: NAME, title: "WebRead", version: VERSION },
    name: REGISTRY_NAME,
    description: TAGLINE,
    documentationUrl: origin + "/docs",
    websiteUrl: origin,
    transport: { type: "streamable-http", endpoint: origin + "/mcp" },
    remotes: [{ type: "streamable-http", url: origin + "/mcp" }],
    capabilities: { tools: { listChanged: false } },
    authentication: { required: false, schemes: ["bearer"], description: "Optional bearer API key. Anonymous: " + TIERS.anon.daily + "/day per IP. Free key (" + TIERS.free.daily + "/day): POST " + origin + "/v1/keys" },
    tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema })),
  };
}

export function llmsTxt(origin: string) {
  return ["# WebRead", "", "> " + TAGLINE, "", "WebRead is a remote MCP server and REST API. Use it to read any public URL as clean Markdown, get metadata (Open Graph, JSON-LD, favicons, feeds), extract links, or audit SEO/indexability.", "",
    "- MCP endpoint (Streamable HTTP): " + origin + "/mcp", "- OpenAPI: " + origin + "/openapi.json", "- MCP server card: " + origin + "/.well-known/mcp/server-card.json", "- Docs: " + origin + "/docs", "",
    "## Tools", ...TOOLS.map((t) => "- " + t.name + ": " + t.description), "",
    "## Access", "- No key: " + TIERS.anon.daily + " calls/day per IP", "- Free key: " + TIERS.free.daily + " calls/day. Create one with: POST " + origin + "/v1/keys", "- Pro: " + TIERS.pro.daily + " calls/day, US$9/month (see " + origin + "/docs#pricing)", "- Auth header: Authorization: Bearer <key>", ""].join("\n");
}
