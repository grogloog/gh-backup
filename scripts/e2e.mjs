import { mkdirSync } from "node:fs";
import { join } from "node:path";
import puppeteer from "puppeteer-core";
import { DEMO_PASSPHRASE, root } from "./common.mjs";
import { startServer } from "./serve.mjs";

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const shots = join(root, "screenshots");
mkdirSync(shots, { recursive: true });

const failures = [];
const check = (name, condition, detail = "") => {
  if (condition) console.log(`  ok    ${name}`);
  else {
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
    failures.push(name);
  }
};

const { server, url } = await startServer();
const browser = await puppeteer.launch({
  executablePath: process.env.BROWSER_PATH ?? EDGE,
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"],
});

const page = await browser.newPage();
await page.setViewport({ width: 1100, height: 800 });

const problems = [];
page.on("console", (message) => {
  if (message.type() !== "error") return;
  const from = message.location()?.url ?? "";
  if (/favicon/.test(from)) return;
  problems.push(message.text());
});
page.on("pageerror", (error) => problems.push(String(error)));

// Сам текст ошибки CSP не говорит, что именно заблокировано, — событие говорит.
const violations = [];
await page.exposeFunction("reportViolation", (detail) => violations.push(detail));
await page.evaluateOnNewDocument(() => {
  document.addEventListener("securitypolicyviolation", (event) => {
    window.reportViolation({
      directive: event.effectiveDirective,
      sample: event.sample,
      source: event.sourceFile,
      line: event.lineNumber,
    });
  });
});

const text = (selector) => page.$eval(selector, (node) => node.textContent.trim());

await page.goto(url, { waitUntil: "networkidle0" });

console.log("Загрузка страницы");
// Инлайн-скрипт под хеш-CSP — если хеш не сойдётся, браузер его молча не выполнит
// и здесь останется исходный текст «Загружаю архив…».
check("скрипт выполнился и скачал архив", (await text("#source")).includes("Архив загружен"),
  await text("#source"));
await page.screenshot({ path: join(shots, "1-locked.png") });

console.log("Неверная фраза");
await page.type("#pass", "wrong-passphrase-entirely");
await page.click("#unlock");
await page.waitForFunction(() => document.getElementById("status").classList.contains("error"), {
  timeout: 60_000,
});
check("показана ошибка", (await text("#status")).includes("Не подошла"), await text("#status"));
check("архив не открылся", await page.$eval("#browser", (node) => node.hidden));

console.log("Верная фраза");
await page.$eval("#pass", (node) => (node.value = ""));
await page.type("#pass", DEMO_PASSPHRASE);
await page.click("#unlock");
await page.waitForFunction(() => !document.getElementById("browser").hidden, { timeout: 60_000 });

const count = await page.$$eval("#list li button", (nodes) => nodes.length);
check("показаны все 6 файлов", count === 6, `получено ${count}`);
check("поле пароля очищено", (await page.$eval("#pass", (node) => node.value)) === "");

const names = await page.$$eval("#list li button", (nodes) =>
  nodes.map((node) => node.firstChild.textContent),
);
check("пути внутри zip сохранены", names.includes("journal/2026.txt"), names.join(", "));

console.log("Просмотр и поиск");
const index = names.indexOf("journal/2026.txt");
await page.$$eval("#list li button", (nodes, i) => nodes[i].click(), index);
await page.waitForFunction(() => document.querySelector("#preview pre") !== null);
check("содержимое файла читается",
  (await text("#preview pre")).includes("Первая версия работает"));
await page.screenshot({ path: join(shots, "2-unlocked.png") });

await page.type("#search", "закваск");
await page.waitForFunction(() => document.querySelectorAll("#list li button").length === 1, {
  timeout: 10_000,
});
const found = await page.$eval("#list li button", (node) => node.firstChild.textContent);
check("поиск по содержимому находит нужный файл", found === "notes/recipes.md", found);
await page.$$eval("#list li button", (nodes) => nodes[0].click());
await page.waitForFunction(() => document.querySelector("#preview mark") !== null, {
  timeout: 10_000,
});
check("совпадения подсвечены", true);
await page.screenshot({ path: join(shots, "3-search.png") });

console.log("Закрытие");
await page.click("#relock");
await page.waitForFunction(() => document.getElementById("browser").hidden);
check("архив закрыт", await page.$eval("#browser", (node) => node.hidden));

for (const violation of violations) {
  console.log(`        CSP: ${violation.directive} sample=${JSON.stringify(violation.sample)} @${violation.source}:${violation.line}`);
}
check("нет нарушений CSP", violations.length === 0);
check("нет ошибок в консоли", problems.length === 0, problems.join(" | "));

await browser.close();
server.close();

if (failures.length > 0) {
  console.error(`\nПровалено проверок: ${failures.length}`);
  process.exit(1);
}
console.log("\nБраузерный сценарий прошёл целиком.");
