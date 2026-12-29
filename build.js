// Monta a pasta dist/ pronta para a Netlify: public/ (site) e functions/api.zip (API).
// Uso: node netlify/build.js   |   SITE_URL=https://meusite.netlify.app node netlify/build.js
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const RAIZ = path.join(__dirname, '..'), SITE = path.join(RAIZ, '..', 'ruah-site'), DIST = path.join(RAIZ, 'dist');
const PUB = path.join(DIST, 'public'), FN = path.join(DIST, 'functions');

// dados iniciais do site novo: contas da equipe (só o hash da senha, nunca a senha), parâmetros, frete, textos e ajustes de produtos.
// Pedidos, contatos e contas de clientes não entram no pacote.
const FONTE = process.env.RUAH_DATA || path.join(RAIZ, 'data.json');
let inicial = null, seed = null;
try {
  const cofre = require(path.join(RAIZ, 'cofre.js'));
  let d = JSON.parse(fs.readFileSync(FONTE, 'utf8'));
  if (cofre.ehCifrado(d)) d = cofre.decifrarObj(d, cofre.chaveLocal(process.env.RUAH_KEY_FILE || path.join(RAIZ, 'chave-dados.key')).chave);
  const equipe = (d.users || []).filter((u) => u.role === 'dono' || u.role === 'administrativo');
  const dono = equipe.find((u) => u.role === 'dono');
  if (dono) seed = { salt: dono.salt, hash: dono.hash };
  inicial = { users: equipe, seq: d.seq, config: d.config, frete: d.frete, produtos: d.produtos, novos: d.novos, textos: d.textos, depoimentos: d.depoimentos, pix: d.pix };
} catch {}
if (!seed) throw new Error('Rode o servidor local uma vez (node server.js) para criar a conta do dono antes de gerar o pacote.');
fs.writeFileSync(path.join(__dirname, '_gen.js'), 'module.exports = ' + JSON.stringify({ gestao: fs.readFileSync(path.join(RAIZ, 'gestao.js'), 'utf8'), seed, inicial }) + ';\n');

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(FN, { recursive: true });
esbuild.buildSync({ entryPoints: [path.join(__dirname, 'fn-api.js')], bundle: true, platform: 'node', target: 'node20', format: 'cjs', outfile: path.join(FN, 'api.js'), logLevel: 'warning' });
execFileSync('zip', ['-q', '-j', '-X', path.join(FN, 'api.zip'), path.join(FN, 'api.js')]);

fs.cpSync(SITE, PUB, { recursive: true, filter: (src) => !/(^|\/)(\.git|tools|node_modules|\.DS_Store)(\/|$)/.test(path.relative(SITE, src)) });
if (process.env.SITE_URL) { // páginas de produto, sitemap e robots com o endereço definitivo
  const url = process.env.SITE_URL.replace(/\/+$/, '');
  const troca = (f) => fs.writeFileSync(f, fs.readFileSync(f, 'utf8').split('https://ruahsemijoias.com.br').join(url));
  for (const f of ['index.html', 'sitemap.xml', 'robots.txt']) if (fs.existsSync(path.join(PUB, f))) troca(path.join(PUB, f));
  for (const f of fs.readdirSync(path.join(PUB, 'p'))) troca(path.join(PUB, 'p', f));
}
fs.writeFileSync(path.join(PUB, '_redirects'), '/api/*  /.netlify/functions/api/:splat  200!\n/central/*  /  301\n/central  /  301\n');
fs.writeFileSync(path.join(PUB, '_headers'), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Strict-Transport-Security: max-age=31536000
  Permissions-Policy: camera=(), microphone=(), geolocation=()
/img/*
  Cache-Control: public, max-age=2592000
/*.js
  Cache-Control: public, max-age=300
/*.css
  Cache-Control: public, max-age=300
`);
const n = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((t, e) => t + (e.isDirectory() ? n(path.join(d, e.name)) : 1), 0);
console.log('dist pronto:', n(PUB), 'arquivos no site ·', (fs.statSync(path.join(FN, 'api.zip')).size / 1024).toFixed(0) + ' KB na função');
