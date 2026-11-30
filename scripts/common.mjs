import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));

/** Work factor for scrypt. typage refuses to decrypt anything above 20. */
export const SCRYPT_WORK_FACTOR = 18;

/**
 * Эта фраза опубликована в репозитории, поэтому демо работает со своей папкой
 * `demo-data/`, а не с `data/`. Так `--demo` физически не может зашифровать
 * настоящие данные общеизвестным паролем.
 */
export const DEMO_PASSPHRASE = "amber-quartz-ferry-lantern-pivot-walnut";

/** Какую папку обрабатывает запуск: демонстрационную или настоящую. */
export function resolveSource(argv) {
  const demo = argv.includes("--demo");
  return { demo, dir: join(root, demo ? "demo-data" : "data") };
}

/**
 * Recursively collect files into fflate's { "path/in/zip": [bytes, options] }
 * shape, keeping each file's real mtime so the archive stays a faithful copy.
 */
export function collectFiles(dir) {
  const out = {};
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const key = relative(dir, full).split(sep).join(posix.sep);
        out[key] = [readFileSync(full), { mtime: statSync(full).mtime }];
      }
    }
  };
  walk(dir);
  return out;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / 1024 / 1024).toFixed(1)} МБ`;
}

/**
 * Passphrase from --demo, --pass, BACKUP_PASSPHRASE, or an interactive prompt.
 */
export async function resolvePassphrase(argv) {
  if (argv.includes("--demo")) return DEMO_PASSPHRASE;
  const flag = argv.find((a) => a.startsWith("--pass="));
  if (flag) {
    // Аргументы процесса видны другим пользователям системы и остаются в истории шелла.
    console.warn("Фраза передана аргументом: она осядет в истории шелла и видна в списке процессов.");
    return flag.slice("--pass=".length);
  }
  if (process.env.BACKUP_PASSPHRASE) return process.env.BACKUP_PASSPHRASE;
  return promptHidden("Парольная фраза: ");
}

/**
 * Плейнтекст в истории git не удаляется обычным коммитом, поэтому проверяем
 * до шифрования, а не после.
 */
export function trackedByGit(dir) {
  try {
    const listed = execFileSync("git", ["ls-files", "--", dir], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    // На этой машине в stdout чужих процессов попадают строки
    // «ANOMALY: meaningless REX prefix used». Это не пути, и считать их
    // отслеживаемыми файлами нельзя: шифрование тогда молча останавливается.
    const prefix = dir.replace(/\\/g, "/").replace(/\/$/, "");
    return listed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line === prefix || line.startsWith(`${prefix}/`));
  } catch {
    return []; // git не установлен или это не репозиторий — проверять нечего
  }
}

function promptHidden(prompt) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) {
      reject(new Error("Нет TTY. Передай --pass=... или BACKUP_PASSPHRASE."));
      return;
    }
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          stdin.pause();
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

export function statSafe(path) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}
