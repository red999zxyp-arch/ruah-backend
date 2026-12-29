// Ruah — cofre de dados: criptografia AES-256-GCM do banco, das cópias de segurança e dos comprovantes.
// A chave fica separada dos dados (variável RUAH_DATA_KEY ou arquivo chave-dados.key). Sem a chave, o arquivo é ilegível.
const crypto = require('crypto');
const fs = require('fs');
const MAGIC = Buffer.from('RUAHCF1');

function lerChave(txt) {
  const t = String(txt || '').trim(); if (!t) return null;
  const b = /^[0-9a-f]{64}$/i.test(t) ? Buffer.from(t, 'hex') : Buffer.from(t, 'base64');
  if (b.length !== 32) throw new Error('RUAH_DATA_KEY precisa ter 32 bytes (64 caracteres hex).');
  return b;
}
const novaChave = () => crypto.randomBytes(32).toString('hex');

// chave do servidor local: variável de ambiente ou arquivo ao lado do banco (criado na primeira vez)
function chaveLocal(arquivo) {
  if (process.env.RUAH_DATA_KEY) return { chave: lerChave(process.env.RUAH_DATA_KEY), origem: 'variável de ambiente' };
  if (!fs.existsSync(arquivo)) fs.writeFileSync(arquivo, novaChave() + '\n', { mode: 0o600 });
  try { fs.chmodSync(arquivo, 0o600); } catch {}
  return { chave: lerChave(fs.readFileSync(arquivo, 'utf8')), origem: 'arquivo separado' };
}

const ehCifrado = (o) => !!(o && typeof o === 'object' && o.cofre === 1 && o.iv && o.tag && o.dados);
function cifrarObj(obj, chave) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const dados = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return { cofre: 1, alg: 'AES-256-GCM', iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), dados: dados.toString('base64') };
}
function decifrarObj(env, chave) {
  if (!ehCifrado(env)) return env; // banco antigo, ainda sem criptografia: é migrado na próxima gravação
  if (!chave) throw new Error('Banco criptografado e chave ausente.');
  const d = crypto.createDecipheriv('aes-256-gcm', chave, Buffer.from(env.iv, 'base64'));
  d.setAuthTag(Buffer.from(env.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(env.dados, 'base64')), d.final()]).toString('utf8'));
}
// arquivos (comprovantes): MAGIC + iv(12) + tag(16) + dados
function cifrarBuf(buf, chave) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const dados = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), dados]);
}
function decifrarBuf(buf, chave) {
  if (!buf || buf.length < MAGIC.length + 28 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) return buf;
  const o = MAGIC.length, d = crypto.createDecipheriv('aes-256-gcm', chave, buf.subarray(o, o + 12));
  d.setAuthTag(buf.subarray(o + 12, o + 28));
  return Buffer.concat([d.update(buf.subarray(o + 28)), d.final()]);
}
module.exports = { lerChave, novaChave, chaveLocal, ehCifrado, cifrarObj, decifrarObj, cifrarBuf, decifrarBuf };
