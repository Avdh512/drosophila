const fs = require("fs");
const path = require("path");

const here = __dirname;
const read = (name) => fs.readFileSync(path.join(here, name), "utf8");

let h = read("src.html");

// Inline the notebook so the built page stays self-contained and works from
// file:// as well as from a web server.
const css = read(path.join("notebook", "notebook.css"));
h = h.replace("/*__NOTEBOOK_CSS__*/", () => css);

const notebookFiles = [
  "events.js",
  "question.js",
  "textbook.js",
  "math.js",
  "storage.js",
  "renderer.js",
  "models.js",
  "export.js",
  "ui.js",
];
const js = notebookFiles
  .map((name) => `/* notebook/${name} */\n${read(path.join("notebook", name))}`)
  .join("\n;\n");
h = h.replace("<!--__NOTEBOOK_JS__-->", () => `<script>\n${js}\n</script>`);

if (h.includes("__FLY_B64__")) {
  const b64 = fs.readFileSync(path.join(here, "drosophila.glb")).toString("base64");
  h = h.replace("__FLY_B64__", () => b64);
}

fs.writeFileSync(path.join(here, "index.html"), h);
console.log("built index.html", (h.length / 1e6).toFixed(2), "MB");
