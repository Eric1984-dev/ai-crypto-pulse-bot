const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const theme = require("../js/theme.js");
const { buildThemes } = require("../scripts/build-themes.js");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n");

test("the default style is Indigo and leaves every colour untouched", () => {
  assert.equal(theme.DEFAULT_THEME, "indigo");
  assert.deepEqual(Object.keys(theme.themes), ["indigo", "deepsea", "neon", "gold", "carbon"]);
  assert.equal(theme.recolour("indigo", "#fab742 rgb(1, 2, 3)"), "#fab742 rgb(1, 2, 3)");
  assert.equal(theme.storedTheme({ getItem: () => "unknown" }), "indigo");
  assert.equal(theme.storedTheme({ getItem: () => "toString" }), "indigo");
  assert.equal(theme.storedTheme({ getItem() { throw new Error("blocked"); } }), "indigo");
  assert.equal(theme.storedTheme({ getItem: () => "gold" }), "gold");
});

test("profit and loss colours keep their meaning in every style", () => {
  for (const id of Object.keys(theme.themes).filter((name) => name !== "indigo")) {
    assert.equal(theme.recolour(id, "rgb(70 240 184)"), "rgba(70,240,184,1)");
    assert.equal(theme.recolour(id, "rgb(255, 124, 144)"), "rgba(255,124,144,1)");
    assert.notEqual(theme.recolour(id, "#fab742"), "rgba(250,183,66,1)");
  }
});

test("the generated stylesheets match the originals (run scripts/build-themes.js)", () => {
  for (const [file, content] of buildThemes()) {
    assert.equal(read(file), content, file);
  }
});

test("every page loads the style script after its stylesheets", () => {
  for (const page of fs.readdirSync(root).filter((name) => name.endsWith(".html"))) {
    const html = read(page);
    const script = html.indexOf('<script src="/js/theme.js"></script>');
    assert.ok(script > html.lastIndexOf('rel="stylesheet"'), page);
  }
  assert.match(read("settings.html"), /data-theme-picker/);
});
