// Ruah Brutos — servidor de contas e área restrita (sem dependências externas)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cofre = require('./cofre');

const PORT = Number(process.env.PORT) || 8000;
const DATA = path.join(__dirname, 'data.json');
const STATIC = path.join(__dirname, '..', 'ruah-site');
const OWNER_EMAIL = 'ruahbruto@gmail.com';
const OLD_OWNER_EMAILS = ['red999zxyp@gmail.com'];
const SESSION_TTL = 60 * 24 * 60 * 60 * 1000; // login salvo por 60 dias, renovado com o uso
const ROLES = ['dono', 'dono2', 'administrativo', 'comprador'];
const STAFF = ['dono', 'dono2', 'administrativo'];
const DONOS = ['dono', 'dono2']; // dono2 = dono secundário: altera preços, peças, pedidos etc., mas não mexe na conta do dono principal
const ehDono = (u) => !!u && DONOS.includes(u.role);

// ---------- storage ----------
// O padrão grava em arquivo (node server.js). A função da Netlify troca estes ganchos por Netlify Blobs.
let db = null;
// chave do cofre (criptografia do banco). O servidor local usa arquivo separado; a Netlify usa variável de ambiente.
let CHAVE = null, ORIGEM_CHAVE = '';
function setChave(k, origem) { CHAVE = k; ORIGEM_CHAVE = origem || ''; }
const lerBanco = (obj) => cofre.decifrarObj(obj, CHAVE);
const gravarBanco = (obj) => (CHAVE ? cofre.cifrarObj(obj, CHAVE) : obj);
const BACKUPS = path.join(__dirname, 'backups');
const UPLOADS = path.join(__dirname, 'uploads');
const SENHA_TXT = path.join(__dirname, 'SENHA-INICIAL-DONO.txt');
let lastBackup = 0, lazyT = null;
const hooks = {
  save() {
    const tmp = DATA + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(gravarBanco(db)), { mode: 0o600 });
    fs.renameSync(tmp, DATA);
    // cópia de segurança a cada hora (mantém as últimas 72)
    if (Date.now() - lastBackup > 60 * 60 * 1000) {
      lastBackup = Date.now();
      try {
        const stamp = new Date().toISOString().slice(0, 13).replace(/[-T:]/g, '');
        fs.copyFileSync(DATA, path.join(BACKUPS, 'data-' + stamp + '.json'));
        const all = fs.readdirSync(BACKUPS).filter((x) => x.startsWith('data-')).sort();
        for (const old of all.slice(0, Math.max(0, all.length - 72))) fs.unlinkSync(path.join(BACKUPS, old));
      } catch (e) { console.error('backup', e.message); }
    }
  },
  lazy() { if (lazyT) return; lazyT = setTimeout(() => { lazyT = null; hooks.save(); }, 5000); },
  saveEv() { hooks.lazy(); },
  async putFile(name, buf) { fs.writeFileSync(path.join(UPLOADS, name), buf); },
  async getFile(name) { const f = path.join(UPLOADS, name); return fs.existsSync(f) ? fs.readFileSync(f) : null; },
  gestaoSrc() { return fs.readFileSync(path.join(__dirname, 'gestao.js'), 'utf8'); },
  ownerSeed() { const pw = tempPassword(); fs.writeFileSync(SENHA_TXT, `E-mail: ${OWNER_EMAIL}\nSenha temporária: ${pw}\n(troque no primeiro acesso)\n`); return hashPw(pw); },
  ownerPwChanged() { try { fs.unlinkSync(SENHA_TXT); } catch {} },
};
function save() { try { avisarClientes(); } catch (e) { console.error('aviso', e.message); } hooks.save(); }
function saveLazy() { hooks.lazy(); }
const nextId = () => db.seq++;

const DEFAULT_CONFIG = {
  metalGrama: 0.35, zirconia: 0.04, maoDeObra: 0.4, perda: 8, margem: 60,
  freteEntrada: 0.05, embalagem: 0.15, despVar: 10, margemLiq: 25, custosFixos: 6000,
  desc1Valor: 300, desc1Pct: 5, desc2Valor: 800, desc2Pct: 10, freteGratis: 500,
  // regras comerciais da loja (públicas)
  descQ10: 5, descQ30: 10, pedidoMinimo: 0, freteGratisAcima: 0, prazoSepDias: 2,
  // fila de produção
  sinalPct: 20, filaLimite: 7, filaPrazoDias: 20,
};
const PUBLIC_CFG = ['descQ10', 'descQ30', 'pedidoMinimo', 'freteGratisAcima', 'prazoSepDias', 'sinalPct', 'filaLimite', 'filaPrazoDias'];
// tabela de frete estimado por região (valores em reais, prazos em dias úteis)
const REGIOES = { SP: 'São Paulo', SE: 'Sudeste (RJ, MG, ES)', S: 'Sul', CO: 'Centro-Oeste', NE: 'Nordeste', N: 'Norte' };
const DEFAULT_FRETE = {
  SP: { pac: 22, pacDias: '3 a 5', sedex: 32, sedexDias: '1 a 2' },
  SE: { pac: 28, pacDias: '4 a 7', sedex: 45, sedexDias: '2 a 3' },
  S: { pac: 30, pacDias: '5 a 8', sedex: 50, sedexDias: '2 a 4' },
  CO: { pac: 34, pacDias: '5 a 9', sedex: 58, sedexDias: '3 a 5' },
  NE: { pac: 40, pacDias: '7 a 12', sedex: 70, sedexDias: '3 a 6' },
  N: { pac: 48, pacDias: '8 a 15', sedex: 85, sedexDias: '4 a 8' },
};
const MIG = { novo: 'aguardando', confirmado: 'espera', separado: 'fila', pago: 'espera', separando: 'fila' };

// ---------- passwords ----------
function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') };
}
function checkPw(pw, u) {
  const h = crypto.scryptSync(pw, u.salt, 64);
  return crypto.timingSafeEqual(h, Buffer.from(u.hash, 'hex'));
}
function tempPassword() {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(crypto.randomBytes(10), (b) => a[b % a.length]).join('');
}

// prepara o banco carregado: valores padrão, migrações e conta do dono. Devolve true se algo precisa ser gravado.
function initDb(d) {
  db = d || {};
  let mudou = false;
  db.users = db.users || []; db.sessions = db.sessions || {}; db.leads = db.leads || []; db.seq = db.seq || 1;
  db.config = { ...DEFAULT_CONFIG, ...(db.config || {}) };
  db.frete = { ...DEFAULT_FRETE, ...(db.frete || {}) };
  db.produtos = db.produtos || {}; // ajustes por produto do catálogo (slug -> campos)
  db.novos = db.novos || [];       // produtos cadastrados no painel
  db.pedidos = db.pedidos || [];
  db.eventos = db.eventos || { dias: {}, views: {}, adds: {}, buscas: {} };
  db.avisos = db.avisos || [];         // avise-me quando chegar
  db.depoimentos = db.depoimentos || [];
  db.carrinhos = db.carrinhos || {};   // carrinho salvo de clientes logados (userId -> {itens, em})
  db.audit = db.audit || [];           // registro de alterações sensíveis
  db.banidos = db.banidos || [];
  db.email = { ativo: false, host: 'smtp.gmail.com', porta: 465, usuario: '', senha: '', remetente: 'Ruah Semijoias', ...(db.email || {}) }; // avisos por e-mail aos clientes       // e-mails, WhatsApp e CPF/CNPJ bloqueados pelo dono
  db.textos = { horario: '', siteUrl: '', instagram: 'https://www.instagram.com/ruahsemijoias', ...(db.textos || {}) };
  db.pix2 = { chave: '', tipo: '', nome: '', cidade: '', ativo: false, ...(db.pix2 || {}) }; // chave Pix própria para pedidos de peças banhadas
  db.pix = { chave: '', tipo: '', nome: '', cidade: '', ativo: false, naHora: true, ...(db.pix || {}) }; if (db.pix.naHora === undefined) db.pix.naHora = true; // recebimento por Pix (só o dono altera)
  for (const pd of db.pedidos) if (!pd.chave) { pd.chave = novaChave(); mudou = true; }
  db.fails = db.fails || {};           // tentativas de login erradas (e-mail -> {n, until, em})
  db.rl = db.rl || {};                 // limite de envios por origem (chave anônima -> horários)
  // migração dos status antigos
  for (const pd of db.pedidos) if (MIG[pd.status]) { pd.status = MIG[pd.status]; mudou = true; }
  // troca de e-mail do dono: a conta antiga vira a nova (senha nova, 2FA e sessões zerados)
  const velho = db.users.find((u) => OLD_OWNER_EMAILS.includes(u.email) && u.role === 'dono');
  if (velho && !db.users.some((u) => u.email === OWNER_EMAIL)) {
    Object.assign(velho, { email: OWNER_EMAIL, trocarSenha: true, totp: undefined, ...hooks.ownerSeed() });
    for (const [t, sx] of Object.entries(db.sessions)) if (sx.userId === velho.id) delete db.sessions[t];
    mudou = true;
  }
  for (const u of db.users) if (OLD_OWNER_EMAILS.includes(u.email) && u.role === 'dono') { u.role = 'administrativo'; mudou = true; }
  // conta do dono
  if (!db.users.some((u) => u.email === OWNER_EMAIL)) {
    db.users.push({ id: nextId(), nome: 'Dono', email: OWNER_EMAIL, role: 'dono', ativo: true, trocarSenha: true, criadoEm: Date.now(), ...hooks.ownerSeed() });
    mudou = true;
  }
  return mudou;
}

// ---------- helpers ----------
const pub = (u) => ({ id: u.id, nome: u.nome, email: u.email, role: u.role, ativo: u.ativo, trocarSenha: !!u.trocarSenha, criadoEm: u.criadoEm, dois: !!(u.totp && u.totp.ativo), telefone: u.telefone || '', cidade: u.cidade || '', documento: u.documento || '', entregaEnd: u.entregaEnd || null });

