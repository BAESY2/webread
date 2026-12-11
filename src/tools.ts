import { parseHtml, wordCount, Parsed } from "./parse";
import { safeFetch, isHtml, ToolError, validateUrl, Fetched } from "./fetcher";

type Args = Record<string, unknown>;
type FetchImpl = typeof fetch;

function num(v: unknown, def: number, min: number, max: number, name: string): number {
  if (v === undefined || v === null || v === "") return def;
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new ToolError("invalid_argument", "'" + name + "' must be a number");
  return Math.min(max, Math.max(min, Math.floor(n)));
}
function bool(v: unknown, def: boolean): boolean {
  if (v === undefined || v === null || v === "") return def;
  if (typeof v === "boolean") return v;
  if (v === "true" || v === "1") return true;
  if (v === "false" || v === "0") return false;
  throw new ToolError("invalid_argument", "boolean argument expected");
}

async function getPage(url: unknown, fetchImpl?: FetchImpl): Promise<Fetched> {
  const f = await safeFetch(url, { fetchImpl });
  if (f.status >= 400) throw new ToolError("upstream_status", "Target returned HTTP " + f.status, 502);
  return f;
}

function truncate(s: string, max: number) { return s.length > max ? { text: s.slice(0, max), truncated: true } : { text: s, truncated: false }; }

export async function readUrl(args: Args, fetchImpl?: FetchImpl) {
  const maxChars = num(args.max_chars, 20000, 500, 100000, "max_chars");
  const mainOnly = bool(args.main_only, true);
  const f = await getPage(args.url, fetchImpl);
  let markdown: string, title = "", lang: string | null = null, description: string | null = null, usedMain = false;
  if (isHtml(f.contentType, f.body)) {
    const p = await parseHtml(f.body, f.finalUrl, { mainOnly, maxLinks: 0 });
    markdown = p.markdown; title = p.title || p.meta["og:title"] || ""; lang = p.lang;
    description = p.meta["description"] || p.meta["og:description"] || null; usedMain = p.usedMain;
  } else if (/json/.test(f.contentType)) {
    try { markdown = "\u0060\u0060\u0060json\n" + JSON.stringify(JSON.parse(f.body), null, 2) + "\n\u0060\u0060\u0060"; } catch { markdown = f.body; }
  } else if (/^text\/|xml/.test(f.contentType) || !f.contentType) {
    markdown = f.body;
  } else {
    throw new ToolError("unsupported_content", "Unsupported content type: " + f.contentType.split(";")[0], 415);
  }
  const t = truncate(markdown, maxChars);
  return {
    url: f.url, final_url: f.finalUrl, status: f.status, content_type: f.contentType.split(";")[0] || null,
    title, description, lang, main_content_only: usedMain,
    word_count: wordCount(markdown), chars: markdown.length, truncated: t.truncated || f.truncated,
    markdown: t.text,
  };
}

function pick(meta: Record<string, string>, prefix: string) {
  const o: Record<string, string> = {};
  for (const [k, v] of Object.entries(meta)) if (k.startsWith(prefix)) o[k.slice(prefix.length)] = v;
  return o;
}

export function metadataFrom(p: Parsed, f: Pick<Fetched, "url" | "finalUrl" | "status">) {
  const m = p.meta;
  const og = pick(m, "og:"), tw = pick(m, "twitter:");
  let origin = ""; try { origin = new URL(f.finalUrl).origin; } catch { /* */ }
  const icons = p.icons.length ? p.icons : [{ url: origin + "/favicon.ico", rel: "icon (default /favicon.ico, not verified)", sizes: null, type: null }];
  return {
    url: f.url, final_url: f.finalUrl, status: f.status,
    title: p.title || og["title"] || null,
    description: m["description"] || og["description"] || tw["description"] || null,
    canonical: p.canonical, lang: p.lang,
    site_name: og["site_name"] || m["application-name"] || null,
    image: og["image"] || og["image:url"] || tw["image"] || null,
    author: m["author"] || m["article:author"] || null,
    published_time: m["article:published_time"] || m["date"] || m["pubdate"] || null,
    modified_time: m["article:modified_time"] || m["og:updated_time"] || null,
    keywords: m["keywords"] ? m["keywords"].split(",").map((s) => s.trim()).filter(Boolean).slice(0, 50) : [],
    theme_color: m["theme-color"] || null,
    robots: m["robots"] || null,
    open_graph: og, twitter: tw,
    icons, manifest: p.manifest, feeds: p.feeds, hreflang: p.hreflang,
    json_ld: p.jsonLd,
  };
}

