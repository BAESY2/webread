import { test } from "node:test";
import assert from "node:assert/strict";
import * as core from "../.testbuild/core.mjs";
import { wasmRunner } from "./setup.mjs";
core.setRunner(wasmRunner());

const ARTICLE = '<!doctype html><html lang="en"><head><title>Hello &amp; World</title><meta name="description" content="A test page"><meta property="og:title" content="OG Hello"><meta property="og:image" content="/img.png"><link rel="canonical" href="https://ex.com/post"><link rel="icon" href="/fav.png" sizes="32x32"><link rel="alternate" type="application/rss+xml" href="/feed.xml" title="Feed"><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Hello"}<\/script><style>.x{color:red}</style></head><body><header><nav><a href="/">Home</a><a href="/about">About</a></nav></header><div class="cookie-banner">We use cookies</div><main><h1>Main Title</h1><p>This is <strong>bold</strong> and <em>italic</em> text with a <a href="https://other.org/x">link</a>.</p><ul><li>One</li><li>Two<ul><li>Nested</li></ul></li></ul><ol><li>First</li><li>Second</li></ol><pre><code>const a = 1;\n  indented();</code></pre><table><tr><th>Name</th><th>Qty</th></tr><tr><td>Apple</td><td>3</td></tr></table><p>Entity test: &lt;tag&gt; &#169; &#x263A; caf&eacute;</p><img src="/pic.jpg" alt="A picture"><script>alert(1)<\/script><p>' + 'Filler sentence to make main content long enough. '.repeat(6) + '</p></main><footer>Copyright footer text</footer></body></html>';

