// Thin adapter so the parser runs on Workers' native HTMLRewriter in production
// and on html-rewriter-wasm (same lol-html engine) in Node tests.
export interface ElementLike {
  tagName: string;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  onEndTag(handler: (tag: unknown) => void): void;
}
export interface TextLike { text: string; lastInTextNode: boolean }
export interface RewriterLike {
  on(selector: string, handlers: { element?: (el: ElementLike) => void }): RewriterLike;
  onDocument(handlers: { text?: (t: TextLike) => void }): RewriterLike;
}
export type Runner = (html: string, register: (r: RewriterLike) => void) => Promise<void>;

let runner: Runner = async (html, register) => {
  // @ts-ignore HTMLRewriter is a Workers global
  const rw = new HTMLRewriter();
  register(rw as unknown as RewriterLike);
  await rw.transform(new Response(html)).arrayBuffer();
};
export function setRunner(r: Runner) { runner = r; }
export function runRewriter(html: string, register: (r: RewriterLike) => void) { return runner(html, register); }