export async function getMetadata(args: Args, fetchImpl?: FetchImpl) {
  const f = await getPage(args.url, fetchImpl);
  if (!isHtml(f.contentType, f.body)) throw new ToolError("unsupported_content", "Not an HTML page: " + (f.contentType.split(";")[0] || "unknown"), 415);
  const p = await parseHtml(f.body, f.finalUrl, { mainOnly: false, maxLinks: 0 });
  return metadataFrom(p, f);
}

export async function extractLinks(args: Args, fetchImpl?: FetchImpl) {
  const limit = num(args.limit, 200, 1, 1000, "limit");
  const scope = args.scope === undefined || args.scope === null || args.scope === "" ? "all" : args.scope;
  if (typeof scope !== "string" || !["all", "internal", "external"].includes(scope)) throw new ToolError("invalid_argument", "'scope' must be all, internal or external");
  const f = await getPage(args.url, fetchImpl);
  if (!isHtml(f.contentType, f.body)) throw new ToolError("unsupported_content", "Not an HTML page", 415);
  const p = await parseHtml(f.body, f.finalUrl, { mainOnly: false, maxLinks: 5000 });
  const seen = new Set<string>(); const links = [];
  for (const l of p.links) {
    if (scope === "internal" && !l.internal) continue;
    if (scope === "external" && l.internal) continue;
    if (seen.has(l.url)) continue;
    seen.add(l.url);
    links.push(l);
    if (links.length >= limit) break;
  }
  return { url: f.url, final_url: f.finalUrl, status: f.status, scope, total_found: p.links.length, unique_returned: links.length, links };
}

// ---------- robots.txt ----------
export interface RobotsGroup { agents: string[]; rules: { allow: boolean; path: string }[] }
export function parseRobots(txt: string): { groups: RobotsGroup[]; sitemaps: string[] } {
  const groups: RobotsGroup[] = []; const sitemaps: string[] = [];
  let cur: RobotsGroup | null = null; let lastWasAgent = false;
  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === "sitemap") { if (val) sitemaps.push(val); continue; }
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase()); lastWasAgent = true; continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === "allow" || key === "disallow") { if (key === "disallow" && !val) continue; cur.rules.push({ allow: key === "allow", path: val }); }
  }
  return { groups, sitemaps };
}
function ruleMatch(pattern: string, path: string): number {
  const anchored = pattern.endsWith("$");
  const p = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp("^" + p.split("*").map((s) => s.replace(/[.+?^$\{}()|[\]\\]/g, "\\$&")).join(".*") + (anchored ? "$" : ""));
  return re.test(path) ? pattern.length : -1;
}
export function robotsAllows(robots: { groups: RobotsGroup[] }, agent: string, path: string): { allowed: boolean; rule: string | null } {
  const a = agent.toLowerCase();
  let groups = robots.groups.filter((g) => g.agents.some((x) => x !== "*" && a.includes(x)));
  if (!groups.length) groups = robots.groups.filter((g) => g.agents.includes("*"));
  let best = -1, allowed = true, rule: string | null = null;
  for (const g of groups) for (const r of g.rules) {
    const len = ruleMatch(r.path, path);
    if (len < 0) continue;
    if (len > best || (len === best && r.allow)) { best = len; allowed = r.allow; rule = (r.allow ? "Allow: " : "Disallow: ") + r.path; }
  }
  return { allowed, rule };
}

