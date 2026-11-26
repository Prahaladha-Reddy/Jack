// Unit test for the page scanner: feeds real broken model output in random chunk sizes.
import fs from "node:fs";
const src = fs.readFileSync(new URL("../box/remote/server.mjs", import.meta.url), "utf8");
const cls = src.slice(src.indexOf("class PageParser {"), src.indexOf("const active = new Map();"));
const tidy = (b) => b, doable = (x) => x;
const PageParser = eval("(" + cls.replace(/^class PageParser/, "class") + ")");
const broken = `{"type":"say","text":"बंजारा हिल्स में बढ़िया जगह मिल गईं।"}{"type":"lede","text":"**Biryaniwalla** wins"}{"type":"section","title":"Top picks","sub":"x"}{"type":"cards","items":[{"emoji":"🍛","title":"A \\"quoted\\" place","meta":"m","tags":["x"]}],"type":"callout","tone":"info","text":"Call ahead {not json}","type":"next","items":["Book it","More"]}`;
const clean = `{"type":"say","text":"नमस्ते।"}\n{"type":"lede","text":"hi"}\n{"type":"next","items":["a"]}\n`;
let fails = 0;
// the real Sarvam output of 26 Nov: a table left unclosed at the end of its line, then the next line, then stray "]}"
const unclosed = `{"type":"say","text":"मिल गया।"}\n{"type":"lede","text":"x"}\n{"type":"section","title":"Quick comparison","sub":"y"},{"type":"table","columns":["Place","Rating"],"rows":[["Sarvi","4.5"],["Zyqa","3.7"]]\n{"type":"next","items":["Book it","Remind me"]}]}\n`;
// a pretty-printed block (newlines inside) must NOT be cut
const pretty = `{"type":"say","text":"हाँ।"}\n{"type":"lede","text":"x"}\n{"type":"cards","items":[\n  {"title":"A","meta":"m"},\n  {"title":"B","meta":"n"}\n]}\n{"type":"next","items":["a"]}\n`;
for (const [name, text, want] of [["broken", broken, ["lede", "section", "cards", "callout", "next"]], ["clean", clean, ["lede", "next"]], ["unclosed", unclosed, ["lede", "section", "table", "next"]], ["pretty", pretty, ["lede", "cards", "next"]]]) {
  for (let trial = 0; trial < 50; trial++) {
    const got = []; let say = "";
    const p = new PageParser((e) => { if (e.ev === "block") got.push(e.block.type); if (e.ev === "say") say += e.text; });
    let i = 0;
    while (i < text.length) { const n = 1 + Math.floor(Math.random() * 9); p.push(text.slice(i, i + n)); i += n; }
    p.end();
    if (JSON.stringify(got) !== JSON.stringify(want) || !say) { fails++; if (fails < 4) console.log("FAIL", name, got, say); }
  }
}
console.log(fails ? `FAILED ${fails}` : "ALL 200 PASS");
