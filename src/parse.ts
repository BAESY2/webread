import { runRewriter, ElementLike } from "./rewriter";

const HARD_SKIP = new Set(["script","style","noscript","template","svg","canvas","iframe","object","embed","head","select","textarea","math"]);
const SOFT_SKIP = new Set(["nav","footer","aside","form","dialog","button"]);
const VOID = new Set(["area","base","br","col","embed","hr","img","input","link","meta","param","source","track","wbr","keygen"]);
const BLOCK = new Set(["p","div","section","article","main","figure","figcaption","dl","dt","dd","table","address","details","summary","header","center","fieldset"]);
const NOISE_WORDS = new Set(["cookie","cookies","consent","gdpr","newsletter","subscribe","popup","modal","advert","advertisement","ads","ad","sponsor","sponsored","share","sharing","social","socials","related","breadcrumb","breadcrumbs","sidebar","sidebars","comment","comments","toc","navbox","editsection","dropdown","portlet","skiplink","promo","paywall","banner-ad"]);
const OUTSIDE_WORDS = new Set(["footer","header","navbar","navigation","masthead","menu","topbar"]);
const LAYOUT_WORDS = new Set(["layout","wrapper","wrap","container","content","page","main","body","app","root","grid","col","row","article","post","entry","story","reference"]);
const NOISE_TOKENS = new Set(["sr-only","visually-hidden","screen-reader-text","mw-jump-link","skip-link","skip-to-content","noprint","mw-editsection","reflist-edit","headerlink","anchor-link","heading-anchor","anchorjs-link"]);
export function isNoisy(classAndId: string, insideMain: boolean): boolean {
  for (const tok of classAndId.toLowerCase().split(/\s+/)) {
    if (!tok) continue;
    if (NOISE_TOKENS.has(tok)) return true;
    const words = tok.split(/[-_]+/).filter(Boolean);
    if (words.some((w) => LAYOUT_WORDS.has(w))) continue;
    if (words.some((w) => NOISE_WORDS.has(w) || (!insideMain && OUTSIDE_WORDS.has(w)))) return true;
  }
  return false;
}

const NAMED: Record<string,string> = { amp:"&", lt:"<", gt:">", quot:'"', apos:"'", nbsp:" ", ndash:"–", mdash:"—", hellip:"…", copy:"©", reg:"®", trade:"™", laquo:"«", raquo:"»", ldquo:"“", rdquo:"”", lsquo:"‘", rsquo:"’", middot:"·", bull:"•", deg:"°", euro:"€", pound:"£", yen:"¥", cent:"¢", times:"×", divide:"÷" };
const LATIN1 = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");
const NAMED_CS: Record<string, string> = {};
LATIN1.forEach((n, i) => { NAMED_CS[n] = String.fromCharCode(160 + i); });
NAMED_CS.nbsp = " ";
export function decodeEntities(s: string): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return m;
      try { return String.fromCodePoint(cp); } catch { return m; }
    }
    const v = NAMED_CS[e] ?? NAMED[e.toLowerCase()];
    return v === undefined ? m : v;
  });
}

export function absUrl(href: string | null | undefined, base: string): string | null {
  if (!href) return null;
  const h = decodeEntities(href.trim());
  if (!h || /^(javascript|data|mailto|tel|about|blob):/i.test(h) && !/^(mailto|tel):/i.test(h)) return null;
  try { return new URL(h, base).toString(); } catch { return null; }
}

class Buf {
  parts: string[] = [];
  len = 0;
  push(s: string) { if (s) { this.parts.push(s); this.len += s.length; } }
  tail(): string { for (let i = this.parts.length - 1; i >= 0; i--) { if (this.parts[i]) return this.parts[i]; } return ""; }
  mark() { return this.parts.length; }
  since(m: number) { return this.parts.slice(m).join(""); }
  cut(m: number) { const removed = this.parts.splice(m); for (const r of removed) this.len -= r.length; }
  toString() { return this.parts.join(""); }
}

