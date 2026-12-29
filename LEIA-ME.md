# Ruah Semijoias: código do backend

Versão do commit `be49341` ("Feedback após pagamento do sinal"). Este pacote traz só o código-fonte. Ficaram de fora o banco de dados (`data.json`), as chaves de criptografia (`*.key`), os backups, os uploads (fotos e comprovantes) e `node_modules`.

## Arquivos

| Arquivo | Função |
|---|---|
| `server.js` | API completa: contas, sessões, 2FA, catálogo, pedidos, fila, Pix/Mercado Pago, frete, financeiro, clientes, auditoria |
| `gestao.js` | Módulo do painel administrativo, entregue só para a equipe via `/api/modulos/gestao` |
| `cofre.js` | Criptografia AES-256-GCM do banco, dos backups e dos comprovantes |
| `netlify/fn-api.js` | Adaptador da API para Netlify Functions, com o banco no Netlify Blobs |
| `netlify/build.js` | Monta `dist/` com o site, a função, `_redirects` e `_headers` |
| `netlify/dev.js` | Servidor local que simula a Netlify |
| `tools/corrigir-catalogo.js` | Utilitário de manutenção do catálogo |

## Rodar localmente

```bash
npm install
npm start               # porta 8000 (ou PORT=xxxx)
```

Na primeira execução, o servidor cria um banco novo e a senha inicial do dono em `SENHA-INICIAL-DONO.txt`.

## Publicar na Netlify

```bash
npm install
SITE_URL=https://seu-dominio node netlify/build.js
# publique a pasta dist/ (functions em dist/functions)
```

## Variáveis de ambiente

| Variável | Uso |
|---|---|
| `RUAH_DATA_KEY` | Chave de criptografia do banco (64 caracteres hexadecimais). Obrigatória em produção |
| `SITE_URL` | Endereço público do site, usado nos links dos e-mails e no sitemap |
| `PORT` | Porta do servidor local |
| `RUAH_DATA`, `RUAH_KEY_FILE` | Caminhos alternativos do banco e da chave (testes) |

O Access Token do Mercado Pago, a chave Pix e a senha de app do Gmail são configurados pelo painel do dono e ficam criptografados no banco. Nunca entram no código.
