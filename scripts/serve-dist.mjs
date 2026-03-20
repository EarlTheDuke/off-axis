import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const distRoot = path.resolve(process.cwd(), 'dist');
const port = Number.parseInt(process.env.PORT ?? '4173', 10);

const mimeByExt = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
  ['.wasm', 'application/wasm'],
  ['.glb', 'model/gltf-binary'],
  ['.bin', 'application/octet-stream'],
  ['.data', 'application/octet-stream']
]);

function send(res, statusCode, body, headers = {}) {
  res.writeHead(statusCode, {
    'Cache-Control': 'no-cache',
    ...headers
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url ?? '/', 'http://localhost');
  let pathname = decodeURIComponent(reqUrl.pathname);
  if (pathname === '/' || pathname === '') pathname = '/index.html';

  let filePath = path.join(distRoot, pathname);
  if (!filePath.startsWith(distRoot)) {
    send(res, 403, 'Forbidden');
    return;
  }

  const looksLikeAsset = path.extname(pathname) !== '' || pathname.includes('.');

  fs.stat(filePath, (err, stats) => {
    const isMissing = err || !stats.isFile();

    if (isMissing) {
      if (looksLikeAsset) {
        send(res, 404, 'Not Found');
        return;
      }

      // SPA fallback: if someone hits /some/route without an extension,
      // serve the app shell.
      filePath = path.join(distRoot, 'index.html');
    }

    fs.readFile(filePath, (readErr, data) => {
      if (readErr) {
        send(res, 500, 'Server error');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const contentType = mimeByExt.get(ext) ?? 'application/octet-stream';
      send(res, 200, data, { 'Content-Type': contentType });
    });
  });
});

server.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(`Static server running at http://localhost:${port}`);
});
