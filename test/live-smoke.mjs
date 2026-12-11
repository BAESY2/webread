import * as core from "../.testbuild/core.mjs";
import { wasmRunner } from "./setup.mjs";
core.setRunner(wasmRunner());
const urls = process.argv.slice(2);
for (const u of urls) {
  try {
    const t0 = performance.now();
    const r = await core.readUrl({ url: u, max_chars: 100000 });
    const t1 = performance.now();
    console.log("==", u, r.status, r.title, "| words", r.word_count, "| main", r.main_content_only, "| ms", Math.round(t1 - t0));
    console.log(r.markdown.slice(0, 600).replace(/\n/g, "\\n"));
  } catch (e) { console.log("ERR", u, e.code, e.message); }
}
