// Emulador local da Netlify para testes: serve dist/public e encaminha /api para a função empacotada.
// Uso: node netlify/build.js && node netlify/dev.js   (porta em PORT, padrão 8888; dados em .blobs/)
const http = require('http');
const fs = require('fs');
const path = require('path');
process.env.RUAH_FAKE_BLOBS = process.env.RUAH_FAKE_BLOBS || path.join(__dirname, '..', '.blobs');
const PUB = path.join(__dirname, '..', 'dist', 'public');
const { handler } = require('../dist/functions/api.js');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.mp4': 'video/mp4' };
const SEG = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/.netlify/functions/api')) {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', async () => {
      const corpo = Buffer.concat(partes);
      if (corpo.length > 6 * 1024 * 1024) { res.writeHead(413); return res.end('Request too large'); } // mesmo limite da Netlify
      const r = await handler({ httpMethod: req.method, path: url.pathname, rawQuery: url.search.slice(1), headers: { ...req.headers, 'x-nf-client-connection-ip': req.socket.remoteAddress }, body: corpo.toString('utf8'), isBase64Encoded: false });
      res.writeHead(r.statusCode, r.headers || {});
      res.end(r.isBase64Encoded ? Buffer.from(r.body, 'base64') : r.body);
    });
    return;
  }
  let f = path.normalize(path.join(PUB, decodeURIComponent(url.pathname)));
  if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';
  if (!fs.existsSync(f) || /\/_(headers|redirects)$/.test(f)) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', ...SEG });
  fs.createReadStream(f).pipe(res);
}).listen(process.env.PORT || 8888, () => console.log('Emulador Netlify em ' + (process.env.PORT || 8888)));
