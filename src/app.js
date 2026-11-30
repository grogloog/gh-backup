import { Decrypter } from "age-encryption";
import { unzipSync } from "fflate";

const $ = (id) => document.getElementById(id);
const els = {
  source: $("source"),
  form: $("unlock-form"),
  pass: $("pass"),
  unlock: $("unlock"),
  status: $("status"),
  manual: $("manual"),
  file: $("file"),
  lock: $("lock"),
  browser: $("browser"),
  search: $("search"),
  count: $("count"),
  downloadAll: $("download-all"),
  relock: $("relock"),
  list: $("list"),
  preview: $("preview"),
};

/** Ciphertext bytes, archive entries and object URLs handed out for downloads. */
let ciphertext = null;
let archiveBytes = null;
let entries = [];
let selected = null;
const objectUrls = [];

const CIPHERTEXT_URL = "backup.age";
const META_URL = "backup.json";

function setStatus(text, kind = "") {
  els.status.textContent = text;
  els.status.className = kind;
}

function formatBytes(n) {
  if (n < 1024) return `${n} Б`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} КБ`;
  return `${(n / 1024 / 1024).toFixed(1)} МБ`;
}

/** Let the browser paint before a long synchronous task (scrypt, unzip). */
const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

// --- loading the ciphertext -------------------------------------------------

async function loadFromServer() {
  if (location.protocol === "file:") {
    els.source.textContent =
      "Страница открыта с диска — выбери файл backup.age вручную.";
    els.manual.open = true;
    return;
  }
  try {
    const response = await fetch(CIPHERTEXT_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(String(response.status));
    ciphertext = new Uint8Array(await response.arrayBuffer());
    els.source.textContent = `Архив загружен, ${formatBytes(ciphertext.length)}. ${await loadMeta()}`;
    els.pass.focus();
  } catch {
    ciphertext = null;
    els.source.textContent =
      "Не удалось скачать backup.age рядом со страницей — открой файл вручную.";
    els.manual.open = true;
  }
  updateUnlockState();
}

async function loadMeta() {
  try {
    const response = await fetch(META_URL, { cache: "no-store" });
    if (!response.ok) return "";
    const meta = await response.json();
    const date = new Date(meta.updatedAt);
    return Number.isNaN(date.valueOf()) ? "" : `Обновлён ${date.toLocaleDateString("ru-RU")}.`;
  } catch {
    return "";
  }
}

els.file.addEventListener("change", async () => {
  const file = els.file.files?.[0];
  if (!file) return;
  ciphertext = new Uint8Array(await file.arrayBuffer());
  els.source.textContent = `${file.name}, ${formatBytes(ciphertext.length)}.`;
  setStatus("");
  updateUnlockState();
  els.pass.focus();
});

function updateUnlockState() {
  els.unlock.disabled = !ciphertext;
}

// --- unlocking --------------------------------------------------------------

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!ciphertext) {
    setStatus("Сначала загрузи файл архива.", "error");
    return;
  }
  const passphrase = els.pass.value;
  if (!passphrase) {
    setStatus("Введи парольную фразу.", "error");
    return;
  }

  els.unlock.disabled = true;
  setStatus("Вывожу ключ из фразы (scrypt, пара секунд)…", "busy");
  await nextFrame();

  let archive;
  try {
    const decrypter = new Decrypter();
    decrypter.addPassphrase(passphrase);
    archive = await decrypter.decrypt(ciphertext, "uint8array");
  } catch (error) {
    setStatus(describeFailure(error), "error");
    els.unlock.disabled = false;
    return;
  }

  setStatus("Распаковываю…", "busy");
  await nextFrame();

  try {
    entries = readArchive(archive);
    archiveBytes = archive;
  } catch {
    setStatus("Расшифровалось, но это не zip-архив.", "error");
    els.unlock.disabled = false;
    return;
  }

  els.pass.value = "";
  els.unlock.disabled = false;
  els.lock.hidden = true;
  els.browser.hidden = false;
  render();
  els.search.focus();
});

/**
 * age authenticates the header, so a wrong passphrase is indistinguishable
 * from a corrupted file — report both possibilities.
 */
function describeFailure(error) {
  const message = String(error?.message ?? error);
  if (/work factor/i.test(message)) {
    return "Архив зашифрован со слишком большим scrypt work factor (>20) и не может быть расшифрован в браузере.";
  }
  return "Не подошла парольная фраза (или файл повреждён).";
}

function readArchive(bytes) {
  const unzipped = unzipSync(bytes);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  return Object.keys(unzipped)
    .sort((a, b) => a.localeCompare(b, "ru"))
    .map((path) => {
      const data = unzipped[path];
      let text = null;
      try {
        text = decoder.decode(data);
      } catch {
        text = null; // двоичный файл — только скачивание
      }
      return { path, data, text };
    });
}

// --- browsing ---------------------------------------------------------------

function matching() {
  const query = els.search.value.trim().toLowerCase();
  if (!query) return entries;
  return entries.filter(
    (entry) =>
      entry.path.toLowerCase().includes(query) ||
      (entry.text !== null && entry.text.toLowerCase().includes(query)),
  );
}

function render() {
  const visible = matching();
  els.count.textContent =
    visible.length === entries.length
      ? `${entries.length} файлов`
      : `${visible.length} из ${entries.length}`;

  els.list.replaceChildren(
    ...visible.map((entry) => {
      const button = document.createElement("button");
      button.type = "button";
      button.append(entry.path);
      const size = document.createElement("span");
      size.className = "size";
      size.textContent = formatBytes(entry.data.length);
      button.append(size);
      if (selected === entry.path) button.setAttribute("aria-current", "true");
      button.addEventListener("click", () => {
        selected = entry.path;
        render();
      });
      const item = document.createElement("li");
      item.append(button);
      return item;
    }),
  );

  if (visible.length === 0) {
    els.list.append(Object.assign(document.createElement("li"), { className: "muted" }));
    els.list.lastChild.append("Ничего не найдено");
  }

  renderPreview(visible.find((entry) => entry.path === selected) ?? null);
}

function renderPreview(entry) {
  if (!entry) {
    els.preview.replaceChildren(
      Object.assign(document.createElement("p"), {
        className: "muted",
        textContent: "Выбери файл слева.",
      }),
    );
    return;
  }

  const heading = document.createElement("h2");
  heading.append(entry.path);
  const save = document.createElement("button");
  save.type = "button";
  save.className = "ghost";
  save.textContent = "Скачать";
  save.addEventListener("click", () =>
    download(entry.data, entry.path.split("/").pop(), "application/octet-stream"),
  );
  heading.append(save);

  const body = document.createElement("pre");
  if (entry.text === null) {
    body.append(`Двоичный файл, ${formatBytes(entry.data.length)}.`);
  } else {
    highlight(body, entry.text, els.search.value.trim());
  }

  els.preview.replaceChildren(heading, body);
  els.preview.scrollTop = 0;
}

/** Fill `target` with `text`, wrapping occurrences of `query` in <mark>. */
function highlight(target, text, query) {
  if (!query) {
    target.append(text);
    return;
  }
  const needle = query.toLowerCase();
  const haystack = text.toLowerCase();
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;
    target.append(text.slice(from, at));
    const mark = document.createElement("mark");
    mark.append(text.slice(at, at + needle.length));
    target.append(mark);
    from = at + needle.length;
  }
  target.append(text.slice(from));
}

els.search.addEventListener("input", render);

els.downloadAll.addEventListener("click", () => {
  if (archiveBytes) download(archiveBytes, "backup.zip", "application/zip");
});

els.relock.addEventListener("click", () => {
  archiveBytes = null;
  entries = [];
  selected = null;
  els.search.value = "";
  for (const url of objectUrls.splice(0)) URL.revokeObjectURL(url);
  els.browser.hidden = true;
  els.lock.hidden = false;
  setStatus("");
  els.pass.focus();
});

function download(bytes, filename, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  objectUrls.push(url);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    const at = objectUrls.indexOf(url);
    if (at !== -1) objectUrls.splice(at, 1);
  }, 60_000);
}

loadFromServer();
