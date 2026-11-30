import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as esbuild from "esbuild-wasm";
import { formatBytes, root } from "./common.mjs";

const srcDir = join(root, "src");
const siteDir = join(root, "site");

const bundle = await esbuild.build({
  entryPoints: [join(srcDir, "app.js")],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2022"],
  charset: "utf8",
  legalComments: "none",
  write: false,
});
await esbuild.stop();

/**
 * HTML-парсер нормализует переводы строк в тексте элемента, поэтому хеш для CSP
 * нужно считать от нормализованной версии — иначе на CRLF-машинах браузер
 * посчитает другой хеш и молча заблокирует инлайн-код.
 */
const forHtml = (text) => text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

const script = forHtml(bundle.outputFiles[0].text);
if (script.includes("</script")) {
  throw new Error("В бандле встретился </script — инлайнить его в HTML нельзя.");
}

const style = forHtml(readFileSync(join(srcDir, "style.css"), "utf8"));
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("base64");

// Hash-based CSP: inline code is pinned, and connect-src blocks exfiltration
// of the passphrase to anywhere but this origin.
const csp = [
  "default-src 'none'",
  `script-src 'sha256-${sha256(script)}'`,
  `style-src 'sha256-${sha256(style)}'`,
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  // Страница собирает DOM только через textContent/append, так что запрет
  // опасных sink'ов ничего не ломает, но закрывает целый класс DOM-XSS.
  "require-trusted-types-for 'script'",
].join("; ");

const html = forHtml(readFileSync(join(srcDir, "index.html"), "utf8"))
  .replace("<!--@CSP@-->", () => `<meta http-equiv="Content-Security-Policy" content="${csp}">`)
  .replace("/*@STYLE@*/", () => style)
  .replace("/*@SCRIPT@*/", () => script);

mkdirSync(siteDir, { recursive: true });
writeFileSync(join(siteDir, "index.html"), html);
writeFileSync(join(siteDir, ".nojekyll"), "");

const digest = createHash("sha256").update(html, "utf8").digest("hex");
console.log(`site/index.html  ${formatBytes(Buffer.byteLength(html))}`);
console.log(`sha256           ${digest}`);
console.log("\nЗапиши этот хеш: по нему потом можно проверить, что страница не подменена.");