export async function inspectSeo(args: Args, fetchImpl?: FetchImpl) {
  const u = validateUrl(args.url);
  const robotsUrl = u.origin + "/robots.txt";
  const [pageR, robotsR] = await Promise.allSettled([safeFetch(u.toString(), { fetchImpl }), safeFetch(robotsUrl, { fetchImpl, maxBytes: 512 * 1024, accept: "text/plain,*/*" })]);
  if (pageR.status === "rejected") throw pageR.reason;
  const f = pageR.value;
  const issues: { severity: "error" | "warning" | "info"; code: string; message: string }[] = [];
  const add = (severity: "error" | "warning" | "info", code: string, message: string) => issues.push({ severity, code, message });
  if (f.status >= 400) add("error", "http_status", "Page returns HTTP " + f.status);
  if (f.redirects.length) add("info", "redirects", "URL redirects " + f.redirects.length + " time(s) to " + f.finalUrl);
  const html = isHtml(f.contentType, f.body);
  let p: Parsed | null = null;
  if (html) p = await parseHtml(f.body, f.finalUrl, { mainOnly: false, maxLinks: 5000 });
  else add("warning", "not_html", "Response is not HTML (" + (f.contentType || "no content-type") + ")");
  const xRobots = f.headers["x-robots-tag"] || null;
  const metaRobots = p?.meta["robots"] || null;
  const noindex = /noindex|(^|[\s,])none([\s,]|$)/i.test((xRobots || "") + " " + (metaRobots || ""));
  if (noindex) add("error", "noindex", "Page is marked noindex (" + [metaRobots && "meta robots", xRobots && "X-Robots-Tag"].filter(Boolean).join(" + ") + ")");
  const robots: { status: number | null; found: boolean; sitemaps: string[]; allowed_all: boolean | null; allowed_googlebot: boolean | null; matched_rule: string | null; error?: string } = { status: null, found: false, sitemaps: [], allowed_all: null, allowed_googlebot: null, matched_rule: null };
  if (robotsR.status === "fulfilled") {
    const r = robotsR.value; robots.status = r.status;
    if (r.status === 200 && !/html/.test(r.contentType)) {
      const parsed = parseRobots(r.body); robots.found = true; robots.sitemaps = parsed.sitemaps.slice(0, 50);
      const fu = new URL(f.finalUrl);
      const path = fu.pathname + fu.search;
      const all = robotsAllows(parsed, "*", path), g = robotsAllows(parsed, "googlebot", path);
      robots.allowed_all = all.allowed; robots.allowed_googlebot = g.allowed; robots.matched_rule = g.rule || all.rule;
      if (!g.allowed) add("error", "robots_blocked", "robots.txt blocks Googlebot from this URL (" + g.rule + ")");
      else if (!all.allowed) add("warning", "robots_blocked_generic", "robots.txt blocks generic crawlers (*) from this URL (" + all.rule + ")");
      if (!parsed.sitemaps.length) add("info", "no_sitemap_in_robots", "robots.txt does not declare a Sitemap");
    } else { add("info", "no_robots", "No robots.txt found (HTTP " + r.status + ")"); }
  } else { robots.error = (robotsR.reason as Error)?.message || "fetch failed"; }
  const result: Record<string, unknown> = { url: f.url, final_url: f.finalUrl, status: f.status, redirects: f.redirects, response_ms: f.ms, content_type: f.contentType || null, bytes: f.bytes, x_robots_tag: xRobots, robots_txt: robots };
  if (p) {
    const title = p.title, desc = p.meta["description"] || "";
    if (!title) add("error", "missing_title", "Missing <title>");
    else if (title.length > 60) add("warning", "title_long", "Title is " + title.length + " chars (aim for 60 or fewer)");
    else if (title.length < 10) add("warning", "title_short", "Title is only " + title.length + " chars");
    if (!desc) add("warning", "missing_description", "Missing meta description");
    else if (desc.length > 160) add("warning", "description_long", "Meta description is " + desc.length + " chars (aim for 160 or fewer)");
    else if (desc.length < 50) add("info", "description_short", "Meta description is only " + desc.length + " chars");
    if (!p.h1.length) add("warning", "missing_h1", "No <h1> heading");
    else if (p.h1.length > 1) add("info", "multiple_h1", p.h1.length + " <h1> headings");
    if (!p.canonical) add("warning", "missing_canonical", "No rel=canonical link");
    else if (p.canonical.replace(/\/$/, "") !== f.finalUrl.replace(/\/$/, "")) add("info", "canonical_differs", "Canonical points to a different URL: " + p.canonical);
    if (!p.lang) add("info", "missing_lang", "<html> has no lang attribute");
    if (!p.meta["viewport"]) add("warning", "missing_viewport", "No meta viewport (mobile rendering)");
    if (!p.meta["og:title"]) add("info", "missing_og_title", "No og:title");
    if (!p.meta["og:image"]) add("info", "missing_og_image", "No og:image (link previews will be plain)");
    if (!p.jsonLd.length) add("info", "no_structured_data", "No JSON-LD structured data");
    const internal = p.links.filter((l) => l.internal).length;
    result.title = title || null; result.title_length = title.length; result.description = desc || null; result.description_length = desc.length;
    result.canonical = p.canonical; result.lang = p.lang; result.meta_robots = metaRobots; result.h1 = p.h1.slice(0, 10);
    result.headings_outline = p.headings.slice(0, 60); result.hreflang = p.hreflang; result.has_open_graph = !!p.meta["og:title"]; result.has_twitter_card = !!p.meta["twitter:card"];
    result.json_ld_types = p.jsonLd.map((j) => (j && typeof j === "object" ? (j as Record<string, unknown>)["@type"] ?? null : null)).filter((x) => x !== null).slice(0, 20);
    result.links = { total: p.links.length, internal, external: p.links.length - internal }; result.images = p.images;
    result.word_count = wordCount(p.markdown);
  }
  const score = Math.max(0, 100 - issues.reduce((s, i) => s + (i.severity === "error" ? 25 : i.severity === "warning" ? 8 : 2), 0));
  result.indexable = !noindex && f.status < 400 && robots.allowed_googlebot !== false;
  result.score = score; result.issues = issues;
  return result;
}