// ---------- 2FA (TOTP, compatível com Google Authenticator / Authy) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32enc(buf) { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)]; return out; }
function b32dec(str) { let bits = ''; for (const c of str.replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(c); if (v < 0) continue; bits += v.toString(2).padStart(5, '0'); } const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); }
function totpAt(secret, step) { const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step)); const h = crypto.createHmac('sha1', b32dec(secret)).update(msg).digest(); const o = h[h.length - 1] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); }
function totpOk(secret, code) { code = String(code || '').replace(/\D/g, ''); if (code.length !== 6) return false; const st = Math.floor(Date.now() / 30000); return [-1, 0, 1].some((d) => totpAt(secret, st + d) === code); }
const emailOk = (e) => typeof e === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 120;
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
  });
  res.end(JSON.stringify(body));
}
function readBody(req, limit = 1e5) {
  if (typeof req._body === 'string') { if (req._body.length > limit) return Promise.resolve({}); try { return Promise.resolve(req._body ? JSON.parse(req._body) : {}); } catch { return Promise.resolve({}); } }
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > limit) req.destroy(); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } });
  });
}
function auth(req) {
  const m = /^Bearer (\w+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  const s = db.sessions[m[1]];
  if (!s || s.exp < Date.now()) { if (s) { delete db.sessions[m[1]]; save(); } return null; }
  const u = db.users.find((x) => x.id === s.userId);
  if (!u || !u.ativo) return null;
  if (s.exp - Date.now() < SESSION_TTL - 24 * 60 * 60 * 1000) { s.exp = Date.now() + SESSION_TTL; u.ultimoAcesso = Date.now(); save(); } // renova no máximo 1 vez por dia
  return { user: u, token: m[1] };
}
function purgeSessions() {
  const now = Date.now();
  for (const [k, s] of Object.entries(db.sessions)) if (s.exp < now) delete db.sessions[k];
  for (const [k, h] of Object.entries(db.rl)) if (!h.some((t) => t > now - 10 * 60 * 1000)) delete db.rl[k];
}

function locked(email) { const f = db.fails[email]; return !!f && f.until > Date.now(); }
function fail(email) {
  const now = Date.now(), f = db.fails[email] || { n: 0, until: 0 };
  f.n++; f.em = now; if (f.n >= 5) { f.until = now + 5 * 60 * 1000; f.n = 0; }
  db.fails[String(email).slice(0, 120)] = f;
  for (const [k, v] of Object.entries(db.fails)) if (v.until < now && (v.em || 0) < now - 3600000) delete db.fails[k];
  save();
}


// catálogo (mesmo arquivo publicado no site) para validar preços dos pedidos
const CAT = (() => {
  try { return new Map(require('../ruah-site/catalogo.json').produtos.map((p) => [p.s, p])); }
  catch { return new Map(); }
})();
// fluxo: aguardando (novo) -> aceito (aguardando sinal) -> espera (sinal pago, esperando vaga) -> fila (em produção, com prazo) -> enviado -> entregue
const PED_STATUS = ['aguardando', 'aceito', 'espera', 'fila', 'enviado', 'entregue', 'cancelado'];
const PAGOS = ['espera', 'fila', 'enviado', 'entregue']; // sinal recebido
const DIA = 86400000;
function somaDiasUteis(ini, n) { const d = new Date(ini); let k = 0; while (k < n) { d.setDate(d.getDate() + 1); const w = d.getDay(); if (w !== 0 && w !== 6) k++; } d.setHours(18, 0, 0, 0); return d.getTime(); }
const sinalDe = (ped) => Math.round(ped.totalCents * (db.config.sinalPct || 0) / 100);
const ordemEspera = () => db.pedidos.filter((x) => x.status === 'espera').sort((a, b) => (a.sinalEm || 0) - (b.sinalEm || 0) || a.id - b.id);
// preenche as vagas livres da produção com os pedidos que já pagaram o sinal, por ordem de pagamento
function andarFila(por) {
  const entrou = [];
  let emProd = db.pedidos.filter((x) => x.status === 'fila').length;
  for (const ped of ordemEspera()) {
    if (emProd >= db.config.filaLimite) break;
    ped.status = 'fila'; ped.filaEm = Date.now(); ped.prazoEm = somaDiasUteis(ped.filaEm, db.config.filaPrazoDias);
    (ped.hist = ped.hist || []).push({ s: 'fila', em: Date.now(), por: por || 'fila automática' });
    emProd++; entrou.push(ped.ref || '#' + ped.id);
  }
  return entrou;
}
function infoFila() {
  const prod = db.pedidos.filter((x) => x.status === 'fila');
  return { emProducao: prod.length, limite: db.config.filaLimite, esperando: ordemEspera().length, prazoDias: db.config.filaPrazoDias, sinalPct: db.config.sinalPct, vagas: Math.max(0, db.config.filaLimite - prod.length) };
}

const cents = (v) => { if (v === null || v === undefined || String(v).trim() === '') return null; const n = Math.round(Number(String(v).replace(',', '.')) * 100); return Number.isFinite(n) && n >= 0 && n < 1e9 ? n : null; };
const intOrNull = (v) => { if (v === null || v === '' || v === undefined) return null; const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= -1e6 && n < 1e7 ? n : null; };
const slugify = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'produto';
function videoUrl(v) {
  v = str(v, 300); if (!v) return '';
  const yt = /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([\w-]{11})/.exec(v);
  if (yt) return 'https://www.youtube.com/embed/' + yt[1] + '?rel=0&modestbranding=1';
  return /^https:\/\/[^\s]+\.(mp4|webm)(\?.*)?$/i.test(v) ? v : '';
}
function skuEmUso(sku, exceto) {
  for (const pr of CAT.values()) if (pr.s !== exceto && ((db.produtos[pr.s] || {}).sku || pr.sku) === sku) return true;
  return db.novos.some((x) => x.s !== exceto && x.sku === sku);
}
const MATS = ['bruto', 'prata', 'ouro'];
const pubOv = (o) => { const { custo, atualizadoPor, atualizadoEm, ...r } = o; return r; };
const pubNovo = (o) => { const { custo, atualizadoPor, criadoEm, atualizadoEm, ...r } = o; return r; };
// produto efetivo = catálogo + ajustes do painel
function docOk(v) {
  const d = String(v || '').replace(/\D/g, '');
  if (d.length === 11 && !/^(\d)\1+$/.test(d)) {
    const dv = (n) => { let t = 0; for (let i = 0; i < n; i++) t += +d[i] * (n + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; };
    return dv(9) === +d[9] && dv(10) === +d[10] ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '';
  }
  if (d.length === 14 && !/^(\d)\1+$/.test(d)) {
    const dv = (n) => { const w = n === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2]; let t = 0; for (let i = 0; i < n; i++) t += +d[i] * w[i]; const r = t % 11; return r < 2 ? 0 : 11 - r; };
    return dv(12) === +d[12] && dv(13) === +d[13] ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : '';
  }
  return '';
}
function produto(slug) {
  const n = db.novos.find((x) => x.s === slug);
  if (n) return n.ativo === false ? null : n;
  const base = CAT.get(slug); if (!base) return null;
  const o = db.produtos[slug] || {};
  if (o.ativo === false) return null;
  return { ...base, ...o, p: o.preco || base.p, v: [...(base.v || []), ...(o.vx || [])].map((v) => (o.pv && o.pv[v.k] ? { ...v, p: o.pv[v.k] } : v)) };
}
const faixa = (qtd) => (qtd >= 30 ? db.config.descQ30 : qtd >= 10 ? db.config.descQ10 : 0);
function estoqueDe(prod, vk) {
  if (vk && prod.ev && prod.ev[vk] !== undefined) return prod.ev[vk];
  if (!vk && prod.est !== undefined && prod.est !== null) return prod.est;
  return null; // não controlado
}
function calcularItens(itensIn) {
  const linhas = [];
  for (const it of itensIn) {
    const prod = produto(String(it.s || ''));
    const q = Math.floor(Number(it.q));
    if (!prod || !(q >= 1 && q <= 100000)) continue;
    const vk = str(it.k, 20), vt = str(it.v, 120);
    const v = vk ? prod.v.find((x) => x.k === vk) : vt ? prod.v.find((x) => x.t === vt) : null;
    if ((vk || vt) && !v) continue;
    linhas.push({ prod, v, q });
  }
  const porProd = {};
  for (const l of linhas) porProd[l.prod.s] = (porProd[l.prod.s] || 0) + l.q;
  const itens = [];
  for (const l of linhas) {
    const min = l.prod.min || 1;
    const q = Math.max(l.q, min);
    const base = l.v ? l.v.p : l.prod.p;
    const desc = faixa(Math.max(porProd[l.prod.s], min));
    if (l.v && l.prod.fv && l.prod.fv[l.v.k]) return { erro: `${l.prod.n} (${l.v.t}) está em falta no momento. Escolha outra cor ou fale com a Ruah.` };
    const est = estoqueDe(l.prod, l.v && l.v.k);
    if (est !== null && l.prod.pe && est < q) return { erro: `Estoque insuficiente para ${l.prod.n}${l.v ? ' (' + l.v.t + ')' : ''}: restam ${Math.max(est, 0)}.` };
    itens.push({ s: l.prod.s, sku: l.prod.sku || '', n: l.prod.n, v: l.v ? l.v.t : '', k: l.v ? l.v.k : '', q, base, desc, p: Math.round(base * (1 - desc / 100)), min });
  }
  const total = itens.reduce((t, i) => t + i.p * i.q, 0);
  if (db.config.pedidoMinimo > 0 && itens.length && total < db.config.pedidoMinimo * 100) return { erro: `O pedido mínimo é de R$ ${db.config.pedidoMinimo.toFixed(2).replace('.', ',')}.` };
  return { itens, total };
}
function alvo(slug) { return db.novos.find((x) => x.s === slug) || (CAT.has(slug) ? (db.produtos[slug] = db.produtos[slug] || {}) : null); }
function darBaixa(ped) {
  const falta = []; let custoTot = 0;
  ped.baixaItens = [];
  for (const i of ped.itens) {
    const o = alvo(i.s); if (!o) continue;
    const c = o.custo; i.custo = c == null ? null : c; custoTot += (c || 0) * i.q;
    if (i.k && o.ev && o.ev[i.k] !== undefined) { o.ev[i.k] -= i.q; ped.baixaItens.push({ s: i.s, k: i.k, q: i.q }); if (o.ev[i.k] < 0) falta.push(i.n); }
    else if (!i.k && o.est !== undefined && o.est !== null) { o.est -= i.q; ped.baixaItens.push({ s: i.s, q: i.q }); if (o.est < 0) falta.push(i.n); }
  }
  ped.custoCents = custoTot; ped.baixa = true;
  return falta.length ? 'Estoque ficou negativo em: ' + falta.join(', ') + '. Confira a contagem.' : undefined;
}
function devolverEstoque(ped) {
  for (const b of ped.baixaItens || []) {
    const o = alvo(b.s); if (!o) continue;
    if (b.k && o.ev && o.ev[b.k] !== undefined) o.ev[b.k] += b.q;
    else if (!b.k && o.est !== undefined && o.est !== null) o.est += b.q;
  }
  ped.baixa = false; ped.baixaItens = [];
}
// ---------- Pix (BR Code estático, padrão do Banco Central) ----------
const novaChave = () => crypto.randomBytes(8).toString('hex');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .,&'-]/g, ' ').replace(/\s+/g, ' ').trim();
function crc16(txt) {
  let c = 0xFFFF;
  for (const b of Buffer.from(txt, 'utf8')) { c ^= b << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF; }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
const emv = (id, v) => id + String(v.length).padStart(2, '0') + v;
function pixCode(px, centavos, txid) {
  const conta = emv('00', 'br.gov.bcb.pix') + emv('01', px.chave);
  let t = emv('00', '01') + emv('26', conta) + emv('52', '0000') + emv('53', '986');
  if (centavos > 0) t += emv('54', (centavos / 100).toFixed(2));
  t += emv('58', 'BR') + emv('59', semAcento(px.nome).slice(0, 25)) + emv('60', semAcento(px.cidade).slice(0, 15).toUpperCase());
  t += emv('62', emv('05', String(txid || '***').replace(/[^A-Za-z0-9*]/g, '').slice(0, 25) || '***')) + '6304';
  return t + crc16(t);
}
// confere e normaliza a chave conforme o tipo; devolve '' se não for válida
function pixChaveOk(tipo, v) {
  v = String(v || '').trim();
  const d = v.replace(/\D/g, '');
  if (tipo === 'cpf') return d.length === 11 && docOk(d) ? d : '';
  if (tipo === 'cnpj') return d.length === 14 && docOk(d) ? d : '';
  if (tipo === 'telefone') { const n = d.startsWith('55') && d.length >= 12 ? d.slice(2) : d; return /^[1-9]{2}9?\d{8}$/.test(n) ? '+55' + n : ''; }
  if (tipo === 'email') return emailOk(v) && v.length <= 77 ? v.toLowerCase() : '';
  if (tipo === 'aleatoria') return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : '';
  return '';
}
const saldoDe = (ped) => Math.max(0, ped.totalCents - (ped.sinalCents || sinalDe(ped)) + (ped.freteCents || 0));
// o que o cliente tem a pagar agora: sinal (pedido aceito) ou saldo (pedido na fila)
const pixOn = () => !!(db.pix.ativo && db.pix.chave);
const mpOn = () => !!(db.pix.mp && db.pix.mp.token && db.pix.mp.ativo);
// o que o cliente tem a pagar agora: sinal (logo na compra, se ligado, ou depois do aceite) ou saldo (pedido na fila)
function tipoPagamento(ped) {
  if (ped.status === 'aceito') return 'sinal'; // o Pix do sinal só aparece depois que a Ruah aceita o pedido
  return ped.status === 'fila' && !ped.saldoEm ? 'saldo' : null;
}
// pedido de peças banhadas (prata ou ouro): vale a chave Pix dos banhados quando elas são mais da metade do valor
function pedidoBanhado(ped) {
  let b = 0, t = 0;
  for (const i of ped.itens || []) { const pr = produto(String(i.s || '')); const v = (i.p || 0) * (i.q || 0); t += v; if (pr && (pr.mat === 'prata' || pr.mat === 'ouro')) b += v; }
  return t > 0 && b * 2 > t;
}
const pix2On = () => !!(db.pix2 && db.pix2.ativo && db.pix2.chave);
const pixDe = (ped) => (pix2On() && pedidoBanhado(ped) ? db.pix2 : db.pix);
function pagamentoDe(ped) {
  const tipo = tipoPagamento(ped);
  if (!tipo) return null;
  const valorCents = tipo === 'sinal' ? (ped.sinalCents || sinalDe(ped)) : saldoDe(ped);
  const cfg = pixDe(ped), principal = cfg === db.pix;
  const c = ped.mp, mpVale = principal && mpOn() && c && c.tipo === tipo && c.valor === valorCents && c.status === 'pending' && c.exp > Date.now() + 30000;
  const cfgOn = !!(cfg.ativo && cfg.chave);
  const on = (cfgOn || mpVale) && valorCents > 0;
  const comp = (ped.comprovantes || []).filter((x) => x.tipo === tipo);
  return { tipo, valorCents, pix: !on ? null : mpVale ? c.qr : cfgOn ? pixCode(cfg, valorCents, 'RUAH' + ped.id + (tipo === 'sinal' ? 'S' : 'R')) : null,
    auto: !!mpVale, expiraEm: mpVale ? c.exp : null, recebedor: on ? (mpVale ? db.pix.mp.titular || db.pix.nome || 'Ruah Semijoias' : cfg.nome) : null, cidade: on && !mpVale ? cfg.cidade : null,
    avisadoEm: ped.pixAviso && ped.pixAviso.tipo === tipo ? ped.pixAviso.em : null, comprovantes: comp.length };
}
// registra o pagamento recebido (pela equipe ou pela confirmação automática do Mercado Pago)
function confirmarPagamento(ped, tipo, por) {
  if (tipo === 'sinal' && ['aguardando', 'aceito'].includes(ped.status)) {
    const aviso = ped.baixa ? undefined : darBaixa(ped);
    if (!ped.aceitoEm) ped.aceitoEm = Date.now();
    ped.sinalCents = ped.sinalCents || sinalDe(ped); ped.sinalEm = ped.pagoEm = Date.now(); delete ped.pixAviso;
    ped.status = 'espera'; (ped.hist = ped.hist || []).push({ s: 'espera', em: Date.now(), por });
    return { aviso, entrou: andarFila(por) };
  }
  if (tipo === 'saldo' && ped.status === 'fila' && !ped.saldoEm) {
    ped.saldoEm = Date.now(); delete ped.pixAviso; (ped.hist = ped.hist || []).push({ s: 'saldo', em: Date.now(), por });
    return { entrou: [] };
  }
  return null;
}
// ---- Mercado Pago (opcional): QR code com valor certo e confirmação automática, como nas lojas de aplicativo ----
const MP_API = process.env.MP_API || 'https://api.mercadopago.com';
async function mpReq(method, url, body, idem, token) {
  const r = await fetch(MP_API + url, { method, headers: { Authorization: 'Bearer ' + (token || db.pix.mp.token), 'Content-Type': 'application/json', ...(idem ? { 'X-Idempotency-Key': idem } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(9000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.message || 'Mercado Pago recusou a operação.'), { status: r.status, data: d });
  return d;
}
const mpChk = new Map(); // última consulta por cobrança (memória: evita consultar o Mercado Pago a cada segundo)
async function cobrancaMp(ped) {
  const tipo = tipoPagamento(ped); if (!tipo || !mpOn()) return false;
  const valor = tipo === 'sinal' ? (ped.sinalCents || sinalDe(ped)) : saldoDe(ped); if (valor < 100) return false;
  const c = ped.mp; let mudou = false;
  if (c && c.tipo === tipo && c.valor === valor && c.status === 'pending' && c.exp > Date.now() + 30000) {
    if (Date.now() - (mpChk.get(c.id) || 0) < 4000) return false;
    mpChk.set(c.id, Date.now());
    try {
      const d = await mpReq('GET', '/v1/payments/' + c.id);
      if (d.status === 'approved' && Math.round(Number(d.transaction_amount) * 100) >= c.valor) { c.status = 'approved'; c.pagoEm = Date.now(); confirmarPagamento(ped, c.tipo, 'Pix confirmado automaticamente (Mercado Pago)'); return true; }
      if (['cancelled', 'rejected', 'refunded'].includes(d.status)) { c.status = d.status; mudou = true; } else return false;
    } catch (e) { return false; }
  }
  const n = (ped.mpN || 0) + 1, exp = Date.now() + 30 * 60000;
  const u = ped.userId && db.users.find((x) => x.id === ped.userId);
  const site = String(db.textos.siteUrl || '').replace(/\/$/, '');
  try {
    const d = await mpReq('POST', '/v1/payments', {
      transaction_amount: valor / 100, payment_method_id: 'pix', description: `Ruah Semijoias - pedido ${ped.ref || '#' + ped.id} - ${tipo}`,
      external_reference: `RUAH-${ped.id}-${tipo}`, date_of_expiration: new Date(exp).toISOString().replace('Z', '+00:00'),
      payer: { email: (u && u.email) || ped.email || `pedido${ped.id}@clientes.ruahsemijoias.com.br`, first_name: String(ped.nome || 'Cliente').split(' ')[0] },
      ...(site.startsWith('https://') ? { notification_url: site + '/api/mp/notificacao' } : {}),
    }, `ruah-${ped.id}-${tipo}-${valor}-${n}`);
    const qr = d.point_of_interaction && d.point_of_interaction.transaction_data && d.point_of_interaction.transaction_data.qr_code;
    if (!qr) throw new Error('sem QR');
    ped.mp = { id: d.id, tipo, valor, qr, exp: Date.parse(d.date_of_expiration) || exp, status: d.status || 'pending', em: Date.now() }; ped.mpN = n; delete ped.mpErro;
    mpChk.set(d.id, Date.now());
    return true;
  } catch (e) { ped.mpErro = { em: Date.now(), msg: String(e.message).slice(0, 160) }; console.error('mp', e.message); return mudou || true; }
}
const mascaraDoc = (d) => { d = String(d || '').replace(/\D/g, ''); return d.length === 11 ? '***.' + d.slice(3, 6) + '.' + d.slice(6, 9) + '-**' : d.length === 14 ? d.slice(0, 2) + '.' + d.slice(2, 5) + '.' + d.slice(5, 8) + '/' + d.slice(8, 12) + '-' + d.slice(12) : ''; };
// visão do pedido para o cliente (sem custo, sem dados internos)
// ---------- avisos por e-mail ao cliente a cada mudança do pedido ----------
const envios = [];
const emailOn = () => !!(db.email && db.email.ativo && db.email.usuario && db.email.senha);
const emailDe = (ped) => ped.email || (ped.userId && (db.users.find((u) => u.id === ped.userId) || {}).email) || '';
function linkOk(v) { const t = String(v || '').split('#')[0].trim(); return /^https?:\/\/[^\s"'<>]{4,300}$/.test(t) ? t : ''; }
const linkPedido = (ped) => { const base = linkOk(db.textos.siteUrl) || linkOk(process.env.URL || '') || ped.link || ''; return base ? base + '#pedido/' + ped.id + '-' + ped.chave : ''; };
const escH = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brlE = (c) => ((c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const diaE = (t) => new Date(t).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
function textoAviso(ped, s) {
  const ref = ped.ref || '#' + ped.id, cfg = db.config, pos = ordemEspera().findIndex((y) => y.id === ped.id) + 1;
  const T = {
    aguardando: ['Recebemos o seu pedido ' + ref, 'Pedido recebido', `Recebemos o seu pedido de ${brlE(ped.totalCents)}. Agora a Ruah confere o estoque e o frete. Assim que o pedido for aceito, você recebe outro e-mail com o Pix do sinal de ${cfg.sinalPct}% (${brlE(ped.sinalCents)}).`],
    aceito: ['Pedido ' + ref + ' aceito: pague o sinal', 'Aguardando sinal', `Seu pedido foi aceito. Para garantir as peças e entrar na fila de produção, pague o sinal de ${cfg.sinalPct}%: <strong>${brlE(ped.sinalCents)}</strong>. O QR code e o Pix copia e cola estão na página do pedido.`],
    espera: ['Sinal recebido: pedido ' + ref + ' esperando fila', 'Esperando fila', `Recebemos o sinal. O pedido está ${pos ? 'na posição ' + pos + ' da espera' : 'na espera'} e entra na fila de produção assim que abrir uma vaga (até ${cfg.filaLimite} pedidos em produção). O prazo de ${cfg.filaPrazoDias} dias úteis começa na entrada da fila.`],
    fila: ['Pedido ' + ref + ' entrou na fila de produção', 'Na fila', `Seu pedido entrou na fila de produção${ped.prazoEm ? ', com prazo até <strong>' + diaE(ped.prazoEm) + '</strong>' : ''}. O saldo de ${brlE(saldoDe(ped))} é pago pela página do pedido antes do envio.`],
    saldo: ['Saldo recebido: pedido ' + ref, 'Saldo pago', 'Recebemos o saldo. Assim que o pedido for enviado, você recebe o código de rastreio por aqui.'],
    enviado: ['Pedido ' + ref + ' enviado', 'Enviado', `Seu pedido foi enviado.${ped.rastreio && !['RETIRADA', 'MOTOBOY'].includes(ped.rastreio) ? ' Código de rastreio: <strong>' + escH(ped.rastreio) + '</strong>' + (ped.transportadora ? ' (' + escH(ped.transportadora) + ')' : '') + '.' : ''}`],
    entregue: ['Pedido ' + ref + ' entregue', 'Entregue', 'O pedido consta como entregue. Obrigado pela compra. Se algo não estiver certo, responda este e-mail ou fale pelo WhatsApp.'],
    cancelado: ['Pedido ' + ref + ' cancelado', 'Cancelado', ped.canceladoPor === 'cliente' ? 'Confirmamos o cancelamento que você pediu pelo site.' : 'O pedido foi cancelado. Se tiver dúvida, fale com a Ruah pelo WhatsApp (19) 98952-7564.'],
  }[s];
  return T ? { assunto: T[0] + ' · Ruah Semijoias', etapa: T[1], corpo: T[2] } : null;
}
function htmlAviso(ped, t) {
  const link = linkPedido(ped), nome = String(ped.nome || '').split(' ')[0];
  const etapas = [['aguardando', 'Aguardando aceite'], ['aceito', 'Aguardando sinal'], ['espera', 'Esperando fila'], ['fila', 'Na fila'], ['enviado', 'Enviado'], ['entregue', 'Entregue']];
  const at = etapas.findIndex((e) => e[0] === ped.status);
  const trilha = ped.status === 'cancelado' ? '' : `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0;width:100%"><tr>${etapas.map((e, i) => `<td style="font:12px Arial,sans-serif;padding:6px 4px;text-align:center;border-top:3px solid ${i <= at ? '#B08A4E' : '#E4DED3'};color:${i === at ? '#1F1A14' : '#8A8378'};${i === at ? 'font-weight:bold' : ''}">${e[1]}</td>`).join('')}</tr></table>`;
  return `<!doctype html><html><body style="margin:0;background:#F5F1EA;padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
  <table role="presentation" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#FFFDF9;border:1px solid #E4DED3;border-radius:12px"><tr><td style="padding:28px 28px 8px;font:22px Georgia,serif;color:#1F1A14">Ruah Semijoias</td></tr>
  <tr><td style="padding:4px 28px 0;font:bold 12px Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#8C6A33">${escH(t.etapa)} · pedido ${escH(ped.ref || '#' + ped.id)}</td></tr>
  <tr><td style="padding:14px 28px 0;font:15px/1.6 Arial,sans-serif;color:#2B261F">${nome ? 'Olá, ' + escH(nome) + '.<br><br>' : ''}${t.corpo}${trilha}</td></tr>
  ${link ? `<tr><td style="padding:4px 28px 8px"><a href="${escH(link)}" style="display:inline-block;background:#1F1A14;color:#fff;text-decoration:none;font:bold 14px Arial,sans-serif;padding:13px 22px;border-radius:8px">${ped.status === 'aceito' ? 'Pagar o sinal com Pix' : 'Acompanhar o pedido'}</a></td></tr>` : ''}
  <tr><td style="padding:18px 28px 26px;font:12px/1.5 Arial,sans-serif;color:#8A8378">A Ruah nunca pede senha nem pagamento para outra chave Pix. Dúvidas: WhatsApp (19) 98952-7564.<br>Ruah Semijoias · CNPJ ${escH(db.textos.cnpj || '19.872.329/0001-70')} · Limeira/SP</td></tr></table></td></tr></table></body></html>`;
}
let transporte = null, transpChave = '';
async function mandarEmail(para, assunto, html) {
  const e = db.email;
  const texto = html.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s+/g, '\n').trim();
  if (process.env.RUAH_MAIL_FAKE) { // testes: grava em arquivo em vez de enviar
    fs.mkdirSync(process.env.RUAH_MAIL_FAKE, { recursive: true });
    fs.writeFileSync(path.join(process.env.RUAH_MAIL_FAKE, Date.now() + '-' + crypto.randomBytes(3).toString('hex') + '.json'), JSON.stringify({ para, assunto, html, texto, de: e.usuario }));
    return;
  }
  const k = [e.host, e.porta, e.usuario, e.senha].join('|');
  if (!transporte || transpChave !== k) { const nm = require('nodemailer'); transporte = nm.createTransport({ host: e.host, port: +e.porta, secure: +e.porta === 465, auth: { user: e.usuario, pass: e.senha }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000 }); transpChave = k; }
  await transporte.sendMail({ from: { name: e.remetente || 'Ruah Semijoias', address: e.usuario }, to: para, subject: assunto, html, text: texto });
}
function avisarClientes() {
  for (const ped of db.pedidos) {
    const n = (ped.hist || []).length;
    if (ped.avisados === undefined) { ped.avisados = n; continue; } // pedidos antigos: sem e-mail retroativo
    if (n <= ped.avisados) continue;
    const ult = ped.hist[n - 1]; ped.avisados = n;
    const para = emailDe(ped);
    if (!emailOn() || !para || ped.anonimizadoEm) continue;
    if (ult.s === 'aguardando' && ult.por !== 'site') continue; // pedido reaberto pela equipe
    const s = ult.s === 'saldo' ? 'saldo' : ped.status, t = textoAviso(ped, s);
    if (!t) continue;
    const reg = { s, em: Date.now(), para };
    (ped.emails = ped.emails || []).push(reg); ped.emails = ped.emails.slice(-20);
    envios.push(mandarEmail(para, t.assunto, htmlAviso(ped, t)).then(() => { reg.ok = true; }, (er) => { reg.ok = false; reg.erro = String(er && er.message || er).slice(0, 160); console.error('e-mail', reg.erro); }).then(() => { try { hooks.save(); } catch (e) { /* */ } }));
  }
}
async function esperarEnvios(ms = 9000) {
  if (!envios.length) return;
  const lote = envios.splice(0);
  await Promise.race([Promise.allSettled(lote), new Promise((r) => setTimeout(r, ms))]);
}

// chave Pix cadastrada pelo dono, para o cliente copiar (não aparece em pedido cancelado, entregue ou já quitado)
function chavePixPub(x) {
  const cfg = pixDe(x);
  if (!(cfg.ativo && cfg.chave) || ['cancelado', 'entregue', 'enviado'].includes(x.status) || x.saldoEm) return null;
  const c = cfg.chave, t = cfg.tipo;
  const ver = t === 'cpf' ? c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : t === 'cnpj' ? c.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : t === 'telefone' ? c.replace(/^\+55(\d{2})(\d+)(\d{4})$/, '($1) $2-$3') : c;
  return { chave: c, ver, tipo: { cpf: 'CPF', cnpj: 'CNPJ', telefone: 'Celular', email: 'E-mail', aleatoria: 'Chave aleatória' }[t] || 'Chave', nome: cfg.nome || 'Ruah Semijoias' };
}
function pedPublico(x, completo) {
  return { id: x.id, chave: x.chave, ref: x.ref, itens: x.itens.map(({ custo, ...i }) => i), totalCents: x.totalCents, freteCents: x.freteCents || 0, status: x.status, rastreio: x.rastreio, transportadora: x.transportadora, criadoEm: x.criadoEm,
    hist: completo ? x.hist : (x.hist || []).map((h) => ({ s: h.s, em: h.em })), sinalCents: x.sinalCents || sinalDe(x), saldoCents: saldoDe(x), sinalEm: x.sinalEm, saldoEm: x.saldoEm, filaEm: x.filaEm, prazoEm: x.prazoEm,
    posFila: x.status === 'espera' ? ordemEspera().findIndex((y) => y.id === x.id) + 1 : null, pagamento: pagamentoDe(x),
    chavePix: chavePixPub(x), canceladoPor: x.canceladoPor, podeCancelar: ['aguardando', 'aceito'].includes(x.status) && !x.sinalEm, avisoEmail: !!(emailDe(x) && emailOn()),
    podeFeedback: !!x.sinalEm && x.status !== 'cancelado', feedback: x.feedback ? { nota: x.feedback.nota, texto: x.feedback.texto, em: x.feedback.em } : null };
}

// limite por origem guardado no banco, com a origem anonimizada (sem guardar o IP)
const ipDe = (req) => req._ip || (req.socket && req.socket.remoteAddress) || 'x';
const rlKey = (k) => crypto.createHash('sha256').update('ruah:' + k).digest('hex').slice(0, 16);
const pedHits = { get: (k) => db.rl[rlKey(k)], set: (k, v) => { db.rl[rlKey(k)] = v; } };
const evHits = new Map();

// ---------- clientes banidos ----------
const digitos = (v) => String(v || '').replace(/\D/g, '');
function banidoPor({ email, telefone, documento, userId } = {}) {
  const e = String(email || '').toLowerCase(), t = telNorm(telefone), d = digitos(documento);
  return db.banidos.find((b) => (userId && b.userId === userId) || (e && b.email === e) || (t && b.tel === t) || (d && d.length >= 11 && b.doc === d)) || null;
}
const MSG_BLOQ = 'Não foi possível concluir. Fale com a Ruah pelo WhatsApp (19) 98952-7564.';

// ---------- routes ----------
const telNorm = (t) => { const d = String(t || '').replace(/\D/g, ''); return d.length >= 12 && d.startsWith('55') ? d.slice(2) : d; };
async function api(req, res, url) {
  const p = url.pathname.replace(/\/+$/, '');
  const method = req.method;
  const a = auth(req);
  const need = (roles) => {
    if (!a) { send(res, 401, { erro: 'Faça login para continuar.' }); return false; }
    if (a.user.trocarSenha && !p.endsWith('/me/senha') && p !== '/api/me' && p !== '/api/logout') { send(res, 403, { erro: 'Troque sua senha temporária primeiro.' }); return false; }
    if (roles && !roles.includes(a.user.role)) { send(res, 403, { erro: 'Seu tipo de conta não tem acesso a esta área.' }); return false; }
    return true;
  };

  let m;
  if (method !== 'GET' && a && STAFF.includes(a.user.role) && !p.startsWith('/api/me') && p !== '/api/logout' && p !== '/api/ev') {
    const L = [[/^\/api\/config$/, 'Alterou os parâmetros'], [/^\/api\/pix$/, 'Alterou o recebimento por Pix'], [/^\/api\/frete$/, 'Alterou a tabela de frete'], [/^\/api\/textos$/, 'Alterou os textos da loja'], [/^\/api\/produtos$/, 'Cadastrou um produto'], [/^\/api\/produtos\/(.+)$/, method === 'DELETE' ? 'Excluiu o produto $1' : 'Editou o produto $1'], [/^\/api\/pedidos\/(\d+)$/, 'Atualizou o pedido #$1'], [/^\/api\/users$/, 'Criou uma conta'], [/^\/api\/users\/(\d+)$/, 'Alterou a conta #$1'], [/^\/api\/sessoes\/encerrar$/, 'Encerrou todas as sessões'], [/^\/api\/depoimentos/, 'Alterou depoimentos'], [/^\/api\/avisos/, 'Atualizou aviso de reposição'], [/^\/api\/leads/, 'Atualizou contato']];
    const hit = L.find(([r]) => r.test(p));
    const acao = hit ? p.replace(hit[0], hit[1]).replace(/^\/api\/.*$/, (x) => x) : method + ' ' + p;
    res.on('finish', () => { if (res.statusCode < 400 && !res._semAudit) { db.audit.unshift({ em: Date.now(), por: a.user.nome + ' (' + a.user.role + ')', acao }); db.audit = db.audit.slice(0, 1500); save(); } });
  }
  if (p === '/api/health') return send(res, 200, { ok: true });

  if (p === '/api/register' && method === 'POST') {
    const b = await readBody(req);
    const email = str(b.email, 120).toLowerCase(), nome = str(b.nome, 80), senha = typeof b.senha === 'string' ? b.senha : '';
    if (!nome) return send(res, 400, { erro: 'Informe seu nome.' });
    if (!emailOk(email)) return send(res, 400, { erro: 'E-mail inválido.' });
    if (senha.length < 8) return send(res, 400, { erro: 'A senha precisa ter pelo menos 8 caracteres.' });
    if (b.telefone && !/^\d{10,11}$/.test(telNorm(b.telefone))) return send(res, 400, { erro: 'WhatsApp inválido. Use DDD e número, por exemplo (19) 99999-9999.' });
    if (banidoPor({ email, telefone: b.telefone })) return send(res, 403, { erro: MSG_BLOQ });
    if (db.users.some((u) => u.email === email)) return send(res, 409, { erro: 'Já existe uma conta com este e-mail.' });
    const u = { id: nextId(), nome, email, role: 'comprador', ativo: true, trocarSenha: false, criadoEm: Date.now(), telefone: str(b.telefone, 30), cidade: str(b.cidade, 80), ...hashPw(senha) };
    db.users.push(u);
    const token = crypto.randomBytes(24).toString('hex');
    db.sessions[token] = { userId: u.id, exp: Date.now() + SESSION_TTL };
    save();
    return send(res, 201, { token, user: pub(u) });
  }

  if (p === '/api/login' && method === 'POST') {
    const b = await readBody(req);
    const email = str(b.email, 120).toLowerCase(), senha = typeof b.senha === 'string' ? b.senha : '';
    if (locked(email)) return send(res, 429, { erro: 'Muitas tentativas. Aguarde 5 minutos.' });
    const u = db.users.find((x) => x.email === email);
    if (!u || !checkPw(senha, u)) { fail(email); return send(res, 401, { erro: 'E-mail ou senha incorretos.' }); }
    if (!u.ativo) return send(res, 403, { erro: banidoPor({ userId: u.id, email: u.email }) ? 'Esta conta foi bloqueada. ' + MSG_BLOQ : 'Esta conta está desativada. Fale com a Ruah.' });
    if (u.totp && u.totp.ativo) {
      if (!b.codigo) return send(res, 401, { precisa2fa: true, erro: 'Digite o código de 6 dígitos do aplicativo autenticador.' });
      if (!totpOk(u.totp.secret, b.codigo)) { fail(email); return send(res, 401, { precisa2fa: true, erro: 'Código de verificação inválido.' }); }
    }
    delete db.fails[email]; u.ultimoAcesso = Date.now();
    purgeSessions();
    const token = crypto.randomBytes(24).toString('hex');
    db.sessions[token] = { userId: u.id, exp: Date.now() + SESSION_TTL };
    save();
    return send(res, 200, { token, user: pub(u) });
  }

  if (p === '/api/logout' && method === 'POST') {
    if (a) { delete db.sessions[a.token]; save(); }
    return send(res, 200, { ok: true });
  }

  if (p === '/api/me' && method === 'GET') {
    if (!a) return send(res, 401, { erro: 'Faça login para continuar.' });
    return send(res, 200, { user: pub(a.user) });
  }

  if (p === '/api/me/senha' && method === 'POST') {
    if (!need()) return;
    const b = await readBody(req);
    if (!checkPw(String(b.atual || ''), a.user)) return send(res, 400, { erro: 'Senha atual incorreta.' });
    if (String(b.nova || '').length < 8) return send(res, 400, { erro: 'A nova senha precisa ter pelo menos 8 caracteres.' });
    Object.assign(a.user, hashPw(String(b.nova)), { trocarSenha: false });
    // derruba outras sessões
    for (const [k, s] of Object.entries(db.sessions)) if (s.userId === a.user.id && k !== a.token) delete db.sessions[k];
    save();
    if (a.user.email === OWNER_EMAIL) hooks.ownerPwChanged();
    return send(res, 200, { user: pub(a.user) });
  }

  // ---- verificação em duas etapas (equipe) ----
  if (p === '/api/me/2fa/iniciar' && method === 'POST') {
    if (!need(STAFF)) return;
    const secret = b32enc(crypto.randomBytes(20));
    a.user.totp = { secret, ativo: false }; save();
    const label = encodeURIComponent('Ruah Semijoias:' + a.user.email);
    return send(res, 200, { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=Ruah%20Semijoias` });
  }
  if (p === '/api/me/2fa/ativar' && method === 'POST') {
    if (!need(STAFF)) return;
    const b = await readBody(req);
    if (!a.user.totp || !totpOk(a.user.totp.secret, b.codigo)) return send(res, 400, { erro: 'Código inválido. Confira o horário do celular e tente de novo.' });
    a.user.totp.ativo = true; save();
    return send(res, 200, { user: pub(a.user) });
  }
  if (p === '/api/me/2fa/desativar' && method === 'POST') {
    if (!need(STAFF)) return;
    const b = await readBody(req);
    if (!checkPw(String(b.senha || ''), a.user)) return send(res, 400, { erro: 'Senha incorreta.' });
    delete a.user.totp; save();
    return send(res, 200, { user: pub(a.user) });
  }

  // ---- catálogo público (ajustes do painel + regras comerciais) ----
  if (p === '/api/catalogo' && method === 'GET') {
    const ov = {};
    for (const [slug, o] of Object.entries(db.produtos)) ov[slug] = pubOv(o);
    const cfg = {}; for (const k of PUBLIC_CFG) cfg[k] = db.config[k];
    return send(res, 200, { cfg, pagamento: { pix: pixOn() || pix2On() || mpOn(), naHora: false, auto: mpOn() }, textos: { horario: db.textos.horario }, frete: db.frete, regioes: REGIOES, ov, novos: db.novos.filter((x) => x.ativo !== false).map(pubNovo) });
  }
  if ((m = /^\/api\/uploads\/([\w.-]+)$/.exec(p)) && method === 'GET' && !m[1].startsWith('cp-')) {
    const buf = await hooks.getFile(m[1]);
    if (!buf) return send(res, 404, { erro: 'Imagem não encontrada.' });
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(m[1])] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400', 'Access-Control-Allow-Origin': '*' });
    return res.end(buf);
  }

  // ---- produtos (painel) ----
  if (p === '/api/produtos' && method === 'GET') {
    if (!need(STAFF)) return;
    const dono = ehDono(a.user);
    const strip = (o) => { const c = { ...o }; if (!dono) { delete c.custo; } return c; };
    const ov = {}; for (const [k, o] of Object.entries(db.produtos)) ov[k] = strip(o);
    return send(res, 200, { ov, novos: db.novos.map(strip), podeCusto: dono });
  }
  if (p === '/api/produtos' && method === 'POST') {
    if (!need(DONOS)) return;
    const b = await readBody(req, 9e6);
    const n = str(b.n, 120);
    if (!n) return send(res, 400, { erro: 'Informe o nome do produto.' });
    const preco = cents(b.p);
    if (!(preco > 0)) return send(res, 400, { erro: 'Informe o preço de atacado.' });
    const imgs = [];
    for (const du of (Array.isArray(b.imgs) ? b.imgs.slice(0, 4) : [])) {
      const mm = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(du));
      if (!mm) continue;
      const buf = Buffer.from(mm[2], 'base64');
      if (buf.length > 2.5e6) return send(res, 400, { erro: 'Cada foto pode ter no máximo 2,5 MB.' });
      const name = crypto.randomBytes(8).toString('hex') + '.' + (mm[1] === 'jpeg' ? 'jpg' : mm[1]);
      await hooks.putFile(name, buf); imgs.push('api/uploads/' + name);
    }
    const slug = slugify(n) + '-' + crypto.randomBytes(2).toString('hex');
    const tipo = str(b.t, 40) || 'outros';
    const sku = str(b.sku, 30).toUpperCase() || ('RB-N' + String(db.novos.length + 1).padStart(3, '0'));
    if (skuEmUso(sku)) return send(res, 409, { erro: 'Este SKU já está em uso.' });
    const novo = { s: slug, n, t: tipo, sku, mat: MATS.includes(b.mat) ? b.mat : 'bruto', p: preco, custo: cents(b.custo), min: Math.max(1, Math.floor(Number(b.min) || 1)), pe: b.pe !== false, d: str(b.d, 3000), img: imgs, v: [], c: [], est: intOrNull(b.est), alerta: intOrNull(b.alerta), peso: str(b.peso, 60), medidas: str(b.medidas, 160), material: str(b.material, 160), vid: videoUrl(b.vid), ativo: true, novo: true, criadoEm: Date.now() };
    db.novos.unshift(novo); save();
    return send(res, 201, { produto: novo });
  }
  if ((m = /^\/api\/produtos\/([\w-]+)$/.exec(p)) && (method === 'PUT' || method === 'DELETE')) {
    if (!need(STAFF)) return;
    const slug = m[1];
    const novo = db.novos.find((x) => x.s === slug);
    if (method === 'DELETE') {
      if (!ehDono(a.user)) return send(res, 403, { erro: 'Somente o dono pode excluir produtos.' });
      if (!novo) return send(res, 400, { erro: 'Produtos do catálogo original não são excluídos; use “ocultar do site”.' });
      db.novos = db.novos.filter((x) => x !== novo); save();
      return send(res, 200, { ok: true });
    }
    if (!novo && !CAT.has(slug)) return send(res, 404, { erro: 'Produto não encontrado.' });
    const b = await readBody(req, 12e6);
    const dono = ehDono(a.user);
    const o = novo || (db.produtos[slug] = db.produtos[slug] || {});
    if (b.sku !== undefined) { const sku = str(b.sku, 30).toUpperCase(); if (sku && skuEmUso(sku, slug)) return send(res, 409, { erro: 'Este SKU já está em uso por outro produto.' }); if (sku) o.sku = sku; }
    for (const k of ['peso', 'medidas', 'material']) if (b[k] !== undefined) o[k] = str(b[k], 160);
    if (b.vid !== undefined) o.vid = videoUrl(b.vid);
    if (b.mat !== undefined) o.mat = MATS.includes(b.mat) ? b.mat : 'bruto';
    if (b.ativo !== undefined) o.ativo = b.ativo !== false;
    if (b.est !== undefined) o.est = intOrNull(b.est);
    if (b.alerta !== undefined) o.alerta = intOrNull(b.alerta);
    if (b.falta && typeof b.falta === 'object') { o.fv = {}; for (const [k, v] of Object.entries(b.falta).slice(0, 200)) if (v === true || v === 'on' || v === 1) o.fv[String(k).slice(0, 20)] = true; if (!Object.keys(o.fv).length) delete o.fv; }
    if (b.ev && typeof b.ev === 'object') { o.ev = {}; for (const [k, v] of Object.entries(b.ev).slice(0, 200)) { const n = intOrNull(v); if (n !== null) o.ev[String(k).slice(0, 20)] = n; } if (!Object.keys(o.ev).length) delete o.ev; }
    if (dono && (Array.isArray(b.imgs) || Array.isArray(b.vx))) {
      const salvaImg = async (du) => {
        const mm = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(String(du));
        if (!mm) return null;
        const buf = Buffer.from(mm[2], 'base64');
        if (buf.length > 2.5e6) throw Object.assign(new Error('Cada foto pode ter no máximo 2,5 MB.'), { http: 400 });
        const name = crypto.randomBytes(8).toString('hex') + '.' + (mm[1] === 'jpeg' ? 'jpg' : mm[1]);
        await hooks.putFile(name, buf); return 'api/uploads/' + name;
      };
      const okPath = (x) => /^(img\/p\/|api\/uploads\/)[\w.-]+$/.test(String(x));
      try {
        if (Array.isArray(b.imgs)) {
          const fin = [];
          for (const x of b.imgs.slice(0, 12)) { const v = String(x).startsWith('data:') ? await salvaImg(x) : okPath(x) ? String(x) : null; if (v) fin.push(v); }
          if (!fin.length) return send(res, 400, { erro: 'A peça precisa ter pelo menos uma foto.' });
          o.img = fin;
        }
        if (Array.isArray(b.vx)) {
          const base = novo || CAT.get(slug);
          const atuais = novo ? (o.v || []) : (o.vx || []);
          const baseV = novo ? [] : (base.v || []);
          const prePreco = (novo ? o.p : (o.preco || base.p)) || 0;
          const lista = [];
          for (const x of b.vx.slice(0, 40)) {
            const t = str(x.t, 80); if (!t) continue;
            const velho = atuais.find((y) => y.k === x.k);
            let i = velho ? velho.i : undefined;
            if (x.foto) i = await salvaImg(x.foto); else if (x.i && okPath(x.i) && velho) i = x.i;
            const pr = cents(x.p);
            const v = { t, p: pr > 0 ? pr : (velho ? velho.p : prePreco), k: velho ? velho.k : crypto.randomBytes(4).toString('hex') };
            if (i) v.i = i;
            if (!velho && x.est !== undefined && x.est !== '') { const e = intOrNull(x.est); if (e !== null) (o.ev = o.ev || {})[v.k] = e; }
            lista.push(v);
          }
          // peça sem variações que ganha cores: a cor atual vira a primeira variação
          if (lista.length && !baseV.length && !atuais.length) {
            const k0 = crypto.randomBytes(4).toString('hex'); const v0 = { t: str(b.corAtual, 80) || 'Padrão', p: prePreco, k: k0 };
            const im0 = (o.img && o.img[0]) || (base.img && base.img[0]); if (im0) v0.i = im0;
            if (o.est !== undefined && o.est !== null) (o.ev = o.ev || {})[k0] = o.est;
            lista.unshift(v0);
          }
          const some = new Set(lista.map((v) => v.k));
          for (const y of atuais) if (!some.has(y.k)) { if (o.ev) delete o.ev[y.k]; if (o.fv) delete o.fv[y.k]; if (o.pv) delete o.pv[y.k]; }
          if (novo) o.v = lista; else { if (lista.length) o.vx = lista; else delete o.vx; }
          if (o.ev && !Object.keys(o.ev).length) delete o.ev;
        }
      } catch (e) { return send(res, e.http || 500, { erro: e.message }); }
    }
    if (dono) {
      if (b.custo !== undefined) o.custo = cents(b.custo);
      if (b.pv && typeof b.pv === 'object' && !novo) { o.pv = {}; for (const [k, v] of Object.entries(b.pv).slice(0, 200)) { const c = cents(v); if (c > 0) o.pv[String(k).slice(0, 20)] = c; } if (!Object.keys(o.pv).length) delete o.pv; }
      if (b.preco !== undefined) { const c = cents(b.preco); if (novo) { if (c > 0) o.p = c; } else if (c > 0) o.preco = c; else delete o.preco; }
      if (novo && b.n !== undefined && str(b.n, 120)) o.n = str(b.n, 120);
      if (novo && b.d !== undefined) o.d = str(b.d, 3000);
      if (novo && b.min !== undefined) o.min = Math.max(1, Math.floor(Number(b.min) || 1));
    }
    o.atualizadoEm = Date.now(); o.atualizadoPor = a.user.nome;
    save();
    if (dono) return send(res, 200, { produto: o });
    const { custo: _c, ...semCusto } = o; return send(res, 200, { produto: semCusto });
  }

  // ---- frete estimado ----
  if (p === '/api/frete' && method === 'PUT') {
    if (!need(DONOS)) return;
    const b = await readBody(req);
    for (const r of Object.keys(REGIOES)) {
      const x = b[r]; if (!x) continue;
      const cur = db.frete[r];
      for (const k of ['pac', 'sedex']) { const v = Number(x[k]); if (Number.isFinite(v) && v >= 0 && v < 1e4) cur[k] = v; }
      for (const k of ['pacDias', 'sedexDias']) if (typeof x[k] === 'string' && x[k].trim()) cur[k] = x[k].trim().slice(0, 20);
    }
    save();
    return send(res, 200, { frete: db.frete });
  }

  // ---- fila de produção (público: só números) ----
  if (p === '/api/fila' && method === 'GET') return send(res, 200, infoFila());

  // ---- pedidos ----
  if (p === '/api/pedidos' && method === 'POST') {
    const ip = ipDe(req); const h = (pedHits.get(ip) || []).filter((t) => t > Date.now() - 10 * 60 * 1000);
    if (h.length >= 15) return send(res, 429, { erro: 'Muitos pedidos em pouco tempo. Tente mais tarde.' });
    const b = await readBody(req);
    const nome = str(b.nome, 80);
    if (!nome) return send(res, 400, { erro: 'Informe seu nome.' });
    if (b.consentimento !== true) return send(res, 400, { erro: 'É preciso aceitar a Política de Privacidade para enviar o pedido.' });
    if (!/^\d{10,11}$/.test(telNorm(b.telefone))) return send(res, 400, { erro: 'Informe seu WhatsApp com DDD, por exemplo (19) 99999-9999.' });
    const emailCli = str(b.email, 120).toLowerCase() || (a ? a.user.email : '');
    if (!emailOk(emailCli)) return send(res, 400, { erro: 'Informe um e-mail válido para receber as atualizações do pedido.' });
    if (!docOk(b.documento)) return send(res, 400, { erro: b.documento ? 'CPF ou CNPJ inválido. Confira os números.' : 'Informe o CPF ou CNPJ. Ele é obrigatório para a nota.' });
    const rua = str(b.rua, 100), numero = str(b.numero, 12), compl = str(b.complemento, 60), bairro = str(b.bairro, 60);
    if (rua.length < 3) return send(res, 400, { erro: 'Informe o nome da rua.' });
    if (!numero) return send(res, 400, { erro: 'Informe o número do endereço. Se não tiver, escreva S/N.' });
    if (!/^\d{5}-?\d{3}$/.test(String(b.cep || ''))) return send(res, 400, { erro: 'Informe o CEP de entrega.' });
    if (banidoPor({ telefone: b.telefone, documento: b.documento, email: emailCli, userId: a && a.user.id })) return send(res, 403, { erro: MSG_BLOQ });
    const r = calcularItens(Array.isArray(b.itens) ? b.itens.slice(0, 300) : []);
    if (r.erro) return send(res, 400, { erro: r.erro });
    if (!r.itens.length) return send(res, 400, { erro: 'O pedido está vazio.' });
    const ped = { id: nextId(), ref: str(b.ref, 20) || null, nome, telefone: str(b.telefone, 30), cidade: str(b.cidade, 80), cep: str(b.cep, 9), entrega: str(b.entrega, 60), obs: str(b.obs, 600), itens: r.itens, totalCents: r.total, status: 'aguardando', hist: [{ s: 'aguardando', em: Date.now(), por: 'site' }], userId: a ? a.user.id : null, documento: docOk(b.documento), email: emailCli, rua, numero, complemento: compl, bairro, endereco: [rua + ', ' + numero, compl, bairro].filter(Boolean).join(' · '), consentimento: Date.now(), criadoEm: Date.now(), chave: novaChave(), avisados: 0, link: linkOk(b.origem) };
    ped.sinalCents = sinalDe(ped);
    if (a) {
      delete db.carrinhos[a.user.id];
      // guarda os dados de entrega na conta para as próximas compras
      const u = db.users.find((x) => x.id === a.user.id);
      if (u) { u.documento = ped.documento; u.entregaEnd = { cep: ped.cep, rua, numero, complemento: compl, bairro, cidade: ped.cidade }; if (!u.telefone) u.telefone = ped.telefone; if (!u.cidade) u.cidade = ped.cidade; }
    }
    db.pedidos = [ped, ...db.pedidos].slice(0, 5000);
    h.push(Date.now()); pedHits.set(ip, h);
    save();
    return send(res, 201, { pedido: { id: ped.id, chave: ped.chave, ref: ped.ref, totalCents: r.total, itens: r.itens.length, sinalCents: sinalDe(ped) }, fila: infoFila() });
  }
  if (p === '/api/feedbacks' && method === 'GET') {
    if (!need(STAFF)) return;
    const lista = db.pedidos.filter((x) => x.feedback).sort((x, y) => (y.feedback.editadoEm || y.feedback.em) - (x.feedback.editadoEm || x.feedback.em))
      .map((x) => ({ id: x.id, ref: x.ref, nome: x.nome, status: x.status, nota: x.feedback.nota, texto: x.feedback.texto, em: x.feedback.em, editadoEm: x.feedback.editadoEm || null, pagoEm: x.sinalEm || null }));
    const pend = db.pedidos.filter((x) => x.sinalEm && x.status !== 'cancelado' && !x.feedback).length;
    return send(res, 200, { feedbacks: lista, semFeedback: pend });
  }
  if (p === '/api/pedidos' && method === 'GET') {
    if (!need(STAFF)) return;
    const dono = ehDono(a.user);
    const pos = new Map(ordemEspera().map((x, i) => [x.id, i + 1]));
    const lst = (dono ? db.pedidos : db.pedidos.map((x) => ({ ...x, custoCents: undefined, itens: x.itens.map((i) => ({ ...i, custo: undefined })) }))).map((x) => ({ ...x, posFila: pos.get(x.id) || null, sinalCents: x.sinalCents || sinalDe(x), saldoCents: saldoDe(x), pagamento: pagamentoDe(x) }));
    return send(res, 200, { pedidos: lst, fila: infoFila() });
  }
  if ((m = /^\/api\/pedidos\/(\d+)$/.exec(p)) && method === 'PATCH') {
    if (!need(STAFF)) return;
    const b = await readBody(req);
    const ped = db.pedidos.find((x) => x.id === +m[1]);
    if (!ped) return send(res, 404, { erro: 'Pedido não encontrado.' });
    if (b.rastreio !== undefined) ped.rastreio = str(b.rastreio, 40).toUpperCase();
    if (b.transportadora !== undefined) ped.transportadora = str(b.transportadora, 40);
    if (b.nota !== undefined) ped.nota = str(b.nota, 600);
    if (b.frete !== undefined) {
      if (['enviado', 'entregue', 'cancelado'].includes(ped.status) || ped.saldoEm) return send(res, 400, { erro: 'O frete só pode ser alterado antes do pagamento do saldo.' });
      const f = cents(b.frete); if (f !== null && (f < 0 || f > 5000000)) return send(res, 400, { erro: 'Valor de frete inválido.' });
      ped.freteCents = f || 0;
    }
    if (b.contato && ['cobranca', 'recebimento', 'reposicao', 'novo'].includes(b.contato)) (ped.contatos = ped.contatos || {})[b.contato] = Date.now();
    if (b.ocorrencia && typeof b.ocorrencia === 'object') {
      const mot = str(b.ocorrencia.motivo, 20);
      if (!['divergencia', 'avaria', 'defeito', 'troca', 'atraso', 'outro'].includes(mot)) return send(res, 400, { erro: 'Motivo de ocorrência inválido.' });
      const desc = str(b.ocorrencia.desc, 400); if (!desc) return send(res, 400, { erro: 'Descreva a ocorrência.' });
      (ped.ocorrencias = ped.ocorrencias || []).push({ em: Date.now(), por: a.user.nome, motivo: mot, desc, resolvida: false });
    }
    if (Number.isInteger(b.resolverOcorrencia) && ped.ocorrencias && ped.ocorrencias[b.resolverOcorrencia]) ped.ocorrencias[b.resolverOcorrencia].resolvida = Date.now();
    let aviso, entrou = [];
    if (b.saldo === true && ped.status === 'fila' && !ped.saldoEm) { ped.saldoEm = Date.now(); delete ped.pixAviso; (ped.hist = ped.hist || []).push({ s: 'saldo', em: Date.now(), por: a.user.nome }); }
    if (b.status && b.status !== ped.status) {
      if (!PED_STATUS.includes(b.status)) return send(res, 400, { erro: 'Status inválido.' });
      const PODE = { aguardando: ['aceito', 'espera', 'cancelado'], aceito: ['espera', 'aguardando', 'cancelado'], espera: ['cancelado'], fila: ['enviado', 'cancelado'], enviado: ['entregue'], entregue: [], cancelado: ['aguardando'] };
      if (!(PODE[ped.status] || []).includes(b.status)) return send(res, 400, { erro: 'Essa mudança não é permitida a partir do status atual.' });
      if (b.status === 'enviado' && !ped.saldoEm) return send(res, 400, { erro: 'Confirme o pagamento do saldo antes de enviar.' });
      if (b.status === 'enviado' && !ped.rastreio) return send(res, 400, { erro: 'Informe o código de rastreio antes de marcar como enviado.' });
      if (b.status === 'aceito') { ped.aceitoEm = Date.now(); ped.sinalCents = sinalDe(ped); }
      if (b.status === 'espera') {
        if (!ped.baixa) aviso = darBaixa(ped);
        if (!ped.aceitoEm) ped.aceitoEm = Date.now();
        ped.sinalEm = ped.pagoEm = Date.now(); ped.sinalCents = ped.sinalCents || sinalDe(ped); delete ped.pixAviso;
      }
      if (b.status === 'cancelado' && ped.baixa) devolverEstoque(ped);
      if (b.status === 'aguardando') { for (const k of ['aceitoEm', 'sinalEm', 'pagoEm', 'filaEm', 'prazoEm', 'saldoEm', 'pixAviso', 'mp']) delete ped[k]; }
      ped.status = b.status;
      if (b.status === 'enviado') ped.enviadoEm = Date.now();
      (ped.hist = ped.hist || []).push({ s: b.status, em: Date.now(), por: a.user.nome });
      entrou = andarFila(a.user.nome);
    }
    save();
    return send(res, 200, { pedido: ped, aviso, entrou, fila: infoFila() });
  }
  if (p === '/api/me/pedidos' && method === 'GET') {
    if (!need()) return;
    return send(res, 200, { pedidos: db.pedidos.filter((x) => x.userId === a.user.id).map((x) => pedPublico(x, true)), fila: infoFila(), pixAtivo: pixOn() || pix2On() || mpOn() });
  }
  // acompanhamento do pedido pelo link secreto (cliente sem conta também paga e acompanha)
  if ((m = /^\/api\/acompanhar\/(\d+)\/([0-9a-f]{16})(\/paguei|\/comprovante|\/cancelar|\/feedback)?$/.exec(p)) && (method === 'GET' || (method === 'POST' && m[3]))) {
    const ped = db.pedidos.find((x) => x.id === +m[1]);
    const ok = ped && ped.chave && ped.chave.length === m[2].length && crypto.timingSafeEqual(Buffer.from(ped.chave), Buffer.from(m[2]));
    if (!ok) return send(res, 404, { erro: 'Pedido não encontrado. Confira o link ou fale com a Ruah pelo WhatsApp.' });
    if (method === 'POST' && m[3] === '/feedback') {
      if (!ped.sinalEm || ped.status === 'cancelado') return send(res, 400, { erro: 'O feedback fica disponível depois que o sinal é pago.' });
      const ip = ipDe(req), h = (pedHits.get('fb' + ip) || []).filter((t) => t > Date.now() - 10 * 60 * 1000);
      if (h.length >= 10) return send(res, 429, { erro: 'Muitos envios em pouco tempo. Tente mais tarde.' });
      h.push(Date.now()); pedHits.set('fb' + ip, h);
      const b = await readBody(req).catch(() => ({}));
      const nota = Math.floor(Number(b && b.nota));
      if (!(nota >= 1 && nota <= 5)) return send(res, 400, { erro: 'Escolha uma nota de 1 a 5 estrelas.' });
      const f = { nota, texto: str(b.texto, 500), em: ped.feedback ? ped.feedback.em : Date.now() };
      if (ped.feedback) f.editadoEm = Date.now();
      ped.feedback = f;
      save();
    } else if (method === 'POST' && m[3] === '/cancelar') {
      if (!['aguardando', 'aceito'].includes(ped.status) || ped.sinalEm) return send(res, 400, { erro: 'Este pedido não pode mais ser cancelado pelo site. Fale com a Ruah pelo WhatsApp.' });
      const b = await readBody(req).catch(() => ({}));
      ped.status = 'cancelado'; ped.canceladoPor = 'cliente'; ped.motivoCancel = str(b && b.motivo, 200);
      if (ped.baixa) devolverEstoque(ped);
      (ped.hist = ped.hist || []).push({ s: 'cancelado', em: Date.now(), por: 'cliente' + (ped.motivoCancel ? ' · ' + ped.motivoCancel : '') });
      andarFila('fila automática'); save();
    } else if (method === 'POST') {
      const pg = pagamentoDe(ped);
      if (!pg) return send(res, 400, { erro: 'Este pedido não tem pagamento pendente no momento.' });
      const ip = ipDe(req), h = (pedHits.get('pg' + ip) || []).filter((t) => t > Date.now() - 10 * 60 * 1000);
      if (h.length >= 20) return send(res, 429, { erro: 'Muitos avisos em pouco tempo. Tente mais tarde.' });
      h.push(Date.now()); pedHits.set('pg' + ip, h);
      if (m[3] === '/comprovante') {
        const b = await readBody(req, 5.2e6);
        const mm = /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.arquivo || ''));
        if (!mm) return send(res, 400, { erro: 'Envie o comprovante como foto (JPG, PNG) ou PDF.' });
        const buf = Buffer.from(mm[2], 'base64');
        if (buf.length > 3.5 * 1024 * 1024) return send(res, 400, { erro: 'Comprovante grande demais. Envie um arquivo de até 3,5 MB.' });
        if ((ped.comprovantes || []).length >= 6) return send(res, 400, { erro: 'Este pedido já recebeu comprovantes demais. Fale com a Ruah.' });
        const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' }[mm[1]];
        const arq = 'cp-' + ped.id + '-' + crypto.randomBytes(8).toString('hex') + ext;
        await hooks.putFile(arq, CHAVE ? cofre.cifrarBuf(buf, CHAVE) : buf);
        (ped.comprovantes = ped.comprovantes || []).push({ em: Date.now(), arq, tipo: pg.tipo, valorCents: pg.valorCents });
      }
      ped.pixAviso = { em: Date.now(), tipo: pg.tipo }; save();
    } else if (mpOn() && pixDe(ped) === db.pix && tipoPagamento(ped)) {
      if (await cobrancaMp(ped)) save();
    }
    const staff = a && STAFF.includes(a.user.role) && !a.user.trocarSenha;
    const nota = { nome: ped.nome, documento: staff ? ped.documento || '' : mascaraDoc(ped.documento), cidade: ped.cidade || '', cep: ped.cep || '', entrega: ped.entrega || '', endereco: staff ? ped.endereco || '' : ped.endereco ? 'informado no pedido' : '', telefone: staff ? ped.telefone || '' : '', obs: staff ? ped.obs || '' : '' };
    return send(res, 200, { pedido: { ...pedPublico(ped, false), nome: String(ped.nome || '').split(' ')[0] }, nota, fila: infoFila(), pixAtivo: pixOn() || pix2On() || mpOn(), auto: mpOn(), emitente: { nome: db.textos.razaoSocial || 'Ruah Semijoias', cnpj: db.textos.cnpj || '19.872.329/0001-70', endereco: db.textos.endereco || 'Rua Elizabete Matie Ogawa Bobice, 100 · Vila Piza · Limeira/SP', whatsapp: '(19) 98952-7564' } });
  }
  // comprovantes enviados pelos clientes: só a equipe vê
  if ((m = /^\/api\/comprovante\/(cp-[\w.-]+)$/.exec(p)) && method === 'GET') {
    if (!need(STAFF)) return;
    const cif = await hooks.getFile(m[1]);
    if (!cif) return send(res, 404, { erro: 'Comprovante não encontrado.' });
    const buf = cofre.decifrarBuf(cif, CHAVE);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(m[1])] || 'application/octet-stream', 'Cache-Control': 'private, no-store', 'Access-Control-Allow-Origin': '*' });
    return res.end(buf);
  }
  // aviso do Mercado Pago (o pagamento é sempre conferido direto na API, o aviso em si não vale como prova)
  if (p === '/api/mp/notificacao' && method === 'POST') {
    const b = await readBody(req).catch(() => ({}));
    const id = String((b && b.data && b.data.id) || url.searchParams.get('data.id') || url.searchParams.get('id') || '').replace(/\D/g, '');
    if (!id || !mpOn()) return send(res, 200, { ok: true });
    try {
      const d = await mpReq('GET', '/v1/payments/' + id);
      const r = /^RUAH-(\d+)-(sinal|saldo)$/.exec(String(d.external_reference || ''));
      const ped = r && db.pedidos.find((x) => x.id === +r[1]);
      if (ped && ped.mp && String(ped.mp.id) === id && d.status === 'approved' && ped.mp.status !== 'approved' && Math.round(Number(d.transaction_amount) * 100) >= ped.mp.valor) {
        ped.mp.status = 'approved'; ped.mp.pagoEm = Date.now(); confirmarPagamento(ped, ped.mp.tipo, 'Pix confirmado automaticamente (Mercado Pago)'); save();
      }
    } catch (e) { console.error('mp aviso', e.message); }
    return send(res, 200, { ok: true });
  }

  // ---- resumo financeiro (dono) ----
  if (p === '/api/financeiro' && method === 'GET') {
    if (!need(DONOS)) return;
    const de = Number(url.searchParams.get('de')) || 0, ate = Number(url.searchParams.get('ate')) || Date.now();
    const pagos = db.pedidos.filter((x) => PAGOS.includes(x.status) && x.pagoEm >= de && x.pagoEm <= ate);
    const fat = pagos.reduce((t, x) => t + x.totalCents, 0);
    const custo = pagos.reduce((t, x) => t + (x.custoCents || 0), 0);
    const semCusto = pagos.reduce((t, x) => t + x.itens.filter((i) => i.custo == null).length, 0);
    const dias = Math.max(1, Math.round((ate - de) / 86400000));
    const despVar = Math.round(fat * db.config.despVar / 100);
    const fixos = Math.round(db.config.custosFixos * 100 * Math.min(dias, 3650) / 30);
    const top = {};
    const cats = {};
    for (const x of pagos) for (const i of x.itens) { const t = top[i.s] = top[i.s] || { n: i.n, q: 0, v: 0 }; t.q += i.q; t.v += i.p * i.q; const ct = (CAT.get(i.s) || db.novos.find((y) => y.s === i.s) || {}).t || 'outros'; const k = cats[ct] = cats[ct] || { q: 0, v: 0, c: 0 }; k.q += i.q; k.v += i.p * i.q; k.c += (i.custo || 0) * i.q; }
    const abertos = db.pedidos.filter((x) => x.status === 'aguardando' || x.status === 'aceito');
    const sinais = pagos.reduce((t, x) => t + (x.sinalCents || 0), 0);
    const saldoAberto = db.pedidos.filter((x) => (x.status === 'espera' || x.status === 'fila') && !x.saldoEm).reduce((t, x) => t + x.totalCents - (x.sinalCents || 0), 0);
    return send(res, 200, { pedidos: pagos.length, faturamento: fat, ticket: pagos.length ? Math.round(fat / pagos.length) : 0, custo, despVar, fixos, lucro: fat - custo - despVar - fixos, semCusto, dias, top: Object.values(top).sort((x, y) => y.v - x.v).slice(0, 8), aguardando: { n: abertos.length, v: abertos.reduce((t, x) => t + x.totalCents, 0) }, sinais, saldoAberto, cats, custosFixosMes: Math.round((db.config.custosFixos || 0) * 100), despVarPct: db.config.despVar || 0 });
  }

  // contatos do site (público para enviar)
  if (p === '/api/leads' && method === 'POST') {
    const b = await readBody(req);
    const nome = str(b.nome, 80);
    if (!nome) return send(res, 400, { erro: 'Informe seu nome.' });
    if (b.consentimento !== true) return send(res, 400, { erro: 'É preciso aceitar a Política de Privacidade.' });
    db.leads.unshift({ id: nextId(), consentimento: Date.now(), nome, cidade: str(b.cidade, 80), perfil: str(b.perfil, 40), msg: str(b.msg, 600), status: 'novo', criadoEm: Date.now() });
    db.leads = db.leads.slice(0, 2000);
    save();
    return send(res, 201, { ok: true });
  }
  if (p === '/api/leads' && method === 'GET') {
    if (!need(STAFF)) return;
    return send(res, 200, { leads: db.leads });
  }
  if ((m = /^\/api\/leads\/(\d+)$/.exec(p)) && method === 'PATCH') {
    if (!need(STAFF)) return;
    const b = await readBody(req);
    const l = db.leads.find((x) => x.id === +m[1]);
    if (!l) return send(res, 404, { erro: 'Contato não encontrado.' });
    if (['novo', 'em contato', 'cliente', 'perdido'].includes(b.status)) l.status = b.status;
    save();
    return send(res, 200, { lead: l });
  }

  // ================= recursos de crescimento =================
  const dia = (t = Date.now()) => new Date(t - 3 * 3600000).toISOString().slice(0, 10); // horário de Brasília

  // eventos anônimos de navegação (sem dados pessoais)
  if (p === '/api/ev' && method === 'POST') {
    const ip = ipDe(req); const h = (evHits.get(ip) || []).filter((t) => t > Date.now() - 10 * 60 * 1000);
    if (h.length >= 400) return send(res, 429, { erro: 'limite' });
    h.push(Date.now()); evHits.set(ip, h);
    const b = await readBody(req, 4000);
    const t = str(b.t, 20), slug = str(b.s, 80), E = db.eventos;
    if (!['visita', 'produto', 'add', 'carrinho', 'checkout', 'busca'].includes(t)) return send(res, 400, { erro: 'tipo' });
    const d = (E.dias[dia()] = E.dias[dia()] || {}); d[t] = (d[t] || 0) + 1;
    if (t === 'produto' && (CAT.has(slug) || db.novos.some((x) => x.s === slug))) E.views[slug] = (E.views[slug] || 0) + 1;
    if (t === 'add' && (CAT.has(slug) || db.novos.some((x) => x.s === slug))) E.adds[slug] = (E.adds[slug] || 0) + 1;
    if (t === 'busca') {
      const q = str(b.q, 40).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]/g, '').trim();
      if (q.length >= 3) { const x = (E.buscas[q] = E.buscas[q] || { n: 0, sem: 0 }); x.n++; if (!(Number(b.r) > 0)) x.sem++; x.ult = Date.now(); }
      const ks = Object.keys(E.buscas); if (ks.length > 3000) for (const k of ks.sort((x, y) => E.buscas[x].ult - E.buscas[y].ult).slice(0, 500)) delete E.buscas[k];
    }
    for (const k of Object.keys(E.dias).sort().slice(0, -400)) delete E.dias[k];
    hooks.saveEv();
    return send(res, 204, {});
  }
  if (p === '/api/metricas' && method === 'GET') {
    if (!need(STAFF)) return;
    const E = db.eventos, nd = Math.min(365, Math.max(1, Number(url.searchParams.get('dias')) || 30));
    const ini = Date.now() - nd * 86400000;
    const dias = []; for (let i = nd - 1; i >= 0; i--) { const k = dia(Date.now() - i * 86400000); dias.push({ d: k, ...(E.dias[k] || {}) }); }
    const soma = (k) => dias.reduce((t, x) => t + (x[k] || 0), 0);
    const pedidosPer = db.pedidos.filter((x) => x.criadoEm >= ini);
    const vendidos = {}; // peças com sinal pago no período
    for (const x of db.pedidos.filter((y) => PAGOS.includes(y.status) && (y.sinalEm || y.pagoEm || 0) >= ini)) for (const i of x.itens) { const v = (vendidos[i.s] = vendidos[i.s] || { n: i.n, q: 0, v: 0 }); v.q += i.q; v.v += i.q * i.p; }
    const nome = (slg) => (CAT.get(slg) || db.novos.find((x) => x.s === slg) || { n: slg }).n;
    const vistosSemVenda = Object.entries(E.views).filter(([slg]) => !vendidos[slg]).sort((x, y) => y[1] - x[1]).slice(0, 12).map(([slg, n]) => ({ s: slg, n: nome(slg), views: n, adds: E.adds[slg] || 0 }));
    const maisVistos = Object.entries(E.views).sort((x, y) => y[1] - x[1]).slice(0, 12).map(([slg, n]) => ({ s: slg, n: nome(slg), views: n, adds: E.adds[slg] || 0, vendidos: (vendidos[slg] || {}).q || 0 }));
    const semResultado = Object.entries(E.buscas).filter(([, x]) => x.sem > 0).sort((x, y) => y[1].sem - x[1].sem).slice(0, 20).map(([q, x]) => ({ q, n: x.n, sem: x.sem, ult: x.ult }));
    const maisBuscados = Object.entries(E.buscas).sort((x, y) => y[1].n - x[1].n).slice(0, 12).map(([q, x]) => ({ q, n: x.n }));
    // curva ABC por valor vendido
    const abcList = Object.entries(vendidos).map(([slg, x]) => ({ s: slg, ...x })).sort((x, y) => y.v - x.v);
    const totV = abcList.reduce((t, x) => t + x.v, 0); let acc = 0;
    for (const x of abcList) { acc += x.v; const f = totV ? acc / totV : 1; x.classe = f <= 0.8 ? 'A' : f <= 0.95 ? 'B' : 'C'; }
    // ocorrências por motivo
    const oc = {}; for (const x of db.pedidos) for (const o of x.ocorrencias || []) if (o.em >= ini) oc[o.motivo] = (oc[o.motivo] || 0) + 1;
    return send(res, 200, { dias, funil: { visita: soma('visita'), produto: soma('produto'), add: soma('add'), carrinho: soma('carrinho'), checkout: soma('checkout'), pedidos: pedidosPer.length, comSinal: pedidosPer.filter((x) => x.sinalEm).length }, maisVistos, vistosSemVenda, semResultado, maisBuscados, abc: abcList.slice(0, 40), ocorrencias: oc });
  }

  // avise-me quando chegar
  if (p === '/api/avisos' && method === 'POST') {
    const b = await readBody(req, 4000);
    const ip = ipDe(req); const h = (pedHits.get('av' + ip) || []).filter((t) => t > Date.now() - 10 * 60 * 1000);
    if (h.length >= 10) return send(res, 429, { erro: 'Muitos pedidos de aviso. Tente mais tarde.' });
    const prod = produto(str(b.s, 80)); if (!prod) return send(res, 404, { erro: 'Produto não encontrado.' });
    const nome = str(b.nome, 80), telefone = str(b.telefone, 30);
    if (!nome || telNorm(telefone).length < 10) return send(res, 400, { erro: 'Informe nome e WhatsApp com DDD.' });
    if (b.consentimento !== true) return send(res, 400, { erro: 'É preciso aceitar a Política de Privacidade.' });
    const vt = str(b.vt, 120);
    if (db.avisos.some((x) => !x.avisadoEm && x.s === prod.s && x.vt === vt && telNorm(x.telefone) === telNorm(telefone))) return send(res, 200, { ok: true, repetido: true });
    db.avisos.unshift({ id: nextId(), s: prod.s, n: prod.n, sku: prod.sku || '', vt, nome, telefone, consentimento: Date.now(), criadoEm: Date.now() });
    db.avisos = db.avisos.slice(0, 3000); h.push(Date.now()); pedHits.set('av' + ip, h);
    save(); return send(res, 201, { ok: true });
  }
  if (p === '/api/avisos' && method === 'GET') { if (!need(STAFF)) return; return send(res, 200, { avisos: db.avisos }); }
  if ((m = /^\/api\/avisos\/(\d+)$/.exec(p)) && (method === 'PATCH' || method === 'DELETE')) {
    if (!need(STAFF)) return;
    const i = db.avisos.findIndex((x) => x.id === +m[1]); if (i < 0) return send(res, 404, { erro: 'Aviso não encontrado.' });
    if (method === 'DELETE') db.avisos.splice(i, 1); else db.avisos[i].avisadoEm = Date.now();
    save(); return send(res, 200, { ok: true });
  }

  // depoimentos reais (cadastrados pela equipe; só aparecem no site quando houver)
  if (p === '/api/depoimentos' && method === 'GET') {
    const todos = url.searchParams.get('todos') === '1';
    if (todos) { if (!need(STAFF)) return; return send(res, 200, { depoimentos: db.depoimentos }); }
    return send(res, 200, { depoimentos: db.depoimentos.filter((x) => x.ativo).map(({ id, nome, cidade, texto, perfil }) => ({ id, nome, cidade, texto, perfil })) });
  }
  if (p === '/api/depoimentos' && method === 'POST') {
    if (!need(STAFF)) return;
    const b = await readBody(req, 6000);
    const texto = str(b.texto, 500), nome = str(b.nome, 60);
    if (!texto || !nome) return send(res, 400, { erro: 'Informe o nome e o depoimento.' });
    if (b.autorizado !== true) return send(res, 400, { erro: 'Confirme que o cliente autorizou a publicação.' });
    db.depoimentos.unshift({ id: nextId(), nome, cidade: str(b.cidade, 60), perfil: str(b.perfil, 40), texto, ativo: true, autorizadoEm: Date.now(), criadoEm: Date.now() });
    save(); return send(res, 201, { ok: true });
  }
  if ((m = /^\/api\/depoimentos\/(\d+)$/.exec(p)) && (method === 'PATCH' || method === 'DELETE')) {
    if (!need(STAFF)) return;
    const i = db.depoimentos.findIndex((x) => x.id === +m[1]); if (i < 0) return send(res, 404, { erro: 'Depoimento não encontrado.' });
    if (method === 'DELETE') db.depoimentos.splice(i, 1); else { const b = await readBody(req); if (typeof b.ativo === 'boolean') db.depoimentos[i].ativo = b.ativo; }
    save(); return send(res, 200, { ok: true });
  }

  // carrinho salvo (clientes logados: continua em qualquer aparelho)
  if (p === '/api/me/carrinho' && method === 'GET') { if (!need()) return; return send(res, 200, db.carrinhos[a.user.id] || { itens: [] }); }
  if (p === '/api/me/carrinho' && method === 'PUT') {
    if (!need()) return;
    const b = await readBody(req, 50000);
    const itens = (Array.isArray(b.itens) ? b.itens : []).slice(0, 200).map((x) => ({ s: str(x.s, 80), k: str(x.k, 20), v: str(x.v, 120), q: Math.max(1, Math.min(100000, Math.floor(Number(x.q)) || 1)) })).filter((x) => x.s);
    if (!itens.length) delete db.carrinhos[a.user.id]; else db.carrinhos[a.user.id] = { itens, em: Date.now(), contatoEm: (db.carrinhos[a.user.id] || {}).contatoEm };
    saveLazy(); return send(res, 200, { ok: true });
  }
  if (p === '/api/carrinhos' && method === 'GET') {
    if (!need(STAFF)) return;
    const lst = Object.entries(db.carrinhos).map(([uid, c]) => {
      const u = db.users.find((x) => x.id === +uid); if (!u) return null;
      const r = calcularItens(c.itens);
      return { userId: u.id, nome: u.nome, email: u.email, telefone: u.telefone || '', em: c.em, contatoEm: c.contatoEm, pecas: c.itens.reduce((t, x) => t + x.q, 0), totalCents: r.total || 0, itens: (r.itens || []).map((i) => ({ n: i.n, q: i.q, v: i.v })) };
    }).filter(Boolean).sort((x, y) => y.em - x.em);
    return send(res, 200, { carrinhos: lst });
  }
  if ((m = /^\/api\/carrinhos\/(\d+)$/.exec(p)) && method === 'PATCH') {
    if (!need(STAFF)) return;
    const c = db.carrinhos[m[1]]; if (!c) return send(res, 404, { erro: 'Carrinho não encontrado.' });
    c.contatoEm = Date.now(); save(); return send(res, 200, { ok: true });
  }

  // clientes: histórico, recorrência e lembretes de pós-venda
  if (p === '/api/clientes' && method === 'GET') {
    if (!need(STAFF)) return;
    const mapa = new Map(); const D = 86400000, agora = Date.now();
    for (const x of db.pedidos) {
      const chave = telNorm(x.telefone) || (x.userId ? 'u' + x.userId : 'n:' + x.nome.toLowerCase());
      const c = mapa.get(chave) || { chave, nome: x.nome, telefone: x.telefone, cidade: x.cidade, pedidos: 0, pagos: 0, total: 0, primeiro: x.criadoEm, ultimo: 0, ultimoPago: 0, cats: {} };
      c.pedidos++; c.primeiro = Math.min(c.primeiro, x.criadoEm);
      if (x.criadoEm > c.ultimo) { c.ultimo = x.criadoEm; c.nome = x.nome; c.cidade = x.cidade || c.cidade; c.telefone = x.telefone || c.telefone; }
      if (PAGOS.includes(x.status)) { c.pagos++; c.total += x.totalCents; c.ultimoPago = Math.max(c.ultimoPago, x.sinalEm || x.pagoEm || x.criadoEm); for (const i of x.itens) { const t = (CAT.get(i.s) || {}).t || 'outros'; c.cats[t] = (c.cats[t] || 0) + i.q; } }
      mapa.set(chave, c);
    }
    const clientes = [...mapa.values()].map((c) => {
      const rec = c.ultimoPago ? Math.floor((agora - c.ultimoPago) / D) : null;
      const seg = !c.pagos ? 'Sem compra paga' : c.pagos >= 3 && rec <= 45 ? 'Recorrente' : rec > 60 ? 'Inativo' : c.pagos === 1 ? 'Primeira compra' : 'Ativo';
      return { ...c, recenciaDias: rec, ticket: c.pagos ? Math.round(c.total / c.pagos) : 0, segmento: seg, catTop: Object.entries(c.cats).sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k]) => k) };
    }).sort((x, y) => y.total - x.total);
    // lembretes de hoje
    const lembretes = [];
    for (const x of db.pedidos) {
      const ct = x.contatos || {};
      if (x.status === 'aceito' && x.aceitoEm && agora - x.aceitoEm > D && !ct.cobranca) lembretes.push({ tipo: 'cobranca', id: x.id, ref: x.ref, nome: x.nome, telefone: x.telefone, desde: x.aceitoEm, sinalCents: x.sinalCents || sinalDe(x) });
      if (x.status === 'enviado' && x.enviadoEm && agora - x.enviadoEm >= 5 * D && !ct.recebimento) lembretes.push({ tipo: 'recebimento', id: x.id, ref: x.ref, nome: x.nome, telefone: x.telefone, desde: x.enviadoEm });
      if (x.status === 'aguardando' && agora - x.criadoEm > 2 * 3600000 && !ct.novo) lembretes.push({ tipo: 'novo', id: x.id, ref: x.ref, nome: x.nome, telefone: x.telefone, desde: x.criadoEm });
    }
    for (const c of clientes) {
      if (c.recenciaDias !== null && c.recenciaDias >= 25 && c.recenciaDias <= 90) {
        const ult = db.pedidos.filter((x) => (telNorm(x.telefone) || (x.userId ? 'u' + x.userId : 'n:' + x.nome.toLowerCase())) === c.chave && PAGOS.includes(x.status)).sort((x, y) => y.criadoEm - x.criadoEm)[0];
        if (ult && !(ult.contatos || {}).reposicao && !['espera', 'fila'].includes(ult.status)) lembretes.push({ tipo: 'reposicao', id: ult.id, ref: ult.ref, nome: c.nome, telefone: c.telefone, desde: c.ultimoPago, dias: c.recenciaDias, cats: c.catTop });
      }
    }
    return send(res, 200, { clientes, lembretes: lembretes.sort((x, y) => x.desde - y.desde) });
  }

  // textos da loja (horário de atendimento, endereço do site)
  if (p === '/api/textos' && method === 'GET') return send(res, 200, { textos: db.textos });
  if (p === '/api/textos' && method === 'PUT') {
    if (!need(DONOS)) return;
    const b = await readBody(req);
    if (b.horario !== undefined) db.textos.horario = str(b.horario, 120);
    if (b.siteUrl !== undefined) { const u = str(b.siteUrl, 120).replace(/\/+$/, ''); if (u && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}$/i.test(u)) return send(res, 400, { erro: 'Endereço do site inválido. Use o formato https://seudominio.com.br' }); db.textos.siteUrl = u; }
    save(); return send(res, 200, { textos: db.textos });
  }

  // feed de produtos para Meta (Instagram/Facebook) e Google Merchant
  if (p === '/api/feed.csv' && method === 'GET') {
    if (!need(STAFF)) return;
    const base = db.textos.siteUrl;
    if (!base) return send(res, 400, { erro: 'Cadastre o endereço do site em Parâmetros antes de gerar o feed.' });
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""').replace(/\s+/g, ' ').trim() + '"';
    const linhas = [['id', 'title', 'description', 'availability', 'condition', 'price', 'link', 'image_link', 'brand', 'google_product_category'].join(',')];
    const todos = [...db.novos.filter((x) => x.ativo !== false).map((x) => x.s), ...CAT.keys()];
    for (const slg of todos) {
      const pr = produto(slg); if (!pr) continue;
      const img = (pr.img || [])[0]; if (!img) continue;
      const est = pr.v && pr.v.length ? pr.v.map((v) => estoqueDe(pr, v.k)) : [estoqueDe(pr, null)];
      const temControle = est.some((x) => x !== null), soma = est.reduce((t, x) => t + Math.max(0, x || 0), 0);
      const disp = pr.pe ? (temControle && soma <= 0 ? 'out of stock' : 'in stock') : 'preorder';
      const preco = pr.v && pr.v.length ? Math.min(...pr.v.map((v) => v.p)) : pr.p;
      const desc = String(pr.d || pr.n).slice(0, 4900) + ' Peça no bruto (sem banho), atacado direto da fábrica em Limeira/SP.';
      linhas.push([q(pr.sku || pr.s), q(pr.n + ' no bruto'), q(desc), q(disp), q('new'), q((preco / 100).toFixed(2) + ' BRL'), q(base + '/p/' + pr.s + '.html'), q(img.startsWith('http') ? img : base + '/' + img.replace(/^\//, '')), q('Ruah Semijoias'), q('Apparel & Accessories > Jewelry')].join(','));
    }
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="feed-produtos-ruah.csv"', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
    return res.end('\ufeff' + linhas.join('\n'));
  }

  // segurança: registro de alterações e encerramento de sessões
  if (p === '/api/audit' && method === 'GET') { if (!need(DONOS)) return; return send(res, 200, { audit: db.audit.slice(0, 300) }); }
  if (p === '/api/sessoes/encerrar' && method === 'POST') {
    if (!need(['dono'])) return;
    let n = 0; for (const k of Object.keys(db.sessions)) if (k !== a.token) { delete db.sessions[k]; n++; }
    save(); return send(res, 200, { encerradas: n });
  }

  // recebimento por Pix: só o dono vê e altera, sempre com a senha (e o código, se a verificação em duas etapas estiver ligada)
  const pixPub = () => { const { mp, ...x } = db.pix; return { ...x, mp: mp && mp.token ? { ativo: !!mp.ativo, conta: mp.conta || '', final: mp.token.slice(-4), em: mp.em } : null }; };
  if (p === '/api/pix' && method === 'GET') { if (!need(['dono'])) return; return send(res, 200, { pix: pixPub(), banhado: db.pix2 }); }
  if (p === '/api/pix-banhado' && method === 'PUT') {
    if (!need(['dono'])) return;
    const b = await readBody(req);
    if (locked(a.user.email)) return send(res, 429, { erro: 'Muitas tentativas. Aguarde 5 minutos.' });
    if (!checkPw(String(b.senha || ''), a.user)) { fail(a.user.email); return send(res, 400, { erro: 'Senha incorreta.' }); }
    if (a.user.totp && a.user.totp.ativo && !totpOk(a.user.totp.secret, b.codigo)) { fail(a.user.email); return send(res, 400, { precisa2fa: true, erro: 'Informe o código de 6 dígitos do aplicativo autenticador.' }); }
    const ativo = b.ativo !== false, tipo = str(b.tipo, 12);
    if (!ativo && !str(b.chave, 80)) { db.pix2 = { ...db.pix2, ativo: false, em: Date.now() }; save(); return send(res, 200, { banhado: db.pix2 }); }
    if (!['cpf', 'cnpj', 'email', 'telefone', 'aleatoria'].includes(tipo)) return send(res, 400, { erro: 'Escolha o tipo da chave Pix.' });
    const chave = pixChaveOk(tipo, b.chave);
    if (!chave) return send(res, 400, { erro: 'Chave Pix inválida para o tipo escolhido. Confira os números ou o formato.' });
    const nome = semAcento(str(b.nome, 60)).slice(0, 25), cidade = semAcento(str(b.cidade, 40)).slice(0, 15);
    if (nome.length < 3) return send(res, 400, { erro: 'Informe o nome do titular da conta, como aparece no banco.' });
    if (cidade.length < 2) return send(res, 400, { erro: 'Informe a cidade do titular da conta.' });
    db.pix2 = { chave, tipo, nome, cidade, ativo, em: Date.now() };
    save();
    return send(res, 200, { banhado: db.pix2, exemplo: pixCode(db.pix2, 100, 'TESTE') });
  }
  if (p === '/api/pix' && method === 'PUT') {
    if (!need(['dono'])) return;
    const b = await readBody(req);
    if (locked(a.user.email)) return send(res, 429, { erro: 'Muitas tentativas. Aguarde 5 minutos.' });
    if (!checkPw(String(b.senha || ''), a.user)) { fail(a.user.email); return send(res, 400, { erro: 'Senha incorreta.' }); }
    if (a.user.totp && a.user.totp.ativo && !totpOk(a.user.totp.secret, b.codigo)) { fail(a.user.email); return send(res, 400, { precisa2fa: true, erro: 'Informe o código de 6 dígitos do aplicativo autenticador.' }); }
    const ativo = b.ativo !== false, tipo = str(b.tipo, 12), naHora = b.naHora !== false;
    // confirmação automática (Mercado Pago): token novo é testado antes de salvar; vazio mantém o atual
    let mp = db.pix.mp || null;
    const tk = typeof b.mpToken === 'string' ? b.mpToken.trim() : '';
    if (b.mpRemover === true) mp = null;
    else if (tk) {
      if (!/^(APP_USR|TEST)-[\w-]{20,}$/.test(tk)) return send(res, 400, { erro: 'Access Token do Mercado Pago inválido. Copie o de produção, que começa com APP_USR-.' });
      try { const me = await mpReq('GET', '/users/me', null, null, tk); mp = { token: tk, ativo: true, conta: str(me.nickname || me.email || '', 60), titular: semAcento(str((me.first_name || '') + ' ' + (me.last_name || ''), 60)).slice(0, 40) || '', em: Date.now() }; }
      catch (e) { return send(res, 400, { erro: e.status === 401 || e.status === 403 ? 'O Mercado Pago recusou este Access Token. Confira se copiou o de produção.' : 'Não foi possível falar com o Mercado Pago agora. Tente de novo.' }); }
    }
    if (mp && b.mpAtivo !== undefined) mp = { ...mp, ativo: b.mpAtivo !== false };
    if (!ativo && !str(b.chave, 80)) { db.pix = { ...db.pix, ativo: false, naHora, mp, em: Date.now() }; save(); return send(res, 200, { pix: pixPub() }); }
    if (!['cpf', 'cnpj', 'email', 'telefone', 'aleatoria'].includes(tipo)) return send(res, 400, { erro: 'Escolha o tipo da chave Pix.' });
    const chave = pixChaveOk(tipo, b.chave);
    if (!chave) return send(res, 400, { erro: { cpf: 'CPF inválido. Confira os 11 números.', cnpj: 'CNPJ inválido. Confira os 14 números.', email: 'E-mail inválido para chave Pix.', telefone: 'Telefone inválido. Use DDD e número, por exemplo 19 99999-9999.', aleatoria: 'Chave aleatória inválida. Copie do aplicativo do banco, no formato 00000000-0000-0000-0000-000000000000.' }[tipo] });
    const nome = semAcento(str(b.nome, 60)).slice(0, 25), cidade = semAcento(str(b.cidade, 40)).slice(0, 15);
    if (nome.length < 3) return send(res, 400, { erro: 'Informe o nome do titular da conta, como aparece no banco.' });
    if (cidade.length < 2) return send(res, 400, { erro: 'Informe a cidade do titular da conta.' });
    db.pix = { chave, tipo, nome, cidade, ativo, naHora, mp, em: Date.now() };
    save();
    return send(res, 200, { pix: pixPub(), exemplo: pixCode(db.pix, 100, 'TESTE') });
  }
  // avisos por e-mail (somente dono): a senha de app nunca volta para a tela
  const emailPub = () => { const { senha, ...x } = db.email; return { ...x, temSenha: !!senha, siteUrl: db.textos.siteUrl || '' }; };
  if (p === '/api/email' && method === 'GET') {
    if (!need(['dono'])) return;
    const ult = db.pedidos.flatMap((x) => (x.emails || []).map((e) => ({ ...e, ref: x.ref || '#' + x.id }))).sort((q, w) => w.em - q.em).slice(0, 30);
    return send(res, 200, { email: emailPub(), ultimos: ult });
  }
  if ((p === '/api/email' && method === 'PUT') || (p === '/api/email/teste' && method === 'POST')) {
    if (!need(['dono'])) return;
    const b = await readBody(req);
    if (p === '/api/email/teste') {
      if (!emailOn()) return send(res, 400, { erro: 'Salve e ative o envio de e-mails antes de testar.' });
      try { await mandarEmail(a.user.email, 'Teste de aviso · Ruah Semijoias', htmlAviso({ id: 0, ref: 'TESTE', nome: a.user.nome, status: 'aceito', chave: '0', sinalCents: 2000, totalCents: 10000 }, { etapa: 'Teste', corpo: 'Este é um e-mail de teste. Se chegou, os clientes vão receber os avisos de cada etapa do pedido.' })); }
      catch (e) { return send(res, 400, { erro: 'Não foi possível enviar: ' + String(e.message || e).slice(0, 160) + '. Confira o e-mail e a senha de app.' }); }
      return send(res, 200, { ok: true, para: a.user.email });
    }
    if (locked(a.user.email)) return send(res, 429, { erro: 'Muitas tentativas. Aguarde 5 minutos.' });
    if (!checkPw(String(b.senhaConta || ''), a.user)) { fail(a.user.email); return send(res, 400, { erro: 'Senha da sua conta incorreta.' }); }
    if (a.user.totp && a.user.totp.ativo && !totpOk(a.user.totp.secret, b.codigo)) { fail(a.user.email); return send(res, 400, { precisa2fa: true, erro: 'Informe o código de 6 dígitos do aplicativo autenticador.' }); }
    const usuario = str(b.usuario, 120).toLowerCase(), host = str(b.host, 80) || 'smtp.gmail.com', porta = Math.floor(Number(b.porta) || 465);
    if (b.ativo !== false && !emailOk(usuario)) return send(res, 400, { erro: 'Informe o e-mail que vai enviar os avisos.' });
    if (!/^[\w.-]+$/.test(host) || ![25, 465, 587, 2525].includes(porta)) return send(res, 400, { erro: 'Servidor ou porta inválidos.' });
    const senhaApp = typeof b.senha === 'string' ? b.senha.replace(/\s+/g, '') : '';
    if (b.siteUrl !== undefined) { const u = str(b.siteUrl, 300); if (u && !linkOk(u)) return send(res, 400, { erro: 'Endereço do site inválido. Use o endereço completo, começando com https://' }); db.textos.siteUrl = linkOk(u); }
    db.email = { ativo: b.ativo !== false, host, porta, usuario, senha: senhaApp || (usuario === db.email.usuario ? db.email.senha : ''), remetente: str(b.remetente, 60) || 'Ruah Semijoias', em: Date.now() };
    if (db.email.ativo && !db.email.senha) return send(res, 400, { erro: 'Informe a senha de app do e-mail.' });
    transporte = null; save();
    return send(res, 200, { email: emailPub() });
  }
  // cópia de segurança completa para o dono guardar
  if (p === '/api/backup' && method === 'GET') {
    if (!need(['dono'])) return;
    db.audit.unshift({ em: Date.now(), por: a.user.nome + ' (' + a.user.role + ')', acao: 'Baixou a cópia de segurança completa', base: true }); save();
    const { sessions, fails, rl, ...resto } = db; resto.pix = { ...db.pix, mp: db.pix.mp ? { ...db.pix.mp, token: '(oculto)' } : null };
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="ruah-backup-' + new Date().toISOString().slice(0, 10) + '.json"', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ geradoEm: new Date().toISOString(), ...resto }));
  }

  // parâmetros internos
  if (p === '/api/config' && method === 'GET') {
    if (!need(STAFF)) return;
    return send(res, 200, { config: db.config });
  }
  if (p === '/api/config' && method === 'PUT') {
    if (!need(DONOS)) return;
    const b = await readBody(req);
    for (const k of Object.keys(DEFAULT_CONFIG)) {
      const v = Number(b[k]);
      if (Number.isFinite(v) && v >= 0 && v < 1e6) db.config[k] = v;
    }
    db.config.filaLimite = Math.max(1, Math.min(100, Math.floor(db.config.filaLimite || 7)));
    db.config.filaPrazoDias = Math.max(1, Math.floor(db.config.filaPrazoDias || 20));
    db.config.sinalPct = Math.min(100, db.config.sinalPct);
    andarFila('ajuste de vagas');
    save();
    return send(res, 200, { config: db.config });
  }


  // ---------- base de clientes (somente dono) ----------
  if (p.startsWith('/api/base-clientes') || p === '/api/seguranca-dados') {
    // leitura da lista: dono, dono secundário e administrativo (esta só vê nomes e pedidos); ficha: dono e dono secundário; o resto: só o dono principal
    const leLista = method === 'GET' && p === '/api/base-clientes', leFicha = method === 'GET' && /^\/api\/base-clientes\/[ut]\d+$/.test(p);
    if (!need(leLista ? STAFF : leFicha ? DONOS : ['dono'])) return;
    const registrar = (acao) => { res._semAudit = true; db.audit.unshift({ em: Date.now(), por: a.user.nome + ' (' + a.user.role + ')', acao, base: true }); db.audit = db.audit.slice(0, 1500); save(); };
    const ABERTOS = ['aguardando', 'aceito', 'espera', 'fila', 'enviado'];
    const montar = () => {
      const mapa = new Map(), porTel = new Map();
      for (const u of db.users) if (u.role === 'comprador') {
        const c = { chave: 'u' + u.id, userId: u.id, conta: true, nome: u.nome, email: u.email, telefone: u.telefone || '', cidade: u.cidade || '', criadoEm: u.criadoEm, ultimoAcesso: u.ultimoAcesso || null, ativo: u.ativo, pedidos: [], documento: '', endereco: '', cep: '' };
        mapa.set(c.chave, c); const t = telNorm(u.telefone); if (t) porTel.set(t, c);
      }
      for (const x of [...db.pedidos].sort((q, w) => q.criadoEm - w.criadoEm)) {
        if (x.anonimizadoEm) continue;
        const t = telNorm(x.telefone);
        let c = (x.userId && mapa.get('u' + x.userId)) || (t && porTel.get(t));
        if (!c) { c = { chave: 't' + (t || x.id), userId: null, conta: false, nome: x.nome, email: '', telefone: x.telefone || '', cidade: x.cidade || '', criadoEm: x.criadoEm, ultimoAcesso: null, ativo: true, pedidos: [], documento: '', endereco: '', cep: '' }; mapa.set(c.chave, c); if (t) porTel.set(t, c); }
        c.pedidos.push(x);
        if (!c.conta) { c.nome = x.nome; c.telefone = x.telefone || c.telefone; }
        c.cidade = x.cidade || c.cidade; if (x.documento) c.documento = x.documento; if (x.endereco) c.endereco = x.endereco; if (x.cep) c.cep = x.cep;
      }
      for (const c of mapa.values()) {
        const ban = banidoPor({ userId: c.userId, email: c.email, telefone: c.telefone, documento: c.documento });
        c.banido = ban ? { em: ban.em, motivo: ban.motivo, por: ban.por } : null;
        c.status = ban ? 'banido' : !c.conta ? 'semconta' : c.ativo ? 'ativo' : 'desativado';
        const pagos = c.pedidos.filter((x) => PAGOS.includes(x.status));
        c.qtdPedidos = c.pedidos.length; c.qtdPagos = pagos.length; c.totalCents = pagos.reduce((t, x) => t + x.totalCents, 0);
        c.ultimoPedido = c.pedidos.length ? c.pedidos[c.pedidos.length - 1].criadoEm : null;
        c.abertos = c.pedidos.filter((x) => ABERTOS.includes(x.status)).length;
      }
      return mapa;
    };
    const resumo = (c) => ({ chave: c.chave, conta: c.conta, nome: c.nome, email: c.email, telefone: c.telefone, cidade: c.cidade, docMasc: mascaraDoc(c.documento), criadoEm: c.criadoEm, ultimoAcesso: c.ultimoAcesso, status: c.status, banido: c.banido, qtdPedidos: c.qtdPedidos, qtdPagos: c.qtdPagos, totalCents: c.totalCents, ultimoPedido: c.ultimoPedido, abertos: c.abertos });
    if (p === '/api/seguranca-dados' && method === 'GET') {
      const acessos = db.audit.filter((x) => x.base).slice(0, 60);
      return send(res, 200, { cofre: { ativo: !!CHAVE, alg: 'AES-256-GCM', origem: ORIGEM_CHAVE }, contas: db.users.filter((u) => u.role === 'comprador').length, banidos: db.banidos.length, sessoes: Object.keys(db.sessions).length, acessos, local: !!hooks.local });
    }
    if (p === '/api/base-clientes' && method === 'GET' && a.user.role === 'administrativo') {
      const lista = [...montar().values()].sort((x, y) => (y.ultimoPedido || y.criadoEm || 0) - (x.ultimoPedido || x.criadoEm || 0)).map((c, n) => ({
        chave: 'c' + n, nome: c.nome, qtdPedidos: c.qtdPedidos, abertos: c.abertos, ultimoPedido: c.ultimoPedido,
        pedidos: c.pedidos.slice().reverse().slice(0, 30).map((x) => ({ id: x.id, ref: x.ref, status: x.status, criadoEm: x.criadoEm, pecas: (x.itens || []).reduce((t, i) => t + i.q, 0) })),
      }));
      return send(res, 200, { simples: true, clientes: lista });
    }
    if (p === '/api/base-clientes' && method === 'GET') {
      const lista = [...montar().values()].map(resumo).sort((x, y) => (y.ultimoPedido || y.criadoEm || 0) - (x.ultimoPedido || x.criadoEm || 0));
      const cnt = (st) => lista.filter((x) => x.status === st).length;
      return send(res, 200, { clientes: lista, totais: { todos: lista.length, ativo: cnt('ativo'), semconta: cnt('semconta'), desativado: cnt('desativado'), banido: cnt('banido') }, banidos: db.banidos.map((b) => ({ id: b.id, nome: b.nome, email: b.email, tel: b.tel, docMasc: mascaraDoc(b.doc), motivo: b.motivo, em: b.em, por: b.por, excluido: !!b.excluido })), cofre: !!CHAVE });
    }
    if ((m = /^\/api\/base-clientes\/banidos\/(\d+)$/.exec(p)) && method === 'DELETE') {
      const i = db.banidos.findIndex((b) => b.id === +m[1]); if (i < 0) return send(res, 404, { erro: 'Bloqueio não encontrado.' });
      const [b] = db.banidos.splice(i, 1);
      const u = b.userId && db.users.find((x) => x.id === b.userId); if (u) u.ativo = true;
      registrar('Desbaniu ' + (b.nome || b.email || b.tel)); return send(res, 200, { ok: true });
    }
    if ((m = /^\/api\/base-clientes\/([ut]\d+)$/.exec(p)) && method === 'GET') {
      const c = montar().get(m[1]); if (!c) return send(res, 404, { erro: 'Cliente não encontrado.' });
      registrar('Consultou a ficha completa de ' + c.nome);
      return send(res, 200, { cliente: { ...resumo(c), documento: c.documento, endereco: c.endereco, cep: c.cep, pedidos: c.pedidos.slice().reverse().map((x) => ({ id: x.id, ref: x.ref, chave: x.chave, status: x.status, totalCents: x.totalCents, criadoEm: x.criadoEm, pecas: x.itens.reduce((t, i) => t + i.q, 0) })) } });
    }
    if ((m = /^\/api\/base-clientes\/([ut]\d+)\/acao$/.exec(p)) && method === 'POST') {
      const b = await readBody(req); const c = montar().get(m[1]);
      if (!c) return send(res, 404, { erro: 'Cliente não encontrado.' });
      const acao = String(b.acao || ''); const u = c.userId && db.users.find((x) => x.id === c.userId);
      const fecharSessoes = () => { if (u) for (const [k, x] of Object.entries(db.sessions)) if (x.userId === u.id) delete db.sessions[k]; };
      const confereSenha = () => {
        if (!checkPw(String(b.senha || ''), a.user)) { fail(a.user.email); send(res, 400, { erro: 'Senha incorreta.' }); return false; }
        if (a.user.totp && a.user.totp.ativo && !totpOk(a.user.totp.secret, b.codigo)) { send(res, 400, { precisa2fa: true, erro: 'Informe o código de 6 dígitos do aplicativo autenticador.' }); return false; }
        return true;
      };
      if (acao === 'desativar' || acao === 'reativar') {
        if (!u) return send(res, 400, { erro: 'Este cliente não tem conta no site. Use Banir para bloquear novos pedidos.' });
        if (acao === 'reativar' && c.banido) return send(res, 400, { erro: 'Este cliente está banido. Desbana primeiro.' });
        u.ativo = acao === 'reativar'; if (!u.ativo) fecharSessoes();
        registrar((u.ativo ? 'Reativou' : 'Desativou') + ' a conta de ' + u.nome); return send(res, 200, { ok: true });
      }
      if (acao === 'promover') {
        if (!u) return send(res, 400, { erro: 'Só dá para mudar o tipo de quem tem conta no site.' });
        if (c.banido || !u.ativo) return send(res, 400, { erro: 'Reative a conta antes de mudar o tipo.' });
        if (!confereSenha()) return;
        u.role = 'administrativo'; fecharSessoes();
        registrar('Mudou ' + u.nome + ' de Comprador para Administrativo'); return send(res, 200, { ok: true });
      }
      if (acao === 'banir') {
        const motivo = str(b.motivo, 200); if (!motivo) return send(res, 400, { erro: 'Informe o motivo do banimento.' });
        if (c.banido) return send(res, 400, { erro: 'Este cliente já está banido.' });
        if (!confereSenha()) return;
        db.banidos.unshift({ id: nextId(), userId: c.userId, nome: c.nome, email: (c.email || '').toLowerCase(), tel: telNorm(c.telefone), doc: digitos(c.documento), motivo, em: Date.now(), por: a.user.nome });
        if (u) { u.ativo = false; fecharSessoes(); }
        registrar('Baniu ' + c.nome + ' · motivo: ' + motivo); return send(res, 200, { ok: true });
      }
      if (acao === 'desbanir') {
        const antes = db.banidos.length;
        db.banidos = db.banidos.filter((x) => !((c.userId && x.userId === c.userId) || (c.email && x.email === c.email.toLowerCase()) || (telNorm(c.telefone) && x.tel === telNorm(c.telefone)) || (digitos(c.documento).length >= 11 && x.doc === digitos(c.documento))));
        if (antes === db.banidos.length) return send(res, 400, { erro: 'Este cliente não está banido.' });
        if (u) u.ativo = true;
        registrar('Desbaniu ' + c.nome); return send(res, 200, { ok: true });
      }
      if (acao === 'excluir') {
        if (c.abertos) return send(res, 400, { erro: `Este cliente tem ${c.abertos} pedido(s) em andamento. Conclua ou cancele antes de excluir.` });
        if (String(b.confirmar || '').trim().toUpperCase() !== 'EXCLUIR') return send(res, 400, { erro: 'Digite EXCLUIR para confirmar.' });
        if (!confereSenha()) return;
        const nome = c.nome, tel = telNorm(c.telefone);
        // pedidos ficam para o controle fiscal, mas sem dados pessoais
        for (const x of c.pedidos) Object.assign(x, { nome: 'Cliente excluído', telefone: '', documento: '', endereco: '', cep: '', obs: '', userId: null, anonimizadoEm: Date.now() });
        if (u) { fecharSessoes(); delete db.carrinhos[u.id]; db.users = db.users.filter((x) => x.id !== u.id); }
        if (tel) { db.avisos = db.avisos.filter((x) => telNorm(x.telefone) !== tel); db.leads = db.leads.filter((x) => telNorm(x.telefone) !== tel); }
        for (const bn of db.banidos) if (c.userId && bn.userId === c.userId) { bn.excluido = true; bn.userId = null; }
        registrar('Excluiu os dados de ' + nome + ' (' + c.pedidos.length + ' pedido(s) mantidos sem dados pessoais)');
        return send(res, 200, { ok: true });
      }
      return send(res, 400, { erro: 'Ação inválida.' });
    }
    return send(res, 404, { erro: 'Rota não encontrada.' });
  }

  // módulo da área de gestão
  if (p === '/api/modulos/gestao' && method === 'GET') {
    if (!need(STAFF)) return;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    return res.end(hooks.gestaoSrc());
  }

  // usuários (somente dono)
  if (p === '/api/users' && method === 'GET') {
    if (!need(DONOS)) return;
    return send(res, 200, { users: db.users.map(pub) });
  }
  if (p === '/api/users' && method === 'POST') {
    if (!need(DONOS)) return;
    const b = await readBody(req);
    const email = str(b.email, 120).toLowerCase(), nome = str(b.nome, 80), role = b.role;
    if (!nome) return send(res, 400, { erro: 'Informe o nome.' });
    if (!emailOk(email)) return send(res, 400, { erro: 'E-mail inválido.' });
    if (!ROLES.includes(role) || role === 'dono') return send(res, 400, { erro: 'Escolha o tipo de conta.' });
    if (role === 'dono2' && a.user.role !== 'dono') return send(res, 403, { erro: 'Só o dono principal cria um dono secundário.' });
    if (db.users.some((u) => u.email === email)) return send(res, 409, { erro: 'Já existe uma conta com este e-mail.' });
    const senha = tempPassword();
    const u = { id: nextId(), nome, email, role, ativo: true, trocarSenha: true, criadoEm: Date.now(), ...hashPw(senha) };
    db.users.push(u); save();
    return send(res, 201, { user: pub(u), senhaTemporaria: senha });
  }
  if ((m = /^\/api\/users\/(\d+)$/.exec(p)) && method === 'PATCH') {
    if (!need(DONOS)) return;
    const b = await readBody(req);
    const u = db.users.find((x) => x.id === +m[1]);
    if (!u) return send(res, 404, { erro: 'Usuário não encontrado.' });
    if (u.email === OWNER_EMAIL || u.role === 'dono') return send(res, 400, { erro: 'A conta do dono não pode ser alterada aqui.' });
    if (u.role === 'dono2' && a.user.role !== 'dono') return send(res, 403, { erro: 'Só o dono principal altera a conta de um dono secundário.' });
    if (b.role !== undefined) {
      if (!['administrativo', 'comprador', ...(a.user.role === 'dono' ? ['dono2'] : [])].includes(b.role)) return send(res, 400, { erro: 'Papel inválido.' });
      u.role = b.role;
    }
    if (typeof b.ativo === 'boolean') u.ativo = b.ativo;
    let senhaTemporaria;
    if (b.resetarSenha === true) { senhaTemporaria = tempPassword(); Object.assign(u, hashPw(senhaTemporaria), { trocarSenha: true }); delete u.totp; delete u.totpPend; }
    if (!u.ativo || b.role !== undefined || senhaTemporaria) for (const [k, s] of Object.entries(db.sessions)) if (s.userId === u.id) delete db.sessions[k];
    save();
    return send(res, 200, { user: pub(u), senhaTemporaria });
  }

  return send(res, 404, { erro: 'Rota não encontrada.' });
}

// ---------- static (apenas para testes locais) ----------
const TYPES = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.json': 'application/json; charset=utf-8', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml' };
function serveStatic(req, res, url) {
  let f = path.normalize(path.join(STATIC, decodeURIComponent(url.pathname)));
  if (!f.startsWith(STATIC)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}

module.exports = { esperarEnvios, api, send, hooks, initDb, getDb: () => db, purgeSessions, pixCode, crc16, setChave, lerBanco, gravarBanco, cofre };

if (require.main === module) {
  for (const d of [BACKUPS, UPLOADS]) if (!fs.existsSync(d)) fs.mkdirSync(d);
  const ck = cofre.chaveLocal(process.env.RUAH_KEY_FILE || path.join(__dirname, 'chave-dados.key'));
  setChave(ck.chave, ck.origem); hooks.local = true;
  initDb(fs.existsSync(DATA) ? lerBanco(JSON.parse(fs.readFileSync(DATA, 'utf8'))) : null);
  save(); // grava já criptografado (migra o banco antigo)
  http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') return send(res, 204, {});
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      return serveStatic(req, res, url);
    } catch (e) {
      console.error(e);
      send(res, 400, { erro: 'Erro inesperado. Tente novamente.' });
    }
  }).listen(PORT, '0.0.0.0', () => console.log('Ruah server on ' + PORT));
}
