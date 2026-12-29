// Função da Netlify: roda a mesma API do server.js, guardando os dados no Netlify Blobs.
// Cada requisição carrega o banco, executa e grava de volta só se ninguém gravou no meio (senão repete).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const srv = require('../server.js');
const gen = require('./_gen.js'); // gerado no build: código do painel e dados iniciais (equipe, parâmetros, textos)

const FAKE = process.env.RUAH_FAKE_BLOBS; // pasta local usada pelo emulador (netlify/dev.js)
const hoje = () => new Date().toISOString().slice(0, 10);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// armazenamento em pasta com a mesma interface usada do Netlify Blobs (só para testes locais)
function fakeStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const f = (k) => path.join(dir, encodeURIComponent(k));
  const et = (buf) => '"' + crypto.createHash('sha1').update(buf).digest('hex') + '"';
  const put = (k, buf, o = {}) => {
    const atual = fs.existsSync(f(k)) ? et(fs.readFileSync(f(k))) : null;
    if (o.onlyIfNew && atual) return { modified: false };
    if (o.onlyIfMatch && o.onlyIfMatch !== atual) return { modified: false };
    fs.writeFileSync(f(k), buf); return { modified: true, etag: et(buf) };
  };
  return {
    async getWithMetadata(k) { if (!fs.existsSync(f(k))) return null; const b = fs.readFileSync(f(k)); return { data: JSON.parse(b.toString('utf8')), etag: et(b), metadata: {} }; },
    async get(k) { if (!fs.existsSync(f(k))) return null; const b = fs.readFileSync(f(k)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
    async set(k, v, o) { return put(k, Buffer.from(v), o); },
    async setJSON(k, v, o) { return put(k, Buffer.from(JSON.stringify(v)), o); },
    async delete(k) { try { fs.unlinkSync(f(k)); } catch {} },
    async list({ prefix = '' } = {}) { return { blobs: fs.readdirSync(dir).map(decodeURIComponent).filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; },
  };
}
// funções enviadas em zip recebem o acesso ao Blobs no evento (event.blobs); o endereço sem cache é necessário para leitura consistente
function lojaNetlify(event, name) {
  const { getStore } = require('@netlify/blobs');
  const d = JSON.parse(Buffer.from(event.blobs || '', 'base64').toString('utf8') || '{}');
  const h = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  return getStore({ name, consistency: 'strong', siteID: h['x-nf-site-id'] || process.env.SITE_ID, token: d.token, edgeURL: d.url, uncachedEdgeURL: d.url_uncached || d.url });
}
function abrirStore(event) {
  if (FAKE) return fakeStore(FAKE);
  return lojaNetlify(event, 'ruah');
}

// chave do cofre: variável RUAH_DATA_KEY (recomendado) ou, se faltar, uma chave gerada e guardada em um armazenamento separado do banco
let CHAVE = null;
async function chave(event) {
  if (CHAVE) return CHAVE;
  if (process.env.RUAH_DATA_KEY) return (CHAVE = [srv.cofre.lerChave(process.env.RUAH_DATA_KEY), 'variável de ambiente da Netlify']);
  let ks;
  if (FAKE) ks = fakeStore(FAKE + '-chave');
  else ks = lojaNetlify(event, 'ruah-chave');
  const ler = async () => { const b = await ks.get('k', { type: 'arrayBuffer' }); return b ? Buffer.from(b).toString('utf8') : null; };
  let k = await ler();
  if (!k) { await ks.set('k', Buffer.from(srv.cofre.novaChave()), { onlyIfNew: true }); k = await ler(); }
  return (CHAVE = [srv.cofre.lerChave(k), 'armazenamento separado da Netlify']);
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS' };
const json = (statusCode, body) => ({ statusCode, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS }, body: JSON.stringify(body) });

async function executar(event, store) {
  const headers = Object.fromEntries(Object.entries(event.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  let p = String(event.path || '/').replace(/^\/\.netlify\/functions\/api/, '/api');
  if (!p.startsWith('/api')) p = '/api' + (p.startsWith('/') ? p : '/' + p);
  const qs = event.rawQuery || new URLSearchParams(event.queryStringParameters || {}).toString();
  const url = new URL(p + (qs ? '?' + qs : ''), 'http://x');
  const usaEv = /^\/api\/(ev|metricas)\/?$/.test(url.pathname);

  const [reg, regEv] = await Promise.all([store.getWithMetadata('db', { type: 'json' }), usaEv ? store.getWithMetadata('ev', { type: 'json' }) : null]);
  const dados = reg ? srv.lerBanco(reg.data) : null;
  if (dados && regEv) dados.eventos = regEv.data;
  let sujo = false, sujoEv = false;
  Object.assign(srv.hooks, {
    save() { sujo = true; }, lazy() { sujo = true; }, saveEv() { sujoEv = true; },
    async putFile(nome, buf) { await store.set('up/' + nome, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)); },
    async getFile(nome) { const b = await store.get('up/' + nome, { type: 'arrayBuffer' }); return b ? Buffer.from(b) : null; },
    gestaoSrc: () => gen.gestao,
    ownerSeed: () => ({ ...gen.seed }),
    ownerPwChanged() {},
  });
  if (srv.initDb(dados || JSON.parse(JSON.stringify(gen.inicial || {})))) sujo = true;
  if (!dados) sujo = true; // primeira execução: grava os dados iniciais
  const db = srv.getDb();

  const body = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : String(event.body)) : '';
  const req = { method: event.httpMethod, url: url.pathname + url.search, headers, _body: body, _ip: headers['x-nf-client-connection-ip'] || String(headers['x-forwarded-for'] || 'x').split(',')[0].trim(), socket: {}, on() {}, destroy() {} };
  const fim = [];
  const out = await new Promise((resolve) => {
    const res = {
      statusCode: 200, _h: {},
      setHeader(k, v) { this._h[k] = v; },
      writeHead(st, h) { this.statusCode = st; Object.assign(this._h, h || {}); return this; },
      on(ev, fn) { if (ev === 'finish') fim.push(fn); return this; },
      end(d) { for (const fn of fim) { try { fn(); } catch (e) { console.error(e); } } resolve({ status: this.statusCode, headers: this._h, data: d }); },
    };
    Promise.resolve().then(() => srv.api(req, res, url)).catch((e) => { console.error(e); srv.send(res, 400, { erro: 'Erro inesperado. Tente novamente.' }); });
  });

  try { await srv.esperarEnvios(); } catch (e) { console.error('e-mail', e.message); }
  if (sujoEv) { try { await store.setJSON('ev', db.eventos); } catch (e) { console.error('ev', e.message); } }
  if (sujo) {
    const novoDia = db._bk !== hoje();
    if (novoDia) db._bk = hoje();
    const { eventos, ...semEv } = db;
    const r = await store.setJSON('db', srv.gravarBanco(semEv), reg ? { onlyIfMatch: reg.etag } : { onlyIfNew: true });
    if (!r || r.modified === false) return null; // outra requisição gravou antes: refaz com os dados novos
    if (novoDia) { // cópia de segurança diária, guarda as últimas 30
      try {
        await store.setJSON('bk/' + hoje(), srv.gravarBanco(semEv));
        const { blobs } = await store.list({ prefix: 'bk/' });
        for (const b of blobs.map((x) => x.key).sort().slice(0, -30)) await store.delete(b);
      } catch (e) { console.error('backup', e.message); }
    }
  }
  const bin = Buffer.isBuffer(out.data) && !/json|text|javascript/.test(String(out.headers['Content-Type'] || ''));
  return { statusCode: out.status, headers: out.headers, body: out.data === undefined ? '' : bin ? out.data.toString('base64') : String(out.data), isBase64Encoded: bin };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  try {
    const store = abrirStore(event);
    const [k, origem] = await chave(event); srv.setChave(k, origem);
    for (let i = 0; i < 8; i++) {
      const r = await executar(event, store);
      if (r) return r;
      await espera(30 + Math.random() * 90 * (i + 1));
    }
    return json(503, { erro: 'Servidor ocupado. Tente de novo em instantes.' });
  } catch (e) {
    console.error(e);
    return json(500, { erro: 'Servidor indisponível no momento. Tente de novo em instantes.' });
  }
};