export interface ToolDef { name: string; title: string; description: string; inputSchema: Record<string, unknown>; cost: number; run: (a: Args, f?: FetchImpl) => Promise<unknown> }
const urlProp = { type: "string", description: "Absolute http(s) URL of a public web page (scheme optional, https assumed)." };
export const TOOLS: ToolDef[] = [
  { name: "read_url", title: "Read URL as Markdown", cost: 1, run: readUrl,
    description: "Fetch a public web page and return its main content as clean Markdown (boilerplate like nav, footer, cookie banners and scripts removed), plus title, description, language and word count. Use this to read articles, docs, product pages or any URL before answering.",
    inputSchema: { type: "object", properties: { url: urlProp, max_chars: { type: "integer", minimum: 500, maximum: 100000, default: 20000, description: "Truncate markdown to this many characters." }, main_only: { type: "boolean", default: true, description: "Keep only the main/article content when detectable. Set false to include the whole page body." } }, required: ["url"], additionalProperties: false } },
  { name: "get_metadata", title: "Get page metadata", cost: 1, run: getMetadata,
    description: "Return a page's metadata as JSON: title, description, canonical URL, Open Graph and Twitter card tags, favicons/icons, RSS/Atom feeds, hreflang alternates, author/published dates and parsed JSON-LD structured data. Use for link previews, citations and entity facts.",
    inputSchema: { type: "object", properties: { url: urlProp }, required: ["url"], additionalProperties: false } },
  { name: "extract_links", title: "Extract links", cost: 1, run: extractLinks,
    description: "List the hyperlinks on a page as absolute URLs with their anchor text, rel attribute and whether they are internal (same site) or external. Deduplicated. Use to crawl a site, find docs/pricing/contact pages, or collect sources.",
    inputSchema: { type: "object", properties: { url: urlProp, scope: { type: "string", enum: ["all", "internal", "external"], default: "all" }, limit: { type: "integer", minimum: 1, maximum: 1000, default: 200 } }, required: ["url"], additionalProperties: false } },
  { name: "inspect_seo", title: "Inspect SEO / indexability", cost: 2, run: inspectSeo,
    description: "Audit a URL for search indexability and on-page SEO: HTTP status and redirects, robots.txt rules for Googlebot and *, sitemaps, meta robots / X-Robots-Tag, title and description lengths, H1s and heading outline, canonical, hreflang, Open Graph, JSON-LD types, link counts, and a prioritized issue list with a 0-100 score. Costs 2 calls.",
    inputSchema: { type: "object", properties: { url: urlProp }, required: ["url"], additionalProperties: false } },
];
export const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));
