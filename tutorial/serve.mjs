#!/usr/bin/env node
/**
 * Self-contained local HTTP server for the 1080p Bracketeering Tutorial.
 * Serves the workspace root read-only so tutorial/ can load ../assets/* with full Web Audio SFX.
 * Does NOT touch or modify any game server or Tee K.O. files.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const START_PORT = Number(process.env.PORT || process.argv[2] || 3099);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ttf': 'font/ttf',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function createServer() {
  return http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    const clean = urlPath === '/' ? '/tutorial/index.html' : urlPath === '/tutorial' || urlPath === '/tutorial/' ? '/tutorial/index.html' : urlPath;
    const rel = path.normalize(decodeURIComponent(clean)).replace(/^(\.\.[/\\])+/, '');
    const full = path.join(ROOT, rel);
    if (!full.startsWith(ROOT)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(full, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(full).pipe(res);
    });
  });
}

function listenWithFallback(port, attemptsLeft = 20) {
  const srv = createServer();
  srv.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0) {
      listenWithFallback(port + 1, attemptsLeft - 1);
    } else {
      console.error(err);
      process.exit(1);
    }
  });
  srv.listen(port, '127.0.0.1', () => {
    console.log(`Bracketeering Tutorial ready at:`);
    console.log(`  Interactive Presenter : http://127.0.0.1:${port}/tutorial/`);
    console.log(`  Clean Recording Mode  : http://127.0.0.1:${port}/tutorial/?record=1`);
  });
}

listenWithFallback(START_PORT);
