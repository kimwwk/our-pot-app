// Serves the Next.js static export (out/) the way a static host does:
// /agent is answered with agent.html.
// Usage: node e2e/web/serve.mjs <dir> <port>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const [dir, port] = process.argv.slice(2);
const root = path.resolve(dir);
const types = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
    '.json': 'application/json', '.txt': 'text/plain', '.png': 'image/png', '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

function findFile(urlPath) {
    for (const candidate of [urlPath, `${urlPath}.html`, path.join(urlPath, 'index.html')]) {
        const file = path.join(root, path.normalize(candidate));
        if (file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isFile()) return file;
    }
    return null;
}

http.createServer((request, response) => {
    const file = findFile(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    if (!file) {
        response.writeHead(404);
        response.end('Not found');
        return;
    }
    response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
}).listen(Number(port), '127.0.0.1');
