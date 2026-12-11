import * as core from "../.testbuild/core.mjs";
import { wasmRunner } from "./setup.mjs";
core.setRunner(wasmRunner());
const src = (await import("node:fs")).readFileSync(new URL("./core.test.mjs", import.meta.url), "utf8");
const ART = eval(src.match(/const ARTICLE = (.*);\n/)[1]);
const p = await core.parseHtml(ART, "https://ex.com/post");
console.log(JSON.stringify({ usedMain: p.usedMain, md: p.markdown, ld: p.jsonLd, title: p.title }, null, 1));
