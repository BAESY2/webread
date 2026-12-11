import { HTMLRewriter } from "html-rewriter-wasm";
export function wasmRunner() {
  return async (html, register) => {
    const rw = new HTMLRewriter(() => {});
    register(rw);
    try { await rw.write(new TextEncoder().encode(html)); await rw.end(); } finally { rw.free(); }
  };
}
