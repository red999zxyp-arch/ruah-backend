// Módulo da área de gestão — entregue pelo servidor apenas para Dono e Administrativo
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (v) => (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const num = (el) => Math.max(0, parseFloat(String(el.value).replace(',', '.')) || 0);
  const pct = (v) => `${(Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  const dt = (t) => new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

  // confirmação dentro da página (a caixa nativa do navegador é bloqueada quando o site abre incorporado)
  function perguntar(msg, okTxt = 'Confirmar', perigo = false) {
    return new Promise((ok) => {
      const d = document.createElement('dialog'); d.className = 'pn-dialog pn-ask'; d.setAttribute('data-testid', 'dlg-confirmar');
      d.innerHTML = `<form method="dialog" class="pn-ask__f"><p>${esc(msg)}</p><div class="pn-ask__acts"><button class="btn btn--line btn--sm" value="nao" data-testid="button-ask-nao">Voltar</button><button class="btn btn--primary btn--sm${perigo ? ' btn--neg' : ''}" value="sim" data-testid="button-ask-sim">${esc(okTxt)}</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => { ok(d.returnValue === 'sim'); d.remove(); });
      d.addEventListener('click', (e) => { if (e.target === d) d.close('nao'); });
      d.showModal(); d.querySelector('[value=sim]').focus();
    });
  }
  async function copiarTexto(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* fallback */ }
    const x = document.createElement('textarea'); x.value = t; x.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(x); x.select();
    let r = false; try { r = document.execCommand('copy'); } catch (e) { /* */ } x.remove(); return r;
  }

  function field(id, label, value, step = '0.01') {
    return `<label>${label}<input type="number" inputmode="decimal" min="0" step="${step}" id="${id}" value="${value}" data-testid="input-${id}"></label>`;
  }

  // ---------- Calculadoras ----------
  function calculadoras(el, ctx) {
    const c = ctx.config;
    el.innerHTML = `
      <div class="pn-grid">
        <section class="pn-card" aria-labelledby="t-fab">
          <h3 id="t-fab">Preço de venda por peça</h3>
          <p class="pn-help">Fórmula do Guia Financeiro: preço = custo total ÷ (1 − % despesas variáveis − % margem). Os valores padrão vêm dos Parâmetros.</p>
          <form class="pn-form" id="f-fab" onsubmit="return false">
            ${field('fab-peso', 'Peso da peça (g)', 1.2)}
            ${field('fab-metal', 'Bruto ou prata por grama (R$)', c.metalGrama)}
            ${field('fab-zq', 'Quantidade de zircônias', 6, '1')}
            ${field('fab-zc', 'Custo por zircônia (R$)', c.zirconia)}
            ${field('fab-mo', 'Mão de obra por peça (R$)', c.maoDeObra)}
            ${field('fab-frete', 'Frete de entrada por peça (R$)', c.freteEntrada)}
            ${field('fab-emb', 'Insumos e embalagem (R$)', c.embalagem)}
            ${field('fab-perda', 'Perdas estimadas (%)', c.perda, '0.5')}
            ${field('fab-dv', 'Despesas variáveis (%)', c.despVar, '0.5')}
            ${field('fab-margem', 'Margem de lucro desejada (%)', c.margemLiq, '1')}
            ${field('fab-qtd', 'Quantidade do lote', 100, '1')}
          </form>
          <p class="pn-help neg" id="fab-erro" hidden>Despesas variáveis mais margem precisam somar menos de 100%.</p>
          <dl class="pn-out">
            <div><dt>Custo total da peça</dt><dd id="fab-custo" data-testid="text-fab-custo">–</dd></div>
            <div><dt>Preço de venda sugerido</dt><dd id="fab-preco" data-testid="text-fab-preco">–</dd></div>
            <div><dt>Despesas variáveis por peça</dt><dd id="fab-dvv">–</dd></div>
            <div><dt>Lucro líquido por peça</dt><dd id="fab-lucro">–</dd></div>
            <div class="pn-out__hl"><dt>Lucro líquido no lote</dt><dd id="fab-lote" data-testid="text-fab-lote">–</dd></div>
          </dl>
        </section>

        <section class="pn-card" aria-labelledby="t-pe">
          <h3 id="t-pe">Ponto de equilíbrio do mês</h3>
          <p class="pn-help">Faturamento mínimo para cobrir custos fixos e variáveis. É a meta mensal mínima de vendas.</p>
          <form class="pn-form" id="f-pe" onsubmit="return false">
            ${field('pe-fixos', 'Custos fixos do mês (R$)', c.custosFixos, '1')}
            ${field('pe-cmv', 'Custo direto das peças (% da venda)', 40, '0.5')}
            ${field('pe-dv', 'Despesas variáveis (%)', c.despVar, '0.5')}
            ${field('pe-ticket', 'Ticket médio de atacado (R$)', 450, '1')}
            ${field('pe-fat', 'Faturamento do mês até agora (R$)', 0, '1')}
          </form>
          <dl class="pn-out">
            <div><dt>Margem de contribuição</dt><dd id="pe-mc">–</dd></div>
            <div><dt>Pedidos necessários no mês</dt><dd id="pe-ped" data-testid="text-pe-pedidos">–</dd></div>
            <div><dt>Situação do mês</dt><dd id="pe-sit">–</dd></div>
            <div class="pn-out__hl"><dt>Faturamento de equilíbrio</dt><dd id="pe-eq" data-testid="text-pe-equilibrio">–</dd></div>
          </dl>
        </section>

        <section class="pn-card" aria-labelledby="t-ped">
          <h3 id="t-ped">Pedido com desconto por quantidade</h3>
          <p class="pn-help">Mesma regra do site: ${c.descQ10}% a partir de 10 peças do mesmo modelo e ${c.descQ30}% a partir de 30.</p>
          <form class="pn-form" id="f-ped" onsubmit="return false">
            ${field('ped-unit', 'Preço unitário de atacado (R$)', 3.9)}
            ${field('ped-qtd', 'Quantidade do modelo', 12, '1')}
          </form>
          <dl class="pn-out">
            <div><dt>Desconto aplicado</dt><dd id="ped-desc">–</dd></div>
            <div><dt>Preço por peça</dt><dd id="ped-vdesc">–</dd></div>
            <div><dt>Próxima faixa</dt><dd id="ped-prox">–</dd></div>
            <div><dt>Frete grátis</dt><dd id="ped-frete">–</dd></div>
            <div class="pn-out__hl"><dt>Total a cobrar</dt><dd id="ped-total" data-testid="text-ped-total">–</dd></div>
          </dl>
        </section>

        <section class="pn-card" aria-labelledby="t-rev">
          <h3 id="t-rev">Simulação de lucro para o cliente</h3>
          <p class="pn-help">Monte a conta para mostrar à revendedora quanto ela lucra revendendo as peças.</p>
          <form class="pn-form" id="f-rev" onsubmit="return false">
            ${field('rev-bruto', 'Custo do bruto (R$)', 1.7)}
            ${field('rev-banho', 'Banho por peça (R$)', 4)}
            ${field('rev-outros', 'Embalagem e outros (R$)', 1)}
            ${field('rev-venda', 'Preço de venda (R$)', 29.9)}
            ${field('rev-qtd', 'Quantidade de peças', 50, '1')}
          </form>
          <dl class="pn-out">
            <div><dt>Custo por peça</dt><dd id="rev-custo">–</dd></div>
            <div><dt>Lucro por peça</dt><dd id="rev-lucro">–</dd></div>
            <div><dt>Margem</dt><dd id="rev-margem">–</dd></div>
            <div class="pn-out__hl"><dt>Lucro no lote</dt><dd id="rev-total" data-testid="text-rev-total">–</dd></div>
          </dl>
          <a class="pn-link" id="rev-wa" target="_blank" rel="noopener" data-testid="link-rev-whatsapp">Enviar simulação pelo WhatsApp →</a>
        </section>
      </div>`;
    const $ = (id) => el.querySelector('#' + id);
    const setv = (id, t, neg) => { const d = $(id); d.textContent = t; d.classList.toggle('neg', !!neg); };

    const fab = () => {
      const base = num($('fab-peso')) * num($('fab-metal')) + num($('fab-zq')) * num($('fab-zc')) + num($('fab-mo')) + num($('fab-frete')) + num($('fab-emb'));
      const custo = base * (1 + num($('fab-perda')) / 100);
      const dv = num($('fab-dv')) / 100, mg = num($('fab-margem')) / 100, den = 1 - dv - mg;
      const qtd = Math.max(1, Math.round(num($('fab-qtd'))));
      $('fab-erro').hidden = den > 0;
      setv('fab-custo', brl(custo));
      if (den <= 0) { ['fab-preco', 'fab-dvv', 'fab-lucro', 'fab-lote'].forEach((i) => setv(i, '–')); return; }
      const preco = custo / den;
      setv('fab-preco', brl(preco)); setv('fab-dvv', brl(preco * dv)); setv('fab-lucro', brl(preco * mg)); setv('fab-lote', brl(preco * mg * qtd));
    };
    const pe = () => {
      const mc = 1 - num($('pe-cmv')) / 100 - num($('pe-dv')) / 100;
      const fixos = num($('pe-fixos')), ticket = num($('pe-ticket')), fat = num($('pe-fat'));
      setv('pe-mc', pct(mc * 100), mc <= 0);
      if (mc <= 0) { setv('pe-eq', 'margem negativa', true); setv('pe-ped', '–'); setv('pe-sit', '–'); return; }
      const eq = fixos / mc;
      setv('pe-eq', brl(eq)); setv('pe-ped', ticket > 0 ? String(Math.ceil(eq / ticket)) : '–');
      setv('pe-sit', fat >= eq ? `acima em ${brl(fat - eq)}` : `faltam ${brl(eq - fat)}`, fat < eq);
    };
    const ped = () => {
      const u = num($('ped-unit')); const q = Math.max(1, Math.round(num($('ped-qtd'))));
      const p = q >= 30 ? c.descQ30 : q >= 10 ? c.descQ10 : 0;
      const unit = u * (1 - p / 100), tot = unit * q;
      setv('ped-desc', pct(p)); setv('ped-vdesc', brl(unit)); setv('ped-total', brl(tot));
      setv('ped-prox', q < 10 ? `faltam ${10 - q} peças para ${pct(c.descQ10)}` : q < 30 ? `faltam ${30 - q} peças para ${pct(c.descQ30)}` : 'faixa máxima');
      setv('ped-frete', !c.freteGratisAcima ? 'não configurado' : tot >= c.freteGratisAcima ? 'liberado (PAC)' : `faltam ${brl(c.freteGratisAcima - tot)}`);
    };
    const rev = () => {
      const custo = num($('rev-bruto')) + num($('rev-banho')) + num($('rev-outros'));
      const venda = num($('rev-venda')); const qtd = Math.max(1, Math.round(num($('rev-qtd'))));
      const lucro = venda - custo; const mg = venda > 0 ? lucro / venda * 100 : 0;
      setv('rev-custo', brl(custo)); setv('rev-lucro', brl(lucro), lucro < 0); setv('rev-margem', pct(mg), lucro < 0); setv('rev-total', brl(lucro * qtd), lucro < 0);
      const txt = `Simulação Ruah Brutos\nCusto por peça (bruto + banho + embalagem): ${brl(custo)}\nVendendo a ${brl(venda)}, seu lucro é ${brl(lucro)} por peça (${pct(mg)}).\nEm ${qtd} peças: ${brl(lucro * qtd)} de lucro.`;
      $('rev-wa').href = 'https://wa.me/?text=' + encodeURIComponent(txt);
    };
    $('f-fab').addEventListener('input', fab); $('f-pe').addEventListener('input', pe); $('f-ped').addEventListener('input', ped); $('f-rev').addEventListener('input', rev);
    fab(); pe(); ped(); rev();
  }

  // ---------- Contatos ----------
  async function contatos(el, ctx) {
    el.innerHTML = '<p class="pn-help">Carregando contatos…</p>';
    const { leads } = await ctx.api('GET', '/api/leads');
    const counts = leads.reduce((a, l) => (a[l.status] = (a[l.status] || 0) + 1, a), {});
    const opts = ['novo', 'em contato', 'cliente', 'perdido'];
    el.innerHTML = `
      <div class="pn-card">
        <div class="pn-row">
          <h3>Contatos recebidos pelo site</h3>
          <p class="pn-help">${leads.length} no total · ${counts.novo || 0} novos · ${counts.cliente || 0} viraram clientes</p>
        </div>
        ${leads.length ? `<div class="pn-table-wrap"><table class="pn-table">
          <thead><tr><th>Data</th><th>Nome</th><th>Cidade</th><th>Perfil</th><th>Interesse</th><th>Status</th></tr></thead>
          <tbody>${leads.map((l) => `<tr>
            <td>${dt(l.criadoEm)}</td><td>${esc(l.nome)}</td><td>${esc(l.cidade) || '–'}</td><td>${esc(l.perfil)}</td>
            <td class="pn-wrap">${esc(l.msg) || '–'}</td>
            <td><select data-lead="${l.id}" aria-label="Status de ${esc(l.nome)}" data-testid="select-lead-${l.id}">${opts.map((o) => `<option ${o === l.status ? 'selected' : ''}>${o}</option>`).join('')}</select></td>
          </tr>`).join('')}</tbody></table></div>` : '<p class="pn-empty">Nenhum contato ainda. Quando alguém enviar o formulário do site, ele aparece aqui.</p>'}
      </div>`;
    el.querySelectorAll('select[data-lead]').forEach((s) => s.addEventListener('change', async () => {
      try { await ctx.api('PATCH', '/api/leads/' + s.dataset.lead, { status: s.value }); ctx.toast('Status atualizado.'); }
      catch (e) { ctx.toast(e.message, true); }
    }));
  }

  // ---------- Pedidos e fila de produção ----------
  const ST = { aguardando: 'Aguardando aceite', aceito: 'Aguardando sinal', espera: 'Esperando fila', fila: 'Na fila', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado', saldo: 'Saldo pago' };
  let SITE_BASE = null; // endereço usado nos links de pedido enviados ao cliente
  const rastreioUrl = (c) => 'https://rastreamento.correios.com.br/app/index.php?objeto=' + encodeURIComponent(c);
  const waCli = (tel, msg) => { const d = String(tel || '').replace(/\D/g, ''); if (d.length < 10) return ''; return `https://wa.me/${d.length <= 11 ? '55' + d : d}?text=${encodeURIComponent(msg)}`; };
  const dData = (t) => new Date(t).toLocaleDateString('pt-BR');
  const diasAte = (t) => Math.ceil((t - Date.now()) / 86400000);
  function prazoTxt(p) {
    if (!p.prazoEm) return '';
    const d = diasAte(p.prazoEm);
    return d < 0 ? `<span class="neg">Atrasado ${-d} ${-d === 1 ? 'dia' : 'dias'}</span> · prazo era ${dData(p.prazoEm)}` : d === 0 ? `<span class="neg">Prazo vence hoje</span> (${dData(p.prazoEm)})` : `Prazo até ${dData(p.prazoEm)} · faltam ${d} ${d === 1 ? 'dia' : 'dias'}`;
  }
  const MATN = { bruto: 'Bruto', prata: 'Banhado a prata', ouro: 'Banhado a ouro' };
  const OCM = { divergencia: 'Divergência de itens', avaria: 'Avaria no transporte', defeito: 'Defeito de fabricação', troca: 'Troca', atraso: 'Atraso', outro: 'Outro' };
  async function pedidos(el, ctx, filtro) {
    if (!el.querySelector('#ped-root')) el.innerHTML = '<p class="pn-help">Carregando pedidos…</p>';
    const { pedidos: lsPed, fila } = await ctx.api('GET', '/api/pedidos');
    if (SITE_BASE === null) { SITE_BASE = location.origin + location.pathname; try { const tx = (await ctx.api('GET', '/api/textos')).textos || {}; if (/^https?:\/\//.test(tx.siteUrl || '')) SITE_BASE = tx.siteUrl.replace(/\/+$/, '') + '/'; } catch (e) { /* usa o endereço atual */ } }
    const linkPed = (p) => SITE_BASE + '#pedido/' + p.id + '-' + p.chave;
    const c = (v) => brl(v / 100);
    const f = filtro || el.dataset.filtro || 'abertos';
    el.dataset.filtro = f;
    const by = (s) => lsPed.filter((p) => p.status === s);
    const cnt = (s) => by(s).length;
    const abertos = lsPed.filter((p) => !['entregue', 'cancelado'].includes(p.status));
    const ordem = { fila: 0, espera: 1, aceito: 2, aguardando: 3, enviado: 4, entregue: 5, cancelado: 6 };
    let lista = f === 'todos' ? lsPed : f === 'abertos' ? abertos : by(f);
    if (f === 'espera') lista = [...lista].sort((a, b) => a.posFila - b.posFila);
    else if (f === 'fila') lista = [...lista].sort((a, b) => a.prazoEm - b.prazoEm);
    else if (f === 'abertos') lista = [...lista].sort((a, b) => ordem[a.status] - ordem[b.status] || (a.status === 'fila' ? a.prazoEm - b.prazoEm : a.status === 'espera' ? a.posFila - b.posFila : b.criadoEm - a.criadoEm));
    const prod = by('fila').sort((a, b) => a.filaEm - b.filaEm);
    const slots = Array.from({ length: fila.limite }, (_, i) => prod[i]);
    const chips = [['abertos', 'Em aberto', abertos.length], ...['aguardando', 'aceito', 'espera', 'fila', 'enviado', 'entregue', 'cancelado'].map((s) => [s, ST[s], cnt(s)]), ['todos', 'Todos', lsPed.length]];
    el.innerHTML = `<div id="ped-root">
      <section class="pn-card fila" aria-label="Fila de produção">
        <div class="fila__head"><h3>Fila de produção</h3><p data-testid="text-fila-resumo"><strong>${fila.emProducao} de ${fila.limite}</strong> vagas ocupadas · <strong>${fila.esperando}</strong> ${fila.esperando === 1 ? 'pedido esperando' : 'pedidos esperando'} vaga</p></div>
        <ol class="fila__slots">${slots.map((p, i) => p ? `<li class="fila__slot is-on${p.prazoEm < Date.now() ? ' is-late' : ''}"><span>Vaga ${i + 1}</span><strong>${esc(p.ref) || '#' + p.id}</strong><small>${esc(p.nome.split(' ')[0])} · ${diasAte(p.prazoEm) < 0 ? 'atrasado' : 'até ' + dData(p.prazoEm)}</small></li>` : `<li class="fila__slot"><span>Vaga ${i + 1}</span><strong>Livre</strong><small>${fila.esperando ? '' : 'sem pedido esperando'}</small></li>`).join('')}</ol>
        <p class="pn-help">Fluxo: aceitar o pedido (só então o Pix aparece para o cliente), receber o sinal de ${fila.sinalPct}% (o cliente paga por Pix na página do pedido; você confere no extrato e confirma aqui), entrar na fila (máximo de ${fila.limite} em produção), receber o saldo e enviar. Quando um pedido da fila é enviado ou cancelado, o primeiro que pagou o sinal entra automaticamente e ganha o prazo de ${fila.prazoDias} dias úteis. Quem está esperando ainda não tem prazo.</p>
      </section>
      <div class="pn-kpis">
        <div><span>Aguardando aceite</span><strong>${cnt('aguardando')}</strong><small>${c(by('aguardando').reduce((t, p) => t + p.totalCents, 0))} em pedidos novos</small></div>
        <div><span>Aguardando sinal</span><strong>${cnt('aceito')}</strong><small>${c(by('aceito').reduce((t, p) => t + p.sinalCents, 0))} de sinais a receber</small></div>
        <div><span>Esperando fila</span><strong>${cnt('espera')}</strong><small>sinal pago, sem prazo ainda</small></div>
        <div><span>Na fila</span><strong>${cnt('fila')} / ${fila.limite}</strong><small>${prod.filter((p) => p.prazoEm < Date.now()).length} atrasados</small></div>
      </div>
      <div class="pn-chips" role="tablist" aria-label="Filtrar pedidos">${chips.map(([id, n, k]) => `<button type="button" role="tab" data-pf="${id}" aria-selected="${id === f}" data-testid="filtro-pedidos-${id}">${n} <span>${k}</span></button>`).join('')}</div>
      ${lista.length ? `<ul class="ped-list">${lista.map((p) => {
        const ref = esc(p.ref) || '#' + p.id, pn = p.nome.split(' ')[0], saldo = p.saldoCents ?? (p.totalCents - (p.sinalCents || 0)), link = linkPed(p), temPix = !!(p.pagamento && p.pagamento.pix), pagoAviso = p.pagamento && p.pagamento.avisadoEm;
        const msg = {
          aguardando: `Olá, ${pn}. Aqui é da Ruah Semijoias, sobre o seu pedido ${p.ref || '#' + p.id}. Acompanhe pelo site: ${link}`,
          aceito: `Olá, ${pn}. Seu pedido ${p.ref || '#' + p.id} da Ruah Semijoias foi aceito. Total: ${c(p.totalCents)}. Para entrar na fila de produção, o sinal é de ${fila.sinalPct}%: ${c(p.sinalCents)}. ${temPix ? 'Pague por Pix e acompanhe o pedido nesta página: ' + link : 'Acompanhe o pedido nesta página: ' + link + ' Os dados de pagamento eu envio por aqui.'} O prazo de ${fila.prazoDias} dias úteis começa quando o pedido entra na fila.`,
          espera: `Olá, ${pn}. Recebemos o sinal do pedido ${p.ref || '#' + p.id}. Ele está na posição ${p.posFila} da espera e entra na fila de produção assim que abrir uma vaga. Aviso você quando entrar. Acompanhe: ${link}`,
          fila: `Olá, ${pn}. Seu pedido ${p.ref || '#' + p.id} entrou na fila de produção. Prazo até ${p.prazoEm ? dData(p.prazoEm) : ''}. ${p.saldoEm ? 'Saldo já recebido.' : `Saldo para o envio${p.freteCents ? ', com o frete' : ''}: ${c(saldo)}. ${temPix ? 'Pague por Pix nesta página: ' : 'Acompanhe: '}${link}`}`,
          enviado: `Olá, ${pn}. Seu pedido ${p.ref || '#' + p.id} da Ruah Semijoias foi enviado.${p.rastreio ? ` Código de rastreio: ${p.rastreio} (${rastreioUrl(p.rastreio)})` : ''} Acompanhe: ${link}`,
        }[p.status] || `Olá, ${pn}. Aqui é da Ruah Semijoias, sobre o seu pedido ${p.ref || '#' + p.id}.`;
        const tel = waCli(p.telefone, msg);
        const btn = (st, txt, extra = '') => `<button class="btn btn--sm btn--primary" type="button" data-go="${p.id}" data-st="${st}" ${extra} data-testid="button-pedido-${p.id}-${st}">${txt}</button>`;
        let acts = '';
        if (p.status === 'aguardando') acts = btn('aceito', 'Aceitar pedido');
        if (p.status === 'aceito') acts = btn('espera', `Confirmar sinal de ${fila.sinalPct}% (${c(p.sinalCents)})`) + `<button class="pn-btn" type="button" data-go="${p.id}" data-st="aguardando">Desfazer aceite</button>`;
        if (p.status === 'fila') acts = (p.saldoEm ? '' : `<button class="btn btn--sm btn--primary" type="button" data-saldo="${p.id}" data-testid="button-pedido-${p.id}-saldo">Confirmar saldo (${c(saldo)})</button>`) + btn('enviado', 'Marcar como enviado', p.saldoEm ? '' : 'disabled title="Confirme o saldo antes de enviar"');
        if (p.status === 'enviado') acts = btn('entregue', 'Marcar como entregue');
        const pag = p.status === 'aguardando' ? `Sinal de ${fila.sinalPct}%: ${c(p.sinalCents)}. O Pix aparece para o cliente quando você aceitar o pedido.`
          : p.status === 'cancelado' || p.status === 'aceito' ? `Sinal: ${c(p.sinalCents)} · ${p.sinalEm ? 'pago em ' + dt(p.sinalEm) : 'pendente'}`
          : `Sinal ${c(p.sinalCents)} pago${p.sinalEm ? ' em ' + dt(p.sinalEm) : ''}${p.freteCents ? ' · Frete ' + c(p.freteCents) : ''} · Saldo ${c(saldo)} ${p.saldoEm ? 'pago em ' + dt(p.saldoEm) : '<strong>pendente</strong>'}`;
        const filaTxt = p.status === 'espera' ? `<p class="ped__fila">Posição <strong>${p.posFila}</strong> na espera · ainda sem prazo, entra na fila quando abrir uma vaga</p>`
          : p.status === 'fila' ? `<p class="ped__fila${p.prazoEm < Date.now() ? ' is-late' : ''}">Na fila desde ${dt(p.filaEm)} · ${prazoTxt(p)}</p>` : '';
        return `<li class="ped ped--${p.status}" data-testid="pedido-${p.id}">
          <div class="ped__head"><div><strong>${ref}</strong> <span class="ped__st">${ST[p.status] || p.status}</span><br><small>Recebido em ${dt(p.criadoEm)}</small></div><strong class="ped__tot">${c(p.totalCents)}</strong></div>
          ${filaTxt}
          <p class="ped__pag">${pag}</p>
          ${pagoAviso ? `<p class="ped__aviso" data-testid="aviso-pix-${p.id}">O cliente informou o pagamento do ${p.pagamento.tipo} por Pix em ${dt(pagoAviso)}${p.pagamento.comprovantes ? ' e enviou comprovante' : ''}. Confira no extrato do banco antes de confirmar.</p>` : ''}
          ${(p.comprovantes || []).length ? `<p class="ped__comp">Comprovantes: ${p.comprovantes.map((x, i) => `<button class="pn-btn" type="button" data-comp="${esc(x.arq)}" data-testid="button-comprovante-${p.id}-${i}">${x.tipo} · ${dt(x.em)}</button>`).join(' ')}</p>` : ''}
          <p class="ped__cli"><strong>${esc(p.nome)}</strong> · ${esc(p.telefone) || 'sem telefone'} · ${esc(p.cidade) || 'cidade não informada'}${p.cep ? ' · CEP ' + esc(p.cep) : ''}${p.entrega ? '<br>Entrega: ' + esc(p.entrega) : ''}${p.email ? ' · ' + esc(p.email) : ''}${p.documento ? ' · CPF/CNPJ ' + esc(p.documento) : ''}${p.endereco ? '<br>Endereço: ' + esc(p.endereco) : ''}${p.userId ? ' · <small>conta cadastrada</small>' : ''}${p.obs ? `<br><small>Obs.: ${esc(p.obs)}</small>` : ''}</p>
          <details><summary>${p.itens.reduce((t, i) => t + i.q, 0)} peças · ${p.itens.length} ${p.itens.length === 1 ? 'item' : 'itens'}</summary><ul class="pn-itens">${p.itens.map((i) => `<li>${i.q} × ${esc(i.n)}${i.sku ? ` [${esc(i.sku)}]` : ''}${i.v ? ` (${esc(i.v)})` : ''} · ${c(i.p)}${i.desc ? ` (−${i.desc}%)` : ''} = ${c(i.p * i.q)}</li>`).join('')}</ul></details>
          ${p.rastreio ? `<p class="ped__rastreio">Rastreio: <a class="pn-link" href="${rastreioUrl(p.rastreio)}" target="_blank" rel="noopener">${esc(p.rastreio)}</a>${p.transportadora ? ' · ' + esc(p.transportadora) : ''}</p>` : ''}
          ${p.status === 'fila' ? `<div class="ped__track"><label>Código de rastreio<input data-rastreio="${p.id}" value="${esc(p.rastreio || '')}" placeholder="Ex.: AA123456789BR" autocomplete="off" data-testid="input-rastreio-${p.id}"></label><label>Transportadora<select data-transp="${p.id}"><option>Correios</option><option>Transportadora</option><option>Motoboy</option><option>Retirada</option></select></label></div>` : ''}
          ${['aguardando', 'aceito', 'espera'].includes(p.status) || (p.status === 'fila' && !p.saldoEm) ? `<div class="ped__track"><label>Frete confirmado (R$), entra no saldo<input type="number" min="0" step="0.01" inputmode="decimal" data-frete="${p.id}" value="${p.freteCents ? (p.freteCents / 100).toFixed(2) : ''}" placeholder="0,00" data-testid="input-frete-${p.id}"></label><button class="pn-btn" type="button" data-fretebtn="${p.id}" data-testid="button-frete-${p.id}">Salvar frete</button></div>` : ''}
          <div class="ped__acts">
            ${acts}
            ${tel ? `<a class="btn btn--sm btn--line" href="${tel}" target="_blank" rel="noopener" data-testid="link-wa-cliente-${p.id}">${p.pagamento ? 'Enviar link de pagamento' : 'WhatsApp do cliente'}</a>` : ''}
            <button class="pn-btn" type="button" data-link="${esc(link)}" data-testid="button-link-${p.id}">Copiar link do pedido</button>
            <a class="pn-btn" href="#nota/${p.id}-${p.chave}" data-testid="link-nota-${p.id}">Prévia da nota</a>
            ${!['cancelado', 'entregue', 'enviado'].includes(p.status) ? `<button class="pn-btn" type="button" data-go="${p.id}" data-st="cancelado" data-testid="button-pedido-${p.id}-cancelar">Cancelar pedido</button>` : ''}
            ${p.status === 'cancelado' ? `<button class="pn-btn" type="button" data-go="${p.id}" data-st="aguardando">Reabrir</button>` : ''}
          </div>
          ${(p.ocorrencias || []).length ? `<ul class="ped__oc">${p.ocorrencias.map((o, i) => `<li class="${o.resolvida ? 'is-dim' : ''}"><strong>${OCM[o.motivo] || o.motivo}</strong> · ${esc(o.desc)} <small>${dt(o.em)} · ${esc(o.por)}</small> ${o.resolvida ? '<small>· resolvida</small>' : `<button class="pn-btn" type="button" data-ocres="${p.id}" data-i="${i}">Marcar resolvida</button>`}</li>`).join('')}</ul>` : ''}
          ${['enviado', 'entregue', 'fila', 'espera'].includes(p.status) ? `<details class="ped__ocf"><summary>Registrar ocorrência</summary><div class="ped__track"><label>Motivo<select data-ocm="${p.id}">${Object.entries(OCM).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label><label>Descrição<input data-ocd="${p.id}" maxlength="400" placeholder="O que aconteceu e o que foi combinado"></label></div><button class="pn-btn" type="button" data-oc="${p.id}" data-testid="button-ocorrencia-${p.id}">Salvar ocorrência</button></details>` : ''}
          ${(p.emails || []).length ? `<p class="ped__mail" data-testid="text-emails-${p.id}">E-mails ao cliente: ${p.emails.slice(-4).map((e) => `${ST[e.s] || e.s} ${dt(e.em)} ${e.ok === false ? '<span class="neg">(falhou)</span>' : e.ok ? '(enviado)' : '(enviando)'}`).join(' · ')}</p>` : ''}
          ${p.hist && p.hist.length > 1 ? `<p class="ped__hist">${p.hist.map((h) => `${ST[h.s] || h.s} ${dt(h.em)} (${esc(h.por)})`).join(' → ')}</p>` : ''}
        </li>`;
      }).join('')}</ul>` : '<p class="pn-empty">Nenhum pedido neste filtro.</p>'}
    </div>`;
    const avisar = (x, st) => {
      const extra = x.entrou && x.entrou.length ? ` Entrou na fila: ${x.entrou.join(', ')}.` : '';
      ctx.toast((x.aviso ? x.aviso + ' ' : '') + (st ? `Pedido atualizado: ${ST[st]}.` : 'Saldo confirmado.') + extra, !!x.aviso);
    };
    el.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', async () => {
      ctx.toast(await copiarTexto(b.dataset.link) ? 'Link do pedido copiado.' : 'Não foi possível copiar. Link: ' + b.dataset.link, false);
    }));
    el.querySelectorAll('[data-fretebtn]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.fretebtn, v = el.querySelector(`[data-frete="${id}"]`).value;
      try { await ctx.api('PATCH', '/api/pedidos/' + id, { frete: v === '' ? 0 : v }); ctx.toast('Frete salvo. O saldo do pedido foi recalculado.'); await pedidos(el, ctx); } catch (e) { ctx.toast(e.message, true); }
    }));
    el.querySelectorAll('[data-pf]').forEach((b) => b.addEventListener('click', () => pedidos(el, ctx, b.dataset.pf)));
    el.querySelectorAll('[data-comp]').forEach((b) => b.addEventListener('click', async () => {
      const w = window.open('', '_blank');
      try {
        const base = window.__ruahApiBase ? window.__ruahApiBase() : '', tok = window.__ruahToken ? window.__ruahToken() : '';
        const r = await fetch(base + '/api/comprovante/' + encodeURIComponent(b.dataset.comp), { headers: { Authorization: 'Bearer ' + tok } });
        if (!r.ok) throw new Error('Não foi possível abrir o comprovante.');
        const url = URL.createObjectURL(await r.blob());
        if (w) w.location.href = url; else location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (e) { if (w) w.close(); ctx.toast(e.message, true); }
    }));
    el.querySelectorAll('[data-oc]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.oc, desc = el.querySelector(`[data-ocd="${id}"]`).value.trim();
      if (!desc) { ctx.toast('Descreva a ocorrência.', true); return; }
      try { await ctx.api('PATCH', '/api/pedidos/' + id, { ocorrencia: { motivo: el.querySelector(`[data-ocm="${id}"]`).value, desc } }); ctx.toast('Ocorrência registrada.'); await pedidos(el, ctx); } catch (e) { ctx.toast(e.message, true); }
    }));
    el.querySelectorAll('[data-ocres]').forEach((b) => b.addEventListener('click', async () => {
      try { await ctx.api('PATCH', '/api/pedidos/' + b.dataset.ocres, { resolverOcorrencia: +b.dataset.i }); ctx.toast('Ocorrência resolvida.'); await pedidos(el, ctx); } catch (e) { ctx.toast(e.message, true); }
    }));
    el.querySelectorAll('[data-saldo]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await perguntar('Confirma que o saldo já está no extrato do banco?', 'Confirmar saldo'))) return;
      b.disabled = true;
      try { const x = await ctx.api('PATCH', '/api/pedidos/' + b.dataset.saldo, { saldo: true }); avisar(x); await pedidos(el, ctx); }
      catch (e) { ctx.toast(e.message, true); b.disabled = false; }
    }));
    el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.go, st = b.dataset.st;
      if (st === 'cancelado' && !(await perguntar('Cancelar este pedido? Se já houve baixa, as peças voltam para o estoque. Se ele estava na fila, a vaga passa para o próximo. O cliente recebe um aviso.', 'Cancelar pedido', true))) return;
      if (st === 'espera' && !(await perguntar('Confirma que o sinal já está no extrato do banco? O estoque será baixado e o pedido entra na fila se houver vaga.', 'Confirmar sinal'))) return;
      const body = { status: st };
      const r = el.querySelector(`[data-rastreio="${id}"]`);
      if (r) { body.rastreio = r.value.trim(); body.transportadora = el.querySelector(`[data-transp="${id}"]`).value; }
      if (st === 'enviado' && !body.rastreio && body.transportadora !== 'Retirada' && body.transportadora !== 'Motoboy') { ctx.toast('Informe o código de rastreio.', true); r && r.focus(); return; }
      if (st === 'enviado' && !body.rastreio) body.rastreio = body.transportadora === 'Retirada' ? 'RETIRADA' : 'MOTOBOY';
      b.disabled = true;
      try { const x = await ctx.api('PATCH', '/api/pedidos/' + id, body); avisar(x, st); await pedidos(el, ctx); }
      catch (e) { ctx.toast(e.message, true); b.disabled = false; }
    }));
  }

  // ---------- Produtos e estoque ----------
  let CATBASE = null;
  async function carregarProdutos(ctx) {
    if (!CATBASE) CATBASE = await fetch('catalogo.json').then((r) => r.json());
    const r = await ctx.api('GET', '/api/produtos');
    const tipos = Object.fromEntries(CATBASE.tipos.map((t) => [t.id, t.nome]));
    const lista = [...r.novos.map((n) => ({ ...n, _novo: true, _o: n, _extras: (n.v || []).map((v) => ({ ...v })) })), ...CATBASE.produtos.map((p) => {
      const o = r.ov[p.s] || {};
      return { ...p, img: (o.img && o.img.length) ? o.img : p.img, _extras: (o.vx || []).map((v) => ({ ...v })), sku: o.sku || p.sku, mat: o.mat || p.mat || 'bruto', p: o.preco || p.p, v: [...(p.v || []), ...(o.vx || [])].map((v) => ({ ...v, p: (o.pv && o.pv[v.k]) || v.p })), est: o.est, ev: o.ev, fv: o.fv || {}, alerta: o.alerta, custo: o.custo, ativo: o.ativo !== false, peso: o.peso || (p.esp && p.esp.peso) || '', medidas: o.medidas || (p.esp && p.esp.medidas) || '', material: o.material || '', vid: o.vid || p.vid || '', _o: o, _precoOv: !!o.preco };
    })];
    for (const p of lista) {
      p._tipo = tipos[p.t] || p.t;
      p._img = p.img && p.img[0] ? (p.img[0].startsWith('api/') ? (window.__ruahApiBase ? window.__ruahApiBase() : '') + '/' + p.img[0] : p.img[0]) : '';
      const vals = p.v && p.v.length ? p.v.map((v) => (p.ev && p.ev[v.k] !== undefined ? p.ev[v.k] : null)) : [p.est === undefined ? null : p.est];
      p._ctrl = vals.some((x) => x !== null && x !== undefined);
      p._estq = p._ctrl ? vals.reduce((t, x) => t + (x || 0), 0) : null;
      p._repor = p._ctrl && p.alerta !== null && p.alerta !== undefined && vals.some((x) => x !== null && x !== undefined && x <= p.alerta);
      p._baixas = p.v && p.v.length && p._repor ? p.v.filter((v) => p.ev && p.ev[v.k] !== undefined && p.ev[v.k] <= p.alerta).map((v) => v.t) : [];
      p._falta = p.v && p.v.length ? p.v.filter((v) => p.fv && p.fv[v.k]).map((v) => v.t) : [];
      p._kw = (p.n + ' ' + p.sku).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    }
    return { lista, podeCusto: r.podeCusto, tipos };
  }
  async function produtos(el, ctx) {
    el.innerHTML = '<p class="pn-help">Carregando produtos…</p>';
    let { lista, podeCusto, tipos } = await carregarProdutos(ctx);
    const cfg = ctx.config; const dono = ctx.user.role === 'dono' || ctx.user.role === 'dono2';
    const st = { q: '', f: 'todos', n: 50 };
    const c = (v) => (v == null ? '–' : brl(v / 100));
    const sugerido = (custo) => { const den = 1 - cfg.despVar / 100 - cfg.margemLiq / 100; return custo && den > 0 ? Math.round(custo / den) : null; };
    const draw = () => {
      const k = st.q.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const F = { todos: () => true, repor: (p) => p._repor, esgotados: (p) => p._ctrl && p._estq <= 0, faltas: (p) => p._falta.length > 0, semestoque: (p) => !p._ctrl, semcusto: (p) => p.custo == null, ocultos: (p) => !p.ativo, novos: (p) => p._novo, prata: (p) => p.mat === 'prata', ouro: (p) => p.mat === 'ouro', pronta: (p) => !!p.pe, encomenda: (p) => !p.pe };
      const r = lista.filter((p) => F[st.f](p) && (!k || p._kw.includes(k)));
      const repor = lista.filter((p) => p._repor).length;
      el.innerHTML = `
        <div class="pn-kpis">
          <div><span>Produtos</span><strong>${lista.length}</strong><small>${lista.filter((p) => !p.ativo).length} ocultos do site</small></div>
          <div><span>Com estoque controlado</span><strong>${lista.filter((p) => p._ctrl).length}</strong><small>os demais aparecem sem contagem</small></div>
          <div class="${repor ? 'is-alert' : ''}"><span>Para repor</span><strong>${repor}</strong><small>no alerta de reposição ou abaixo</small></div>
          ${podeCusto ? `<div><span>Sem custo cadastrado</span><strong>${lista.filter((p) => p.custo == null).length}</strong><small>necessário para o lucro real</small></div>` : ''}
        </div>
        <div class="pn-toolbar">
          <label class="cat-search"><span class="sr">Buscar produto</span><input type="search" id="pq" placeholder="Buscar por nome ou SKU" value="${esc(st.q)}" data-testid="input-busca-produto"></label>
          <select id="pf" aria-label="Filtrar produtos" data-testid="select-filtro-produto">${[['todos', 'Todos'], ['repor', 'Para repor'], ['esgotados', 'Esgotados'], ['faltas', 'Com cor em falta'], ['semestoque', 'Sem estoque controlado'], ...(podeCusto ? [['semcusto', 'Sem custo']] : []), ['ocultos', 'Ocultos do site'], ['novos', 'Cadastrados no painel'], ['pronta', 'Só pronta entrega'], ['encomenda', 'Só sob encomenda'], ['prata', 'Banhado a prata'], ['ouro', 'Banhado a ouro']].map(([v, n]) => `<option value="${v}" ${v === st.f ? 'selected' : ''}>${n}</option>`).join('')}</select>
          ${dono ? '<button class="btn btn--sm btn--primary" type="button" id="pnovo" data-testid="button-novo-produto">Novo produto</button>' : ''}
        </div>
        <p class="pn-help">${r.length} ${r.length === 1 ? 'produto' : 'produtos'}. Toque em Editar para ajustar SKU, ${podeCusto ? 'custo, preço, ' : ''}estoque, alerta de reposição e especificações. Estoque em branco significa que a peça não tem contagem controlada.</p>
        <div class="pn-table-wrap"><table class="pn-table pn-table--prod">
          <thead><tr><th></th><th>SKU</th><th>Produto</th><th>Preço atacado</th>${podeCusto ? '<th>Custo</th><th>Margem</th>' : ''}<th>Estoque</th><th>Alerta</th><th></th></tr></thead>
          <tbody>${r.slice(0, st.n).map((p) => {
            const preco = p.v && p.v.length ? Math.min(...p.v.map((v) => v.p)) : p.p;
            const mg = p.custo != null && preco ? Math.round((1 - p.custo / preco) * 100) : null;
            return `<tr class="${p.ativo ? '' : 'is-off'}">
              <td>${p._img ? `<img src="${esc(p._img)}" alt="" width="44" height="44" loading="lazy" class="pn-thumb">` : ''}</td>
              <td><code>${esc(p.sku)}</code></td>
              <td class="pn-wrap"><strong>${esc(p.n)}</strong><br><small>${esc(p._tipo)} · ${MATN[p.mat] || 'Bruto'} · ${p.pe ? 'Pronta entrega' : 'Sob encomenda'}${p.v && p.v.length ? ` · ${p.v.length} variações` : ''}${p.ativo ? '' : ' · oculto'}</small>${p._falta.length ? `<br><span class="pn-tag pn-tag--alert">Em falta</span> <small>${esc(p._falta.slice(0, 4).join(', '))}${p._falta.length > 4 ? ' +' + (p._falta.length - 4) : ''}</small>` : ''}</td>
              <td>${p.v && p.v.length && new Set(p.v.map((v) => v.p)).size > 1 ? 'a partir de ' : ''}${c(preco)}</td>
              ${podeCusto ? `<td>${c(p.custo)}</td><td>${mg == null ? '–' : `<span class="${mg < cfg.margemLiq ? 'neg' : ''}">${mg}%</span>`}</td>` : ''}
              <td>${p._ctrl ? `<strong class="${p._estq <= 0 ? 'neg' : ''}">${p._estq}</strong>` : '<small>não controlado</small>'}</td>
              <td>${p._repor ? `<span class="pn-tag pn-tag--alert">Repor</span>${p._baixas.length ? `<br><small>${esc(p._baixas.slice(0, 3).join(', '))}${p._baixas.length > 3 ? '…' : ''}</small>` : ''}` : p.alerta != null ? p.alerta : '–'}</td>
              <td><button class="pn-btn" type="button" data-edit="${esc(p.s)}" data-testid="button-editar-${esc(p.s)}">Editar</button></td>
            </tr>`;
          }).join('')}</tbody></table></div>
        ${r.length > st.n ? `<div class="cat-more"><button class="btn btn--line btn--sm" type="button" id="pmais">Mostrar mais (${r.length - st.n})</button></div>` : ''}
        <dialog class="pn-dialog" id="pdlg"></dialog>`;
      const q = el.querySelector('#pq'); let t;
      q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { st.q = q.value; st.n = 50; draw(); const nq = el.querySelector('#pq'); nq.focus(); nq.setSelectionRange(nq.value.length, nq.value.length); }, 250); });
      el.querySelector('#pf').addEventListener('change', (e) => { st.f = e.target.value; st.n = 50; draw(); });
      const m = el.querySelector('#pmais'); if (m) m.addEventListener('click', () => { st.n += 100; draw(); });
      el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => editar(lista.find((p) => p.s === b.dataset.edit))));
      const nv = el.querySelector('#pnovo'); if (nv) nv.addEventListener('click', novo);
    };
    const recarregar = async () => { ({ lista } = await carregarProdutos(ctx)); draw(); };
    const inp = (name, label, val, extra = '') => `<label>${label}<input name="${name}" value="${esc(val ?? '')}" ${extra}></label>`;
    const real = (v) => (v == null ? '' : (v / 100).toFixed(2).replace('.', ','));
    function editar(p) {
      const d = el.querySelector('#pdlg');
      const temVar = p.v && p.v.length;
      d.innerHTML = `<form method="dialog" class="pn-form pn-form--dlg" id="fedit">
        <div class="pn-dialog__head"><h3>${esc(p.n)}</h3><button class="modal__close" type="button" data-x aria-label="Fechar">×</button></div>
        <p class="pn-help">${esc(p._tipo)} · ${p.pe ? 'Pronta entrega' : 'Sob encomenda'}${p.min > 1 ? ' · mínimo ' + p.min : ''}${p.atualizadoPor || (p._o && p._o.atualizadoPor) ? ' · última alteração por ' + esc(p.atualizadoPor || p._o.atualizadoPor) : ''}</p>
        <fieldset><legend>Identificação</legend>
          ${inp('sku', 'SKU', p.sku, 'maxlength="30" required data-testid="input-edit-sku"')}
          <label>Material<select name="mat"><option value="bruto" ${!p.mat || p.mat === 'bruto' ? 'selected' : ''}>Bruto (sem banho)</option><option value="prata" ${p.mat === 'prata' ? 'selected' : ''}>Banhado a prata</option><option value="ouro" ${p.mat === 'ouro' ? 'selected' : ''}>Banhado a ouro</option></select></label>
        </fieldset>
        ${podeCusto ? `<fieldset><legend>Custo e preço</legend>
          ${inp('custo', 'Custo no bruto por peça (R$)', real(p.custo), 'inputmode="decimal" placeholder="Ex.: 1,20" data-testid="input-edit-custo"')}
          ${temVar ? '<p class="pn-help pn-span">Preço de atacado por variação logo abaixo, em Estoque e preço por variação.</p>' : inp('preco', 'Preço de atacado (R$)', real(p.p), 'inputmode="decimal" data-testid="input-edit-preco"')}
          <p class="pn-help pn-span" id="sug"></p>
        </fieldset>` : ''}
        <fieldset><legend>${temVar ? 'Estoque e preço por variação' : 'Estoque'}</legend>
          ${temVar ? `<div class="pn-vars pn-span"><div class="pn-var pn-var--h"><span>Cor / variação</span><span>Estoque</span><span>Em falta</span>${podeCusto ? '<span>Preço (R$)</span>' : ''}</div>${p.v.map((v) => `<div class="pn-var"><span>${esc(v.t)}</span><input name="ev_${esc(v.k)}" inputmode="numeric" placeholder="estoque" value="${p.ev && p.ev[v.k] !== undefined ? p.ev[v.k] : ''}" aria-label="Estoque de ${esc(v.t)}"><label class="pn-falta"><input type="checkbox" name="fv_${esc(v.k)}" ${p.fv && p.fv[v.k] ? 'checked' : ''} aria-label="Marcar ${esc(v.t)} em falta" data-testid="check-falta-${esc(v.k)}"><span>Em falta</span></label>${podeCusto ? `<input name="pv_${esc(v.k)}" inputmode="decimal" value="${real(v.p)}" aria-label="Preço de ${esc(v.t)}">` : ''}</div>`).join('')}</div>`
            : inp('est', 'Estoque atual (peças)', p.est ?? '', 'inputmode="numeric" placeholder="em branco = não controlar" data-testid="input-edit-estoque"')}
          ${inp('alerta', 'Alerta de reposição (avisar quando chegar a)', p.alerta ?? '', 'inputmode="numeric" placeholder="Ex.: 10" data-testid="input-edit-alerta"')}
        </fieldset>
        ${dono ? `<fieldset class="pn-fx" id="fx-fotos"><legend>Fotos da peça</legend><div class="pn-fotos pn-span" id="fx-grade"></div>
          <label class="pn-span">Adicionar fotos<input type="file" id="fx-add" accept="image/jpeg,image/png,image/webp" multiple data-testid="input-edit-fotos"></label>
          <p class="pn-help pn-span">A primeira foto é a principal do catálogo. Use Tornar principal ou Remover em cada foto.</p></fieldset>
        <fieldset class="pn-fx" id="fx-cores"><legend>Cores da peça</legend>
          <div class="pn-span" id="fx-ex"></div><div class="pn-span" id="fx-nv"></div>
          ${temVar ? '' : `<label class="pn-span" id="fx-atual" hidden>Nome da cor atual (a peça vira a primeira cor)<input name="corAtual" placeholder="Ex.: Dourado" maxlength="80"></label>`}
          <button class="pn-btn pn-span" type="button" id="fx-nova" data-testid="button-nova-cor">Adicionar outra cor</button>
          <p class="pn-help pn-span">Cada cor nova pode ter nome, preço, estoque e foto própria. Depois de salvar, marque Em falta ou ajuste o estoque na lista de variações.</p></fieldset>` : ''}
        <fieldset><legend>Especificações técnicas</legend>
          ${inp('peso', 'Peso', p.peso, 'placeholder="Ex.: 1,6 g"')}
          ${inp('medidas', 'Medidas', p.medidas, 'placeholder="Ex.: 10 mm x 13 mm"')}
          ${inp('material', 'Material base (texto)', p.material, 'placeholder="Liga metálica de baixa fusão, sem banho"')}
          ${inp('vid', 'Vídeo (link do YouTube ou .mp4)', p.vid ? p.vid.replace('https://www.youtube.com/embed/', 'https://youtu.be/').replace(/\?.*$/, '') : '', 'placeholder="https://youtu.be/…"')}
        </fieldset>
        <label class="pn-check pn-check--inline"><input type="checkbox" name="oculto" ${p.ativo ? '' : 'checked'}><span><strong>Ocultar do site</strong>A peça some do catálogo, mas continua aqui.</span></label>
        <p class="auth-err" role="alert" hidden></p>
        <div class="pn-actions"><button class="btn btn--primary" type="submit" data-testid="button-salvar-produto">Salvar</button>${p._novo && dono ? '<button class="pn-btn" type="button" data-del>Excluir produto</button>' : ''}</div>
      </form>`;
      const f = d.querySelector('form');
      const sug = d.querySelector('#sug');
      const upd = () => { if (!sug) return; const cc = Math.round(parseFloat(String(f.custo.value).replace(',', '.')) * 100); const s = sugerido(cc); sug.textContent = s ? `Preço sugerido pela fórmula do Guia Financeiro (despesas ${cfg.despVar}% + margem ${cfg.margemLiq}%): ${brl(s / 100)}` : 'Informe o custo para ver o preço sugerido.'; };
      if (f.custo) { f.custo.addEventListener('input', upd); upd(); }
      d.querySelector('[data-x]').addEventListener('click', () => d.close());
      const del = d.querySelector('[data-del]');
      if (del) del.addEventListener('click', async () => { if (!(await perguntar('Excluir este produto?', 'Excluir', true))) return; try { await ctx.api('DELETE', '/api/produtos/' + p.s); d.close(); ctx.toast('Produto excluído.'); recarregar(); } catch (e) { ctx.toast(e.message, true); } });
      const ab = window.__ruahApiBase ? window.__ruahApiBase() : '';
      const url = (x) => (String(x).startsWith('api/') ? ab + '/' + x : x);
      let fotos = (p.img || []).slice(), fotosMudou = false, ex = (p._extras || []).map((v) => ({ ...v })), nv = [], exMudou = false;
      const gFotos = d.querySelector('#fx-grade'), gEx = d.querySelector('#fx-ex'), gNv = d.querySelector('#fx-nv');
      const drawFotos = () => {
        if (!gFotos) return;
        gFotos.innerHTML = fotos.map((x, i) => `<figure class="pn-foto"><img src="${esc(String(x).startsWith('data:') ? x : url(x))}" alt="Foto ${i + 1}" loading="lazy"><figcaption>${i === 0 ? '<strong>Principal</strong>' : `<button type="button" class="pn-btn" data-fp="${i}">Tornar principal</button>`}<button type="button" class="pn-btn" data-fr="${i}">Remover</button></figcaption></figure>`).join('');
      };
      const drawCores = () => {
        if (!gEx) return;
        gEx.innerHTML = ex.length ? '<p class="pn-help">Cores adicionadas pelo painel</p>' + ex.map((v, i) => `<div class="pn-cor"><input data-ex-t="${i}" value="${esc(v.t)}" maxlength="80" aria-label="Nome da cor"><label class="pn-cor__foto">${v._foto || v.i ? `<img src="${esc(v._foto || url(v.i))}" alt="" width="36" height="36">` : ''}<input type="file" data-ex-f="${i}" accept="image/jpeg,image/png,image/webp" aria-label="Trocar foto da cor"></label><button type="button" class="pn-btn" data-ex-r="${i}">Remover cor</button></div>`).join('') : '';
        gNv.innerHTML = nv.map((v, i) => `<div class="pn-cor pn-cor--novo"><input data-nv-t="${i}" value="${esc(v.t)}" placeholder="Nome da cor" maxlength="80" aria-label="Nome da nova cor" data-testid="input-nova-cor-nome-${i}"><input data-nv-p="${i}" value="${esc(v.p)}" inputmode="decimal" placeholder="Preço (R$)" aria-label="Preço da nova cor"><input data-nv-e="${i}" value="${esc(v.est)}" inputmode="numeric" placeholder="Estoque" aria-label="Estoque da nova cor"><label class="pn-cor__foto">${v.foto ? `<img src="${esc(v.foto)}" alt="" width="36" height="36">` : ''}<input type="file" data-nv-f="${i}" accept="image/jpeg,image/png,image/webp" aria-label="Foto da nova cor"></label><button type="button" class="pn-btn" data-nv-r="${i}">Descartar</button></div>`).join('');
        const at = d.querySelector('#fx-atual'); if (at) at.hidden = !(nv.length && !ex.length);
      };
      drawFotos(); drawCores();
      if (gFotos) {
        gFotos.addEventListener('click', (e) => {
          const bp = e.target.closest('[data-fp]'), br = e.target.closest('[data-fr]');
          if (bp) { const i = +bp.dataset.fp; fotos.unshift(...fotos.splice(i, 1)); fotosMudou = true; drawFotos(); }
          if (br) { if (fotos.length <= 1) { ctx.toast('A peça precisa ter pelo menos uma foto.', true); return; } fotos.splice(+br.dataset.fr, 1); fotosMudou = true; drawFotos(); }
        });
        d.querySelector('#fx-add').addEventListener('change', async (e) => {
          try { for (const fl of [...e.target.files].slice(0, 6)) { if (fotos.length >= 12) break; fotos.push(await reduzir(fl)); } fotosMudou = true; drawFotos(); } catch (x) { ctx.toast('Não foi possível ler a foto.', true); }
          e.target.value = '';
        });
        d.querySelector('#fx-nova').addEventListener('click', () => { nv.push({ t: '', p: '', est: '', foto: '' }); drawCores(); const l = gNv.querySelector('.pn-cor:last-child input'); if (l) l.focus(); });
        d.querySelector('#fx-cores').addEventListener('input', (e) => {
          const t = e.target;
          if (t.dataset.exT !== undefined) { ex[+t.dataset.exT].t = t.value; exMudou = true; }
          if (t.dataset.nvT !== undefined) nv[+t.dataset.nvT].t = t.value;
          if (t.dataset.nvP !== undefined) nv[+t.dataset.nvP].p = t.value;
          if (t.dataset.nvE !== undefined) nv[+t.dataset.nvE].est = t.value;
        });
        d.querySelector('#fx-cores').addEventListener('change', async (e) => {
          const t = e.target; if (t.type !== 'file' || !t.files[0]) return;
          try {
            const du = await reduzir(t.files[0]);
            if (t.dataset.exF !== undefined) { ex[+t.dataset.exF]._foto = du; exMudou = true; }
            if (t.dataset.nvF !== undefined) nv[+t.dataset.nvF].foto = du;
            drawCores();
          } catch (x) { ctx.toast('Não foi possível ler a foto.', true); }
        });
        d.querySelector('#fx-cores').addEventListener('click', (e) => {
          const r = e.target.closest('[data-ex-r]'), n = e.target.closest('[data-nv-r]');
          if (r) { ex.splice(+r.dataset.exR, 1); exMudou = true; drawCores(); }
          if (n) { nv.splice(+n.dataset.nvR, 1); drawCores(); }
        });
      }
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = f.querySelector('.auth-err'); err.hidden = true;
        const fd = Object.fromEntries(new FormData(f));
        const body = { sku: fd.sku, mat: fd.mat, alerta: fd.alerta, peso: fd.peso, medidas: fd.medidas, material: fd.material, vid: fd.vid, ativo: !fd.oculto };
        const n = (v) => String(v || '').replace(',', '.');
        if (podeCusto) { body.custo = n(fd.custo); if (!temVar) body.preco = n(fd.preco); }
        if (temVar) { body.falta = {}; for (const v of p.v) if (fd['fv_' + v.k]) body.falta[v.k] = true; }
        if (temVar) { body.ev = {}; body.pv = {}; for (const v of p.v) { body.ev[v.k] = fd['ev_' + v.k]; if (podeCusto) body.pv[v.k] = n(fd['pv_' + v.k]); } if (!podeCusto) delete body.pv; }
        else body.est = fd.est;
        if (dono) {
          const n2 = (v) => String(v || '').replace(',', '.');
          if (fotosMudou) body.imgs = fotos;
          if (exMudou || nv.some((v) => String(v.t).trim())) {
            body.vx = [...ex.map((v) => ({ k: v.k, t: v.t, p: v.p / 100, i: v.i, foto: v._foto })), ...nv.filter((v) => String(v.t).trim()).map((v) => ({ t: v.t, p: n2(v.p), est: v.est, foto: v.foto }))];
            if (fd.corAtual) body.corAtual = fd.corAtual;
          }
        }
        try { await ctx.api('PUT', '/api/produtos/' + p.s, body); d.close(); ctx.toast('Produto salvo. O site já mostra os novos dados ao recarregar.'); recarregar(); }
        catch (x) { err.textContent = x.message; err.hidden = false; }
      });
      d.showModal();
    }
    async function reduzir(file) {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(file); });
      const s = Math.min(1, 1200 / Math.max(img.width, img.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      return cv.toDataURL('image/jpeg', 0.85);
    }
    function novo() {
      const d = el.querySelector('#pdlg');
      d.innerHTML = `<form class="pn-form pn-form--dlg" id="fnovo">
        <div class="pn-dialog__head"><h3>Novo produto</h3><button class="modal__close" type="button" data-x aria-label="Fechar">×</button></div>
        <fieldset><legend>Dados da peça</legend>
          ${inp('n', 'Nome da peça', '', 'required maxlength="120" data-testid="input-novo-produto-nome"')}
          <label>Categoria<select name="t">${Object.entries(tipos).map(([id, nm]) => `<option value="${id}">${esc(nm)}</option>`).join('')}</select></label>
          <label>Material<select name="mat"><option value="bruto">Bruto (sem banho)</option><option value="prata">Banhado a prata</option><option value="ouro">Banhado a ouro</option></select></label>
          ${inp('sku', 'SKU (opcional, gerado se vazio)', '', 'maxlength="30"')}
          <label>Disponibilidade<select name="pe"><option value="1">Pronta entrega</option><option value="0">Sob encomenda</option></select></label>
          ${inp('min', 'Pedido mínimo deste modelo', '1', 'inputmode="numeric"')}
        </fieldset>
        <fieldset><legend>Custo, preço e estoque</legend>
          ${inp('custo', 'Custo no bruto (R$)', '', 'inputmode="decimal"')}
          ${inp('p', 'Preço de atacado (R$)', '', 'inputmode="decimal" required data-testid="input-novo-produto-preco"')}
          ${inp('est', 'Estoque atual', '', 'inputmode="numeric" placeholder="em branco = não controlar"')}
          ${inp('alerta', 'Alerta de reposição', '', 'inputmode="numeric"')}
        </fieldset>
        <fieldset><legend>Especificações e mídia</legend>
          ${inp('peso', 'Peso', '', 'placeholder="Ex.: 1,6 g"')}
          ${inp('medidas', 'Medidas', '', 'placeholder="Ex.: 10 mm x 13 mm"')}
          <label class="pn-span">Descrição<textarea name="d" rows="3" maxlength="3000"></textarea></label>
          <label class="pn-span">Fotos (até 4)<input type="file" name="fotos" accept="image/jpeg,image/png,image/webp" multiple></label>
          ${inp('vid', 'Vídeo (link do YouTube ou .mp4)', '', '')}
        </fieldset>
        <p class="auth-err" role="alert" hidden></p>
        <div class="pn-actions"><button class="btn btn--primary" type="submit" data-testid="button-salvar-novo-produto">Cadastrar produto</button></div>
      </form>`;
      const f = d.querySelector('form');
      d.querySelector('[data-x]').addEventListener('click', () => d.close());
      f.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = f.querySelector('.auth-err'); err.hidden = true;
        const btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Enviando…';
        try {
          const fd = new FormData(f); const b = Object.fromEntries(fd);
          const fotos = [...f.fotos.files].slice(0, 4);
          if (!fotos.length) throw new Error('Envie pelo menos uma foto da peça.');
          b.imgs = await Promise.all(fotos.map(reduzir)); delete b.fotos;
          b.pe = b.pe === '1'; b.p = String(b.p).replace(',', '.'); b.custo = String(b.custo).replace(',', '.');
          await ctx.api('POST', '/api/produtos', b);
          d.close(); ctx.toast('Produto cadastrado e publicado no catálogo.'); recarregar();
        } catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Cadastrar produto'; }
      });
      d.showModal();
    }
    draw();
  }

  // ---------- Financeiro (dono) ----------
  async function financeiro(el, ctx, per) {
    per = per || 'mes';
    const now = new Date();
    const P = {
      mes: ['Este mês', new Date(now.getFullYear(), now.getMonth(), 1), now],
      anterior: ['Mês passado', new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 1) - 1],
      d7: ['Últimos 7 dias', new Date(now - 7 * 864e5), now],
      d30: ['Últimos 30 dias', new Date(now - 30 * 864e5), now],
      ano: ['Este ano', new Date(now.getFullYear(), 0, 1), now],
    };
    const [nome, de, ate] = P[per];
    el.innerHTML = '<p class="pn-help">Calculando…</p>';
    const r = await ctx.api('GET', `/api/financeiro?de=${+de}&ate=${+ate}`);
    const c = (v) => brl(v / 100);
    const mg = r.faturamento ? Math.round((r.lucro / r.faturamento) * 1000) / 10 : 0;
    const mc = r.faturamento - r.custo - r.despVar, mcPct = r.faturamento ? mc / r.faturamento : 0;
    const CATN = { brincos: 'Brincos', conjuntos: 'Conjuntos', pingentes: 'Pingentes', berloques: 'Berloques', argolinhas: 'Argolinhas', 'colares-completos': 'Colares', 'pulseira-completa': 'Pulseiras', anel: 'Anéis', cangas: 'Cangas', religioso: 'Religiosos', outros: 'Entremeios e outros' };
    el.innerHTML = `
      <div class="pn-chips" role="tablist" aria-label="Período">${Object.entries(P).map(([id, [n]]) => `<button type="button" role="tab" data-per="${id}" aria-selected="${id === per}">${n}</button>`).join('')}</div>
      <div class="pn-kpis">
        <div><span>Faturamento</span><strong data-testid="text-fin-faturamento">${c(r.faturamento)}</strong><small>${r.pedidos} ${r.pedidos === 1 ? 'pedido com sinal' : 'pedidos com sinal'} · sinais ${c(r.sinais || 0)}</small></div>
        <div><span>Ticket médio</span><strong data-testid="text-fin-ticket">${c(r.ticket)}</strong><small>por pedido pago</small></div>
        <div class="${r.lucro < 0 ? 'is-alert' : 'is-good'}"><span>Lucro líquido</span><strong data-testid="text-fin-lucro">${c(r.lucro)}</strong><small>margem ${String(mg).replace('.', ',')}%</small></div>
        <div><span>Saldo a receber</span><strong>${c(r.saldoAberto || 0)}</strong><small>de pedidos com sinal pago · ${r.aguardando.n} ${r.aguardando.n === 1 ? 'pedido' : 'pedidos'} sem sinal (${c(r.aguardando.v)})</small></div>
      </div>
      <div class="pn-grid pn-grid--2">
        <section class="pn-card"><h3>Como o lucro foi calculado · ${nome}</h3>
          <dl class="pn-out pn-out--1">
            <div><dt>Faturamento (pedidos com sinal pago)</dt><dd>${c(r.faturamento)}</dd></div>
            <div><dt>(−) Custo das peças vendidas</dt><dd>${c(r.custo)}</dd></div>
            <div><dt>(−) Despesas variáveis (${ctx.config.despVar}%)</dt><dd>${c(r.despVar)}</dd></div>
            <div><dt>(−) Custos fixos proporcionais (${r.dias} dias)</dt><dd>${c(r.fixos)}</dd></div>
            <div class="pn-out__hl"><dt>Lucro líquido</dt><dd class="${r.lucro < 0 ? 'neg' : ''}">${c(r.lucro)}</dd></div>
          </dl>
          ${r.semCusto ? `<p class="pn-notice">${r.semCusto} ${r.semCusto === 1 ? 'item vendido estava' : 'itens vendidos estavam'} sem custo cadastrado e entraram como custo zero. Cadastre o custo na aba Produtos para o lucro ficar real.</p>` : ''}
          <p class="pn-help">Despesas variáveis e custos fixos vêm da aba Parâmetros. O pedido entra no faturamento quando o sinal é confirmado, e o custo de cada peça é registrado nesse momento.</p>
        </section>
        <section class="pn-card"><h3>Margem de contribuição e ponto de equilíbrio</h3>
          <dl class="pn-out pn-out--1">
            <div><dt>Margem de contribuição (faturamento − custo das peças − despesas variáveis)</dt><dd>${c(mc)} · ${pct(mcPct * 100)}</dd></div>
            <div><dt>Custos fixos do mês</dt><dd>${c(r.custosFixosMes || 0)}</dd></div>
            <div class="pn-out__hl"><dt>Ponto de equilíbrio mensal (faturamento mínimo para não ter prejuízo)</dt><dd>${mcPct > 0 ? c(Math.round((r.custosFixosMes || 0) / mcPct)) : '–'}</dd></div>
          </dl>
          <p class="pn-help">${mcPct > 0 ? `Cada R$ 100 vendidos deixam ${brl(mcPct * 100)} para pagar os custos fixos. Acima do ponto de equilíbrio, essa parte vira lucro.` : 'Registre vendas com custo cadastrado para calcular a margem de contribuição.'}</p>
          <h3 class="pn-sub">Vendas por categoria</h3>
          ${Object.keys(r.cats || {}).length ? `<div class="pn-table-wrap"><table class="pn-table pn-table--mini"><thead><tr><th>Categoria</th><th>Peças</th><th>Faturado</th><th>Margem bruta</th></tr></thead><tbody>${Object.entries(r.cats).sort((x, y) => y[1].v - x[1].v).map(([k, x]) => `<tr><td>${esc(CATN[k] || k)}</td><td>${x.q}</td><td>${c(x.v)}</td><td>${x.v ? pct(((x.v - x.c) / x.v) * 100) : '–'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pn-empty">Sem vendas pagas no período.</p>'}
        </section>
        <section class="pn-card"><h3>Peças que mais faturaram</h3>
          ${r.top.length ? `<div class="pn-table-wrap"><table class="pn-table pn-table--mini"><thead><tr><th>Peça</th><th>Qtd.</th><th>Faturado</th></tr></thead><tbody>${r.top.map((t) => `<tr><td class="pn-wrap">${esc(t.n)}</td><td>${t.q}</td><td>${c(t.v)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pn-empty">Sem vendas pagas no período.</p>'}
        </section>
      </div>`;
    el.querySelectorAll('[data-per]').forEach((b) => b.addEventListener('click', () => financeiro(el, ctx, b.dataset.per)));
  }

  // ---------- Usuários (dono) ----------
  async function usuarios(el, ctx) {
    el.innerHTML = '<p class="pn-help">Carregando contas…</p>';
    const { users } = await ctx.api('GET', '/api/users');
    const label = { dono: 'Dono', dono2: 'Dono secundário', administrativo: 'Administrativo', comprador: 'Comprador' };
    el.innerHTML = `
      <div class="pn-grid pn-grid--2">
        <section class="pn-card">
          <h3>Criar conta da equipe ou de cliente</h3>
          <form class="pn-form pn-form--1" id="f-user">
            <label>Nome<input name="nome" required data-testid="input-novo-nome"></label>
            <label>E-mail<input name="email" type="email" required data-testid="input-novo-email"></label>
            <label>Tipo de conta<select name="role" data-testid="select-novo-papel"><option value="administrativo">Administrativo</option><option value="comprador">Comprador</option>${ctx.user.role === 'dono' ? '<option value="dono2">Dono secundário</option>' : ''}</select></label>
            <button class="btn btn--primary" type="submit" data-testid="button-criar-conta">Criar conta</button>
          </form>
          <div id="u-msg" class="pn-notice" hidden></div>
        </section>
        <section class="pn-card">
          <h3>O que cada conta acessa</h3>
          <ul class="pn-perms">
            <li><strong>Dono</strong> Tudo: pedidos, produtos com custo e preço, financeiro, calculadoras, contatos, operação, parâmetros, frete e contas.</li>
            <li><strong>Dono secundário</strong> Mesmo acesso do dono a pedidos, peças, preços, custos, financeiro, calculadoras e frete, e pode gerenciar contas administrativas e de compradores. Não acessa a conta do dono principal, o Pix, os avisos por e-mail, a base de clientes, a cópia de segurança nem encerra sessões, e só o dono principal cria ou altera donos secundários.</li>
            <li><strong>Administrativo</strong> Pedidos (confirmar pagamento, separar, rastreio), estoque e especificações dos produtos, calculadoras, contatos e operação. Não vê custo, lucro nem o Financeiro, e não altera preços nem parâmetros.</li>
            <li><strong>Comprador</strong> Apenas a própria conta, o histórico dos próprios pedidos e as condições de compra.</li>
            <li><strong>Base de clientes</strong> Só o dono abre. Cada consulta de ficha completa, banimento e exclusão fica no registro.</li>
          </ul>
        </section>
      </div>
      <div class="pn-card">
        <h3>Contas da equipe (${users.filter((u) => u.role !== 'comprador').length})</h3>
        <p class="pn-help">As contas de clientes ficam em Contas › Clientes, com desativar, reativar, banir e excluir.</p>
        <div class="pn-table-wrap"><table class="pn-table">
          <thead><tr><th>Nome</th><th>E-mail</th><th>Tipo</th><th>Situação</th><th>Ações</th></tr></thead>
          <tbody>${users.filter((u) => u.role !== 'comprador').map((u) => `<tr>
            <td>${esc(u.nome)}</td><td class="pn-wrap">${esc(u.email)}</td>
            <td>${u.role === 'dono' || (u.role === 'dono2' && ctx.user.role !== 'dono') ? label[u.role] : `<select data-role="${u.id}" aria-label="Tipo de conta de ${esc(u.nome)}" data-testid="select-papel-${u.id}">${['administrativo', 'comprador', ...(ctx.user.role === 'dono' ? ['dono2'] : [])].map((r) => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${label[r]}</option>`).join('')}</select>`}</td>
            <td>${u.ativo ? 'Ativa' : '<span class="neg">Desativada</span>'}${u.trocarSenha ? ' · aguardando troca de senha' : ''}${u.dois ? ' · verificação em duas etapas' : ''}</td>
            <td>${u.role === 'dono' || (u.role === 'dono2' && ctx.user.role !== 'dono') ? '–' : `<button class="pn-btn" data-toggle="${u.id}" data-ativo="${u.ativo}" data-testid="button-ativo-${u.id}">${u.ativo ? 'Desativar' : 'Reativar'}</button> <button class="pn-btn" data-reset="${u.id}" data-testid="button-reset-${u.id}">Nova senha</button>`}</td>
          </tr>`).join('')}</tbody></table></div>
      </div>`;
    let audit = [];
    try { audit = (await ctx.api('GET', '/api/audit')).audit; } catch (e) { /* */ }
    el.insertAdjacentHTML('beforeend', `
      <div class="pn-grid pn-grid--2">
        <section class="pn-card"><h3>Segurança</h3>
          <p class="pn-help">Se suspeitar de acesso indevido, encerre todas as sessões. Todos, exceto você, precisarão entrar de novo. Depois troque a senha da conta afetada.</p>
          <button class="btn btn--line" type="button" id="b-sessoes" data-testid="button-encerrar-sessoes">Encerrar todas as outras sessões</button>
        </section>
        <section class="pn-card"><h3>Registro de alterações</h3>
          <p class="pn-help">Quem alterou preços, estoque, parâmetros, frete, contas e pedidos. Guarda as últimas 1.500 ações.</p>
          ${audit.length ? `<div class="pn-table-wrap pn-scroll"><table class="pn-table pn-table--mini"><thead><tr><th>Quando</th><th>Quem</th><th>O quê</th></tr></thead><tbody>${audit.map((x) => `<tr><td>${dt(x.em)}</td><td>${esc(x.por)}</td><td class="pn-wrap">${esc(x.acao)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pn-empty">Nenhuma alteração registrada ainda.</p>'}
        </section>
      </div>`);
    if (ctx.user.role !== 'dono') { const bs = el.querySelector('#b-sessoes'); if (bs) bs.closest('section').remove(); }
    if (el.querySelector('#b-sessoes')) el.querySelector('#b-sessoes').addEventListener('click', async () => {
      if (!(await perguntar('Encerrar as sessões de todas as outras pessoas e aparelhos?', 'Encerrar sessões', true))) return;
      try { const r = await ctx.api('POST', '/api/sessoes/encerrar', {}); ctx.toast(r.encerradas + ' sessões encerradas.'); } catch (e) { ctx.toast(e.message, true); }
    });
    const msg = el.querySelector('#u-msg');
    const showPw = (u, pw) => { msg.hidden = false; msg.innerHTML = `Senha temporária de <strong>${esc(u.email)}</strong>: <code data-testid="text-senha-temporaria">${esc(pw)}</code><br>Envie para a pessoa. Ela vai trocar no primeiro acesso. Esta senha não aparece de novo.`; };
    el.querySelector('#f-user').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const r = await ctx.api('POST', '/api/users', Object.fromEntries(f));
        await usuarios(el, ctx);
        showPwAfter(el, r.user, r.senhaTemporaria);
      } catch (err) { msg.hidden = false; msg.textContent = err.message; }
    });
    el.querySelectorAll('[data-role]').forEach((s) => s.addEventListener('change', async () => {
      try { await ctx.api('PATCH', '/api/users/' + s.dataset.role, { role: s.value }); ctx.toast('Tipo de conta alterado.'); } catch (e) { ctx.toast(e.message, true); }
    }));
    el.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
      try { await ctx.api('PATCH', '/api/users/' + b.dataset.toggle, { ativo: b.dataset.ativo !== 'true' }); await usuarios(el, ctx); ctx.toast('Situação da conta atualizada.'); } catch (e) { ctx.toast(e.message, true); }
    }));
    el.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
      try { const r = await ctx.api('PATCH', '/api/users/' + b.dataset.reset, { resetarSenha: true }); await usuarios(el, ctx); showPwAfter(el, r.user, r.senhaTemporaria); } catch (e) { ctx.toast(e.message, true); }
    }));
    function showPwAfter(root, u, pw) { const m = root.querySelector('#u-msg'); m.hidden = false; m.innerHTML = `Senha temporária de <strong>${esc(u.email)}</strong>: <code data-testid="text-senha-temporaria">${esc(pw)}</code><br>Envie para a pessoa. Ela vai trocar no primeiro acesso. Esta senha não aparece de novo.`; }
    void showPw;
  }

  // ---------- Parâmetros ----------
  async function parametros(el, ctx) {
    const c = ctx.config; const dono = ctx.user.role === 'dono' || ctx.user.role === 'dono2'; const principal = ctx.user.role === 'dono';
    const f = (k, l, s = '0.01') => `<label>${l}<input type="number" min="0" step="${s}" name="${k}" value="${c[k] ?? 0}" ${dono ? '' : 'disabled'} data-testid="input-param-${k}"></label>`;
    let frete = {}, regioes = {}, tx = {};
    try { tx = (await ctx.api('GET', '/api/textos')).textos || {}; } catch (e) { /* sem textos */ }
    try { const r = await ctx.api('GET', '/api/catalogo'); frete = r.frete || {}; regioes = r.regioes || {}; } catch (e) { /* segue sem a tabela */ }
    let px = null, px2 = null; if (principal) { try { const rp = await ctx.api('GET', '/api/pix'); px = rp.pix; px2 = rp.banhado || {}; } catch (e) { /* sem acesso */ } }
    const TP = { cnpj: 'CNPJ', cpf: 'CPF', telefone: 'Celular', email: 'E-mail', aleatoria: 'Chave aleatória' };
    const pixCard = px ? `<section class="pn-card" id="pix-card" data-parte="pagamento">
        <h3>Recebimento por Pix</h3>
        <p class="pn-help">${px.ativo && px.chave ? `<strong>Ativo.</strong> Assim que o cliente finaliza a compra, a página do pedido mostra o QR code e o Pix copia e cola com o valor certo, para a chave ${TP[px.tipo] || ''} <strong>${esc(px.chave)}</strong> em nome de <strong>${esc(px.nome)}</strong>.` : '<strong>Desligado.</strong> Cadastre a chave para o QR code do Pix aparecer na página do pedido logo depois da compra.'} O dinheiro cai direto na sua conta. ${px.mp && px.mp.ativo ? 'Com o Mercado Pago ligado, a confirmação é automática.' : 'Sem o Mercado Pago, a confirmação é manual: o cliente envia o comprovante pelo site, você confere o extrato e confirma na aba Pedidos.'}</p>
        <form class="pn-form" id="f-pix" autocomplete="off">
          <label>Tipo de chave<select name="tipo" data-testid="select-pix-tipo">${Object.entries(TP).map(([k, n]) => `<option value="${k}" ${px.tipo === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label>Chave Pix<input name="chave" maxlength="80" value="${esc(px.chave || '')}" placeholder="Igual está cadastrada no banco" required data-testid="input-pix-chave"></label>
          <label>Nome do titular (como aparece no banco, até 25 letras)<input name="nome" maxlength="25" value="${esc(px.nome || '')}" placeholder="RUAH SEMIJOIAS" required data-testid="input-pix-nome"></label>
          <label>Cidade do titular<input name="cidade" maxlength="15" value="${esc(px.cidade || 'LIMEIRA')}" required data-testid="input-pix-cidade"></label>
          <label class="pn-check"><input type="checkbox" name="ativo" ${px.ativo || !px.chave ? 'checked' : ''} data-testid="check-pix-ativo"> Mostrar o Pix na página do pedido</label>
          <fieldset class="pn-mp"><legend>Confirmação automática, opcional (Mercado Pago)</legend>
            <p class="pn-help">${px.mp ? `<strong>${px.mp.ativo ? 'Ligada' : 'Desligada'}.</strong> Conta ${esc(px.mp.conta || '')} · token terminado em ${esc(px.mp.final)}.` : 'Com uma conta Mercado Pago, o QR code passa a ser gerado com prazo de 30 minutos e o pagamento é reconhecido em segundos, como nas lojas de aplicativo. O Mercado Pago cobra uma taxa por Pix recebido e o dinheiro cai na conta Mercado Pago.'} Para ligar, copie o Access Token de produção em Mercado Pago › Suas integrações › Credenciais.</p>
            <label>Access Token de produção${px.mp ? ' (deixe vazio para manter o atual)' : ''}<input type="password" name="mpToken" autocomplete="off" placeholder="APP_USR-..." data-testid="input-mp-token"></label>
            ${px.mp ? `<label class="pn-check"><input type="checkbox" name="mpAtivo" ${px.mp.ativo ? 'checked' : ''} data-testid="check-mp-ativo"> Usar a confirmação automática</label><label class="pn-check"><input type="checkbox" name="mpRemover" data-testid="check-mp-remover"> Remover o token salvo</label>` : ''}
          </fieldset>
          <label>Sua senha, para confirmar a alteração<input type="password" name="senha" autocomplete="current-password" required data-testid="input-pix-senha"></label>
          <label id="pix-cod" ${ctx.user.dois ? '' : 'hidden'}>Código do aplicativo autenticador<input name="codigo" inputmode="numeric" maxlength="6" autocomplete="one-time-code" data-testid="input-pix-codigo"></label>
          <p class="auth-err" id="pix-err" hidden></p>
          <button class="btn btn--primary" type="submit" data-testid="button-salvar-pix">Salvar recebimento por Pix</button>
        </form>
        <div id="pix-teste" hidden><p class="pn-help"><strong>Teste antes de divulgar:</strong> copie o código abaixo, cole no Pix copia e cola do seu banco (pode ser de outra conta) e confira se aparece o seu nome e o valor de R$ 1,00. Não precisa concluir o pagamento.</p><textarea readonly rows="3" class="pn-code" id="pix-exemplo" data-testid="text-pix-exemplo"></textarea></div>
        <p class="pn-help">Só a conta de dono vê e altera esta chave, e cada alteração fica no registro de alterações. Ative a verificação em duas etapas em Minha conta para proteger esta área.</p>
      </section>
      <section class="pn-card" data-parte="conta">
        <h3>Cópia de segurança</h3>
        <p class="pn-help">Baixa um arquivo com pedidos, clientes, produtos e parâmetros. Guarde em local seguro: ele contém dados pessoais de clientes.</p>
        <button class="btn btn--line" type="button" id="b-backup" data-testid="button-backup">Baixar cópia de segurança</button>
      </section>` : '';
    const pix2Card = px ? `<section class="pn-card" id="pix2-card" data-parte="pagamento">
        <h3>Chave Pix das peças banhadas</h3>
        <p class="pn-help">${px2.ativo && px2.chave ? `<strong>Ativa.</strong> Pedidos em que as peças banhadas a prata ou a ouro somam mais da metade do valor mostram esta chave ${TP[px2.tipo] || ''} <strong>${esc(px2.chave)}</strong> em nome de <strong>${esc(px2.nome)}</strong>. Os demais pedidos usam a chave principal acima.` : '<strong>Desligada.</strong> Todos os pedidos usam a chave principal. Cadastre outra chave para que os pedidos de peças banhadas sejam pagos nela.'} A confirmação automática do Mercado Pago só vale para a chave principal.</p>
        <form class="pn-form" id="f-pix2" autocomplete="off">
          <label>Tipo de chave<select name="tipo" data-testid="select-pix2-tipo">${Object.entries(TP).map(([k, n]) => `<option value="${k}" ${px2.tipo === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
          <label>Chave Pix<input name="chave" maxlength="80" value="${esc(px2.chave || '')}" placeholder="Igual está cadastrada no banco" data-testid="input-pix2-chave"></label>
          <label>Nome do titular (até 25 letras)<input name="nome" maxlength="25" value="${esc(px2.nome || '')}" placeholder="RUAH SEMIJOIAS" data-testid="input-pix2-nome"></label>
          <label>Cidade do titular<input name="cidade" maxlength="15" value="${esc(px2.cidade || 'LIMEIRA')}" data-testid="input-pix2-cidade"></label>
          <label class="pn-check"><input type="checkbox" name="ativo" ${px2.ativo ? 'checked' : ''} data-testid="check-pix2-ativo"> Usar esta chave nos pedidos de peças banhadas</label>
          <label>Sua senha, para confirmar a alteração<input type="password" name="senha" autocomplete="current-password" required data-testid="input-pix2-senha"></label>
          <label id="pix2-cod" ${ctx.user.dois ? '' : 'hidden'}>Código do aplicativo autenticador<input name="codigo" inputmode="numeric" maxlength="6" autocomplete="one-time-code" data-testid="input-pix2-codigo"></label>
          <p class="auth-err" id="pix2-err" hidden></p>
          <button class="btn btn--primary" type="submit" data-testid="button-salvar-pix2">Salvar chave das peças banhadas</button>
        </form>
        <div id="pix2-teste" hidden><p class="pn-help"><strong>Teste:</strong> cole o código no Pix copia e cola do seu banco e confira o nome e o valor de R$ 1,00.</p><textarea readonly rows="3" class="pn-code" id="pix2-exemplo" data-testid="text-pix2-exemplo"></textarea></div>
      </section>` : '';
    const fr = (rg, k, l, tipo) => `<label>${l}<input ${tipo === 't' ? 'type="text" maxlength="20"' : 'type="number" min="0" step="0.01"'} name="${rg}.${k}" value="${esc(frete[rg] ? frete[rg][k] : '')}" ${dono ? '' : 'disabled'}></label>`;
    el.innerHTML = `
      <div class="pn-grid pn-grid--2">
      <section class="pn-card" data-parte="loja">
        <h3>Regras da loja (aparecem no site)</h3>
        <p class="pn-help">${dono ? 'Valem para o catálogo, o carrinho e o cálculo do servidor. Deixe em 0 para desligar.' : 'Somente o dono pode alterar estes valores.'}</p>
        <form class="pn-form" id="f-loja">
          ${f('descQ10', 'Desconto a partir de 10 peças do modelo (%)', '0.5')}${f('descQ30', 'Desconto a partir de 30 peças do modelo (%)', '0.5')}
          ${f('pedidoMinimo', 'Pedido mínimo do carrinho (R$, 0 = sem mínimo)', '1')}${f('freteGratisAcima', 'Frete PAC grátis acima de (R$, 0 = desligado)', '1')}
          ${f('prazoSepDias', 'Prazo de separação (dias úteis)', '1')}
          ${f('sinalPct', 'Sinal para entrar na fila (% do pedido)', '1')}${f('filaLimite', 'Pedidos em produção ao mesmo tempo (vagas da fila)', '1')}
          ${f('filaPrazoDias', 'Prazo de quem está na fila (dias úteis)', '1')}
          ${dono ? '<button class="btn btn--primary" type="submit" data-testid="button-salvar-loja">Salvar regras da loja</button>' : ''}
        </form>
      </section>
      <section class="pn-card" data-parte="loja">
        <h3>Tabela de frete estimado por região</h3>
        <p class="pn-help">O site mostra estes valores como estimativa no CEP do cliente. O valor final você confirma no pedido (campo Frete), e ele entra no saldo.</p>
        <form id="f-frete" class="pn-frete">
          ${Object.keys(regioes).map((rg) => `<fieldset><legend>${esc(regioes[rg])}</legend><div class="pn-form">${fr(rg, 'pac', 'PAC (R$)')}${fr(rg, 'pacDias', 'PAC prazo', 't')}${fr(rg, 'sedex', 'SEDEX (R$)')}${fr(rg, 'sedexDias', 'SEDEX prazo', 't')}</div></fieldset>`).join('')}
          ${dono ? '<button class="btn btn--primary" type="submit" data-testid="button-salvar-frete">Salvar tabela de frete</button>' : ''}
        </form>
      </section>
      </div>
      ${pixCard}${pix2Card}
      <section class="pn-card" data-parte="loja">
        <h3>Textos da loja e divulgação</h3>
        <form class="pn-form" id="f-textos">
          <label>Horário de atendimento (aparece no site)<input name="horario" maxlength="120" value="${esc(tx.horario || '')}" placeholder="Ex.: Seg a sex, 8h às 18h · sáb, 8h às 12h" ${dono ? '' : 'disabled'} data-testid="input-horario"></label>
          <label>Endereço do site (domínio próprio)<input name="siteUrl" maxlength="120" value="${esc(tx.siteUrl || '')}" placeholder="https://ruahsemijoiasnetlify.forum" ${dono ? '' : 'disabled'} data-testid="input-site-url"></label>
          ${dono ? '<button class="btn btn--primary" type="submit" data-testid="button-salvar-textos">Salvar textos</button>' : ''}
        </form>
        <p class="pn-help">O endereço do site é usado no feed de produtos do Instagram/Facebook (Catálogo da Meta) e do Google Merchant. Gere o arquivo, confira e envie em Commerce Manager ou Merchant Center.</p>
        <button class="btn btn--line" type="button" id="b-feed" data-testid="button-baixar-feed">Baixar feed de produtos (CSV)</button>
      </section>
      <section class="pn-card" data-parte="custos">
        <h3>Parâmetros internos de custo</h3>
        <p class="pn-help">Alimentam as calculadoras, o preço sugerido na aba Produtos e o lucro do Financeiro.</p>
        <form class="pn-form" id="f-cfg">
          ${f('metalGrama', 'Bruto ou prata por grama (R$)')}${f('zirconia', 'Zircônia por unidade (R$)')}
          ${f('maoDeObra', 'Mão de obra por peça (R$)')}${f('perda', 'Perdas estimadas (%)', '0.5')}
          ${f('freteEntrada', 'Frete de entrada por peça (R$)')}${f('embalagem', 'Insumos e embalagem por peça (R$)')}
          ${f('despVar', 'Despesas variáveis: taxas, comissões (%)', '0.5')}${f('margemLiq', 'Margem de lucro desejada (%)', '1')}
          ${f('custosFixos', 'Custos fixos do mês (R$)', '1')}
          ${dono ? '<button class="btn btn--primary" type="submit" data-testid="button-salvar-parametros">Salvar parâmetros</button>' : ''}
        </form>
      </section>`;
    if (ctx.parte) {
      el.querySelectorAll('[data-parte]').forEach((x) => { x.hidden = x.dataset.parte !== ctx.parte; });
      el.querySelectorAll('.pn-grid').forEach((g) => { g.hidden = ![...g.children].some((x) => !x.hidden); if (!g.hidden && [...g.children].filter((x) => !x.hidden).length === 1) g.classList.remove('pn-grid--2'); });
    }
    el.querySelector('#b-feed').addEventListener('click', async () => {
      try {
        const base = window.__ruahApiBase ? window.__ruahApiBase() : '', tok = window.__ruahToken ? window.__ruahToken() : '';
        const r = await fetch(base + '/api/feed.csv', { headers: tok ? { Authorization: 'Bearer ' + tok } : {} });
        if (!r.ok) { let m = 'Não foi possível gerar o feed.'; try { m = (await r.json()).erro || m; } catch (e) { /* */ } throw new Error(m); }
        const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = 'feed-produtos-ruah.csv'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
        ctx.toast('Feed gerado.');
      } catch (e) { ctx.toast(e.message, true); }
    });
    if (!dono) return;
    const fp2 = el.querySelector('#f-pix2');
    if (fp2) fp2.addEventListener('submit', async (e) => {
      e.preventDefault();
      const er = el.querySelector('#pix2-err'), d = Object.fromEntries(new FormData(fp2)); er.hidden = true;
      try {
        const r = await ctx.api('PUT', '/api/pix-banhado', { ...d, ativo: fp2.ativo.checked });
        ctx.toast(r.banhado.ativo ? 'Chave das peças banhadas salva.' : 'Chave das peças banhadas desligada.');
        await parametros(el, ctx);
        if (r.exemplo && r.banhado.ativo) { el.querySelector('#pix2-teste').hidden = false; el.querySelector('#pix2-exemplo').value = r.exemplo; el.querySelector('#pix2-card').scrollIntoView({ block: 'start' }); }
      } catch (err) { er.textContent = err.message; er.hidden = false; if (err.data && err.data.precisa2fa) { el.querySelector('#pix2-cod').hidden = false; fp2.codigo.focus(); } }
    });
    const fp = el.querySelector('#f-pix');
    if (fp) {
      fp.addEventListener('submit', async (e) => {
        e.preventDefault();
        const er = el.querySelector('#pix-err'), d = Object.fromEntries(new FormData(fp)); er.hidden = true;
        try {
          const r = await ctx.api('PUT', '/api/pix', { ...d, ativo: fp.ativo.checked, naHora: false, mpAtivo: fp.mpAtivo ? fp.mpAtivo.checked : undefined, mpRemover: fp.mpRemover ? fp.mpRemover.checked : false });
          ctx.toast(r.pix.ativo ? 'Pix salvo. Já aparece na página dos pedidos.' : 'Pix desligado na página dos pedidos.');
          await parametros(el, ctx);
          if (r.exemplo && r.pix.ativo) { el.querySelector('#pix-teste').hidden = false; el.querySelector('#pix-exemplo').value = r.exemplo; el.querySelector('#pix-card').scrollIntoView({ block: 'start' }); }
        } catch (err) { er.textContent = err.message; er.hidden = false; if (err.data && err.data.precisa2fa) { el.querySelector('#pix-cod').hidden = false; fp.codigo.focus(); } }
      });
      el.querySelector('#b-backup').addEventListener('click', async () => {
        try {
          const base = window.__ruahApiBase ? window.__ruahApiBase() : '', tok = window.__ruahToken ? window.__ruahToken() : '';
          const r = await fetch(base + '/api/backup', { headers: { Authorization: 'Bearer ' + tok } });
          if (!r.ok) throw new Error('Não foi possível gerar a cópia de segurança.');
          const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = 'ruah-backup-' + new Date().toISOString().slice(0, 10) + '.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
        } catch (err) { ctx.toast(err.message, true); }
      });
    }
    el.querySelector('#f-textos').addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await ctx.api('PUT', '/api/textos', Object.fromEntries(new FormData(e.target))); SITE_BASE = null; ctx.toast('Textos salvos. O horário já aparece no site.'); }
      catch (err) { ctx.toast(err.message, true); }
    });
    const salvar = async (e) => {
      e.preventDefault();
      try { const r = await ctx.api('PUT', '/api/config', Object.fromEntries(new FormData(e.target))); Object.assign(ctx.config, r.config); ctx.toast('Parâmetros salvos.'); }
      catch (err) { ctx.toast(err.message, true); }
    };
    el.querySelector('#f-cfg').addEventListener('submit', salvar);
    el.querySelector('#f-loja').addEventListener('submit', salvar);
    el.querySelector('#f-frete').addEventListener('submit', async (e) => {
      e.preventDefault();
      const out = {};
      for (const [k, v] of new FormData(e.target)) { const [rg, campo] = k.split('.'); (out[rg] = out[rg] || {})[campo] = campo.endsWith('Dias') ? v : parseFloat(String(v).replace(',', '.')) || 0; }
      try { await ctx.api('PUT', '/api/frete', out); ctx.toast('Tabela de frete salva.'); }
      catch (err) { ctx.toast(err.message, true); }
    });
  }



  // ---------- Avisos por e-mail (somente dono) ----------
  async function avisosEmail(el, ctx) {
    el.innerHTML = '<p class="pn-help">Carregando…</p>';
    const { email: e, ultimos } = await ctx.api('GET', '/api/email');
    const ST = { aguardando: 'Pedido recebido', aceito: 'Aguardando sinal', espera: 'Esperando fila', fila: 'Na fila', saldo: 'Saldo pago', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' };
    const on = e.ativo && e.usuario && e.temSenha;
    el.innerHTML = `<div class="pn-grid pn-grid--2">
      <section class="pn-card"><h3>Envio dos avisos</h3>
        <p class="pn-cofre ${on ? '' : 'is-off'}" data-testid="text-email-status">${on ? 'Ligado: o cliente recebe um e-mail a cada mudança do pedido, enviado por ' + esc(e.usuario) + '.' : 'Desligado: os clientes ainda não recebem e-mails. Configure abaixo.'}</p>
        <form class="pn-form pn-form--1" id="f-email">
          <label class="pn-check"><input type="checkbox" name="ativo" ${e.ativo || !e.usuario ? 'checked' : ''} data-testid="check-email-ativo"> Enviar e-mail ao cliente em cada etapa</label>
          <label>E-mail que envia (Gmail)<input name="usuario" type="email" value="${esc(e.usuario || '')}" placeholder="ruahbruto@gmail.com" autocomplete="off" data-testid="input-email-usuario"></label>
          <label>Senha de app do Google<input name="senha" type="password" autocomplete="new-password" placeholder="${e.temSenha ? 'Guardada. Deixe em branco para manter' : '16 letras, gerada no Google'}" data-testid="input-email-senha"></label>
          <label>Nome que aparece para o cliente<input name="remetente" value="${esc(e.remetente || 'Ruah Semijoias')}" maxlength="60"></label>
          <label>Endereço do site para os links dos e-mails<input name="siteUrl" value="${esc(e.siteUrl || '')}" placeholder="https://ruahsemijoias.netlify.app" data-testid="input-email-site"></label>
          <details><summary>Usar outro provedor (SMTP)</summary><div class="pn-form pn-form--2"><label>Servidor<input name="host" value="${esc(e.host || 'smtp.gmail.com')}"></label><label>Porta<input name="porta" inputmode="numeric" value="${e.porta || 465}"></label></div></details>
          <label>Sua senha da conta Ruah (para salvar)<input name="senhaConta" type="password" autocomplete="current-password" required data-testid="input-email-senhaconta"></label>
          <label class="em-cod" ${ctx.user.dois ? '' : 'hidden'}>Código do aplicativo autenticador<input name="codigo" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
          <p class="auth-err" role="alert" hidden></p>
          <div class="pn-ask__acts pn-ask__acts--start"><button class="btn btn--primary" type="submit" data-testid="button-salvar-email">Salvar</button><button class="btn btn--line" type="button" id="em-teste" ${on ? '' : 'disabled'} data-testid="button-testar-email">Enviar e-mail de teste</button></div>
        </form>
      </section>
      <section class="pn-card"><h3>Como ligar com o Gmail</h3>
        <ol class="pn-passos">
          <li>Entre na conta Google que vai enviar (por exemplo, ruahbruto@gmail.com) e ative a <a class="pn-link" href="https://myaccount.google.com/signinoptions/two-step-verification" target="_blank" rel="noopener">verificação em duas etapas</a>.</li>
          <li>Abra <a class="pn-link" href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener">Senhas de app</a>, crie uma com o nome "Site Ruah" e copie as 16 letras.</li>
          <li>Cole aqui ao lado, confirme com a sua senha e salve. Depois toque em Enviar e-mail de teste: ele chega em ${esc(ctx.user.email)}.</li>
        </ol>
        <p class="pn-help">A senha de app fica guardada criptografada e nunca volta para a tela. Para cortar o acesso, basta apagá-la na conta Google.</p>
        <h4 class="pn-sub">Quando o cliente recebe</h4>
        <ul class="pn-perms"><li><strong>Pedido recebido</strong> logo após a compra</li><li><strong>Aguardando sinal</strong> quando você aceita, com o botão para pagar o Pix</li><li><strong>Esperando fila / Na fila</strong> quando o sinal é confirmado e quando entra na produção, com o prazo</li><li><strong>Saldo pago, Enviado, Entregue ou Cancelado</strong></li></ul>
      </section></div>
      <section class="pn-card"><h3>Últimos e-mails enviados</h3>
        ${ultimos.length ? `<div class="pn-table-wrap pn-scroll"><table class="pn-table pn-table--mini"><thead><tr><th>Quando</th><th>Pedido</th><th>Etapa</th><th>Para</th><th>Situação</th></tr></thead><tbody>${ultimos.map((x) => `<tr><td>${dt(x.em)}</td><td>${esc(x.ref)}</td><td>${ST[x.s] || esc(x.s)}</td><td class="pn-wrap">${esc(x.para)}</td><td>${x.ok === false ? '<span class="neg">Falhou' + (x.erro ? ': ' + esc(x.erro) : '') + '</span>' : x.ok ? 'Enviado' : 'Enviando'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pn-empty">Nenhum e-mail enviado ainda.</p>'}
      </section>`;
    const f = el.querySelector('#f-email'), er = f.querySelector('.auth-err');
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault(); er.hidden = true;
      const d = Object.fromEntries(new FormData(f)); d.ativo = f.ativo.checked;
      try { await ctx.api('PUT', '/api/email', d); ctx.toast('Avisos por e-mail salvos.'); await avisosEmail(el, ctx); }
      catch (x) { er.textContent = x.message; er.hidden = false; if (x.data && x.data.precisa2fa) f.querySelector('.em-cod').hidden = false; }
    });
    el.querySelector('#em-teste').addEventListener('click', async (ev) => {
      ev.target.disabled = true; ctx.toast('Enviando e-mail de teste…');
      try { const r = await ctx.api('POST', '/api/email/teste', {}); ctx.toast('E-mail de teste enviado para ' + r.para + '. Confira a caixa de entrada e o spam.'); }
      catch (x) { ctx.toast(x.message, true); } finally { ev.target.disabled = false; }
    });
  }

  // ---------- Base de clientes (somente dono) ----------
  const STC = { ativo: ['Ativo', 'ok'], semconta: ['Sem conta', 'neutro'], desativado: ['Desativado', 'aviso'], banido: ['Banido', 'neg'] };
  const dia = (t) => (t ? new Date(t).toLocaleDateString('pt-BR') : '–');
  const STP = { aguardando: 'Aguardando aceite', aceito: 'Aguardando sinal', espera: 'Esperando fila', fila: 'Na fila', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' };
  async function feedbacks(el, ctx, st = { n: 0 }) {
    el.innerHTML = '<p class="pn-help">Carregando feedbacks…</p>';
    const r = await ctx.api('GET', '/api/feedbacks');
    const L = r.feedbacks, tot = L.length, med = tot ? L.reduce((t, x) => t + x.nota, 0) / tot : 0;
    const est = (n) => '<span class="fb-nota" aria-label="' + n + ' de 5 estrelas">' + '\u2605'.repeat(n) + '\u2606'.repeat(5 - n) + '</span>';
    const cont = [5, 4, 3, 2, 1].map((n) => [n, L.filter((x) => x.nota === n).length]);
    el.innerHTML = `<p class="pn-help">Avaliações enviadas pelos clientes na página do pedido, depois que o sinal é pago.</p>
      <div class="pn-kpis"><div><span>Nota média</span><strong data-testid="text-fb-media">${tot ? med.toFixed(1).replace('.', ',') : '–'}</strong><small>de 5</small></div>
        <div><span>Avaliações</span><strong>${tot}</strong><small>recebidas</small></div>
        <div><span>Ainda sem avaliar</span><strong>${r.semFeedback}</strong><small>com sinal pago</small></div></div>
      <div class="pn-card"><div class="pn-chips" role="tablist" aria-label="Nota">${[[0, 'Todas'], ...cont.map(([n, q]) => [n, n + ' ★ (' + q + ')'])].map(([n, t]) => `<button type="button" class="pn-chip" role="tab" data-fbn="${n}" aria-selected="${st.n === n}">${t}</button>`).join('')}</div>
      <ul class="bc-lista" id="fb-lista"></ul></div>`;
    const ul = el.querySelector('#fb-lista');
    const draw = () => {
      const r2 = L.filter((x) => !st.n || x.nota === st.n);
      ul.innerHTML = r2.length ? r2.map((x) => `<li class="bc" data-testid="feedback-${x.id}"><div class="bc__top"><strong>${esc(x.nome)}</strong>${est(x.nota)}</div>
        <p class="bc__num">Pedido ${esc(x.ref || '#' + x.id)} · ${esc(ST[x.status] || x.status)} · ${dia(x.editadoEm || x.em)}${x.editadoEm ? ' (editado)' : ''}</p>
        ${x.texto ? `<p>${esc(x.texto)}</p>` : '<p class="pn-help">Sem comentário.</p>'}</li>`).join('') : '<li class="pn-empty">Nenhum feedback neste filtro.</li>';
    };
    draw();
    el.querySelectorAll('[data-fbn]').forEach((b) => b.addEventListener('click', () => { st.n = +b.dataset.fbn; el.querySelectorAll('[data-fbn]').forEach((x) => x.setAttribute('aria-selected', x === b)); draw(); }));
  }

  async function clientesNomes(el, ctx, st = { q: '' }) {
    el.innerHTML = '<p class="pn-help">Carregando clientes…</p>';
    const r = await ctx.api('GET', '/api/base-clientes');
    const nome = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    el.innerHTML = `<p class="pn-help">Lista de clientes com o nome e os pedidos de cada uma. Os demais dados ficam só com o dono.</p>
      <div class="pn-card"><label class="bc-busca"><span class="sr-only">Buscar cliente</span><input type="search" id="cn-q" value="${esc(st.q)}" placeholder="Buscar pelo nome da cliente" data-testid="input-busca-nomes"></label>
      <ul class="bc-lista" id="cn-lista"></ul></div>`;
    const lista = el.querySelector('#cn-lista');
    const draw = () => {
      const k = nome(st.q); const r2 = r.clientes.filter((c) => !k || nome(c.nome).includes(k));
      lista.innerHTML = r2.length ? r2.map((c) => `<li class="bc" data-testid="nome-cliente-${esc(c.chave)}"><div class="bc__top"><strong>${esc(c.nome)}</strong></div>
        <p class="bc__num">${c.qtdPedidos} pedido(s)${c.abertos ? ' · ' + c.abertos + ' em andamento' : ''}${c.ultimoPedido ? ' · último em ' + dia(c.ultimoPedido) : ''}</p>
        ${c.pedidos.length ? `<details><summary>Ver pedidos</summary><ul class="pn-itens">${c.pedidos.map((x) => `<li>Pedido ${esc(x.ref || '#' + x.id)} · ${esc(ST[x.status] || x.status)} · ${x.pecas} peça(s) · ${dia(x.criadoEm)}</li>`).join('')}</ul></details>` : ''}</li>`).join('') : '<li class="pn-empty">Nenhuma cliente encontrada.</li>';
    };
    draw();
    el.querySelector('#cn-q').addEventListener('input', (e) => { st.q = e.target.value; draw(); });
  }

  async function baseClientes(el, ctx, st = { q: '', f: 'todos', n: 40 }) {
    el.innerHTML = '<p class="pn-help">Carregando base de clientes…</p>';
    const r = await ctx.api('GET', '/api/base-clientes');
    const T = r.totais, principal = ctx.user.role === 'dono';
    el.innerHTML = `
      <p class="pn-cofre ${r.cofre ? '' : 'is-off'}" data-testid="text-cofre">${r.cofre ? 'Dados protegidos: banco criptografado (AES-256), visível só para as contas de dono. Cada ficha aberta fica registrada.' : 'Atenção: o banco ainda não está criptografado.'}</p>
      <div class="pn-kpis">
        <div><span>Clientes</span><strong>${T.todos}</strong><small>com conta ou que já pediram</small></div>
        <div><span>Com conta ativa</span><strong>${T.ativo}</strong><small>${T.semconta} pediram sem conta</small></div>
        <div><span>Desativados</span><strong>${T.desativado}</strong><small>não conseguem entrar</small></div>
        <div><span>Banidos</span><strong>${T.banido}</strong><small>bloqueados para conta e pedido</small></div>
      </div>
      <div class="pn-card">
        <div class="bc-filtros">
          <label class="bc-busca"><span class="sr-only">Buscar cliente</span><input type="search" id="bc-q" value="${esc(st.q)}" placeholder="Buscar por nome, e-mail, WhatsApp ou cidade" data-testid="input-busca-clientes"></label>
          <div class="pn-chips" role="tablist" aria-label="Situação">${[['todos', 'Todos', T.todos], ['ativo', 'Ativos', T.ativo], ['semconta', 'Sem conta', T.semconta], ['desativado', 'Desativados', T.desativado], ['banido', 'Banidos', T.banido]].map(([k, n, c]) => `<button type="button" role="tab" data-bf="${k}" aria-selected="${st.f === k}" data-testid="filtro-clientes-${k}">${n} <span>${c}</span></button>`).join('')}</div>
        </div>
        <ul class="bc-lista" id="bc-lista"></ul>
        <button class="btn btn--line btn--sm" type="button" id="bc-mais" hidden>Mostrar mais</button>
      </div>
      <dialog class="pn-dialog" id="bc-dlg"></dialog>`;
    const lista = el.querySelector('#bc-lista'), mais = el.querySelector('#bc-mais'), dlg = el.querySelector('#bc-dlg');
    const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const draw = () => {
      const k = norm(st.q), kd = st.q.replace(/\D/g, '');
      const r2 = r.clientes.filter((c) => (st.f === 'todos' || c.status === st.f) && (!k || norm(c.nome + ' ' + c.email + ' ' + c.cidade).includes(k) || (kd.length >= 3 && String(c.telefone).replace(/\D/g, '').includes(kd))));
      lista.innerHTML = r2.length ? r2.slice(0, st.n).map((c) => `<li class="bc" data-testid="cliente-${c.chave}">
        <div class="bc__top"><strong>${esc(c.nome)}</strong><span class="bc__st bc__st--${STC[c.status][1]}">${STC[c.status][0]}</span></div>
        <p class="bc__dados">${c.email ? esc(c.email) + ' · ' : ''}${esc(c.telefone) || 'sem WhatsApp'}${c.cidade ? ' · ' + esc(c.cidade) : ''}${c.docMasc ? ' · Doc. ' + esc(c.docMasc) : ''}</p>
        <p class="bc__num">${c.qtdPedidos} pedido(s) · ${brl(c.totalCents / 100)} pagos${c.ultimoPedido ? ' · último em ' + dia(c.ultimoPedido) : ''}${c.conta ? ' · conta desde ' + dia(c.criadoEm) : ''}${c.ultimoAcesso ? ' · acesso ' + dia(c.ultimoAcesso) : ''}${c.abertos ? ` · <strong>${c.abertos} em andamento</strong>` : ''}</p>
        ${c.banido ? `<p class="bc__ban">Banido em ${dia(c.banido.em)} por ${esc(c.banido.por)}: ${esc(c.banido.motivo)}</p>` : ''}
        ${c.conta && principal ? `<label class="bc__tipo">Tipo de conta<select data-tipo="${c.chave}" ${c.status !== 'ativo' ? 'disabled title="Reative a conta antes de mudar o tipo"' : ''} data-testid="select-tipo-${c.chave}"><option value="comprador" selected>Comprador</option><option value="administrativo">Administrativo</option></select></label>` : ''}
        <div class="bc__acts">
          <button class="pn-btn" type="button" data-ficha="${c.chave}" data-testid="button-ficha-${c.chave}">Ver ficha</button>
          ${principal ? `${c.conta && c.status === 'ativo' ? `<button class="pn-btn" type="button" data-ac="desativar" data-c="${c.chave}" data-testid="button-desativar-${c.chave}">Desativar</button>` : ''}
${c.status === 'desativado' ? `<button class="pn-btn" type="button" data-ac="reativar" data-c="${c.chave}" data-testid="button-reativar-${c.chave}">Reativar</button>` : ''}
${c.status === 'banido' ? `<button class="pn-btn" type="button" data-ac="desbanir" data-c="${c.chave}" data-testid="button-desbanir-${c.chave}">Desbanir</button>` : `<button class="pn-btn pn-btn--neg" type="button" data-ac="banir" data-c="${c.chave}" data-testid="button-banir-${c.chave}">Banir</button>`}
<button class="pn-btn pn-btn--neg" type="button" data-ac="excluir" data-c="${c.chave}" data-testid="button-excluir-${c.chave}">Excluir</button>
` : ''}
        </div></li>`).join('') : '<li class="pn-empty">Nenhum cliente neste filtro.</li>';
      mais.hidden = r2.length <= st.n;
    };
    draw();
    let tq; el.querySelector('#bc-q').addEventListener('input', (e) => { clearTimeout(tq); tq = setTimeout(() => { st.q = e.target.value; st.n = 40; draw(); }, 150); });
    el.querySelectorAll('[data-bf]').forEach((b) => b.addEventListener('click', () => { st.f = b.dataset.bf; st.n = 40; el.querySelectorAll('[data-bf]').forEach((x) => x.setAttribute('aria-selected', x === b)); draw(); }));
    mais.addEventListener('click', () => { st.n += 40; draw(); });
    const fechar = () => { dlg.close(); };
    const recarregar = () => baseClientes(el, ctx, st);
    lista.addEventListener('change', (e) => {
      const sel = e.target.closest('[data-tipo]'); if (!sel || sel.value !== 'administrativo') return;
      const c = r.clientes.find((x) => x.chave === sel.dataset.tipo); sel.value = 'comprador';
      dlg.innerHTML = `<form class="pn-form pn-form--1 pn-form--dlg" id="bc-f">
        <div class="pn-dialog__head"><h3>Tornar ${esc(c.nome)} Administrativo</h3><button class="modal__close" type="button" data-x aria-label="Fechar">×</button></div>
        <p class="pn-help">A conta passa a ver e mexer em pedidos, estoque, calculadoras, contatos e operação. Não vê custo, lucro, Financeiro, Pagamento e a base de clientes. A pessoa precisa entrar de novo. Para voltar a Comprador, use Contas › Equipe.</p>
        <label>Sua senha<input type="password" name="senha" autocomplete="current-password" required data-testid="input-senha-acao"></label>
        <label class="bc-cod" ${ctx.user.dois ? '' : 'hidden'}>Código do aplicativo autenticador<input name="codigo" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
        <p class="auth-err" role="alert" hidden></p>
        <button class="btn btn--primary" type="submit" data-testid="button-confirmar-promover">Mudar para Administrativo</button>
      </form>`;
      const f = dlg.querySelector('#bc-f'); dlg.querySelector('[data-x]').addEventListener('click', fechar);
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault(); const er = f.querySelector('.auth-err'); er.hidden = true;
        try { await ctx.api('POST', '/api/base-clientes/' + c.chave + '/acao', { acao: 'promover', ...Object.fromEntries(new FormData(f)) }); fechar(); ctx.toast(c.nome + ' agora é Administrativo e aparece em Contas › Equipe.'); await recarregar(); }
        catch (err) { er.textContent = err.message; er.hidden = false; if (err.data && err.data.precisa2fa) f.querySelector('.bc-cod').hidden = false; }
      });
      dlg.showModal(); f.querySelector('input').focus();
    });
    lista.addEventListener('click', async (e) => {
      const bf = e.target.closest('[data-ficha]'), ba = e.target.closest('[data-ac]');
      if (bf) {
        try {
          const { cliente: c } = await ctx.api('GET', '/api/base-clientes/' + bf.dataset.ficha);
          dlg.innerHTML = `<div class="pn-form--dlg bc-ficha" data-testid="dlg-ficha">
            <div class="pn-dialog__head"><h3>${esc(c.nome)}</h3><button class="modal__close" type="button" data-x aria-label="Fechar">×</button></div>
            <p><span class="bc__st bc__st--${STC[c.status][1]}">${STC[c.status][0]}</span></p>
            <dl class="pn-dl">
              <dt>E-mail</dt><dd>${esc(c.email) || '–'}</dd><dt>WhatsApp</dt><dd>${esc(c.telefone) || '–'}</dd>
              <dt>CPF/CNPJ</dt><dd data-testid="text-ficha-doc">${esc(c.documento) || '–'}</dd><dt>Endereço</dt><dd>${esc(c.endereco) || '–'}${c.cep ? ' · CEP ' + esc(c.cep) : ''}</dd>
              <dt>Cidade</dt><dd>${esc(c.cidade) || '–'}</dd><dt>Conta</dt><dd>${c.conta ? 'criada em ' + dia(c.criadoEm) + (c.ultimoAcesso ? ' · último acesso ' + dia(c.ultimoAcesso) : '') : 'sem conta no site'}</dd>
              <dt>Compras</dt><dd>${c.qtdPagos} paga(s) de ${c.qtdPedidos} · ${brl(c.totalCents / 100)}</dd>
            </dl>
            <h4 class="pn-sub">Pedidos</h4>
            ${c.pedidos.length ? `<ul class="bc-peds">${c.pedidos.map((x) => `<li><strong>${esc(x.ref) || '#' + x.id}</strong> · ${dia(x.criadoEm)} · ${x.pecas} peças · ${brl(x.totalCents / 100)} · ${STP[x.status] || x.status}</li>`).join('')}</ul>` : '<p class="pn-help">Nenhum pedido.</p>'}
            <p class="pn-help">Esta consulta foi registrada em Contas › Segurança dos dados.</p>
          </div>`;
          dlg.querySelector('[data-x]').addEventListener('click', fechar); dlg.showModal();
        } catch (err) { ctx.toast(err.message, true); }
        return;
      }
      if (!ba) return;
      const ac = ba.dataset.ac, c = r.clientes.find((x) => x.chave === ba.dataset.c);
      const enviar = async (corpo) => { await ctx.api('POST', '/api/base-clientes/' + c.chave + '/acao', { acao: ac, ...corpo }); };
      if (ac === 'desativar' || ac === 'reativar' || ac === 'desbanir') {
        const txt = { desativar: `Desativar a conta de ${c.nome}? A pessoa sai de todos os aparelhos e não consegue entrar até você reativar.`, reativar: `Reativar a conta de ${c.nome}?`, desbanir: `Desbanir ${c.nome}? O e-mail, o WhatsApp e o documento voltam a poder criar conta e fazer pedidos.` }[ac];
        if (!(await perguntar(txt, { desativar: 'Desativar', reativar: 'Reativar', desbanir: 'Desbanir' }[ac], ac === 'desativar'))) return;
        try { await enviar({}); ctx.toast({ desativar: 'Conta desativada.', reativar: 'Conta reativada.', desbanir: 'Cliente desbanido.' }[ac]); await recarregar(); } catch (err) { ctx.toast(err.message, true); }
        return;
      }
      const ban = ac === 'banir';
      dlg.innerHTML = `<form class="pn-form pn-form--1 pn-form--dlg" id="bc-f">
        <div class="pn-dialog__head"><h3>${ban ? 'Banir' : 'Excluir'} ${esc(c.nome)}</h3><button class="modal__close" type="button" data-x aria-label="Fechar">×</button></div>
        <p class="pn-help">${ban ? 'A conta é desativada e o e-mail, o WhatsApp e o CPF/CNPJ deste cliente ficam bloqueados: não conseguem criar conta nem fazer pedidos. Dá para desbanir depois.' : `Apaga a conta, o carrinho salvo e os avisos de reposição deste cliente. Os ${c.qtdPedidos} pedido(s) continuam no financeiro, mas sem nome, WhatsApp, documento e endereço. <strong>Não dá para desfazer.</strong>`}</p>
        ${ban ? '<label>Motivo (fica no registro)<input name="motivo" maxlength="200" required placeholder="Ex.: golpe, calote, comportamento abusivo" data-testid="input-motivo-ban"></label>' : '<label>Digite EXCLUIR para confirmar<input name="confirmar" autocomplete="off" required data-testid="input-confirmar-excluir"></label>'}
        <label>Sua senha<input type="password" name="senha" autocomplete="current-password" required data-testid="input-senha-acao"></label>
        <label class="bc-cod" ${ctx.user.dois ? '' : 'hidden'}>Código do aplicativo autenticador<input name="codigo" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
        <p class="auth-err" role="alert" hidden></p>
        <button class="btn btn--primary btn--neg" type="submit" data-testid="button-confirmar-${ac}">${ban ? 'Banir cliente' : 'Excluir dados do cliente'}</button>
      </form>`;
      const f = dlg.querySelector('#bc-f'); dlg.querySelector('[data-x]').addEventListener('click', fechar);
      f.addEventListener('submit', async (ev) => {
        ev.preventDefault(); const er = f.querySelector('.auth-err'); er.hidden = true;
        try { await enviar(Object.fromEntries(new FormData(f))); fechar(); ctx.toast(ban ? 'Cliente banido.' : 'Dados do cliente excluídos.'); await recarregar(); }
        catch (err) { er.textContent = err.message; er.hidden = false; if (err.data && err.data.precisa2fa) f.querySelector('.bc-cod').hidden = false; }
      });
      dlg.showModal(); f.querySelector('input').focus();
    });
  }
  async function banidos(el, ctx) {
    el.innerHTML = '<p class="pn-help">Carregando…</p>';
    const r = await ctx.api('GET', '/api/base-clientes');
    el.innerHTML = `<section class="pn-card"><h3>Lista de bloqueio (${r.banidos.length})</h3>
      <p class="pn-help">E-mails, WhatsApp e CPF/CNPJ que não podem criar conta nem fazer pedidos. O bloqueio continua valendo mesmo se os dados do cliente forem excluídos.</p>
      ${r.banidos.length ? `<ul class="bc-lista">${r.banidos.map((b) => `<li class="bc" data-testid="banido-${b.id}"><div class="bc__top"><strong>${esc(b.nome) || 'Sem nome'}</strong>${b.excluido ? '<span class="bc__st bc__st--neutro">Dados excluídos</span>' : ''}</div>
        <p class="bc__dados">${[b.email, b.tel, b.docMasc].filter(Boolean).map(esc).join(' · ') || '–'}</p>
        <p class="bc__ban">Banido em ${dia(b.em)} por ${esc(b.por)}: ${esc(b.motivo)}</p>
        <div class="bc__acts"><button class="pn-btn" type="button" data-unban="${b.id}" data-testid="button-unban-${b.id}">Desbanir</button></div></li>`).join('')}</ul>` : '<p class="pn-empty">Ninguém banido.</p>'}</section>`;
    el.querySelectorAll('[data-unban]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await perguntar('Remover este bloqueio?', 'Desbanir'))) return;
      try { await ctx.api('DELETE', '/api/base-clientes/banidos/' + b.dataset.unban); ctx.toast('Bloqueio removido.'); await banidos(el, ctx); } catch (e) { ctx.toast(e.message, true); }
    }));
  }
  async function segurancaDados(el, ctx) {
    el.innerHTML = '<p class="pn-help">Carregando…</p>';
    const r = await ctx.api('GET', '/api/seguranca-dados');
    el.innerHTML = `<div class="pn-grid pn-grid--2">
      <section class="pn-card"><h3>Como os dados ficam guardados</h3>
        <ul class="pn-perms">
          <li><strong>Criptografia</strong> ${r.cofre.ativo ? `Ligada. O banco inteiro (clientes, pedidos, contas e chave Pix) é gravado com ${r.cofre.alg}; a chave fica em ${esc(r.cofre.origem)}, longe dos dados.` : 'Desligada.'}</li>
          <li><strong>Comprovantes</strong> Criptografados do mesmo jeito e abertos só pela equipe.</li>
          <li><strong>Senhas</strong> Nunca são guardadas: fica só uma impressão digital (scrypt) que não dá para reverter.</li>
          <li><strong>Fora do ar público</strong> Nada disso fica nas páginas do site. Só o servidor lê, e só depois do login.</li>
          <li><strong>Quem vê</strong> A base de clientes completa só abre na conta de dono. O administrativo vê apenas o necessário para atender os pedidos.</li>
          <li><strong>Cópias de segurança</strong> ${r.local ? 'Automáticas a cada hora (últimas 72), também criptografadas.' : 'Automáticas todo dia (últimas 30), também criptografadas.'}</li>
        </ul>
        ${r.local ? '<p class="pn-help"><strong>Importante:</strong> guarde uma cópia do arquivo chave-dados.key em local seguro (pendrive ou cofre de senhas). Sem ele, as cópias de segurança não abrem.</p>' : ''}
      </section>
      <section class="pn-card"><h3>Resumo</h3>
        <dl class="pn-dl"><dt>Contas de clientes</dt><dd>${r.contas}</dd><dt>Bloqueios ativos</dt><dd>${r.banidos}</dd><dt>Sessões abertas</dt><dd>${r.sessoes}</dd></dl>
        <p class="pn-help">Para encerrar todas as sessões, use Contas › Equipe › Segurança.</p>
      </section></div>
      <section class="pn-card"><h3>Registro de acesso aos dados</h3>
        <p class="pn-help">Fichas consultadas, banimentos, exclusões e cópias de segurança baixadas.</p>
        ${r.acessos.length ? `<div class="pn-table-wrap pn-scroll"><table class="pn-table pn-table--mini"><thead><tr><th>Quando</th><th>Quem</th><th>O quê</th></tr></thead><tbody>${r.acessos.map((x) => `<tr><td>${dt(x.em)}</td><td>${esc(x.por)}</td><td class="pn-wrap">${esc(x.acao)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pn-empty">Nenhum acesso registrado ainda.</p>'}
      </section>`;
  }

  // ---------- Grupos do painel (abas com subdivisões) ----------
  const lembra = { get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* */ } } };
  function grupo(g) {
    return async (el, ctx) => {
      const chave = 'ruah.sub.' + g.id;
      let atual = g.subs.find((x) => x.id === lembra.get(chave)) || g.subs[0];
      el.innerHTML = `${g.subs.length > 1 ? `<nav class="pn-subnav" role="tablist" aria-label="${esc(g.nome)}">${g.subs.map((x) => `<button type="button" role="tab" data-sub="${x.id}" aria-selected="${x === atual}" data-testid="sub-${x.id}">${esc(x.nome)}</button>`).join('')}</nav>` : ''}<div class="pn-subbody"></div>`;
      const corpo = el.querySelector('.pn-subbody');
      const abrir = async (x) => {
        atual = x; lembra.set(chave, x.id);
        el.querySelectorAll('[data-sub]').forEach((b) => b.setAttribute('aria-selected', b.dataset.sub === x.id));
        corpo.innerHTML = '<p class="pn-help">Carregando…</p>';
        await x.render(corpo, ctx);
      };
      el.querySelectorAll('[data-sub]').forEach((b) => b.addEventListener('click', () => abrir(g.subs.find((x) => x.id === b.dataset.sub))));
      await abrir(atual);
    };
  }

  // ---------- Operação ----------
  function operacao(el) {
    const hoje = new Date().toLocaleDateString('pt-BR');
    const item = (id, t, d) => `<li><label class="pn-check"><input type="checkbox" data-testid="check-${id}"><span><strong>${t}</strong>${d}</span></label></li>`;
    el.innerHTML = `
      <div class="pn-grid pn-grid--2">
        <section class="pn-card">
          <h3>Checklist diário · ${hoje}</h3>
          <p class="pn-help">Marque conforme concluir. Serve de guia para o dia; as marcações não ficam salvas.</p>
          <ul class="pn-checklist">
            ${item('separacao', 'Separação e conferência de pedidos', 'Pagamento confirmado, itens separados e dados de entrega completos.')}
            ${item('dupla', 'Dupla conferência', 'Quantidade, modelo, cor/pedra e numeração antes de fechar o pacote e depois da etiqueta.')}
            ${item('protecao', 'Proteção física', 'Correntes e peças com pedras separadas para evitar embaraço, risco ou perda de pedras.')}
            ${item('disponibilidade', 'Atualizar disponibilidade', 'Baixar no controle e no catálogo os itens esgotados ou reservados.')}
            ${item('rastreio', 'Expedição e rastreio', 'Despachar no prazo e enviar o código de rastreio ao comprador.')}
            ${item('caixa', 'Caixa operacional', 'Todo valor recebido entra no caixa da empresa, nunca direto no pessoal.')}
          </ul>
        </section>
        <section class="pn-card">
          <h3>Checklist semanal</h3>
          <ul class="pn-checklist">
            ${item('balanco', 'Balanço por categoria', 'Contar brincos, pulseiras, colares e anéis de maior giro e conferir mínimos.')}
            ${item('compras', 'Planejamento de compras', 'Lista de reposição com base na saída da semana e nos pedidos em aberto.')}
            ${item('recompra', 'Avisos de recompra', 'Chamar clientes cujo ciclo de reposição está vencendo e avisar sobre best-sellers repostos.')}
            ${item('recebimento', 'Confirmar recebimentos', 'Confirmar com os clientes que receberam e pedir feedback.')}
          </ul>
          <h3 class="pn-sub">Revisão do mês</h3>
          <ul class="pn-checklist">
            ${item('precos', 'Revisar preços', 'Reavaliar metal, insumos e taxas quando houver reajuste de fornecedor.')}
            ${item('indicadores', 'Indicadores', 'Margem de contribuição, giro por categoria, ticket médio, inadimplência e ponto de equilíbrio.')}
            ${item('reserva', 'Reserva de capital de giro', 'Separar a parte do lucro destinada à reposição de bruto e prata.')}
            ${item('prolabore', 'Pró-labore', 'Retirada só na data fixa e dentro da margem comprovada.')}
          </ul>
        </section>
      </div>`;
  }

  // ---------- Clientes, pós-venda e recompra ----------
  const TIPO_LEMB = {
    novo: ['Pedido novo sem resposta', (x) => `Olá, ${x.nome.split(' ')[0]}. Aqui é da Ruah Semijoias. Recebemos o seu pedido ${x.ref || '#' + x.id} e já estamos conferindo as peças. Em instantes confirmo tudo com você por aqui.`],
    cobranca: ['Sinal pendente há mais de 24 h', (x) => `Olá, ${x.nome.split(' ')[0]}. Passando para lembrar do pedido ${x.ref || '#' + x.id}: para garantir sua vaga na fila de produção, o sinal é de ${brl((x.sinalCents || 0) / 100)}. Assim que o comprovante chegar, seu pedido entra na fila. Posso te mandar os dados de pagamento de novo?`],
    recebimento: ['Confirmar recebimento (5 a 7 dias após o envio)', (x) => `Olá, ${x.nome.split(' ')[0]}. Aqui é da Ruah Semijoias. Seu pedido ${x.ref || '#' + x.id} já chegou certinho? Se puder, me conta o que achou das peças. Seu retorno ajuda muito a gente.`],
    reposicao: ['Ciclo de reposição (25 a 30 dias)', (x) => `Olá, ${x.nome.split(' ')[0]}. Aqui é da Ruah Semijoias. Já faz ${x.dias} dias da sua última compra e chegaram lançamentos novos no catálogo. Se quiser repor os modelos que mais saíram para você${x.cats && x.cats.length ? ' (' + x.cats.join(', ') + ')' : ''}, eu separo com prioridade na fila.`],
  };
  async function clientes(el, ctx, busca = '') {
    el.innerHTML = '<p class="pn-help">Carregando clientes…</p>';
    const [cl, av, ca, dp] = await Promise.all([ctx.api('GET', '/api/clientes'), ctx.api('GET', '/api/avisos'), ctx.api('GET', '/api/carrinhos'), ctx.api('GET', '/api/depoimentos?todos=1')]);
    const c = (v) => brl(v / 100);
    const avP = av.avisos.filter((x) => !x.avisadoEm);
    const segs = cl.clientes.reduce((a, x) => (a[x.segmento] = (a[x.segmento] || 0) + 1, a), {});
    const q = busca.toLowerCase();
    const lista = cl.clientes.filter((x) => !q || (x.nome + ' ' + x.telefone + ' ' + (x.cidade || '')).toLowerCase().includes(q));
    el.innerHTML = `
      <div class="pn-kpis">
        <div><span>Clientes</span><strong>${cl.clientes.length}</strong><small>${segs['Recorrente'] || 0} recorrentes · ${segs['Inativo'] || 0} inativos</small></div>
        <div class="${cl.lembretes.length ? 'is-alert' : ''}"><span>Para contatar</span><strong data-testid="text-lembretes">${cl.lembretes.length}</strong><small>lembretes de pós-venda</small></div>
        <div><span>Avise-me pendentes</span><strong>${avP.length}</strong><small>pedidos de aviso de reposição</small></div>
        <div><span>Carrinhos abertos</span><strong>${ca.carrinhos.length}</strong><small>clientes com conta que não finalizaram</small></div>
      </div>
      <section class="pn-card"><h3>Para contatar hoje</h3>
        <p class="pn-help">Rotina do Manual de Atendimento: confirmar recebimento entre 5 e 7 dias após o envio e oferecer reposição entre 25 e 30 dias após a compra. Abra o WhatsApp com a mensagem pronta e marque como feito.</p>
        ${cl.lembretes.length ? `<ul class="ped-list">${cl.lembretes.map((x) => { const [t, m] = TIPO_LEMB[x.tipo]; const w = waCli(x.telefone, m(x)); return `<li class="ped" data-testid="lembrete-${x.tipo}-${x.id}"><div class="ped__head"><div><strong>${esc(x.nome)}</strong> <span class="ped__st">${t}</span><br><small>Pedido ${esc(x.ref) || '#' + x.id} · desde ${dData(x.desde)}</small></div></div><div class="ped__acts">${w ? `<a class="btn btn--sm btn--primary" href="${w}" target="_blank" rel="noopener">Abrir WhatsApp com a mensagem</a>` : '<small>sem telefone válido</small>'}<button class="pn-btn" type="button" data-feito="${x.id}" data-tipo="${x.tipo}" data-testid="button-feito-${x.tipo}-${x.id}">Marcar como contatado</button></div></li>`; }).join('')}</ul>` : '<p class="pn-empty">Nenhum contato pendente hoje.</p>'}
      </section>
      <div class="pn-grid pn-grid--2">
        <section class="pn-card"><h3>Avise-me quando chegar</h3>
          <p class="pn-help">Clientes que pediram aviso de peças esgotadas. Quando repor o estoque, avise e marque.</p>
          ${av.avisos.length ? `<div class="pn-table-wrap"><table class="pn-table pn-table--mini"><thead><tr><th>Peça</th><th>Cliente</th><th>Pedido em</th><th></th></tr></thead><tbody>${av.avisos.slice(0, 80).map((x) => { const w = waCli(x.telefone, `Olá, ${x.nome.split(' ')[0]}. Aqui é da Ruah Semijoias. A peça ${x.n}${x.vt ? ' (' + x.vt + ')' : ''} que você pediu para avisar voltou ao estoque. Quer que eu separe para você?`); return `<tr${x.avisadoEm ? ' class="is-dim"' : ''}><td class="pn-wrap">${esc(x.n)}${x.vt ? ' · ' + esc(x.vt) : ''}${x.sku ? ` <small>[${esc(x.sku)}]</small>` : ''}</td><td>${esc(x.nome)}<br><small>${esc(x.telefone)}</small></td><td>${dData(x.criadoEm)}</td><td>${x.avisadoEm ? 'Avisado ' + dData(x.avisadoEm) : `${w ? `<a class="pn-link" href="${w}" target="_blank" rel="noopener">Avisar</a> · ` : ''}<button class="pn-btn" type="button" data-avisado="${x.id}">Marcar avisado</button>`} <button class="pn-btn" type="button" data-avdel="${x.id}" aria-label="Excluir aviso">Excluir</button></td></tr>`; }).join('')}</tbody></table></div>` : '<p class="pn-empty">Nenhum pedido de aviso ainda.</p>'}
        </section>
        <section class="pn-card"><h3>Carrinhos abertos</h3>
          <p class="pn-help">Clientes com conta que montaram um carrinho e não enviaram o pedido. Um contato gentil costuma recuperar parte deles.</p>
          ${ca.carrinhos.length ? `<ul class="pn-itens">${ca.carrinhos.map((x) => { const w = waCli(x.telefone, `Olá, ${x.nome.split(' ')[0]}. Aqui é da Ruah Semijoias. Vi que você montou um pedido com ${x.pecas} peças no nosso site. Ficou alguma dúvida sobre preço, frete ou prazo? Posso te ajudar a finalizar.`); return `<li><strong>${esc(x.nome)}</strong> · ${x.pecas} peças · ${c(x.totalCents)} · ${dt(x.em)}<br><small>${x.itens.slice(0, 4).map((i) => `${i.q}× ${esc(i.n)}`).join(', ')}${x.itens.length > 4 ? '…' : ''}</small><br>${w ? `<a class="pn-link" href="${w}" target="_blank" rel="noopener">Chamar no WhatsApp</a>` : `<small>${esc(x.email)} · sem telefone na conta</small>`} ${x.contatoEm ? `<small>· contatado ${dData(x.contatoEm)}</small>` : `<button class="pn-btn" type="button" data-cart="${x.userId}">Marcar contatado</button>`}</li>`; }).join('')}</ul>` : '<p class="pn-empty">Nenhum carrinho aberto.</p>'}
        </section>
      </div>
      <section class="pn-card"><div class="pn-row"><h3>Base de clientes</h3><label class="pn-inline">Buscar<input id="cl-busca" value="${esc(busca)}" placeholder="Nome, telefone ou cidade" data-testid="input-busca-clientes"></label></div>
        <p class="pn-help">Agrupado pelo telefone do pedido. Recorrente: 3 ou mais compras e última há até 45 dias. Inativo: sem compra há mais de 60 dias.</p>
        ${lista.length ? `<div class="pn-table-wrap"><table class="pn-table"><thead><tr><th>Cliente</th><th>Segmento</th><th>Pedidos</th><th>Total pago</th><th>Ticket</th><th>Última compra</th><th></th></tr></thead><tbody>${lista.slice(0, 200).map((x) => { const w = waCli(x.telefone, `Olá, ${x.nome.split(' ')[0]}. Aqui é da Ruah Semijoias.`); return `<tr><td>${esc(x.nome)}<br><small>${esc(x.telefone)}${x.cidade ? ' · ' + esc(x.cidade) : ''}</small></td><td>${esc(x.segmento)}</td><td>${x.pagos} de ${x.pedidos}</td><td>${c(x.total)}</td><td>${c(x.ticket)}</td><td>${x.recenciaDias === null ? '–' : x.recenciaDias === 0 ? 'hoje' : 'há ' + x.recenciaDias + ' dias'}</td><td>${w ? `<a class="pn-link" href="${w}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</td></tr>`; }).join('')}</tbody></table></div>` : '<p class="pn-empty">Nenhum cliente ainda. Eles aparecem aqui a partir dos pedidos.</p>'}
      </section>
      <section class="pn-card"><h3>Depoimentos de clientes</h3>
        <p class="pn-help">Só aparecem no site depoimentos reais cadastrados aqui, com autorização do cliente. Sem depoimentos, a seção fica oculta.</p>
        <form class="pn-form" id="f-dep">
          <label>Nome ou loja<input name="nome" required maxlength="60" data-testid="input-dep-nome"></label>
          <label>Cidade<input name="cidade" maxlength="60"></label>
          <label>Perfil<select name="perfil"><option value="">Não informar</option><option>Lojista</option><option>Revendedora</option><option>Ourives</option><option>Cliente final</option></select></label>
          <label class="pn-span">Depoimento<textarea name="texto" required maxlength="500" rows="3" data-testid="input-dep-texto"></textarea></label>
          <label class="consent pn-span"><input type="checkbox" name="autorizado" required><span>O cliente autorizou a publicação do nome e do depoimento no site.</span></label>
          <button class="btn btn--primary" type="submit" data-testid="button-salvar-depoimento">Adicionar depoimento</button>
        </form>
        ${dp.depoimentos.length ? `<ul class="pn-itens">${dp.depoimentos.map((x) => `<li><strong>${esc(x.nome)}</strong>${x.cidade ? ' · ' + esc(x.cidade) : ''}${x.perfil ? ' · ' + esc(x.perfil) : ''} · ${x.ativo ? 'publicado' : '<span class="neg">oculto</span>'}<br>"${esc(x.texto)}"<br><button class="pn-btn" type="button" data-dep="${x.id}" data-ativo="${x.ativo}">${x.ativo ? 'Ocultar' : 'Publicar'}</button> <button class="pn-btn" type="button" data-depdel="${x.id}">Excluir</button></li>`).join('')}</ul>` : ''}
      </section>`;
    const go = async (fn, okMsg) => { try { await fn(); ctx.toast(okMsg); await clientes(el, ctx, busca); } catch (e) { ctx.toast(e.message, true); } };
    el.querySelectorAll('[data-feito]').forEach((b) => b.addEventListener('click', () => go(() => ctx.api('PATCH', '/api/pedidos/' + b.dataset.feito, { contato: b.dataset.tipo }), 'Contato registrado.')));
    el.querySelectorAll('[data-avisado]').forEach((b) => b.addEventListener('click', () => go(() => ctx.api('PATCH', '/api/avisos/' + b.dataset.avisado, {}), 'Aviso marcado como enviado.')));
    el.querySelectorAll('[data-avdel]').forEach((b) => b.addEventListener('click', () => perguntar('Excluir este pedido de aviso?', 'Excluir', true).then((ok) => ok && go(() => ctx.api('DELETE', '/api/avisos/' + b.dataset.avdel), 'Aviso excluído.'))));
    el.querySelectorAll('[data-cart]').forEach((b) => b.addEventListener('click', () => go(() => ctx.api('PATCH', '/api/carrinhos/' + b.dataset.cart, {}), 'Carrinho marcado como contatado.')));
    el.querySelectorAll('[data-dep]').forEach((b) => b.addEventListener('click', () => go(() => ctx.api('PATCH', '/api/depoimentos/' + b.dataset.dep, { ativo: b.dataset.ativo !== 'true' }), 'Depoimento atualizado.')));
    el.querySelectorAll('[data-depdel]').forEach((b) => b.addEventListener('click', () => perguntar('Excluir este depoimento?', 'Excluir', true).then((ok) => ok && go(() => ctx.api('DELETE', '/api/depoimentos/' + b.dataset.depdel), 'Depoimento excluído.'))));
    el.querySelector('#f-dep').addEventListener('submit', (e) => { e.preventDefault(); const f = new FormData(e.target); const body = Object.fromEntries(f); body.autorizado = !!f.get('autorizado'); go(() => ctx.api('POST', '/api/depoimentos', body), 'Depoimento publicado no site.'); });
    let tm; el.querySelector('#cl-busca').addEventListener('input', (e) => { clearTimeout(tm); const v = e.target.value; tm = setTimeout(() => clientes(el, ctx, v).then(() => { const i = el.querySelector('#cl-busca'); i.focus(); i.setSelectionRange(v.length, v.length); }), 350); });
  }

  // ---------- Métricas do site ----------
  async function metricas(el, ctx, nd = 30) {
    el.innerHTML = '<p class="pn-help">Carregando métricas…</p>';
    const r = await ctx.api('GET', '/api/metricas?dias=' + nd);
    const dono = ctx.user.role === 'dono' || ctx.user.role === 'dono2', c = (v) => brl(v / 100), F = r.funil;
    const taxa = (a, b) => (b ? pct((a / b) * 100) : '–');
    const etapas = [['Visitas', F.visita], ['Viram um produto', F.produto], ['Adicionaram ao pedido', F.add], ['Abriram o carrinho', F.carrinho], ['Enviaram o pedido', F.pedidos], ['Pagaram o sinal', F.comSinal]];
    const mx = Math.max(1, ...etapas.map((x) => x[1]));
    const maxDia = Math.max(1, ...r.dias.map((d) => d.visita || 0));
    const MOT = { divergencia: 'Divergência de itens', avaria: 'Avaria no transporte', defeito: 'Defeito de fabricação', troca: 'Troca', atraso: 'Atraso', outro: 'Outro' };
    el.innerHTML = `
      <div class="pn-chips" role="tablist" aria-label="Período">${[[7, '7 dias'], [30, '30 dias'], [90, '90 dias']].map(([d, n]) => `<button type="button" role="tab" data-nd="${d}" aria-selected="${d === nd}">${n}</button>`).join('')}</div>
      <div class="pn-kpis">
        <div><span>Visitas</span><strong data-testid="text-met-visitas">${F.visita}</strong><small>sessões no site</small></div>
        <div><span>Conversão em pedido</span><strong>${taxa(F.pedidos, F.visita)}</strong><small>pedidos por visita</small></div>
        <div><span>Pedido para sinal</span><strong>${taxa(F.comSinal, F.pedidos)}</strong><small>pedidos que pagaram o sinal</small></div>
        <div><span>Buscas sem resultado</span><strong>${r.semResultado.reduce((t, x) => t + x.sem, 0)}</strong><small>oportunidades de cadastro</small></div>
      </div>
      <div class="pn-grid pn-grid--2">
        <section class="pn-card"><h3>Funil de compra · ${nd} dias</h3>
          <ul class="met-funil">${etapas.map(([n, v], i) => `<li><span>${n}</span><div class="met-bar"><i style="width:${(v / mx) * 100}%"></i></div><strong>${v}</strong><small>${i ? (v > etapas[i - 1][1] ? 'várias peças por pessoa' : taxa(v, etapas[i - 1][1]) + ' da etapa anterior') : ''}</small></li>`).join('')}</ul>
          <p class="pn-help">Contagem anônima, sem dados pessoais. A maior queda indica onde melhorar: fotos e preço (produto para pedido), frete e mínimo (carrinho para envio) ou atendimento (pedido para sinal).</p>
        </section>
        <section class="pn-card"><h3>Visitas por dia</h3>
          <div class="met-dias" role="img" aria-label="Visitas por dia no período">${r.dias.map((d) => `<i title="${d.d.split('-').reverse().join('/')}: ${d.visita || 0} visitas" style="height:${((d.visita || 0) / maxDia) * 100}%"></i>`).join('')}</div>
          <p class="pn-help">${r.dias[0].d.split('-').reverse().join('/')} a ${r.dias[r.dias.length - 1].d.split('-').reverse().join('/')} · pico de ${maxDia} visitas</p>
        </section>
      </div>
      <div class="pn-grid pn-grid--2">
        <section class="pn-card"><h3>Peças mais vistas</h3>
          ${r.maisVistos.length ? `<div class="pn-table-wrap"><table class="pn-table pn-table--mini"><thead><tr><th>Peça</th><th>Vistas</th><th>Adições</th><th>Vendidas</th></tr></thead><tbody>${r.maisVistos.map((x) => `<tr><td class="pn-wrap">${esc(x.n)}</td><td>${x.views}</td><td>${x.adds}</td><td>${x.vendidos}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pn-empty">Ainda sem visualizações registradas.</p>'}
        </section>
        <section class="pn-card"><h3>Muito vistas e sem venda</h3>
          <p class="pn-help">Revise foto, preço ou descrição destas peças, ou ofereça no WhatsApp.</p>
          ${r.vistosSemVenda.length ? `<ul class="pn-itens">${r.vistosSemVenda.map((x) => `<li>${esc(x.n)} · ${x.views} ${x.views === 1 ? 'vista' : 'vistas'} · ${x.adds} ${x.adds === 1 ? 'adição' : 'adições'}</li>`).join('')}</ul>` : '<p class="pn-empty">Nada a destacar.</p>'}
        </section>
      </div>
      <div class="pn-grid pn-grid--2">
        <section class="pn-card"><h3>Buscas sem resultado</h3>
          <p class="pn-help">O que os clientes procuraram e não encontraram. Cadastre a peça, ajuste o nome ou use o termo na descrição.</p>
          ${r.semResultado.length ? `<ul class="pn-itens">${r.semResultado.map((x) => `<li><strong>${esc(x.q)}</strong> · ${x.sem} ${x.sem === 1 ? 'vez' : 'vezes'} sem resultado · última em ${dData(x.ult)}</li>`).join('')}</ul>` : '<p class="pn-empty">Nenhuma busca sem resultado.</p>'}
          <h3 class="pn-sub">Termos mais buscados</h3>
          ${r.maisBuscados.length ? `<p>${r.maisBuscados.map((x) => `${esc(x.q)} (${x.n})`).join(' · ')}</p>` : '<p class="pn-empty">Sem buscas ainda.</p>'}
        </section>
        <section class="pn-card"><h3>Curva ABC · ${nd} dias</h3>
          <p class="pn-help">A: peças que somam 80% do faturamento, nunca podem faltar. B: próximos 15%. C: restante, compre sob demanda.</p>
          ${r.abc.length ? `<div class="pn-table-wrap"><table class="pn-table pn-table--mini"><thead><tr><th>Classe</th><th>Peça</th><th>Qtd.</th>${dono ? '<th>Faturado</th>' : ''}</tr></thead><tbody>${r.abc.map((x) => `<tr><td><strong>${x.classe}</strong></td><td class="pn-wrap">${esc(x.n)}</td><td>${x.q}</td>${dono ? `<td>${c(x.v)}</td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="pn-empty">Sem vendas pagas no período.</p>'}
          <h3 class="pn-sub">Ocorrências pós-venda</h3>
          ${Object.keys(r.ocorrencias).length ? `<ul class="pn-itens">${Object.entries(r.ocorrencias).map(([k, n]) => `<li>${MOT[k] || k}: <strong>${n}</strong></li>`).join('')}</ul>` : '<p class="pn-empty">Nenhuma ocorrência registrada no período.</p>'}
        </section>
      </div>`;
    el.querySelectorAll('[data-nd]').forEach((b) => b.addEventListener('click', () => metricas(el, ctx, +b.dataset.nd)));
  }

  window.RuahGestao = {
    tabs(role, extra) {
      const dono = role === 'dono' || role === 'dono2', principal = role === 'dono';
      const P = (parte) => (el, ctx) => parametros(el, { ...ctx, parte });
      const t = [
        { id: 'vendas', nome: 'Vendas e pedidos', subs: [{ id: 'pedidos', nome: 'Pedidos', render: pedidos }, { id: 'feedback', nome: 'Feedback', render: feedbacks }, ...(dono ? [{ id: 'financeiro', nome: 'Financeiro', render: financeiro }] : []), { id: 'clientes', nome: 'Clientes e pós-venda', render: clientes }, { id: 'contatos', nome: 'Contatos recebidos', render: contatos }, ...(principal ? [{ id: 'avisos', nome: 'Avisos por e-mail', render: avisosEmail }] : []), { id: 'metricas', nome: 'Métricas do site', render: metricas }, { id: 'rotina', nome: 'Rotina', render: operacao }] },
        { id: 'pecas', nome: 'Peças', subs: [{ id: 'produtos', nome: 'Produtos e estoque', render: produtos }, { id: 'loja', nome: 'Regras, frete e textos', render: P('loja') }] },
        ...(principal ? [{ id: 'pagamento', nome: 'Pagamento', subs: [{ id: 'pix', nome: 'Pix', render: P('pagamento') }] }] : []),
        { id: 'calc', nome: 'Calculadora', subs: [{ id: 'calculadoras', nome: 'Calculadoras', render: calculadoras }, { id: 'custos', nome: 'Custos base', render: P('custos') }] },
        ...(dono ? [{ id: 'contas', nome: 'Contas', subs: [{ id: 'clientes-base', nome: 'Clientes', render: (el, ctx) => baseClientes(el, ctx) }, { id: 'usuarios', nome: 'Equipe', render: usuarios }, ...(principal ? [{ id: 'banidos', nome: 'Banidos', render: banidos }, { id: 'seguranca', nome: 'Segurança dos dados', render: segurancaDados }] : [])] }] : []),
      ];
      if (role === 'administrativo') t.splice(t.findIndex((g) => g.id === 'calc'), 0, { id: 'nomes', nome: 'Clientes', subs: [{ id: 'nomes-pedidos', nome: 'Clientes e pedidos', render: clientesNomes }] });
      const conta = extra && extra.conta;
      if (conta) t.push({ id: 'conta', nome: 'Minha conta', subs: [{ id: 'dados', nome: 'Meus dados', render: conta }, ...(principal ? [{ id: 'backup', nome: 'Cópia de segurança', render: P('conta') }] : [])] });
      t.forEach((g) => { g.render = grupo(g); });
      return t;
    },
  };
})();
