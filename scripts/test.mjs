import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Script } from "node:vm";
import { Decrypter } from "age-encryption";
import { unzipSync } from "fflate";
import { collectFiles, resolvePassphrase, resolveSource, root } from "./common.mjs";

const failures = [];
const check = (name, condition, detail = "") => {
  if (condition) console.log(`  ok    ${name}`);
  else {
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
    failures.push(name);
  }
};

const ciphertext = new Uint8Array(readFileSync(join(root, "site", "backup.age")));
const passphrase = await resolvePassphrase(process.argv.slice(2));

console.log("Заголовок age");
const header = new TextDecoder().decode(ciphertext.subarray(0, 200));
check("формат age v1", header.startsWith("age-encryption.org/v1\n"));
const stanza = header.match(/^-> scrypt \S+ (\d+)$/m);
check("stanza scrypt найдена", stanza !== null);
check(
  "work factor в пределах, которые принимает браузер",
  stanza !== null && Number(stanza[1]) <= 20,
  stanza ? `logN=${stanza[1]}` : "",
);

console.log("Расшифровка");
const decrypter = new Decrypter();
decrypter.addPassphrase(passphrase);
const archive = await decrypter.decrypt(ciphertext, "uint8array");
check("расшифровалось верной фразой", archive.length > 0);

const wrong = new Decrypter();
wrong.addPassphrase(passphrase + "x");
let rejected = false;
try {
  await wrong.decrypt(ciphertext, "uint8array");
} catch {
  rejected = true;
}
check("неверная фраза отвергнута", rejected);

console.log("Содержимое");
const unzipped = unzipSync(archive);
const original = collectFiles(resolveSource(process.argv.slice(2)).dir);
const expected = Object.keys(original).sort();
const actual = Object.keys(unzipped).sort();
check("список файлов совпадает", JSON.stringify(expected) === JSON.stringify(actual));

let identical = true;
for (const name of expected) {
  const want = original[name][0];
  const got = unzipped[name];
  if (!got || Buffer.compare(Buffer.from(want), Buffer.from(got)) !== 0) {
    identical = false;
    console.log(`        отличается: ${name}`);
  }
}
check("байты всех файлов совпадают", identical);

console.log("Собранная страница");
const html = readFileSync(join(root, "site", "index.html"), "utf8");
check("плейсхолдеры подставлены", !/@(CSP|STYLE|SCRIPT)@/.test(html));

const inlineScript = html.match(/<script>([\s\S]*)<\/script>/)?.[1] ?? "";
const inlineStyle = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
const policy = html.match(/content="([^"]*default-src[^"]*)"/)?.[1] ?? "";
// Считаем так же, как браузер: он хеширует текст элемента уже после того,
// как парсер нормализовал переводы строк.
const digest = (text) =>
  createHash("sha256").update(text.replace(/\r\n?/g, "\n"), "utf8").digest("base64");

// Если хеш в CSP разойдётся с инлайн-кодом, браузер молча не выполнит скрипт.
check("хеш скрипта в CSP совпадает", policy.includes(`'sha256-${digest(inlineScript)}'`));
check("хеш стилей в CSP совпадает", policy.includes(`'sha256-${digest(inlineStyle)}'`));
check("connect-src ограничен своим origin", /connect-src 'self'/.test(policy));

let parses = true;
try {
  new Script(inlineScript);
} catch (error) {
  parses = false;
  console.log(`        ${error.message}`);
}
check("бандл синтаксически корректен", parses);

if (failures.length > 0) {
  console.error(`\nПровалено проверок: ${failures.length}`);
  process.exit(1);
}
console.log("\nВсё сошлось.");
