import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { argv } from "node:process";
import { fileURLToPath } from "node:url";
import { root } from "./common.mjs";

const siteDir = join(root, "site");

const types = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".age": "application/octet-stream",
};

/** Static file server for site/. Resolves once it is listening. */
export function startServer(port = 0) {
  const server = createServer(async (request, response) => {
    // Конкатенация, а не base-URL: запрос вида "//host" иначе разберётся как чужой хост.
    const path = decodeURIComponent(new URL(`http://localhost${request.url}`).pathname);
    const relative = normalize(path === "/" ? "/index.html" : path).replace(/^[/\\.]+/, "");
    const file = join(siteDir, relative);

    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error("not a file");
      response.writeHead(200, {
        "content-type": types[extname(file)] ?? "application/octet-stream",
        "content-length": info.size,
        "cache-control": "no-store",
      });
      createReadStream(file).pipe(response);
    } catch {
      response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      response.end("404");
    }
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () =>
      resolve({ server, url: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await startServer(Number(process.env.PORT ?? 8080));
  console.log(`${url}  (Ctrl+C чтобы остановить)`);
}
