const fs = require("fs");
let h = fs.readFileSync("src.html", "utf8");
if (h.includes("__FLY_B64__")) {
  const b64 = fs.readFileSync("drosophila.glb").toString("base64");
  h = h.replace("__FLY_B64__", b64);
}
fs.writeFileSync("index.html", h);
console.log("built index.html", (h.length / 1e6).toFixed(2), "MB");