export interface LinkInfo { url: string; text: string; rel: string | null; internal: boolean }
export interface Parsed {
  title: string;
  lang: string | null;
  baseUrl: string;
  meta: Record<string, string>;
  canonical: string | null;
  icons: { url: string; rel: string; sizes: string | null; type: string | null }[];
  feeds: { url: string; type: string; title: string | null }[];
  hreflang: { lang: string; url: string }[];
  manifest: string | null;
  jsonLd: unknown[];
  h1: string[];
  headings: { level: number; text: string }[];
  links: LinkInfo[];
  images: number;
  markdown: string;
  usedMain: boolean;
}

export function cleanMarkdown(md: string): string {
  return md
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\*\*\s*\*\*/g, "")
    .replace(/(^|[^\w])_\s*_(?=[^\w]|$)/g, "$1")
    .replace(/\[\s*\]\([^)]*\)/g, "")
    .replace(/\n[ \t]*([-*]|\d+\.)[ \t]*(?=\n)/g, "\n")
    .replace(/(^|\n)#{1,6}[ \t]*(?=\n|$)/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function parseHtml(html: string, pageUrl: string, opts: { mainOnly?: boolean; maxLinks?: number } = {}): Promise<Parsed> {
  const mainOnly = opts.mainOnly !== false;
  const maxLinks = opts.maxLinks ?? 2000;
  let base = pageUrl;
  const out: Parsed = { title: "", lang: null, baseUrl: pageUrl, meta: {}, canonical: null, icons: [], feeds: [], hreflang: [], manifest: null, jsonLd: [], h1: [], headings: [], links: [], images: 0, markdown: "", usedMain: false };
  const all = new Buf(), main = new Buf();
  let hard = 0, soft = 0, mainDepth = 0, pre = 0, inTitle = 0, ld: string[] | null = null;
  let titleBuf = "";
  const lists: { ordered: boolean; n: number }[] = [];
  let heading: { level: number; text: string } | null = null;
  const linkStack: { url: string; rel: string | null; text: string; markAll: number; markMain: number }[] = [];
  let rowCells = 0, rowHasTh = false;
  const tables: { rows: number; hasTh: boolean; mA: number; mM: number }[] = [];
  const pageHost = (() => { try { return new URL(pageUrl).hostname.replace(/^www\./, ""); } catch { return ""; } })();

  const emit = (s: string) => { if (hard || (mainOnly && soft)) return; all.push(s); if (mainDepth) main.push(s); };
  const block = () => emit("\n\n");
  // lol-html keeps only ONE end-tag handler per element, so all handlers queue into curEnds
  // and a final catch-all handler registers a single onEndTag that runs them all.
  let curEnds: (() => void)[] | null = null;
  const endTag = (el: ElementLike, fn: () => void) => { if (!VOID.has(el.tagName) && curEnds) curEnds.push(fn); };

  await runRewriter(html, (rw) => {
    const special: Record<string, (el: ElementLike) => void> = {};
    special.html = (el: ElementLike) => { const l = el.getAttribute("lang"); if (l) out.lang = l.trim(); };
    special.base = (el: ElementLike) => { const h = absUrl(el.getAttribute("href"), pageUrl); if (h) { base = h; out.baseUrl = h; } };
    special.title = (el: ElementLike) => { if (out.title || titleBuf) return; inTitle++; endTag(el, () => { inTitle--; }); };
    special.meta = (el: ElementLike) => {
      const k = (el.getAttribute("property") || el.getAttribute("name") || el.getAttribute("itemprop") || el.getAttribute("http-equiv") || "").trim().toLowerCase();
      const c = el.getAttribute("content");
      if (el.hasAttribute("charset")) out.meta["charset"] = el.getAttribute("charset") || "";
      if (k && c != null && !(k in out.meta)) out.meta[k] = decodeEntities(c).trim();
    };
    special.link = (el: ElementLike) => {
      const rel = (el.getAttribute("rel") || "").toLowerCase().trim();
      const href = absUrl(el.getAttribute("href"), base);
      if (!href) return;
      const rels = rel.split(/\s+/);
      if (rels.includes("canonical") && !out.canonical) out.canonical = href;
      if (rels.some(r => r === "icon" || r === "apple-touch-icon" || r === "apple-touch-icon-precomposed" || r === "mask-icon")) out.icons.push({ url: href, rel, sizes: el.getAttribute("sizes"), type: el.getAttribute("type") });
      if (rels.includes("manifest")) out.manifest = href;
      if (rels.includes("alternate")) {
        const t = (el.getAttribute("type") || "").toLowerCase();
        const hl = el.getAttribute("hreflang");
        if (/rss|atom|feed\+json/.test(t)) out.feeds.push({ url: href, type: t, title: el.getAttribute("title") });
        else if (hl) out.hreflang.push({ lang: hl, url: href });
      }
    };
    special.script = (el: ElementLike) => { if (!/ld\+json/i.test(el.getAttribute("type") || "")) return; ld = []; endTag(el, () => {
      const raw = (ld || []).join(""); ld = null;
      if (out.jsonLd.length >= 20) return;
      try { const v = JSON.parse(raw.trim()); if (Array.isArray(v)) out.jsonLd.push(...v.slice(0, 20)); else out.jsonLd.push(v); } catch { /* invalid JSON-LD ignored */ }
    }); };

    rw.on("*", { element(el) {
      curEnds = [];
      try { inner(el); } finally {
        const e = curEnds; curEnds = null;
        if (e && e.length && !VOID.has(el.tagName)) { try { el.onEndTag(() => { for (let i = e.length - 1; i >= 0; i--) e[i](); }); } catch { /* void */ } }
      }
    } });
    function inner(el: ElementLike) {
      const t = el.tagName;
      const sp = special[t]; if (sp) sp(el);
      if (HARD_SKIP.has(t)) { if (!VOID.has(t)) { hard++; endTag(el, () => { hard--; }); } return; }
      if (t === "main" || t === "article" || el.getAttribute("role") === "main") { mainDepth++; endTag(el, () => { mainDepth--; }); }
      const hidden = el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(el.getAttribute("style") || "");
      const cls = (el.getAttribute("class") || "") + " " + (el.getAttribute("id") || "");
      const noisy = t !== "body" && t !== "html" && t !== "main" && t !== "article" && isNoisy(cls, mainDepth > 0);
      if (!VOID.has(t) && (SOFT_SKIP.has(t) || (t === "header" && !mainDepth) || hidden || noisy || el.getAttribute("role") === "navigation")) { soft++; endTag(el, () => { soft--; }); }
      if (VOID.has(t)) {
        if (t === "br") emit("\n");
        else if (t === "hr") emit("\n\n---\n\n");
        else if (t === "img") {
          out.images++;
          const src = absUrl(el.getAttribute("src") || el.getAttribute("data-src"), base);
          const alt = decodeEntities(el.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
          if (src && alt && !/^data:/i.test(src)) emit("![" + alt.replace(/[\[\]]/g, "") + "](" + src + ")");
        }
        return;
      }
      const hm = /^h([1-6])$/.exec(t);
      if (hm) {
        const level = +hm[1]; block(); emit("#".repeat(level) + " "); heading = { level, text: "" };
        const h = heading;
        endTag(el, () => { const txt = h.text.replace(/\s+/g, " ").trim(); if (txt) { if (out.headings.length < 200) out.headings.push({ level, text: txt }); if (level === 1) out.h1.push(txt); } if (heading === h) heading = null; block(); });
        return;
      }
      if (BLOCK.has(t)) { block(); endTag(el, block); }
      switch (t) {
        case "ul": case "ol": { const nested = lists.length > 0; lists.push({ ordered: t === "ol", n: 0 }); if (!nested) block(); endTag(el, () => { lists.pop(); if (!nested) block(); }); break; }
        case "li": { const l = lists[lists.length - 1]; const ind = "  ".repeat(Math.max(0, lists.length - 1)); if (l) l.n++; emit("\n" + ind + (l && l.ordered ? l.n + ". " : "- ")); break; }
        case "pre": block(); emit("\u0060\u0060\u0060\n"); pre++; endTag(el, () => { pre--; emit("\n\u0060\u0060\u0060"); block(); }); break;
        case "code": if (!pre) { emit("\u0060"); endTag(el, () => emit("\u0060")); } break;
        case "strong": case "b": emit("**"); endTag(el, () => emit("**")); break;
        case "em": case "i": emit("_"); endTag(el, () => emit("_")); break;
        case "blockquote": block(); emit("> "); endTag(el, block); break;
        case "tr": rowCells = 0; rowHasTh = false; emit("\n|"); endTag(el, () => { const tb = tables[tables.length - 1]; if (rowHasTh && tb && tb.rows === 0) { tb.hasTh = true; emit("\n|" + " --- |".repeat(Math.max(1, rowCells))); } if (tb) tb.rows++; }); break;
        case "table": {
          const tb = { rows: 0, hasTh: false, mA: all.mark(), mM: main.mark() };
          tables.push(tb);
          endTag(el, () => {
            tables.pop();
            if (tb.hasTh) return;
            // layout table (no header row): drop the pipe syntax, keep the text
            for (const [b, m] of [[all, tb.mA], [main, tb.mM]] as [Buf, number][]) {
              if (b.mark() <= m) continue;
              const seg = b.since(m); b.cut(m);
              b.push(seg.replace(/^[ \t]*\|[ \t]?/gm, "").replace(/[ \t]*\|[ \t]*$/gm, "").replace(/ \| /g, "  "));
            }
          });
          break;
        }
        case "th": case "td": rowCells++; if (t === "th") rowHasTh = true; emit(" "); endTag(el, () => emit(" |")); break;
        case "a": {
          const url = absUrl(el.getAttribute("href"), base);
          if (url && !hard) {
            const item = { url, rel: el.getAttribute("rel"), text: "", markAll: all.mark(), markMain: main.mark() };
            linkStack.push(item);
            emit("[");
            endTag(el, () => {
              const i = linkStack.lastIndexOf(item); if (i >= 0) linkStack.splice(i, 1);
              const text = item.text.replace(/\s+/g, " ").trim();
              if (out.links.length < maxLinks) {
                let internal = false; try { internal = new URL(url).hostname.replace(/^www\./, "") === pageHost; } catch { /* */ }
                out.links.push({ url, text: text.slice(0, 300), rel: item.rel, internal });
              }
              if (!text) { for (const [b, m] of [[all, item.markAll], [main, item.markMain]] as [Buf, number][]) { if (b.since(m) === "[") b.cut(m); else if (b.parts[m] === "[") { b.parts[m] = ""; b.len--; } } return; }
              const safe = url.replace(/\)/g, "%29").replace(/ /g, "%20");
              if (hard || (mainOnly && soft)) return;
              for (const [b, m] of [[all, item.markAll], [main, item.markMain]] as [Buf, number][]) {
                if (b.mark() <= m) continue;
                const seg = b.since(m);
                if (!seg.includes("\n")) { b.push("](" + safe + ")"); continue; }
                // block content inside a link (cards, headline links): flatten into one link line
                b.cut(m);
                const flat = seg.replace(/^\[/, "").replace(/\s*\n+\s*/g, " ").trim();
                const hm2 = /(?:^| )(#{1,6}) /.exec(flat);
                const body = flat.replace(/(^| )#{1,6} /g, "$1").trim();
                b.push(hm2 ? "\n\n" + hm2[1] + " [" + body + "](" + safe + ")\n\n" : "[" + body + "](" + safe + ")");
              }
            });
          }
          break;
        }
      }
    }

    rw.onDocument({ text(tc) {
      const raw = tc.text;
      if (ld) { ld.push(raw); return; }
      if (inTitle) { titleBuf += raw; return; }
      if (hard) return;
      const txt = decodeEntities(raw);
      for (const l of linkStack) if (l.text.length < 1000) l.text += txt;
      if (heading) heading.text += txt;
      if (mainOnly && soft) return;
      if (pre) { emit(txt); return; }
      let s = txt.replace(/\s+/g, " ");
      if (!s) return;
      const tail = mainDepth ? main.tail() : all.tail();
      const last = tail.slice(-1);
      if (last === "" || last === "\n" || last === " " || last === "[" || last === "|" || /[#>-] $/.test(tail.slice(-2))) s = s.replace(/^ +/, "");
      if (!s) return;
      emit(s);
    } });
  });

  out.title = decodeEntities(titleBuf).replace(/\s+/g, " ").trim();
  const mainMd = cleanMarkdown(main.toString());
  const allMd = cleanMarkdown(all.toString());
  out.usedMain = mainOnly && mainMd.length >= 200 && mainMd.length >= allMd.length * 0.2;
  out.markdown = out.usedMain ? mainMd : allMd;
  return out;
}

export function wordCount(s: string): number {
  const m = s.match(/[\p{L}\p{N}]+/gu); return m ? m.length : 0;
}