test("parseHtml: main content markdown", async () => {
  const p = await core.parseHtml(ARTICLE, "https://ex.com/post");
  assert.equal(p.title, "Hello & World");
  assert.equal(p.lang, "en");
  assert.ok(p.usedMain);
  const md = p.markdown;
  assert.match(md, /^# Main Title/);
  assert.match(md, /This is \*\*bold\*\* and _italic_ text with a \[link\]\(https:\/\/other\.org\/x\)\./);
  assert.match(md, /- One\n- Two\n  - Nested/);
  assert.match(md, /1\. First\n2\. Second/);
  assert.match(md, /\u0060\u0060\u0060\nconst a = 1;\n  indented\(\);\n\u0060\u0060\u0060/);
  assert.match(md, /\| Name \| Qty \|\n\| --- \| --- \|\n\| Apple \| 3 \|/);
  assert.match(md, /Entity test: <tag> © ☺ café/);
  assert.match(md, /!\[A picture\]\(https:\/\/ex\.com\/pic\.jpg\)/);
  for (const bad of ["alert(1)", "color:red", "Copyright footer", "We use cookies", "About", "@context"]) assert.ok(!md.includes(bad), "should not include " + bad);
});

test("parseHtml: metadata and links", async () => {
  const p = await core.parseHtml(ARTICLE, "https://ex.com/post", { mainOnly: false });
  assert.equal(p.canonical, "https://ex.com/post");
  assert.equal(p.meta["description"], "A test page");
  assert.equal(p.icons[0].url, "https://ex.com/fav.png");
  assert.equal(p.feeds[0].url, "https://ex.com/feed.xml");
  assert.equal(p.jsonLd[0]["@type"], "Article");
  assert.deepEqual(p.h1, ["Main Title"]);
  const urls = p.links.map((l) => l.url);
  assert.deepEqual(urls, ["https://ex.com/", "https://ex.com/about", "https://other.org/x"]);
  assert.equal(p.links[1].text, "About");
  assert.equal(p.links[1].internal, true);
  assert.equal(p.links[2].internal, false);
  const meta = core.metadataFrom(p, { url: "https://ex.com/post", finalUrl: "https://ex.com/post", status: 200 });
  assert.equal(meta.image, "/img.png");
  assert.equal(meta.open_graph.title, "OG Hello");
});

test("parseHtml: no main element falls back to body, nav removed", async () => {
  const p = await core.parseHtml('<html><body><nav>Menu</nav><div><p>Just text here.</p></div></body></html>', "https://a.com/");
  assert.equal(p.usedMain, false);
  assert.equal(p.markdown, "Just text here.");
});

test("parseHtml: base href and empty links", async () => {
  const p = await core.parseHtml('<html><head><base href="https://cdn.x.com/dir/"></head><body><p><a href="page">Go</a><a href="/empty"></a> <a href="javascript:void(0)">js</a></p></body></html>', "https://x.com/");
  assert.equal(p.markdown, "[Go](https://cdn.x.com/dir/page) js");
  assert.equal(p.links.length, 2);
});

test("decodeEntities", () => {
  assert.equal(core.decodeEntities("&amp;&lt;&gt;&quot;&#39;&#x41;&nbsp;&bogus;"), "&<>\"'A &bogus;");
});

test("validateUrl: blocks SSRF targets", () => {
  for (const bad of ["http://localhost/", "http://127.0.0.1/", "http://10.0.0.5/", "http://192.168.1.1", "http://169.254.169.254/latest", "http://[::1]/", "file:///etc/passwd", "ftp://x.com", "http://user:pw@x.com/", "http://intranet/", "http://x.com:22/", "http://foo.internal/"]) {
    assert.throws(() => core.validateUrl(bad), (e) => e instanceof core.ToolError, bad);
  }
  assert.equal(core.validateUrl("example.com/a#frag").toString(), "https://example.com/a");
  assert.equal(core.validateUrl("http://example.com:8080/").port, "8080");
  assert.throws(() => core.validateUrl(""), /required/);
  assert.throws(() => core.validateUrl(42), /required/);
});

test("robots.txt parsing and matching", () => {
  const r = core.parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.pdf$\n\nUser-agent: Googlebot\nUser-agent: Bingbot\nDisallow: /nogoogle\n\nSitemap: https://x.com/sitemap.xml\n");
  assert.deepEqual(r.sitemaps, ["https://x.com/sitemap.xml"]);
  assert.equal(core.robotsAllows(r, "*", "/private/a").allowed, false);
  assert.equal(core.robotsAllows(r, "*", "/private/ok/1").allowed, true);
  assert.equal(core.robotsAllows(r, "*", "/doc.pdf").allowed, false);
  assert.equal(core.robotsAllows(r, "*", "/doc.pdf?x").allowed, true);
  assert.equal(core.robotsAllows(r, "googlebot", "/private/a").allowed, true);
  assert.equal(core.robotsAllows(r, "googlebot", "/nogoogle").allowed, false);
});

function mockFetch(routes) {
  return async (url, init) => {
    const r = routes[url];
    if (!r) return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    if (r.redirect) return new Response(null, { status: 301, headers: { location: r.redirect } });
    return new Response(r.body, { status: r.status || 200, headers: { "content-type": r.type || "text/html; charset=utf-8", ...(r.headers || {}) } });
  };
}

test("tools: read_url end-to-end with redirect + truncation", async () => {
  const f = mockFetch({ "https://ex.com/old": { redirect: "/post" }, "https://ex.com/post": { body: ARTICLE } });
  const r = await core.TOOL_MAP.get("read_url").run({ url: "ex.com/old", max_chars: 500 }, f);
  assert.equal(r.final_url, "https://ex.com/post");
  assert.equal(r.title, "Hello & World");
  assert.equal(r.truncated, true);
  assert.equal(r.markdown.length, 500);
  assert.ok(r.word_count > 50);
});

test("tools: redirect to private address is blocked", async () => {
  const f = mockFetch({ "https://ex.com/r": { redirect: "http://127.0.0.1/admin" } });
  await assert.rejects(core.TOOL_MAP.get("read_url").run({ url: "https://ex.com/r" }, f), (e) => e.code === "blocked_url");
});

test("tools: upstream 404 and unsupported type", async () => {
  const f = mockFetch({ "https://ex.com/bin": { body: "x", type: "image/png" } });
  await assert.rejects(core.TOOL_MAP.get("read_url").run({ url: "https://ex.com/missing" }, f), (e) => e.code === "upstream_status");
  await assert.rejects(core.TOOL_MAP.get("read_url").run({ url: "https://ex.com/bin" }, f), (e) => e.code === "unsupported_content");
  await assert.rejects(core.TOOL_MAP.get("read_url").run({ url: "https://ex.com/bin", max_chars: "abc" }, f), (e) => e.code === "invalid_argument");
});

test("tools: extract_links scope + inspect_seo", async () => {
  const f = mockFetch({ "https://ex.com/post": { body: ARTICLE, headers: { "x-robots-tag": "noindex" } }, "https://ex.com/robots.txt": { body: "User-agent: *\nDisallow: /post\nSitemap: https://ex.com/s.xml", type: "text/plain" } });
  const l = await core.TOOL_MAP.get("extract_links").run({ url: "https://ex.com/post", scope: "external" }, f);
  assert.deepEqual(l.links.map((x) => x.url), ["https://other.org/x"]);
  const s = await core.TOOL_MAP.get("inspect_seo").run({ url: "https://ex.com/post" }, f);
  assert.equal(s.indexable, false);
  const codes = s.issues.map((i) => i.code);
  assert.ok(codes.includes("noindex"));
  assert.ok(codes.includes("robots_blocked"));
  assert.deepEqual(s.robots_txt.sitemaps, ["https://ex.com/s.xml"]);
  assert.equal(s.title, "Hello & World");
  assert.ok(s.score < 60);
});
