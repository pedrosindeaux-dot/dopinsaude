// ==================== MÓDULO FINANCEIRO (DÔPIN SAÚDE) ====================
// 1) Gaveta com saldo acumulado dia a dia (abertura / suprimento / sangria)
// 2) Fechamento por período (data inicial e final) — consulta agregada no Worker/D1
// 3) Funcionários CLT: cadastro, pagamento de salário (vira Saída) e alertas de vencimento
(function () {
  const esc = (v) => window.escapeHTML(v);
  const brl = (v) => window.fmtBRL(v);
  const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '-');
  const compBR = (comp) => (comp ? `${comp.slice(5, 7)}/${comp.slice(0, 4)}` : '-');
  const hoje = () => window.db.dataServidor || window.hojeISO();
  const isAdmin = () => window.sessaoAtual?.perfil === 'Administração';
  const FORMAS = ['Dinheiro', 'Pix', 'Transferência'];
  const ROTULO_MOV = { abertura: 'Abertura (contagem)', suprimento: 'Suprimento', sangria: 'Sangria' };

  // ==================== 1. GAVETA — SALDO ACUMULADO ====================
  // Recalculado a partir dos lançamentos (nada de saldo gravado), em ordem de data:
  //   abertura(d)    = contagem registrada no dia d, se houver; senão saldoFinal(d − 1)
  //   saldoFinal(d)  = abertura(d) + dinheiro recebido(d) + suprimentos(d) − sangrias(d) − saídas pela gaveta(d)
  // Só entram lançamentos aprovados (o /dados-iniciais já filtra), então editar, excluir ou
  // aprovar um retroativo corrige todos os dias seguintes automaticamente.
  function montarDiasGaveta() {
    const porDia = {};
    const dia = (d) => {
      if (!porDia[d]) porDia[d] = { entradas: 0, saidas: 0, suprimentos: 0, sangrias: 0, abertura: null, movimentos: [] };
      return porDia[d];
    };
    (window.db.atendimentos || []).forEach((a) => {
      if (a.formaId === 'dinheiro' && a.data) dia(a.data).entradas += Number(a.valorPago) || 0;
    });
    (window.db.saidas || []).forEach((s) => {
      if (s.origem === 'Gaveta' && s.data) dia(s.data).saidas += Number(s.valor) || 0;
    });
    (window.db.caixaMovimentos || []).forEach((m) => {
      const d = dia(m.data);
      d.movimentos.push(m);
      if (m.tipo === 'abertura') d.abertura = Number(m.valor) || 0; // a última contagem do dia prevalece
      if (m.tipo === 'suprimento') d.suprimentos += Number(m.valor) || 0;
      if (m.tipo === 'sangria') d.sangrias += Number(m.valor) || 0;
    });
    return porDia;
  }

  function calcularGaveta(dataRef) {
    const porDia = montarDiasGaveta();
    const datas = Object.keys(porDia).filter((d) => d <= dataRef).sort();
    let inicio = 0;
    for (let i = datas.length - 1; i >= 0; i--) {
      if (porDia[datas[i]].abertura !== null) { inicio = i; break; }
    }
    const vazio = { entradas: 0, saidas: 0, suprimentos: 0, sangrias: 0, abertura: null, movimentos: [] };
    let saldo = 0;
    for (let i = inicio; i < datas.length; i++) {
      const d = datas[i];
      const m = porDia[d];
      const abertura = m.abertura !== null ? m.abertura : saldo;
      const saldoFinal = abertura + m.entradas + m.suprimentos - m.sangrias - m.saidas;
      if (d === dataRef) {
        return { ...m, abertura, saldoFinal, aberturaContada: m.abertura !== null, desde: datas[inicio] || null };
      }
      saldo = saldoFinal;
    }
    return { ...vazio, abertura: saldo, saldoFinal: saldo, aberturaContada: false, desde: datas[inicio] || null };
  }

  function renderizarGaveta(dataRef) {
    const g = calcularGaveta(dataRef);
    const elSaldo = document.getElementById('cxGaveta');
    if (!elSaldo) return;
    elSaldo.textContent = brl(g.saldoFinal);
    elSaldo.classList.toggle('text-danger', g.saldoFinal < 0);
    const detalhe = document.getElementById('cxGavetaDetalhe');
    if (detalhe) detalhe.textContent = `Abertura ${brl(g.abertura)} • acumulado dia a dia`;

    const item = (rotulo, valor, sinal = '', classe = '') =>
      `<div class="gaveta-item ${classe}"><span>${rotulo}</span><strong>${sinal}${brl(valor)}</strong></div>`;
    const resumo = document.getElementById('gavetaResumo');
    if (resumo) {
      resumo.innerHTML = `
        ${item(g.aberturaContada ? 'Abertura (contada)' : 'Abertura (saldo do dia anterior)', g.abertura)}
        ${item('Dinheiro recebido', g.entradas, '+ ', 'entrada')}
        ${item('Suprimentos', g.suprimentos, '+ ', 'entrada')}
        ${item('Sangrias', g.sangrias, '− ', 'saida')}
        ${item('Saídas pela gaveta', g.saidas, '− ', 'saida')}
        ${item('Saldo final do dia', g.saldoFinal, '', `total ${g.saldoFinal < 0 ? 'negativo' : ''}`)}
        ${g.desde ? `<small class="hint gaveta-desde">Acumulando desde ${dataBR(g.desde)}.</small>` : ''}`;
    }

    const lista = document.getElementById('gavetaMovimentosLista');
    if (lista) {
      lista.innerHTML = g.movimentos
        .map((m) => `
          <li>
            <div><strong>${esc(ROTULO_MOV[m.tipo] || m.tipo)}:</strong> ${m.tipo === 'sangria' ? '− ' : m.tipo === 'suprimento' ? '+ ' : ''}${brl(m.valor)}
              ${m.descricao ? `<br><small class="hint">${esc(m.descricao)}</small>` : ''}</div>
            ${isAdmin() ? `<button type="button" class="btn-danger-sm" onclick="FinanceiroModule.excluirMovimento('${esc(m.id)}')">Excluir</button>` : ''}
          </li>`)
        .join('');
      lista.classList.toggle('hidden', g.movimentos.length === 0);
    }
  }

  async function registrarMovimento(evento) {
    evento.preventDefault();
    const tipo = document.getElementById('gavTipo').value;
    const valor = Math.round((Number(document.getElementById('gavValor').value) || 0) * 100) / 100;
    const descricao = document.getElementById('gavDescricao').value.trim();
    if (valor < 0 || (tipo !== 'abertura' && valor <= 0)) {
      alert('Informe um valor válido.');
      return;
    }
    const data = document.getElementById('dataAtiva')?.value || hoje();
    if (tipo === 'abertura' && !confirm(`Registrar a contagem da gaveta em ${dataBR(data)} como ${brl(valor)}?\nO saldo deste dia em diante passa a partir desse valor.`)) return;
    const botao = evento.submitter;
    if (botao) botao.disabled = true;
    try {
      await DopinAPI.criarMovimentoCaixa({ data, tipo, valor, descricao });
      evento.target.reset();
      atualizarHintTipo();
      await carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao registrar movimento: ${err.message}`);
    } finally {
      if (botao) botao.disabled = false;
    }
  }

  async function excluirMovimento(id) {
    if (!confirm('Excluir este movimento da gaveta? O saldo dos dias seguintes será recalculado.')) return;
    try {
      await DopinAPI.excluirMovimentoCaixa(id);
      await carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao excluir movimento: ${err.message}`);
    }
  }

  function atualizarHintTipo() {
    const hint = document.getElementById('gavTipoHint');
    const tipo = document.getElementById('gavTipo')?.value;
    if (!hint) return;
    const textos = {
      sangria: 'Sangria: dinheiro retirado da gaveta (ex.: depósito no banco).',
      suprimento: 'Suprimento: dinheiro colocado na gaveta (ex.: troco).',
      abertura: 'Abertura: valor contado na gaveta no início do dia. Use para corrigir diferenças — o saldo passa a partir dele.'
    };
    hint.textContent = textos[tipo] || '';
    hint.classList.remove('hidden');
  }

  // ==================== 2. FECHAMENTO POR PERÍODO ====================
  let ultimoFechamento = null;

  function definirAtalho(atalho) {
    const ref = hoje();
    const [ano, mes] = ref.split('-').map(Number);
    const iso = (d) => {
      const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
      return x.toISOString().slice(0, 10);
    };
    let ini, fim;
    if (atalho === 'mes') {
      ini = `${ref.slice(0, 7)}-01`;
      fim = ref;
    } else if (atalho === 'mes-anterior') {
      const primeiro = new Date(Date.UTC(ano, mes - 2, 1));
      const ultimo = new Date(Date.UTC(ano, mes - 1, 0));
      ini = iso(primeiro);
      fim = iso(ultimo);
    } else {
      const f = new Date(`${ref}T12:00:00Z`);
      const i = new Date(f.getTime() - 6 * 86400000);
      ini = iso(i);
      fim = ref;
    }
    document.getElementById('fechInicio').value = ini;
    document.getElementById('fechFim').value = fim;
  }

  async function gerarFechamento(evento) {
    evento?.preventDefault();
    const inicio = document.getElementById('fechInicio').value;
    const fim = document.getElementById('fechFim').value;
    const destino = document.getElementById('fechamentoConteudo');
    if (!inicio || !fim) return;
    if (inicio > fim) {
      alert('A data inicial não pode ser maior que a data final.');
      return;
    }
    destino.innerHTML = '<p class="hint">Calculando fechamento...</p>';
    const botao = document.getElementById('btnGerarFechamento');
    if (botao) botao.disabled = true;
    try {
      ultimoFechamento = await DopinAPI.buscarFechamento(inicio, fim);
      renderizarFechamento(ultimoFechamento);
      document.getElementById('btnImprimirFechamento').disabled = false;
    } catch (err) {
      destino.innerHTML = `<p class="error-text">Erro ao gerar fechamento: ${esc(err.message)}</p>`;
    } finally {
      if (botao) botao.disabled = false;
    }
  }

  function renderizarFechamento(f) {
    const destino = document.getElementById('fechamentoConteudo');
    const gaveta = calcularGaveta(f.fim);
    const fat = f.faturamento || {};
    const modalidades = f.modalidades || [];
    const dentistas = f.dentistas || [];
    const saidas = f.saidas || { total: 0, itens: [], por_categoria: [] };
    const itensCaixa = (saidas.itens || []).filter((s) => s.origem !== 'Desconto Produção');
    const itensDesconto = (saidas.itens || []).filter((s) => s.origem === 'Desconto Produção');
    const nomeClinica = window.db.config?.clinica?.nome || '';

    const totMod = modalidades.reduce((t, m) => ({ qtd: t.qtd + m.qtd, bruto: t.bruto + m.bruto, liquido: t.liquido + m.liquido }), { qtd: 0, bruto: 0, liquido: 0 });
    const totDent = dentistas.reduce((t, d) => ({
      comissao_venda: t.comissao_venda + d.comissao_venda, comissao_exec: t.comissao_exec + d.comissao_exec,
      producao: t.producao + d.producao, descontos: t.descontos + d.descontos, liquido: t.liquido + d.liquido, pago: t.pago + d.pago
    }), { comissao_venda: 0, comissao_exec: 0, producao: 0, descontos: 0, liquido: 0, pago: 0 });

    const linhaSaida = (s) => `
      <tr>
        <td>${dataBR(s.data)}</td>
        <td>${esc(s.categoria)}</td>
        <td>${esc(s.descricao_final)}${s.dentista_nome ? ` <small class="hint">(${esc(s.dentista_nome)})</small>` : ''}</td>
        <td>${esc(s.origem)}</td>
        <td class="text-danger"><strong>${brl(s.valor)}</strong></td>
      </tr>`;

    destino.innerHTML = `
      <div class="fechamento-cabecalho">
        <h3>Fechamento de ${dataBR(f.inicio)} a ${dataBR(f.fim)}</h3>
        ${nomeClinica ? `<span class="hint">${esc(nomeClinica)}</span>` : ''}
      </div>

      <div class="kpi-grid kpi-grid-5">
        <div class="kpi-card">
          <span>Faturamento total (bruto)</span>
          <strong>${brl(fat.bruto)}</strong>
          <small>${fat.atendimentos || 0} atendimento(s)</small>
        </div>
        <div class="kpi-card">
          <span>Faturamento líquido</span>
          <strong>${brl(fat.liquido)}</strong>
          <small>Taxas de cartão: ${brl(fat.taxas)}</small>
        </div>
        <div class="kpi-card highlight-red">
          <span>Total de saídas</span>
          <strong>${brl(saidas.total)}</strong>
          <small>${itensCaixa.length} lançamento(s)</small>
        </div>
        <div class="kpi-card ${f.resultado >= 0 ? 'highlight-green' : 'highlight-red'}">
          <span>Resultado (líquido − saídas)</span>
          <strong class="${f.resultado < 0 ? 'text-danger' : ''}">${brl(f.resultado)}</strong>
          <small>Antes das comissões ainda não pagas</small>
        </div>
        <div class="kpi-card">
          <span>Gaveta em ${dataBR(f.fim)}</span>
          <strong class="${gaveta.saldoFinal < 0 ? 'text-danger' : ''}">${brl(gaveta.saldoFinal)}</strong>
          <small>Saldo acumulado ao fim do período</small>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3><i data-lucide="credit-card"></i> Totais por modalidade de pagamento</h3></div>
        <table class="simple-table">
          <thead><tr><th>Modalidade</th><th>Qtd.</th><th>Bruto</th><th>Líquido</th></tr></thead>
          <tbody>
            ${modalidades.map((m) => `<tr><td>${esc(m.nome)}</td><td>${m.qtd}</td><td>${brl(m.bruto)}</td><td><strong>${brl(m.liquido)}</strong></td></tr>`).join('')
              || '<tr><td colspan="4">Nenhum atendimento no período.</td></tr>'}
          </tbody>
          ${modalidades.length ? `<tfoot><tr class="row-total"><td>Total</td><td>${totMod.qtd}</td><td>${brl(totMod.bruto)}</td><td>${brl(totMod.liquido)}</td></tr></tfoot>` : ''}
        </table>
      </div>

      <div class="card so-clinica">
        <div class="card-header">
          <h3><i data-lucide="users"></i> Comissão / ganho por dentista</h3>
          <span class="hint">Líquido = comissões de venda + execução − descontos na produção do período.</span>
        </div>
        <div class="table-responsive">
          <table>
            <thead>
              <tr><th>Dentista</th><th>Vendido (líq.)</th><th>Com. Venda</th><th>Com. Execução</th><th>Produção</th><th>Descontos</th><th>Líquido</th><th>Pago no período</th></tr>
            </thead>
            <tbody>
              ${dentistas.map((d) => `
                <tr>
                  <td><strong>${esc(d.nome)}</strong></td>
                  <td>${brl(d.vendido)}</td>
                  <td>${brl(d.comissao_venda)}</td>
                  <td>${brl(d.comissao_exec)}</td>
                  <td>${brl(d.producao)}</td>
                  <td class="${d.descontos > 0 ? 'text-danger' : ''}">${brl(d.descontos)}</td>
                  <td><strong>${brl(d.liquido)}</strong></td>
                  <td>${brl(d.pago)}</td>
                </tr>`).join('') || '<tr><td colspan="8">Nenhuma comissão no período.</td></tr>'}
            </tbody>
            ${dentistas.length ? `<tfoot><tr class="row-total"><td data-rotulo="">Total</td><td data-rotulo="">—</td><td>${brl(totDent.comissao_venda)}</td><td>${brl(totDent.comissao_exec)}</td><td>${brl(totDent.producao)}</td><td>${brl(totDent.descontos)}</td><td>${brl(totDent.liquido)}</td><td>${brl(totDent.pago)}</td></tr></tfoot>` : ''}
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3><i data-lucide="arrow-up-circle"></i> Saídas do período: ${brl(saidas.total)}</h3>
          ${itensCaixa.length ? `<button type="button" class="btn btn-outline btn-sm no-print" id="btnDetalhesSaidas" aria-expanded="false" aria-controls="fechSaidasDetalhe">Ver detalhes (${itensCaixa.length})</button>` : ''}
        </div>
        <table class="simple-table">
          <thead><tr><th>Categoria</th><th>Total</th></tr></thead>
          <tbody>
            ${(saidas.por_categoria || []).map((c) => `<tr><td>${esc(c.categoria)}</td><td><strong>${brl(c.total)}</strong></td></tr>`).join('')
              || '<tr><td colspan="2">Nenhuma saída no período.</td></tr>'}
          </tbody>
        </table>
        <div id="fechSaidasDetalhe" class="fech-saidas-detalhe" hidden>
          <h4 class="demo-section-title">Saídas detalhadas</h4>
          <div class="table-responsive">
            <table>
              <thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th>Origem</th><th>Valor</th></tr></thead>
              <tbody>${itensCaixa.map(linhaSaida).join('')}</tbody>
            </table>
          </div>
          ${itensDesconto.length ? `
            <h4 class="demo-section-title">Descontos na produção dos dentistas (${brl(saidas.descontos_producao)})</h4>
            <p class="hint">Não saem do caixa: são abatidos da comissão do dentista e por isso não entram no total de saídas.</p>
            <div class="table-responsive">
              <table>
                <thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th>Origem</th><th>Valor</th></tr></thead>
                <tbody>${itensDesconto.map(linhaSaida).join('')}</tbody>
              </table>
            </div>` : ''}
        </div>
      </div>`;

    document.getElementById('btnDetalhesSaidas')?.addEventListener('click', (e) => {
      const painel = document.getElementById('fechSaidasDetalhe');
      const abrir = painel.hidden;
      painel.hidden = !abrir;
      e.currentTarget.setAttribute('aria-expanded', String(abrir));
      e.currentTarget.textContent = abrir ? 'Ocultar detalhes' : `Ver detalhes (${itensCaixa.length})`;
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  function imprimirFechamento() {
    if (!ultimoFechamento) return;
    const painel = document.getElementById('fechSaidasDetalhe');
    const estavaOculto = painel ? painel.hidden : true;
    if (painel) painel.hidden = false; // no papel, as saídas saem detalhadas
    document.body.classList.add('imprimindo-fechamento');
    const restaurar = () => {
      document.body.classList.remove('imprimindo-fechamento');
      if (painel) painel.hidden = estavaOculto;
      window.removeEventListener('afterprint', restaurar);
    };
    window.addEventListener('afterprint', restaurar);
    window.print();
  }

  function alternarModoCaixa(modo) {
    document.querySelectorAll('.caixa-modo-btn').forEach((b) => {
      const ativo = b.dataset.modo === modo;
      b.classList.toggle('active', ativo);
      b.setAttribute('aria-selected', String(ativo));
    });
    document.getElementById('caixaVisaoDia').classList.toggle('hidden', modo !== 'dia');
    document.getElementById('caixaVisaoPeriodo').classList.toggle('hidden', modo !== 'periodo');
    if (modo === 'periodo' && !document.getElementById('fechInicio').value) definirAtalho('mes');
  }

  // ==================== 3. FUNCIONÁRIOS CLT ====================
  const diasNoMes = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).getUTCDate(); // mes 1–12
  const diaSemana = (ano, mes, dia) => new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay(); // 0 dom … 6 sáb
  const isoDe = (ano, mes, dia) => `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

  // 5º dia útil contando de segunda a sexta (sábado e domingo não contam)
  function quintoDiaUtil(ano, mes) {
    let uteis = 0;
    for (let dia = 1; dia <= diasNoMes(ano, mes); dia++) {
      const sem = diaSemana(ano, mes, dia);
      if (sem !== 0 && sem !== 6) uteis += 1;
      if (uteis === 5) return isoDe(ano, mes, dia);
    }
    return isoDe(ano, mes, diasNoMes(ano, mes));
  }

  // Competência = mês trabalhado; o salário vence no mês seguinte
  function vencimentoDaCompetencia(func, competencia) {
    let [ano, mes] = competencia.split('-').map(Number);
    mes += 1;
    if (mes > 12) { mes = 1; ano += 1; }
    const dia = Number(func.dia_pagamento);
    if (dia >= 1 && dia <= 31) return isoDe(ano, mes, Math.min(dia, diasNoMes(ano, mes)));
    return quintoDiaUtil(ano, mes);
  }

  // Dias úteis (seg–sex) depois de "de" até "ate", inclusive
  function diasUteisAte(de, ate) {
    if (ate <= de) return 0;
    let n = 0;
    const d = new Date(`${de}T12:00:00Z`);
    const fim = new Date(`${ate}T12:00:00Z`);
    while (d < fim) {
      d.setUTCDate(d.getUTCDate() + 1);
      const sem = d.getUTCDay();
      if (sem !== 0 && sem !== 6) n += 1;
    }
    return n;
  }

  function proximaCompetencia(comp) {
    let [ano, mes] = comp.split('-').map(Number);
    mes += 1;
    if (mes > 12) { mes = 1; ano += 1; }
    return `${ano}-${String(mes).padStart(2, '0')}`;
  }

  // Situação do funcionário: competência em aberto mais antiga (a partir do mês do cadastro até o mês atual)
  function situacaoFuncionario(func) {
    const ref = hoje();
    const pagas = new Set(
      (window.db.pagamentosFuncionarios || []).filter((p) => p.funcionario_id === func.id).map((p) => p.competencia)
    );
    const mesAtual = ref.slice(0, 7);
    const primeira = String(func.criado_em || ref).slice(0, 7);
    const pendentes = [];
    for (let c = primeira; c <= mesAtual; c = proximaCompetencia(c)) {
      if (!pagas.has(c)) pendentes.push(c);
    }
    const pendentesInfo = pendentes.map((competencia) => {
      const vencimento = vencimentoDaCompetencia(func, competencia);
      let status = 'a_vencer';
      if (ref > vencimento) status = 'atrasado';
      else if (diasUteisAte(ref, vencimento) <= 3) status = 'proximo';
      return { competencia, vencimento, status };
    });
    const pior = pendentesInfo.find((p) => p.status === 'atrasado') || pendentesInfo.find((p) => p.status === 'proximo') || pendentesInfo[0] || null;
    return { pendentes: pendentesInfo, foco: pior };
  }

  function rotuloStatus(info) {
    if (!info) return '<span class="status-tag realizado">Em dia</span>';
    const ref = hoje();
    if (info.status === 'atrasado') {
      return `<span class="status-tag cadastro-pendente">Atrasado</span><br><small class="hint">${compBR(info.competencia)} • venceu ${dataBR(info.vencimento)}</small>`;
    }
    if (info.status === 'proximo') {
      const texto = info.vencimento === ref ? 'vence hoje' : `vence ${dataBR(info.vencimento)}`;
      return `<span class="status-tag pendente">Próximo do vencimento</span><br><small class="hint">${compBR(info.competencia)} • ${texto}</small>`;
    }
    return `<span class="status-tag andamento">A vencer</span><br><small class="hint">${compBR(info.competencia)} • vence ${dataBR(info.vencimento)}</small>`;
  }

  function renderizarFuncionarios() {
    const corpo = document.getElementById('listaFuncionariosBody');
    if (!corpo) return;
    const funcionarios = window.db.funcionarios || [];
    if (funcionarios.length === 0) {
      corpo.innerHTML = '<tr><td colspan="6">Nenhum funcionário cadastrado.</td></tr>';
      return;
    }
    corpo.innerHTML = funcionarios
      .map((f) => {
        const sit = situacaoFuncionario(f);
        const idSeguro = esc(f.id);
        const pagos = (window.db.pagamentosFuncionarios || [])
          .filter((p) => p.funcionario_id === f.id)
          .sort((a, b) => b.competencia.localeCompare(a.competencia));
        const ultimo = pagos[0];
        const compSugerida = sit.foco?.competencia || proximaCompetencia(ultimo?.competencia || hoje().slice(0, 7));
        const qtdAtrasadas = sit.pendentes.filter((p) => p.status === 'atrasado').length;
        const extras = qtdAtrasadas > 1 ? `<br><small class="hint">${qtdAtrasadas} competências atrasadas</small>` : '';
        return `
        <tr>
          <td><strong>${esc(f.nome)}</strong>${f.cpf ? `<br><small class="hint">CPF ${esc(f.cpf)}</small>` : ''}</td>
          <td>${brl(f.salario)}</td>
          <td>${f.dia_pagamento ? `Dia ${Number(f.dia_pagamento)}` : '5º dia útil'}</td>
          <td>${rotuloStatus(sit.foco)}${extras}</td>
          <td>
            <div class="func-pagar">
              <label class="sr-only" for="fpComp-${idSeguro}">Competência</label>
              <input type="month" id="fpComp-${idSeguro}" value="${esc(compSugerida)}" title="Competência (mês trabalhado)" />
              <label class="sr-only" for="fpForma-${idSeguro}">Forma de pagamento</label>
              <select id="fpForma-${idSeguro}">${FORMAS.map((x) => `<option value="${x}" ${x === 'Pix' ? 'selected' : ''}>${x}</option>`).join('')}</select>
              <button type="button" class="btn-success-sm" onclick="FinanceiroModule.pagarFuncionario('${idSeguro}')">Pago</button>
            </div>
            ${ultimo ? `<small class="hint">Último: ${compBR(ultimo.competencia)} pago em ${dataBR(ultimo.data_pagamento)} (${esc(ultimo.forma_pagamento)}) —
              <button type="button" class="doc-preview-link" onclick="FinanceiroModule.estornarFuncionario('${idSeguro}', '${esc(ultimo.competencia)}')">Estornar</button></small>` : ''}
          </td>
          <td>
            <div class="item-actions">
              <button type="button" class="btn-edit-sm" onclick="FinanceiroModule.editarFuncionario('${idSeguro}')">Editar</button>
              <button type="button" class="btn-danger-sm" onclick="FinanceiroModule.desativarFuncionario('${idSeguro}')">Desativar</button>
            </div>
          </td>
        </tr>`;
      })
      .join('');
  }

  function renderizarAlertasSalarios() {
    const banner = document.getElementById('alertaSalarios');
    const badge = document.getElementById('badgeSalarios');
    if (!banner || !badge) return;
    if (!isAdmin()) {
      banner.classList.add('hidden');
      badge.classList.add('hidden');
      return;
    }
    const atrasados = [];
    const proximos = [];
    (window.db.funcionarios || []).forEach((f) => {
      const sit = situacaoFuncionario(f);
      const atr = sit.pendentes.filter((p) => p.status === 'atrasado');
      const prox = sit.pendentes.find((p) => p.status === 'proximo');
      if (atr.length) atrasados.push({ nome: f.nome, ...atr[0], qtd: atr.length });
      else if (prox) proximos.push({ nome: f.nome, ...prox });
    });
    const total = atrasados.length + proximos.length;
    badge.textContent = String(total);
    badge.classList.toggle('hidden', total === 0);
    if (total === 0) {
      banner.classList.add('hidden');
      banner.innerHTML = '';
      return;
    }
    const ref = hoje();
    const partes = [];
    if (atrasados.length) {
      partes.push(`<strong>Salário atrasado:</strong> ${atrasados
        .map((a) => `${esc(a.nome)} (${compBR(a.competencia)}, venceu ${dataBR(a.vencimento)}${a.qtd > 1 ? ` e mais ${a.qtd - 1} mês(es)` : ''})`)
        .join('; ')}`);
    }
    if (proximos.length) {
      partes.push(`<strong>Próximo do vencimento:</strong> ${proximos
        .map((p) => `${esc(p.nome)} (${compBR(p.competencia)}, ${p.vencimento === ref ? 'vence hoje' : `vence ${dataBR(p.vencimento)}`})`)
        .join('; ')}`);
    }
    banner.className = `alerta-salarios no-print ${atrasados.length ? 'grave' : ''}`;
    banner.innerHTML = `
      <span class="alerta-salarios-texto">${partes.join('<br>')}</span>
      <button type="button" class="btn btn-sm btn-outline" onclick="document.getElementById('navTabConfig')?.click(); setTimeout(() => document.getElementById('cardFuncionarios')?.scrollIntoView({ behavior: 'smooth' }), 80);">Ver funcionários</button>`;
  }

  async function recarregarFuncionarios() {
    const res = await DopinAPI.listarFuncionarios();
    window.db.funcionarios = res.funcionarios || [];
    window.db.pagamentosFuncionarios = res.pagamentos || [];
    renderizarFuncionarios();
    renderizarAlertasSalarios();
  }

  function limparFormFuncionario() {
    document.getElementById('formFuncionario').reset();
    document.getElementById('funcEditId').value = '';
    document.getElementById('grpFuncDia').classList.add('hidden');
    document.getElementById('btnCancelarEditFunc').classList.add('hidden');
    document.querySelector('#btnSalvarFunc span').textContent = 'Salvar Funcionário';
  }

  async function salvarFuncionario(evento) {
    evento.preventDefault();
    const id = document.getElementById('funcEditId').value;
    const fixo = document.getElementById('funcVencTipo').value === 'fixo';
    const payload = {
      nome: document.getElementById('funcNome').value.trim(),
      cpf: document.getElementById('funcCpf').value.trim(),
      salario: Number(document.getElementById('funcSalario').value),
      diaPagamento: fixo ? Number(document.getElementById('funcDia').value) : null
    };
    if (fixo && !(payload.diaPagamento >= 1 && payload.diaPagamento <= 31)) {
      alert('Informe o dia do pagamento (1 a 31).');
      return;
    }
    const botao = document.getElementById('btnSalvarFunc');
    botao.disabled = true;
    try {
      if (id) await DopinAPI.atualizarFuncionario(id, payload);
      else await DopinAPI.criarFuncionario(payload);
      limparFormFuncionario();
      await recarregarFuncionarios();
    } catch (err) {
      alert(`Erro ao salvar funcionário: ${err.message}`);
    } finally {
      botao.disabled = false;
    }
  }

  function editarFuncionario(id) {
    const f = (window.db.funcionarios || []).find((x) => x.id === id);
    if (!f) return;
    document.getElementById('funcEditId').value = f.id;
    document.getElementById('funcNome').value = f.nome || '';
    document.getElementById('funcCpf').value = f.cpf || '';
    document.getElementById('funcSalario').value = f.salario || '';
    const fixo = Boolean(f.dia_pagamento);
    document.getElementById('funcVencTipo').value = fixo ? 'fixo' : 'util';
    document.getElementById('grpFuncDia').classList.toggle('hidden', !fixo);
    document.getElementById('funcDia').value = fixo ? f.dia_pagamento : '';
    document.getElementById('btnCancelarEditFunc').classList.remove('hidden');
    document.querySelector('#btnSalvarFunc span').textContent = 'Atualizar Funcionário';
    document.getElementById('cardFuncionarios').scrollIntoView({ behavior: 'smooth' });
  }

  async function desativarFuncionario(id) {
    const f = (window.db.funcionarios || []).find((x) => x.id === id);
    if (!f || !confirm(`Desativar ${f.nome}? O histórico de salários pagos e as saídas já lançadas são mantidos.`)) return;
    try {
      await DopinAPI.desativarFuncionario(id);
      await recarregarFuncionarios();
    } catch (err) {
      alert(`Erro ao desativar: ${err.message}`);
    }
  }

  async function pagarFuncionario(id) {
    const f = (window.db.funcionarios || []).find((x) => x.id === id);
    if (!f) return;
    const competencia = document.getElementById(`fpComp-${id}`)?.value || '';
    const forma = document.getElementById(`fpForma-${id}`)?.value || '';
    if (!/^\d{4}-\d{2}$/.test(competencia)) {
      alert('Informe a competência (mês trabalhado).');
      return;
    }
    const dataPag = hoje();
    if (!confirm(`Confirmar pagamento do salário de ${f.nome}?\n\nCompetência: ${compBR(competencia)}\nValor: ${brl(f.salario)}\nForma: ${forma}${forma === 'Dinheiro' ? ' (sai da gaveta)' : ''}\nData: ${dataBR(dataPag)}\n\nO valor será lançado em Saídas (SALÁRIOS).`)) return;
    try {
      await DopinAPI.pagarFuncionario(id, { competencia, formaPagamento: forma, data: dataPag });
      await carregarDadosDaNuvem(); // traz a saída nova (Saídas, gaveta e fechamento)
    } catch (err) {
      alert(err.status === 409 ? err.message : `Erro ao registrar pagamento: ${err.message}`);
      await recarregarFuncionarios().catch(() => {});
    }
  }

  async function estornarFuncionario(id, competencia) {
    const f = (window.db.funcionarios || []).find((x) => x.id === id);
    if (!f || !confirm(`Estornar o pagamento de ${f.nome} (competência ${compBR(competencia)})?\nA saída lançada automaticamente também será removida.`)) return;
    try {
      await DopinAPI.estornarPagamentoFuncionario(id, competencia);
      await carregarDadosDaNuvem();
    } catch (err) {
      alert(`Erro ao estornar: ${err.message}`);
    }
  }

  // ==================== INICIALIZAÇÃO / PERFIL ====================
  function init() {
    document.getElementById('formMovimentoGaveta')?.addEventListener('submit', registrarMovimento);
    document.getElementById('gavTipo')?.addEventListener('change', atualizarHintTipo);
    document.querySelectorAll('.caixa-modo-btn').forEach((b) => b.addEventListener('click', () => alternarModoCaixa(b.dataset.modo)));
    document.getElementById('formFechamento')?.addEventListener('submit', gerarFechamento);
    document.querySelectorAll('.periodo-atalhos [data-atalho]').forEach((b) =>
      b.addEventListener('click', () => {
        definirAtalho(b.dataset.atalho);
        gerarFechamento();
      })
    );
    document.getElementById('btnImprimirFechamento')?.addEventListener('click', imprimirFechamento);
    document.getElementById('formFuncionario')?.addEventListener('submit', salvarFuncionario);
    document.getElementById('btnCancelarEditFunc')?.addEventListener('click', limparFormFuncionario);
    document.getElementById('funcVencTipo')?.addEventListener('change', (e) => {
      document.getElementById('grpFuncDia').classList.toggle('hidden', e.target.value !== 'fixo');
    });
  }

  // Fechamento por período e movimentos da gaveta: somente Administração (o Worker também bloqueia)
  function aplicarPerfil(perfil) {
    const admin = perfil === 'Administração';
    document.getElementById('caixaModoWrap')?.classList.toggle('hidden', !admin);
    document.getElementById('formMovimentoGaveta')?.classList.toggle('hidden', !admin);
    if (!admin) alternarModoCaixa('dia');
    ultimoFechamento = null;
    const conteudo = document.getElementById('fechamentoConteudo');
    if (conteudo) conteudo.innerHTML = '';
    const btnImp = document.getElementById('btnImprimirFechamento');
    if (btnImp) btnImp.disabled = true;
    if (!admin) {
      window.db.funcionarios = [];
      window.db.pagamentosFuncionarios = [];
    }
    renderizarAlertasSalarios();
  }

  window.FinanceiroModule = {
    init,
    aplicarPerfil,
    calcularGaveta,
    renderizarGaveta,
    excluirMovimento,
    renderizarFuncionarios,
    renderizarAlertasSalarios,
    editarFuncionario,
    desativarFuncionario,
    pagarFuncionario,
    estornarFuncionario,
    // expostos para testes
    _quintoDiaUtil: quintoDiaUtil,
    _vencimentoDaCompetencia: vencimentoDaCompetencia,
    _diasUteisAte: diasUteisAte
  };
})();
