import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Encrypter } from "age-encryption";
import { zipSync } from "fflate";
import {
  collectFiles,
  formatBytes,
  resolvePassphrase,
  resolveSource,
  root,
  SCRYPT_WORK_FACTOR,
  statSafe,
  trackedByGit,
} from "./common.mjs";

const argv = process.argv.slice(2);
const { demo, dir: dataDir } = resolveSource(argv);
const siteDir = join(root, "site");

if (!statSafe(dataDir)?.isDirectory()) {
  console.error(`Нет папки ${dataDir}. Положи в неё то, что хочешь забэкапить.`);
  process.exit(1);
}

if (!demo) {
  const tracked = trackedByGit("data");
  if (tracked.length > 0 && !argv.includes("--allow-tracked-data")) {
    console.error(`В git уже отслеживается ${tracked.length} файл(ов) из data/:`);
    for (const file of tracked.slice(0, 5)) console.error(`  ${file}`);
    console.error(
      "\nНезашифрованные данные попадут в историю навсегда. Убери их из индекса:\n" +
        "  git rm -r --cached data\n" +
        "и убедись, что data/ есть в .gitignore. Осознанно продолжить: --allow-tracked-data",
    );
    process.exit(1);
  }
}

const files = collectFiles(dataDir);
const names = Object.keys(files);
if (names.length === 0) {
  console.error(`Папка ${dataDir} пустая — нечего шифровать.`);
  process.exit(1);
}

const plainSize = names.reduce((sum, name) => sum + files[name][0].length, 0);
const zip = zipSync(files, { level: 9 });

const passphrase = await resolvePassphrase(argv);
if (passphrase.length < 12) {
  console.error("Слишком короткая фраза. Нужна diceware из 6+ слов: её будут брутфорсить офлайн.");
  process.exit(1);
}

const encrypter = new Encrypter();
encrypter.setPassphrase(passphrase);
encrypter.setScryptWorkFactor(SCRYPT_WORK_FACTOR);
const ciphertext = await encrypter.encrypt(zip);

mkdirSync(siteDir, { recursive: true });
writeFileSync(join(siteDir, "backup.age"), ciphertext);
writeFileSync(
  join(siteDir, "backup.json"),
  JSON.stringify({ updatedAt: new Date().toISOString(), size: ciphertext.length }, null, 2) + "\n",
);

console.log(`Файлов:     ${names.length}`);
console.log(`Исходно:    ${formatBytes(plainSize)}`);
console.log(`В zip:      ${formatBytes(zip.length)}`);
console.log(`Зашифровано:${formatBytes(ciphertext.length)} -> site/backup.age`);

if (ciphertext.length > 50 * 1024 * 1024) {
  console.warn("\nБольше 50 МБ: GitHub выдаст предупреждение, а на 100 МБ откажет в push.");
}
