// Corrige e enriquece catalogo.json: descrições em JSON, SKU, material, especificações, vídeo, chaves de variação
const fs = require('fs');
const F = '/home/user/workspace/ruah-site/catalogo.json';
const cat = JSON.parse(fs.readFileSync(F, 'utf8'));
const det = require('/tmp/offdetail.json');
const arr = Array.isArray(det) ? det : Object.values(det);
const bySlug = new Map(arr.map((p) => [p.slug, p]));

function slateText(s) {
  try {
    const j = JSON.parse(s);
    const walk = (n) => (Array.isArray(n) ? n.map(walk).join('') : n.text !== undefined ? n.text : (n.children ? walk(n.children) : '') + (n.type ? '\n' : ''));
    return walk(j).replace(/\n{3,}/g, '\n\n').trim();
  } catch { return ''; }
}
const norm = (s) => (s || '').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
const pref = { brincos: 'BR', conjuntos: 'CJ', pingentes: 'PG', berloques: 'BQ', argolinhas: 'AR', 'colares-completos': 'CL', 'pulseira-completa': 'PU', anel: 'AN', cangas: 'CG', religioso: 'RL', outros: 'OT' };
const used = new Set(); const seq = {};
let fixed = 0, esp = 0;
for (const p of cat.produtos) {
  const o = bySlug.get(p.s);
  let d = p.d || '';
  if (d.trim().startsWith('[')) { d = slateText(d); fixed++; }
  if (!d && o && o.seoDescription) d = o.seoDescription;
  p.d = norm(d);
  // SKU
  let m = /\b([A-Z]{1,4})\s?-?(\d{2,4})\b/.exec(p.n);
  let sku = m ? m[1] + m[2] : '';
  if (!sku || used.has(sku)) { const pf = pref[p.t] || 'RB'; seq[pf] = (seq[pf] || 0) + 1; do { sku = 'RB-' + pf + String(seq[pf]).padStart(3, '0'); } while (used.has(sku) && ++seq[pf]); }
  used.add(sku); p.sku = sku;
  // material
  p.mat = /\b(prata 925|prata maci[çc]a|925)\b/i.test(p.n) ? 'prata' : 'bruto';
  // especificações
  const e = {};
  const mm = /Material:\s*([^\n]+)/i.exec(p.d); e.material = mm ? mm[1].trim() : 'Liga metálica de baixa fusão, no bruto (sem banho)';
  const ac = /Acabamento:\s*([^\n]+)/i.exec(p.d); if (ac) e.acabamento = ac[1].trim();
  const pe = /Peso[^:\n]*:\s*([^\n]+)/i.exec(p.d); if (pe) e.peso = pe[1].trim();
  const med = []; const re = /(Tamanho|Comprimento|Largura|Altura|Di[âa]metro|Aro)[^:\n]*:\s*([^\n]+)/gi; let x;
  while ((x = re.exec(p.d)) && med.length < 3) med.push(x[0].replace(/^-/, '').trim());
  if (med.length) e.medidas = med.join(' · ');
  if (e.peso || e.medidas) esp++;
  p.esp = e;
  if (o && o.videos && o.videos.length) p.vid = 'https://www.youtube.com/embed/' + o.videos[0].videoId + '?rel=0&modestbranding=1';
  p.kit = p.t === 'conjuntos' || /\b(kit|mix|trio|duo|dupla)\b/i.test(p.n);
  // chaves estáveis das variações
  if (o && p.v) for (const v of p.v) {
    const ov = o.variants.find((q) => norm(q.title).replace(/\s*-\s*/g, ' / ').toLowerCase() === v.t.toLowerCase()) || o.variants[p.v.indexOf(v)];
    v.k = ov ? ov.id.slice(-8) : String(p.v.indexOf(v));
  }
  if (p.v) p.v.forEach((v, i) => { if (!v.k) v.k = 'v' + i; });
}
fs.writeFileSync(F, JSON.stringify(cat));
console.log({ total: cat.produtos.length, fixed, esp, prata: cat.produtos.filter((p) => p.mat === 'prata').length, kits: cat.produtos.filter((p) => p.kit).length, vid: cat.produtos.filter((p) => p.vid).length, comVar: cat.produtos.filter((p) => p.v && p.v.length).length });
console.log(cat.produtos.slice(0, 5).map((p) => [p.sku, p.n, JSON.stringify(p.esp)]));
const ks = cat.produtos.flatMap((p) => (p.v || []).map((v) => p.s + v.k)); console.log('dupe keys', ks.length - new Set(ks).size);
