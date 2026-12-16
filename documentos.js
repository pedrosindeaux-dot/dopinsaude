// ==================== MÓDULO: DOCUMENTOS (ATESTADOS, DECLARAÇÕES, RECEITUÁRIOS) E SOLICITAÇÕES ====================
(function () {
  let pacienteAtual = null;
  let abaDocAtiva = 'atestados';
  let itensReceitaComum = [];
  let itensReceitaEspecial = [];
  let historicoEmitidos = [];

  // Só o profissional emite receituários, atestados e declarações.
  // No Consultório o acesso único (perfil Administração) é o próprio profissional.
  // Recepção e Administração da clínica apenas visualizam/imprimem o Histórico Emitido.
  function podeEmitir() {
    const u = window.sessaoAtual || {};
    return u.perfil === 'Profissional' || u.modalidade === 'consultorio';
  }

  function fmtDataBR(iso) {
    if (!iso) return new Date().toLocaleDateString('pt-BR');
    const p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : iso;
  }

  function dadosCabecalhoPadrao() {
    const c = window.db?.config?.clinica || {};
    const u = window.sessaoAtual || {};
    if (u.modalidade === 'consultorio') {
      // Consultório: dados do Perfil Profissional; sem logo própria, usa a logo padrão do DôPin Saúde
      const profNome = c.profissionalNome || u.usuario || 'Profissional Responsável';
      const nome = c.nome || profNome;
      // O nome do profissional só entra no subtítulo se ainda não estiver no nome em destaque
      const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const profNoNome = normal(nome).includes(normal(profNome));
      const subtitulo = [profNoNome ? '' : profNome, c.profissionalEspecialidade || ''].filter(Boolean).join(' — ');
      return {
        clinicaNome: nome,
        subtitulo,
        clinicaRazao: '',
        clinicaCnpj: '', // consultório: cabeçalho enxuto (nome, CRO, especialidade, endereço e telefone)
        clinicaCro: c.cro || '',
        croSemRotulo: true,
        clinicaTelefone: c.telefone || '',
        clinicaEmail: c.email || '',
        clinicaEndereco: c.endereco || '',
        logoDataUrl: window.clinicLogoDocDataUrl || window.clinicLogoDataUrl || window.logoPadraoDopinDataUrl || '',
        profissionalNome: profNome
      };
    }
    return {
      clinicaNome: c.nome || 'DôPin Saúde',
      clinicaRazao: c.razaoSocial || '',
      clinicaCnpj: c.cnpj || '',
      clinicaCro: c.cro || '',
      clinicaTelefone: c.telefone || '',
      clinicaEmail: c.email || '',
      clinicaEndereco: c.endereco || '',
      logoDataUrl: window.clinicLogoDocDataUrl || window.clinicLogoDataUrl || '',
      profissionalNome: u.usuario || 'Profissional Responsável'
    };
  }

  async function renderizar(pac) {
    pacienteAtual = pac;
    const container = document.getElementById('areaDocumentosClinicos');
    if (!container || !pac) return;

    const emitir = podeEmitir();
    if (!emitir) abaDocAtiva = 'historico';

    container.innerHTML = `
      <div class="prontuario-subnav" style="margin-bottom:14px;">
        ${emitir ? `<button type="button" class="subtab-btn ${abaDocAtiva === 'atestados' ? 'active' : ''}" onclick="DocumentosModule.trocarAba('atestados')">
          <i data-lucide="file-badge"></i> Atestados e Declarações
        </button>
        <button type="button" class="subtab-btn ${abaDocAtiva === 'receita_comum' ? 'active' : ''}" onclick="DocumentosModule.trocarAba('receita_comum')">
          <i data-lucide="file-text"></i> Receituário Comum
        </button>
        <button type="button" class="subtab-btn ${abaDocAtiva === 'receita_especial' ? 'active' : ''}" onclick="DocumentosModule.trocarAba('receita_especial')">
          <i data-lucide="files"></i> Receituário Especial (2 Vias)
        </button>` : ''}
        <button type="button" class="subtab-btn ${abaDocAtiva === 'historico' ? 'active' : ''}" onclick="DocumentosModule.trocarAba('historico')">
          <i data-lucide="history"></i> Histórico Emitido
        </button>
      </div>

      ${emitir ? '' : '<p class="hint" style="margin-bottom:12px;">Receituários, atestados e declarações são emitidos pelo profissional. Aqui você pode visualizar e imprimir os documentos já emitidos.</p>'}
      <div id="docPainelConteudo"></div>
    `;

    await carregarHistorico(pac.id);
    renderizarPainelAtivo();
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  async function carregarHistorico(pacienteId) {
    try {
      const res = await DopinAPI.listarDocumentosEmitidos(pacienteId);
      historicoEmitidos = res.documentos || [];
    } catch {
      historicoEmitidos = [];
    }
  }

  function trocarAba(novaAba) {
    abaDocAtiva = podeEmitir() ? novaAba : 'historico';
    if (pacienteAtual) renderizar(pacienteAtual);
  }

  function renderizarPainelAtivo() {
    const el = document.getElementById('docPainelConteudo');
    if (!el || !pacienteAtual) return;

    if (!podeEmitir()) renderHistorico(el);
    else if (abaDocAtiva === 'atestados') renderAtestadosDeclaracoes(el);
    else if (abaDocAtiva === 'receita_comum') renderReceituario(el, false);
    else if (abaDocAtiva === 'receita_especial') renderReceituario(el, true);
    else renderHistorico(el);

    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // ==================== 1. ATESTADOS E DECLARAÇÕES (ÁREA ÚNICA) ====================
  function renderAtestadosDeclaracoes(el) {
    const cab = dadosCabecalhoPadrao();
    el.innerHTML = `
      <div class="card" style="box-shadow:none; background:var(--white);">
        <div class="card-header">
          <h3><i data-lucide="file-badge"></i> Atestados e Declarações</h3>
          <span class="hint">Dados da clínica, logo e paciente preenchidos automaticamente.</span>
        </div>

        <form id="formAtestadoDecl" class="grid-form">
          <div class="form-group">
            <label>Tipo de Documento *</label>
            <select id="atTipoDoc">
              <option value="atestado">Atestado Odontológico</option>
              <option value="declaracao">Declaração de Comparecimento</option>
            </select>
          </div>
          <div class="form-group">
            <label>Data do Atendimento *</label>
            <input type="date" id="atData" value="${window.hojeISO()}" required />
          </div>
          <div class="form-group">
            <label>Profissional Responsável *</label>
            <input type="text" id="atProfNome" value="${window.escapeHTML(cab.profissionalNome)}" required />
          </div>
          <div class="form-group">
            <label>CRO do Profissional</label>
            <input type="text" id="atProfCro" value="${window.escapeHTML(cab.clinicaCro)}" placeholder="Ex: CRO-CE 12345" />
          </div>

          <div class="form-group" id="boxAtDias">
            <label>Dias de Afastamento / Repouso</label>
            <input type="number" id="atDias" min="0" value="1" />
          </div>
          <div class="form-group" id="boxAtCid">
            <label>CID (Opcional — somente com autorização do paciente)</label>
            <input type="text" id="atCid" placeholder="Ex: K08.9 (opcional)" />
          </div>
          <div class="form-group hidden" id="boxDeclHorario">
            <label>Horário de Permanência</label>
            <input type="text" id="atHorario" placeholder="Ex: das 14:00 às 15:30" />
          </div>
          <div class="form-group form-span-full">
            <label>Texto / Observações Adicionais</label>
            <textarea id="atTexto" rows="3" placeholder="Ex: Necessita de repouso pós-operatório ou compareceu para tratamento odontológico..."></textarea>
          </div>
          <div class="form-actions">
            <button type="submit" class="btn btn-primary">
              <i data-lucide="printer"></i> Salvar e Imprimir / PDF
            </button>
          </div>
        </form>
      </div>
    `;

    const selTipo = document.getElementById('atTipoDoc');
    const toggleCampos = () => {
      const isDecl = selTipo.value === 'declaracao';
      document.getElementById('boxAtDias').classList.toggle('hidden', isDecl);
      document.getElementById('boxAtCid').classList.toggle('hidden', isDecl);
      document.getElementById('boxDeclHorario').classList.toggle('hidden', !isDecl);
    };
    selTipo.addEventListener('change', toggleCampos);
    toggleCampos();

    document.getElementById('formAtestadoDecl').addEventListener('submit', async (e) => {
      e.preventDefault();
      const tipo = selTipo.value;
      const titulo = tipo === 'atestado' ? 'Atestado Odontológico' : 'Declaração de Comparecimento';
      const conteudo = {
        cabecalho: dadosCabecalhoPadrao(),
        paciente: { nome: pacienteAtual.nome, cpf: pacienteAtual.cpf || '', endereco: pacienteAtual.endereco || '' },
        profissional: {
          nome: document.getElementById('atProfNome').value.trim(),
          cro: document.getElementById('atProfCro').value.trim()
        },
        data: document.getElementById('atData').value,
        dias: document.getElementById('atDias').value,
        cid: document.getElementById('atCid').value.trim(),
        horario: document.getElementById('atHorario').value.trim(),
        texto: document.getElementById('atTexto').value.trim()
      };

      await emitirDocumento(tipo, titulo, conteudo, 'Erro ao salvar documento');
    });
  }

  // ==================== EMISSÃO COM A ANIMAÇÃO DE CARREGAMENTO DôPin ====================
  // Salvar no histórico + montar o documento leva alguns segundos: a transição DôPin
  // (transicao.js) fica na tela até a visualização abrir. Sem o módulo, executa direto.
  const comTransicao = (fn) =>
    window.DopinTransicao ? window.DopinTransicao.executar(fn) : Promise.resolve().then(fn);
  let emitindo = false; // evita emitir o mesmo documento duas vezes com cliques repetidos

  async function emitirDocumento(tipo, titulo, conteudo, msgErro) {
    if (emitindo) return;
    emitindo = true;
    try {
      await comTransicao(async () => {
        await DopinAPI.salvarDocumentoEmitido(pacienteAtual.id, { tipo, titulo, conteudo });
        await carregarHistorico(pacienteAtual.id);
        imprimirDocumento(tipo, conteudo);
      });
    } catch (err) {
      alert(`${msgErro}: ${err.message}`);
    } finally {
      emitindo = false;
    }
  }

  // ==================== 2 & 3. RECEITUÁRIO COMUM E ESPECIAL (2 VIAS) ====================
  function renderReceituario(el, isEspecial) {
    const cab = dadosCabecalhoPadrao();
    const listaItens = isEspecial ? itensReceitaEspecial : itensReceitaComum;
    const prefixo = isEspecial ? 'recEsp' : 'recCom';
    const titulo = isEspecial ? 'Receituário Especial em Duas Vias' : 'Receituário Comum';

    el.innerHTML = `
      <div class="card" style="box-shadow:none; background:var(--white);">
        <div class="card-header">
          <h3><i data-lucide="${isEspecial ? 'files' : 'file-text'}"></i> ${titulo}</h3>
          <span class="hint">Integrado ao Banco de Medicamentos da clínica.</span>
        </div>

        <p class="hint" style="background:var(--turquoise-50); border:1px solid #99f6e4; padding:10px 12px; border-radius:8px; margin-bottom:14px;">
          <strong>Aviso profissional:</strong> Os dados do Banco de Medicamentos são modelos editáveis para agilizar o preenchimento. Revise sempre a indicação clínica, idade, alergias, contraindicações e a legislação sanitária vigente antes de emitir.
          ${isEspecial ? '<br><strong>Duas Vias:</strong> Serão geradas automaticamente a <em>1ª via (Retenção da farmácia/estabelecimento dispensador)</em> e a <em>2ª via (Orientação do paciente)</em>.' : ''}
        </p>

        <div class="grid-form" style="margin-bottom:14px;">
          <div class="form-group">
            <label>Profissional Prescritor *</label>
            <input type="text" id="${prefixo}ProfNome" value="${window.escapeHTML(cab.profissionalNome)}" />
          </div>
          <div class="form-group">
            <label>CRO do Prescritor *</label>
            <input type="text" id="${prefixo}ProfCro" value="${window.escapeHTML(cab.clinicaCro)}" placeholder="Ex: CRO-CE 12345" />
          </div>
          <div class="form-group">
            <label>Data da Receita *</label>
            <input type="date" id="${prefixo}Data" value="${window.hojeISO()}" />
          </div>
          ${isEspecial ? `
          <div class="form-group form-span-2">
            <label>Endereço do Paciente (quando aplicável)</label>
            <input type="text" id="${prefixo}PacEndereco" value="${window.escapeHTML(pacienteAtual.endereco || '')}" placeholder="Endereço completo do paciente" />
          </div>` : ''}
        </div>

        <!-- Seletor do Banco de Medicamentos -->
        <div style="background:var(--bg-page); border:1px solid var(--border); border-radius:9px; padding:14px; margin-bottom:16px;">
          <h4 style="font-size:0.9rem; color:var(--petrol-800); margin-bottom:10px;">Selecionar do Banco de Medicamentos ou Preencher Manualmente</h4>
          <div class="grid-form" style="margin-bottom:12px;">
            <div class="form-group">
              <label>Pesquisar no Banco (nome ou princípio ativo)</label>
              <input type="text" id="${prefixo}BuscaMed" placeholder="Digite para filtrar a lista..." />
            </div>
            <div class="form-group form-span-2">
              <label>Medicamento Cadastrado</label>
              <select id="${prefixo}SelectMed"></select>
            </div>
          </div>

          <form id="${prefixo}FormItem" class="grid-form">
            <div class="form-group">
              <label>Medicamento *</label>
              <input type="text" id="${prefixo}Nome" placeholder="Nome comercial ou genérico" required />
            </div>
            <div class="form-group">
              <label>Concentração</label>
              <input type="text" id="${prefixo}Concentracao" placeholder="Ex: 500 mg" />
            </div>
            <div class="form-group">
              <label>Via de Administração</label>
              <input type="text" id="${prefixo}Via" placeholder="Ex: Uso oral" />
            </div>
            <div class="form-group">
              <label>Quantidade</label>
              <input type="text" id="${prefixo}Qtd" placeholder="Ex: 1 caixa (21 comp.)" />
            </div>
            <div class="form-group form-span-2">
              <label>Posologia *</label>
              <input type="text" id="${prefixo}Posologia" placeholder="Ex: Tomar 1 comprimido de 8 em 8 horas..." required />
            </div>
            <div class="form-group form-span-full">
              <label>Orientações Adicionais</label>
              <input type="text" id="${prefixo}Orientacoes" placeholder="Ex: Tomar após as refeições, não ingerir bebida alcoólica..." />
            </div>
            <div class="form-actions">
              <button type="button" id="${prefixo}BtnSalvarModelo" class="btn btn-outline btn-sm">
                <i data-lucide="bookmark-plus"></i> Salvar como Modelo no Banco
              </button>
              <button type="submit" class="btn btn-primary btn-sm">
                <i data-lucide="plus-circle"></i> Adicionar à Receita
              </button>
            </div>
          </form>
        </div>

        <!-- Itens adicionados na receita atual -->
        <h4 class="demo-section-title">Medicamentos nesta Receita (${listaItens.length})</h4>
        <div class="table-responsive" style="margin-bottom:16px;">
          <table>
            <thead>
              <tr>
                <th>Medicamento / Concentração</th>
                <th>Via / Quantidade</th>
                <th>Posologia</th>
                <th>Ação</th>
              </tr>
            </thead>
            <tbody id="${prefixo}ItensBody"></tbody>
          </table>
        </div>

        <div class="form-actions">
          <button type="button" id="${prefixo}BtnEmitir" class="btn btn-primary" ${listaItens.length === 0 ? 'disabled' : ''}>
            <i data-lucide="printer"></i> Salvar no Histórico e Imprimir ${isEspecial ? '(2 Vias)' : '/ PDF'}
          </button>
        </div>
      </div>
    `;

    popularSelectMedicamentos(prefixo);
    renderTabelaItensReceita(prefixo, isEspecial);

    document.getElementById(`${prefixo}BuscaMed`).addEventListener('input', () => popularSelectMedicamentos(prefixo));
    document.getElementById(`${prefixo}SelectMed`).addEventListener('change', (e) => {
      const medId = e.target.value;
      const m = (window.MedicamentosModule?.getLista() || []).find((x) => x.id === medId);
      if (!m) return;
      document.getElementById(`${prefixo}Nome`).value = m.nome || '';
      document.getElementById(`${prefixo}Concentracao`).value = m.concentracao || '';
      document.getElementById(`${prefixo}Via`).value = m.via_administracao || '';
      document.getElementById(`${prefixo}Qtd`).value = m.quantidade_sugerida || '';
      document.getElementById(`${prefixo}Posologia`).value = m.posologia || '';
      document.getElementById(`${prefixo}Orientacoes`).value = m.orientacoes || '';
    });

    document.getElementById(`${prefixo}FormItem`).addEventListener('submit', (e) => {
      e.preventDefault();
      const item = {
        nome: document.getElementById(`${prefixo}Nome`).value.trim(),
        concentracao: document.getElementById(`${prefixo}Concentracao`).value.trim(),
        via: document.getElementById(`${prefixo}Via`).value.trim(),
        quantidade: document.getElementById(`${prefixo}Qtd`).value.trim(),
        posologia: document.getElementById(`${prefixo}Posologia`).value.trim(),
        orientacoes: document.getElementById(`${prefixo}Orientacoes`).value.trim()
      };
      if (!item.nome || !item.posologia) return;

      if (isEspecial) itensReceitaEspecial.push(item);
      else itensReceitaComum.push(item);

      e.target.reset();
      renderReceituario(el, isEspecial);
    });

    document.getElementById(`${prefixo}BtnSalvarModelo`).addEventListener('click', async () => {
      const nome = document.getElementById(`${prefixo}Nome`).value.trim();
      if (!nome) {
        alert('Preencha pelo menos o nome do medicamento para salvar como modelo.');
        return;
      }
      try {
        await DopinAPI.criarMedicamento({
          nome,
            concentracao: document.getElementById(`${prefixo}Concentracao`).value.trim(),
          via_administracao: document.getElementById(`${prefixo}Via`).value.trim(),
          quantidade_sugerida: document.getElementById(`${prefixo}Qtd`).value.trim(),
            posologia: document.getElementById(`${prefixo}Posologia`).value.trim(),
          orientacoes: document.getElementById(`${prefixo}Orientacoes`).value.trim(),
          categoria: isEspecial ? 'Medicamentos sujeitos a controle especial' : 'Outros',
          controle_especial: isEspecial
        });
        await window.MedicamentosModule?.carregar();
        alert('Medicamento salvo no Banco de Medicamentos da clínica!');
      } catch (err) {
        alert(`Erro ao salvar modelo: ${err.message}`);
      }
    });

    document.getElementById(`${prefixo}BtnEmitir`).addEventListener('click', async () => {
      const itens = isEspecial ? [...itensReceitaEspecial] : [...itensReceitaComum];
      if (itens.length === 0) return;

      const tipo = isEspecial ? 'receita_especial' : 'receita_comum';
      const conteudo = {
        cabecalho: dadosCabecalhoPadrao(),
        paciente: {
          nome: pacienteAtual.nome,
          cpf: pacienteAtual.cpf || '',
          endereco: isEspecial
            ? (document.getElementById(`${prefixo}PacEndereco`)?.value.trim() || '')
            : (pacienteAtual.endereco || '')
        },
        profissional: {
          nome: document.getElementById(`${prefixo}ProfNome`).value.trim(),
          cro: document.getElementById(`${prefixo}ProfCro`).value.trim()
        },
        data: document.getElementById(`${prefixo}Data`).value,
        itens
      };

      await emitirDocumento(tipo, titulo, conteudo, 'Erro ao salvar receita no histórico');
    });
  }

  function popularSelectMedicamentos(prefixo) {
    const sel = document.getElementById(`${prefixo}SelectMed`);
    if (!sel) return;
    const termo = (document.getElementById(`${prefixo}BuscaMed`)?.value || '').trim().toLowerCase();
    const lista = (window.MedicamentosModule?.getLista() || []).filter(
      (m) =>
        !termo ||
        String(m.nome || '').toLowerCase().includes(termo) ||
        String(m.principio_ativo || '').toLowerCase().includes(termo)
    );

    sel.innerHTML =
      '<option value="">-- Selecione um medicamento cadastrado --</option>' +
      lista
        .map(
          (m) =>
            `<option value="${window.escapeHTML(m.id)}">${window.escapeHTML(m.nome)}${m.concentracao ? ' ' + window.escapeHTML(m.concentracao) : ''}${m.principio_ativo ? ' (' + window.escapeHTML(m.principio_ativo) + ')' : ''}</option>`
        )
        .join('');
  }

  function atualizarSelectMedicamentos() {
    popularSelectMedicamentos('recCom');
    popularSelectMedicamentos('recEsp');
  }

  function renderTabelaItensReceita(prefixo, isEspecial) {
    const tbody = document.getElementById(`${prefixo}ItensBody`);
    if (!tbody) return;
    const itens = isEspecial ? itensReceitaEspecial : itensReceitaComum;

    if (itens.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4">Nenhum medicamento adicionado ainda.</td></tr>';
      return;
    }

    tbody.innerHTML = itens
      .map(
        (it, idx) => `
        <tr>
          <td><strong>${window.escapeHTML(it.nome)}</strong> ${window.escapeHTML(it.concentracao)}</td>
          <td>${window.escapeHTML(it.via || '-')}<br><small class="hint">${window.escapeHTML(it.quantidade || '')}</small></td>
          <td>${window.escapeHTML(it.posologia)}${it.duracao ? `<br><small class="hint">Duração: ${window.escapeHTML(it.duracao)}</small>` : ''}</td>
          <td><button type="button" class="btn-danger-sm" onclick="DocumentosModule.removerItemReceita(${isEspecial}, ${idx})">Remover</button></td>
        </tr>`
      )
      .join('');
  }

  function removerItemReceita(isEspecial, idx) {
    if (isEspecial) itensReceitaEspecial.splice(idx, 1);
    else itensReceitaComum.splice(idx, 1);
    renderizarPainelAtivo();
  }

  // ==================== 4. HISTÓRICO IMUTÁVEL DE DOCUMENTOS EMITIDOS ====================
  function renderHistorico(el, { soSolicitacoes = false } = {}) {
    const lista = soSolicitacoes ? historicoEmitidos.filter((d) => ehSolicitacao(d.tipo)) : historicoEmitidos;
    if (lista.length === 0) {
      el.innerHTML = `<div class="card" style="box-shadow:none;"><p class="hint">${soSolicitacoes ? 'Nenhuma solicitação emitida para este paciente ainda.' : 'Nenhum documento emitido para este paciente ainda.'}</p></div>`;
      return;
    }

    el.innerHTML = `
      <div class="card" style="box-shadow:none; background:var(--white);">
        <div class="card-header">
          <h3><i data-lucide="history"></i> ${soSolicitacoes ? 'Solicitações Emitidas' : 'Histórico de Documentos Emitidos (Preservado)'}</h3>
          <span class="hint">${soSolicitacoes ? 'Também aparecem no Histórico Emitido da aba Documentos.' : 'Alterações ou exclusões no Banco de Medicamentos não modificam receitas já emitidas.'}</span>
        </div>
        <div class="table-responsive">
          <table>
            <thead><tr><th>Data Emissão</th><th>Documento</th><th>Ação</th></tr></thead>
            <tbody>
              ${lista
                .map(
                  (d) => `
                <tr>
                  <td>${fmtDataBR(d.criado_em)}</td>
                  <td><strong>${window.escapeHTML(d.titulo || d.tipo)}</strong></td>
                  <td><button type="button" class="btn-edit-sm" onclick="DocumentosModule.reimprimir('${window.escapeHTML(d.id)}')">Visualizar / Imprimir</button></td>
                </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function reimprimir(docId) {
    const doc = historicoEmitidos.find((d) => d.id === docId);
    if (!doc) return;
    try {
      const conteudo = JSON.parse(doc.conteudo_json);
      comTransicao(() => imprimirDocumento(doc.tipo, conteudo));
    } catch {
      alert('Não foi possível ler os dados salvos deste documento.');
    }
  }

  // ==================== SOLICITAÇÕES (RADIOGRAFIAS, TOMOGRAFIA E EM BRANCO) ====================
  // Aba própria no prontuário (ao lado de "Documentos"). Usa o mesmo fluxo de emissão:
  // salva no histórico de documentos emitidos, abre a visualização e imprime / gera o PDF.
  let abaSolAtiva = 'radiografia';
  const rascunhoSol = {}; // texto digitado em cada formulário, mantido ao trocar de aba
  let rascunhoPacienteId = null;

  const TIPOS_SOLICITACAO = {
    solicitacao_radiografia: { titulo: 'Solicitação de Radiografia', impresso: 'SOLICITAÇÃO DE EXAME RADIOGRÁFICO' },
    solicitacao_tomografia: { titulo: 'Solicitação de Tomografia', impresso: 'SOLICITAÇÃO DE TOMOGRAFIA COMPUTADORIZADA' },
    solicitacao_livre: { titulo: 'Solicitação', impresso: 'SOLICITAÇÃO' }
  };
  const ehSolicitacao = (tipo) => Object.prototype.hasOwnProperty.call(TIPOS_SOLICITACAO, tipo);

  const REGIOES_CONE_BEAM = [
    { id: 'zigomatico', nome: 'Zigomático' },
    { id: 'maxila', nome: 'Maxila' },
    { id: 'mandibula', nome: 'Mandíbula' },
    { id: 'unitario', nome: 'Unitário/Segmento (até 4 elementos)' }
  ];

  const ATALHOS_RADIOGRAFIA = [
    'Radiografia panorâmica',
    'Radiografia periapical',
    'Radiografia interproximal (bite-wing)',
    'Radiografia oclusal',
    'Telerradiografia lateral',
    'Documentação ortodôntica'
  ];

  // Máscara de telefone: (85) 99999-9999 / (85) 3333-3333
  function mascararTelefone(v) {
    const d = String(v || '').replace(/\D/g, '').slice(0, 11);
    if (!d) return '';
    if (d.length <= 2) return `(${d}`;
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  }

  async function renderizarSolicitacoes(pac) {
    pacienteAtual = pac;
    const container = document.getElementById('areaSolicitacoes');
    if (!container || !pac) return;
    if (rascunhoPacienteId !== pac.id) {
      Object.keys(rascunhoSol).forEach((k) => delete rascunhoSol[k]);
      rascunhoPacienteId = pac.id;
    }
    const emitir = podeEmitir();
    if (!emitir) abaSolAtiva = 'historico';

    const botao = (id, icone, rotulo) => `
      <button type="button" class="subtab-btn ${abaSolAtiva === id ? 'active' : ''}" onclick="DocumentosModule.trocarAbaSolicitacao('${id}')">
        <i data-lucide="${icone}"></i> ${rotulo}
      </button>`;

    container.innerHTML = `
      <div class="prontuario-subnav" style="margin-bottom:14px;">
        ${emitir ? botao('radiografia', 'scan-line', 'Radiografias') + botao('tomografia', 'scan', 'Tomografia') + botao('livre', 'file-pen-line', 'Solicitação em Branco') : ''}
        ${botao('historico', 'history', 'Solicitações Emitidas')}
      </div>
      ${emitir ? '' : '<p class="hint" style="margin-bottom:12px;">As solicitações de exames são emitidas pelo profissional. Aqui você pode visualizar e imprimir as que já foram emitidas.</p>'}
      <div id="solPainelConteudo"></div>
    `;

    await carregarHistorico(pac.id);
    const el = document.getElementById('solPainelConteudo');
    if (!el) return;
    if (abaSolAtiva === 'radiografia') renderSolRadiografia(el);
    else if (abaSolAtiva === 'tomografia') renderSolTomografia(el);
    else if (abaSolAtiva === 'livre') renderSolLivre(el);
    else renderHistorico(el, { soSolicitacoes: true });
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  function trocarAbaSolicitacao(nova) {
    abaSolAtiva = podeEmitir() ? nova : 'historico';
    if (pacienteAtual) renderizarSolicitacoes(pacienteAtual);
  }

  // Valor do rascunho, ou o padrão (dados do cadastro / do profissional)
  const rasc = (chave, padrao = '') => (rascunhoSol[chave] !== undefined ? rascunhoSol[chave] : padrao);

  // Guarda o que for digitado (campos com data-rasc) para não perder ao trocar de aba
  function ligarRascunho(form) {
    form.querySelectorAll('[data-rasc]').forEach((campo) => {
      const ev = campo.type === 'checkbox' ? 'change' : 'input';
      campo.addEventListener(ev, () => {
        rascunhoSol[campo.dataset.rasc] = campo.type === 'checkbox' ? campo.checked : campo.value;
      });
    });
    form.querySelectorAll('input[type="tel"]').forEach((campo) => {
      campo.addEventListener('input', () => {
        campo.value = mascararTelefone(campo.value);
        if (campo.dataset.rasc) rascunhoSol[campo.dataset.rasc] = campo.value;
      });
    });
  }

  // Campos do profissional e data, comuns às três solicitações
  function camposProfissional(pref, { completo = false } = {}) {
    const cab = dadosCabecalhoPadrao();
    const esc = window.escapeHTML;
    return `
      <div class="form-group">
        <label>Dentista solicitante *</label>
        <input type="text" id="${pref}ProfNome" data-rasc="profNome" value="${esc(rasc('profNome', cab.profissionalNome))}" required />
      </div>
      <div class="form-group">
        <label>CRO *</label>
        <input type="text" id="${pref}ProfCro" data-rasc="profCro" value="${esc(rasc('profCro', cab.clinicaCro))}" placeholder="Ex: CRO-CE 12345" required />
      </div>
      ${completo ? `
      <div class="form-group">
        <label>E-mail do dentista</label>
        <input type="email" id="${pref}ProfEmail" data-rasc="profEmail" value="${esc(rasc('profEmail', cab.clinicaEmail))}" placeholder="dentista@email.com" />
      </div>
      <div class="form-group">
        <label>Telefone do dentista</label>
        <input type="tel" id="${pref}ProfTel" data-rasc="profTel" inputmode="tel" value="${esc(rasc('profTel', mascararTelefone(cab.clinicaTelefone) || cab.clinicaTelefone))}" placeholder="(00) 00000-0000" />
      </div>` : ''}
      <div class="form-group">
        <label>Data da solicitação *</label>
        <input type="date" id="${pref}Data" data-rasc="data" value="${esc(rasc('data', window.hojeISO()))}" required />
      </div>`;
  }

  function lerProfissional(pref) {
    const v = (id) => document.getElementById(`${pref}${id}`)?.value.trim() || '';
    return { nome: v('ProfNome'), cro: v('ProfCro'), email: v('ProfEmail'), telefone: v('ProfTel') };
  }

  function pacienteBase() {
    return {
      nome: pacienteAtual.nome,
      cpf: pacienteAtual.cpf || '',
      telefone: pacienteAtual.telefone || '',
      email: pacienteAtual.email || ''
    };
  }

  function botaoEmitirSol() {
    return `
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">
          <i data-lucide="printer"></i> Salvar no Histórico e Imprimir / PDF
        </button>
      </div>`;
  }

  // ---------- Radiografias: texto livre ----------
  function renderSolRadiografia(el) {
    const esc = window.escapeHTML;
    el.innerHTML = `
      <div class="card" style="box-shadow:none; background:var(--white);">
        <div class="card-header">
          <h3><i data-lucide="scan-line"></i> Solicitação de Radiografias</h3>
          <span class="hint">Cabeçalho da clínica e dados do paciente entram automaticamente.</span>
        </div>
        <form id="formSolRadio" class="grid-form">
          ${camposProfissional('solRad')}
          <div class="form-group form-span-full">
            <label>Solicitação radiográfica *</label>
            <div class="sol-atalhos" aria-label="Inserir exame">
              ${ATALHOS_RADIOGRAFIA.map((a) => `<button type="button" class="sol-atalho" data-texto="${esc(a)}">+ ${esc(a)}</button>`).join('')}
            </div>
            <textarea id="solRadTexto" data-rasc="radTexto" rows="9" required placeholder="Descreva a(s) radiografia(s) desejada(s). Ex.: Radiografia periapical dos elementos 36 e 37.">${esc(rasc('radTexto'))}</textarea>
          </div>
          ${botaoEmitirSol()}
        </form>
      </div>`;

    const form = document.getElementById('formSolRadio');
    ligarRascunho(form);
    const ta = document.getElementById('solRadTexto');
    form.querySelectorAll('.sol-atalho').forEach((b) => {
      b.addEventListener('click', () => {
        const atual = ta.value.replace(/\s+$/, '');
        ta.value = (atual ? `${atual}\n` : '') + `${b.dataset.texto}: `;
        rascunhoSol.radTexto = ta.value;
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const texto = ta.value.trim();
      if (!texto) { ta.focus(); return; }
      const tipo = 'solicitacao_radiografia';
      const conteudo = {
        cabecalho: dadosCabecalhoPadrao(),
        paciente: pacienteBase(),
        profissional: lerProfissional('solRad'),
        data: document.getElementById('solRadData').value,
        texto
      };
      await emitirDocumento(tipo, TIPOS_SOLICITACAO[tipo].titulo, conteudo, 'Erro ao salvar solicitação');
    });
  }

  // ---------- Tomografia: formulário estruturado (Cone Beam) ----------
  function renderSolTomografia(el) {
    const esc = window.escapeHTML;
    const pac = pacienteAtual;
    const marcado = (id) => (rasc(`cb_${id}`, false) ? 'checked' : '');
    el.innerHTML = `
      <div class="card" style="box-shadow:none; background:var(--white);">
        <div class="card-header">
          <h3><i data-lucide="scan"></i> Solicitação de Tomografia</h3>
          <span class="hint">Dados do profissional e do paciente preenchidos automaticamente. Pode editar antes de emitir.</span>
        </div>
        <form id="formSolTomo" class="grid-form">
          <h4 class="sol-secao form-span-full">Dados do profissional</h4>
          ${camposProfissional('solTomo', { completo: true })}

          <h4 class="sol-secao form-span-full">Dados do paciente</h4>
          <div class="form-group">
            <label>Nome do paciente *</label>
            <input type="text" id="solTomoPacNome" data-rasc="pacNome" value="${esc(rasc('pacNome', pac.nome || ''))}" required />
          </div>
          <div class="form-group">
            <label>Telefone do paciente</label>
            <input type="tel" id="solTomoPacTel" data-rasc="pacTel" inputmode="tel" value="${esc(rasc('pacTel', mascararTelefone(pac.telefone) || pac.telefone || ''))}" placeholder="(00) 00000-0000" />
          </div>
          <div class="form-group">
            <label>E-mail do paciente</label>
            <input type="email" id="solTomoPacEmail" data-rasc="pacEmail" value="${esc(rasc('pacEmail', pac.email || ''))}" placeholder="paciente@email.com" />
          </div>

          <h4 class="sol-secao form-span-full">Dados clínicos</h4>
          <div class="form-group form-span-full">
            <label>Motivo do exame *</label>
            <textarea id="solTomoMotivo" data-rasc="motivo" rows="3" required placeholder="Ex.: Planejamento de implante na região do 36.">${esc(rasc('motivo'))}</textarea>
          </div>

          <h4 class="sol-secao form-span-full">Tomografia Cone Beam</h4>
          <div class="form-group form-span-full">
            <div class="sol-regioes" role="group" aria-label="Regiões da Tomografia Cone Beam">
              ${REGIOES_CONE_BEAM.map((r) => `
                <label class="filtro-check sol-regiao">
                  <input type="checkbox" id="solTomoCb_${r.id}" data-regiao="${r.id}" data-rasc="cb_${r.id}" ${marcado(r.id)} />
                  <span>${esc(r.nome)}</span>
                </label>`).join('')}
            </div>
            <div class="sol-dentes" id="solTomoBoxDentes">
              <label for="solTomoDentes">Dentes / região (Unitário/Segmento)</label>
              <input type="text" id="solTomoDentes" data-rasc="dentes" value="${esc(rasc('dentes'))}" placeholder="Informe os dentes ou região (ex: 11, 21)" />
            </div>
            <p class="hint" id="solTomoAvisoRegiao" style="margin-top:6px;">Marque ao menos uma opção.</p>
          </div>
          ${botaoEmitirSol()}
        </form>
      </div>`;

    const form = document.getElementById('formSolTomo');
    ligarRascunho(form);
    const cbUnit = document.getElementById('solTomoCb_unitario');
    const boxDentes = document.getElementById('solTomoBoxDentes');
    const inDentes = document.getElementById('solTomoDentes');
    const atualizarDentes = () => {
      boxDentes.classList.toggle('ativo', cbUnit.checked);
      inDentes.required = cbUnit.checked;
    };
    cbUnit.addEventListener('change', () => {
      atualizarDentes();
      if (cbUnit.checked) inDentes.focus();
    });
    inDentes.addEventListener('focus', () => {
      if (!cbUnit.checked) { cbUnit.checked = true; rascunhoSol.cb_unitario = true; atualizarDentes(); }
    });
    atualizarDentes();
    form.querySelectorAll('[data-regiao]').forEach((cb) =>
      cb.addEventListener('change', () => document.getElementById('solTomoAvisoRegiao').classList.remove('sol-aviso-erro'))
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const regioes = REGIOES_CONE_BEAM.filter((r) => document.getElementById(`solTomoCb_${r.id}`).checked).map((r) => r.nome);
      const aviso = document.getElementById('solTomoAvisoRegiao');
      if (!regioes.length) {
        aviso.classList.add('sol-aviso-erro');
        document.getElementById('solTomoCb_zigomatico').focus();
        return;
      }
      aviso.classList.remove('sol-aviso-erro');
      const tipo = 'solicitacao_tomografia';
      const v = (id) => document.getElementById(id).value.trim();
      const conteudo = {
        cabecalho: dadosCabecalhoPadrao(),
        paciente: {
          ...pacienteBase(),
          nome: v('solTomoPacNome'),
          telefone: v('solTomoPacTel'),
          email: v('solTomoPacEmail')
        },
        profissional: lerProfissional('solTomo'),
        data: v('solTomoData'),
        motivo: v('solTomoMotivo'),
        coneBeam: {
          regioes,
          opcoes: REGIOES_CONE_BEAM.map((r) => r.nome),
          dentes: cbUnit.checked ? v('solTomoDentes') : ''
        }
      };
      await emitirDocumento(tipo, TIPOS_SOLICITACAO[tipo].titulo, conteudo, 'Erro ao salvar solicitação');
    });
  }

  // ---------- Solicitação em Branco: assunto + texto livre ----------
  function renderSolLivre(el) {
    const esc = window.escapeHTML;
    el.innerHTML = `
      <div class="card" style="box-shadow:none; background:var(--white);">
        <div class="card-header">
          <h3><i data-lucide="file-pen-line"></i> Solicitação em Branco</h3>
          <span class="hint">Para exames laboratoriais, encaminhamentos, pareceres e outros pedidos.</span>
        </div>
        <form id="formSolLivre" class="grid-form">
          ${camposProfissional('solLivre')}
          <div class="form-group form-span-full">
            <label>Título / assunto (opcional)</label>
            <input type="text" id="solLivreAssunto" data-rasc="livreAssunto" maxlength="120" value="${esc(rasc('livreAssunto'))}" placeholder="Ex.: Solicitação de exames laboratoriais, Encaminhamento, Pedido de parecer" />
          </div>
          <div class="form-group form-span-full">
            <label>Texto da solicitação *</label>
            <textarea id="solLivreTexto" data-rasc="livreTexto" rows="12" required placeholder="Escreva aqui a solicitação.">${esc(rasc('livreTexto'))}</textarea>
          </div>
          ${botaoEmitirSol()}
        </form>
      </div>`;

    const form = document.getElementById('formSolLivre');
    ligarRascunho(form);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const texto = document.getElementById('solLivreTexto').value.trim();
      if (!texto) return;
      const assunto = document.getElementById('solLivreAssunto').value.trim();
      const tipo = 'solicitacao_livre';
      const conteudo = {
        cabecalho: dadosCabecalhoPadrao(),
        paciente: pacienteBase(),
        profissional: lerProfissional('solLivre'),
        data: document.getElementById('solLivreData').value,
        assunto,
        texto
      };
      await emitirDocumento(tipo, assunto ? `Solicitação: ${assunto}` : TIPOS_SOLICITACAO[tipo].titulo, conteudo, 'Erro ao salvar solicitação');
    });
  }

  // Corpo impresso (HTML) das solicitações — o PDF nativo (iPhone) segue o mesmo desenho
  function montarCorpoSolicitacao(tipo, c) {
    const esc = (v) => window.escapeHTML(v ?? '');
    const comQuebras = (t) => esc(t).replace(/\n/g, '<br>');
    const pac = c.paciente || {};
    const prof = c.profissional || {};
    const tituloImpresso = tipo === 'solicitacao_livre' && c.assunto
      ? String(c.assunto).toUpperCase()
      : TIPOS_SOLICITACAO[tipo].impresso;

    let corpo = '';
    if (tipo === 'solicitacao_tomografia') {
      const cb = c.coneBeam || {};
      const marcadas = cb.regioes || [];
      const opcoes = cb.opcoes || REGIOES_CONE_BEAM.map((r) => r.nome);
      corpo = `
        <div class="sol-dados">
          <div>
            <h4>Profissional solicitante</h4>
            <p><strong>${esc(prof.nome)}</strong>${prof.cro ? ` — ${esc(prof.cro)}` : ''}</p>
            ${prof.telefone ? `<p>Tel.: ${esc(prof.telefone)}</p>` : ''}
            ${prof.email ? `<p>E-mail: ${esc(prof.email)}</p>` : ''}
          </div>
          <div>
            <h4>Paciente</h4>
            <p><strong>${esc(pac.nome)}</strong></p>
            ${pac.telefone ? `<p>Tel.: ${esc(pac.telefone)}</p>` : ''}
            ${pac.email ? `<p>E-mail: ${esc(pac.email)}</p>` : ''}
          </div>
        </div>
        <h4 class="sol-subtitulo">Motivo do exame</h4>
        <p class="sol-texto">${comQuebras(c.motivo)}</p>
        <h4 class="sol-subtitulo">Tomografia Cone Beam</h4>
        <ul class="sol-checklist">
          ${opcoes.map((o) => `<li><span class="sol-caixa">${marcadas.includes(o) ? '✕' : ''}</span> ${esc(o)}</li>`).join('')}
        </ul>
        ${cb.dentes ? `<p class="sol-texto"><strong>Dentes / região:</strong> ${esc(cb.dentes)}</p>` : ''}`;
    } else {
      corpo = `
        <div class="pac-box">
          <strong>Paciente:</strong> ${esc(pac.nome)}
          ${pac.cpf ? ` &nbsp;|&nbsp; <strong>CPF:</strong> ${esc(pac.cpf)}` : ''}
        </div>
        ${tipo === 'solicitacao_radiografia' ? '<p class="sol-texto">Solicito o(s) seguinte(s) exame(s) radiográfico(s):</p>' : ''}
        <div class="sol-texto sol-texto-livre">${comQuebras(c.texto)}</div>`;
    }

    return `
      <div class="page-sheet">
        ${montarCabecalhoHTML(c.cabecalho || dadosCabecalhoPadrao())}
        <div class="doc-title-bar"><h3>${esc(tituloImpresso)}</h3></div>
        ${corpo}
        <div class="doc-footer">
          <div>Data: ${fmtDataBR(c.data)}</div>
          <div class="sig-box">
            <div class="sig-line"></div>
            <strong>${esc(prof.nome)}</strong><br>
            <span>${esc(prof.cro)}</span>
          </div>
        </div>
      </div>`;
  }

  // ==================== MOTOR DE IMPRESSÃO / PDF ====================
  function montarCabecalhoHTML(cab) {
    const L = window.PdfDocumentos.linhasCabecalho(cab);
    const esc = window.escapeHTML;
    const logo = cab.logoDataUrl ? `<img class="doc-logo" src="${cab.logoDataUrl}" alt="" />` : '';
    return `
      <div class="doc-head">
        <div class="doc-brand">
          ${logo}
          <div class="doc-brand-info">
            <h2>${esc(L.nome)}</h2>
            ${L.cro ? `<p class="doc-cro">${esc(L.cro)}</p>` : ''}
            ${L.detalhe ? `<p class="doc-detalhe">${esc(L.detalhe)}</p>` : ''}
            ${L.contato ? `<p class="doc-contato">${esc(L.contato)}</p>` : ''}
          </div>
        </div>
      </div>`;
  }

  function montarCorpoReceita(conteudo, subtituloVia = '') {
    const itensHtml = (conteudo.itens || [])
      .map(
        (it, i) => `
        <div class="med-item">
          <div class="med-title">
            <span>${i + 1}. <strong>${window.escapeHTML(it.nome)}</strong> ${window.escapeHTML(it.concentracao || '')} ${it.forma ? `— ${window.escapeHTML(it.forma)}` : ''}</span>
            <span>${window.escapeHTML(it.quantidade || '')}</span>
          </div>
          ${it.principio_ativo ? `<div class="med-sub">Princípio ativo: ${window.escapeHTML(it.principio_ativo)}</div>` : ''}
          <div class="med-posologia">
            ${it.via ? `<strong>${window.escapeHTML(it.via)}:</strong> ` : ''}${window.escapeHTML(it.posologia)}
            ${it.duracao ? ` (Duração: ${window.escapeHTML(it.duracao)})` : ''}
          </div>
          ${it.orientacoes ? `<div class="med-sub">Orientações: ${window.escapeHTML(it.orientacoes)}</div>` : ''}
        </div>`
      )
      .join('');

    return `
      <div class="page-sheet">
        ${montarCabecalhoHTML(conteudo.cabecalho || dadosCabecalhoPadrao())}
        <div class="doc-title-bar">
          <h3>${subtituloVia ? 'RECEITUÁRIO DE CONTROLE ESPECIAL' : 'RECEITUÁRIO ODONTOLÓGICO'}</h3>
          ${subtituloVia ? `<span class="via-badge">${window.escapeHTML(subtituloVia)}</span>` : ''}
        </div>
        <div class="pac-box">
          <strong>Paciente:</strong> ${window.escapeHTML(conteudo.paciente?.nome || '')}
          ${conteudo.paciente?.cpf ? ` &nbsp;|&nbsp; <strong>CPF:</strong> ${window.escapeHTML(conteudo.paciente.cpf)}` : ''}
          ${conteudo.paciente?.endereco ? `<br><strong>Endereço:</strong> ${window.escapeHTML(conteudo.paciente.endereco)}` : ''}
        </div>
        <div class="med-list">${itensHtml}</div>
        <div class="doc-footer">
          <div>Data: ${fmtDataBR(conteudo.data)}</div>
          <div class="sig-box">
            <div class="sig-line"></div>
            <strong>${window.escapeHTML(conteudo.profissional?.nome || '')}</strong><br>
            <span>${window.escapeHTML(conteudo.profissional?.cro || '')}</span>
          </div>
        </div>
      </div>`;
  }

  // ---------- Orçamento do paciente (entregue impresso ou em PDF) ----------
  function montarCorpoOrcamento(c) {
    const esc = (v) => window.escapeHTML(v ?? '');
    const brl = (v) => window.fmtBRL(v);
    const itens = c.itens || [];
    const pagamentos = c.pagamentos || [];
    const t = c.totais || {};
    const linhas = itens.length
      ? itens.map((it, i) => `
          <tr>
            <td class="orc-num">${i + 1}</td>
            <td>${esc(it.dente)}</td>
            <td>${esc(it.descricao)}</td>
            <td><span class="orc-sit orc-sit-${esc(it.classe)}">${esc(it.situacao)}</span></td>
            <td class="orc-valor">${brl(it.valor)}</td>
          </tr>`).join('')
      : '<tr><td colspan="5">Nenhum procedimento no orçamento.</td></tr>';
    const tabelaPag = pagamentos.length
      ? `
        <h4 class="orc-subtitulo">Pagamentos já feitos</h4>
        <table class="orc-tabela orc-tabela-pag">
          <thead><tr><th>Data</th><th>Forma</th><th class="orc-valor">Valor</th></tr></thead>
          <tbody>${pagamentos.map((p) => `
            <tr><td>${fmtDataBR(p.data)}</td><td>${esc(p.forma)}</td><td class="orc-valor">${brl(p.valor)}</td></tr>`).join('')}
          </tbody>
        </table>`
      : '';
    return `
      <div class="page-sheet orc-sheet">
        ${montarCabecalhoHTML(c.cabecalho || dadosCabecalhoPadrao())}
        <div class="doc-title-bar"><h3>ORÇAMENTO DO TRATAMENTO</h3></div>
        <div class="pac-box">
          <strong>Paciente:</strong> ${esc(c.paciente?.nome)}
          ${c.paciente?.cpf ? ` &nbsp;|&nbsp; <strong>CPF:</strong> ${esc(c.paciente.cpf)}` : ''}
          <br><strong>Data:</strong> ${fmtDataBR(c.data)}
        </div>

        <h4 class="orc-subtitulo">O que será feito</h4>
        <table class="orc-tabela">
          <thead><tr><th class="orc-num">Nº</th><th>Dente</th><th>Procedimento</th><th>Situação</th><th class="orc-valor">Valor</th></tr></thead>
          <tbody>${linhas}</tbody>
          <tfoot><tr><td colspan="4">Valor total do tratamento</td><td class="orc-valor">${brl(t.orcado)}</td></tr></tfoot>
        </table>

        <div class="orc-resumo">
          <div><span>Valor total</span><strong>${brl(t.orcado)}</strong></div>
          <div><span>Já pago</span><strong>${brl(t.pago)}</strong></div>
          <div class="orc-falta"><span>Falta pagar</span><strong>${brl(t.falta)}</strong></div>
        </div>

        ${tabelaPag}

        <p class="orc-nota">Este orçamento é válido por ${esc(c.validadeDias || 30)} dias a partir da data acima. Os valores podem ser revistos se o planejamento do tratamento mudar.</p>

        <div class="doc-footer orc-assinaturas">
          <div class="sig-box">
            <div class="sig-line"></div>
            <strong>${esc(c.profissional?.nome)}</strong><br>
            <span>${esc(c.profissional?.cro || 'Profissional responsável')}</span>
          </div>
          <div class="sig-box">
            <div class="sig-line"></div>
            <strong>${esc(c.paciente?.nome)}</strong><br>
            <span>Paciente ou responsável</span>
          </div>
        </div>
      </div>`;
  }

  function imprimirOrcamento(conteudo) {
    return comTransicao(() =>
      imprimirDocumento('orcamento', { ...conteudo, cabecalho: conteudo.cabecalho || dadosCabecalhoPadrao() })
    );
  }

  function imprimirDocumento(tipo, conteudo) {
    let htmlCorpo = '';

    if (tipo === 'atestado' || tipo === 'declaracao') {
      const isDecl = tipo === 'declaracao';
      const textoPadrao = isDecl
        ? `Declaro para os devidos fins que o(a) paciente <strong>${window.escapeHTML(conteudo.paciente?.nome || '')}</strong>${conteudo.paciente?.cpf ? `, portador(a) do CPF ${window.escapeHTML(conteudo.paciente.cpf)}` : ''}, compareceu a este consultório odontológico na data de <strong>${fmtDataBR(conteudo.data)}</strong>${conteudo.horario ? `, no horário ${window.escapeHTML(conteudo.horario)}` : ''}, para atendimento odontológico.`
        : `Atesto para os devidos fins que o(a) paciente <strong>${window.escapeHTML(conteudo.paciente?.nome || '')}</strong>${conteudo.paciente?.cpf ? `, portador(a) do CPF ${window.escapeHTML(conteudo.paciente.cpf)}` : ''}, esteve sob meus cuidados profissionais na data de <strong>${fmtDataBR(conteudo.data)}</strong>, necessitando de <strong>${window.escapeHTML(conteudo.dias || '1')} dia(s)</strong> de afastamento de suas atividades para recuperação.`;

      htmlCorpo = `
        <div class="page-sheet">
          ${montarCabecalhoHTML(conteudo.cabecalho || dadosCabecalhoPadrao())}
          <div class="doc-title-bar"><h3>${isDecl ? 'DECLARAÇÃO DE COMPARECIMENTO' : 'ATESTADO ODONTOLÓGICO'}</h3></div>
          <div class="atestado-body">
            <p>${textoPadrao}</p>
            ${conteudo.texto ? `<p style="margin-top:14px;">${window.escapeHTML(conteudo.texto)}</p>` : ''}
            ${!isDecl && conteudo.cid ? `<p style="margin-top:14px;"><strong>CID:</strong> ${window.escapeHTML(conteudo.cid)}</p>` : ''}
          </div>
          <div class="doc-footer">
            <div>Data: ${fmtDataBR(conteudo.data)}</div>
            <div class="sig-box">
              <div class="sig-line"></div>
              <strong>${window.escapeHTML(conteudo.profissional?.nome || '')}</strong><br>
              <span>${window.escapeHTML(conteudo.profissional?.cro || '')}</span>
            </div>
          </div>
        </div>`;
    } else if (ehSolicitacao(tipo)) {
      htmlCorpo = montarCorpoSolicitacao(tipo, conteudo);
    } else if (tipo === 'receita_comum') {
      htmlCorpo = montarCorpoReceita(conteudo, '');
    } else if (tipo === 'orcamento') {
      htmlCorpo = montarCorpoOrcamento(conteudo);
    } else if (tipo === 'receita_especial') {
      htmlCorpo = `
        <div class="landscape-two-cols">
          ${montarCorpoReceita(conteudo, '1ª VIA — Retenção da farmácia ou estabelecimento dispensador')}
          ${montarCorpoReceita(conteudo, '2ª VIA — Orientação do paciente')}
        </div>`;
    }

    abrirVisualizacao(tipo, conteudo, htmlCorpo);
  }

  // ==================== VISUALIZAÇÃO INTERNA (SEM POP-UP) ====================
  // O documento é exibido numa camada de tela cheia DENTRO do próprio sistema.
  // A impressão usa window.print() da página principal, com uma regra @media print
  // que oculta todo o sistema e imprime apenas o documento. Isso funciona no
  // Chrome para Android, Safari iOS e navegadores de desktop (o pop-up com
  // document.write falhava no celular e deixava o usuário preso na aba nova).
  let overlayEl = null;
  let tituloOriginal = '';
  let estadoHistoricoAtivo = false;
  let rolagemAoAbrir = null; // posição da página ao abrir o documento, restaurada ao voltar

  // ---------- iPhone / iPad ----------
  // No iOS, window.print() e a captura da tela por canvas não são confiáveis
  // (PDF em branco / nada acontece). Lá o arquivo PDF é escrito diretamente pelo
  // pdf-documentos.js (texto vetorial, sem bibliotecas) e entregue pela folha de
  // Compartilhar do iOS: Imprimir (AirPrint), Salvar em Arquivos, WhatsApp, e-mail…
  const IS_IOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const DICA_IOS =
    'No iPhone, toque em <strong>Compartilhar / Salvar PDF</strong> e escolha <strong>Imprimir</strong>, <strong>Salvar em Arquivos</strong> ou envie por WhatsApp/e-mail. ' +
    '<button type="button" class="doc-preview-link" data-acao="abrir-pdf">Abrir o PDF</button>';
  let pdfAtual = null;      // { blob, nome } do documento aberto
  let geracaoId = 0;        // descarta PDFs de documentos que já foram fechados
  let conteudoAtual = null; // { tipo, conteudo } exibido na camada

  function atualizarBotaoImprimir(estado) {
    if (!overlayEl) return;
    const btn = overlayEl.querySelector('.doc-preview-imprimir');
    const txt = btn.querySelector('span');
    const textos = {
      preparando: 'Preparando PDF…',
      pronto: IS_IOS ? 'Compartilhar / Salvar PDF' : 'Imprimir / Salvar PDF',
      erro: 'Tentar gerar PDF novamente'
    };
    txt.textContent = textos[estado] || textos.pronto;
    btn.disabled = estado === 'preparando';
    btn.dataset.estado = estado;
  }

  async function gerarPdfIOS(tipo, nomeArquivo) {
    const meuId = ++geracaoId;
    pdfAtual = null;
    atualizarBotaoImprimir('preparando');
    const dicaEl = overlayEl.querySelector('.doc-preview-dica');
    if (dicaEl) dicaEl.innerHTML = DICA_IOS;
    try {
      if (!window.PdfDocumentos) throw new Error('Gerador de PDF não carregado. Recarregue a página.');
      const blob = await window.PdfDocumentos.gerar(tipo, conteudoAtual?.conteudo || {});
      if (meuId !== geracaoId) return;
      pdfAtual = { blob, nome: `${nomeArquivo}.pdf` };
      atualizarBotaoImprimir('pronto');
    } catch (err) {
      if (meuId !== geracaoId) return;
      console.error('Erro ao gerar PDF (iOS):', err);
      atualizarBotaoImprimir('erro');
      if (dicaEl) dicaEl.textContent = `${err.message || 'Falha ao gerar o PDF.'} Toque no botão para tentar de novo.`;
    }
  }

  // Abre o PDF no visualizador do iOS (que também tem Compartilhar → Imprimir)
  function abrirPdf() {
    if (!pdfAtual) return;
    const url = URL.createObjectURL(pdfAtual.blob);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }

  function baixarPdf(pdf) {
    const url = URL.createObjectURL(pdf.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pdf.nome;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // Precisa rodar direto no toque do usuário (exigência do iOS para compartilhar arquivos)
  function compartilharPdfIOS() {
    const btn = overlayEl.querySelector('.doc-preview-imprimir');
    if (btn.dataset.estado === 'erro' || !pdfAtual) {
      const { tipo, nome } = overlayEl.dataset;
      gerarPdfIOS(tipo, nome);
      return;
    }
    const arquivo = new File([pdfAtual.blob], pdfAtual.nome, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      navigator.share({ files: [arquivo], title: pdfAtual.nome }).catch((err) => {
        if (err?.name !== 'AbortError') baixarPdf(pdfAtual); // AbortError = usuário fechou a folha
      });
    } else {
      baixarPdf(pdfAtual);
    }
  }

  function garantirOverlay() {
    if (overlayEl) return overlayEl;
    overlayEl = document.createElement('div');
    overlayEl.id = 'docPreviewOverlay';
    overlayEl.className = 'doc-preview-overlay hidden';
    overlayEl.setAttribute('role', 'dialog');
    overlayEl.setAttribute('aria-modal', 'true');
    overlayEl.innerHTML = `
      <div class="doc-preview-toolbar">
        <button type="button" class="btn btn-outline doc-preview-voltar" data-acao="voltar">
          <i data-lucide="arrow-left"></i> <span>Voltar ao sistema</span>
        </button>
        <span class="doc-preview-nome"></span>
        <button type="button" class="btn btn-primary doc-preview-imprimir" data-acao="imprimir">
          <i data-lucide="printer"></i> <span>Imprimir / Salvar PDF</span>
        </button>
      </div>
      <p class="doc-preview-dica">No celular, toque em <strong>Imprimir / Salvar PDF</strong> e escolha a impressora ou a opção <strong>"Salvar como PDF"</strong>.</p>
      <div class="doc-preview-scroll">
        <div class="doc-print-root"></div>
      </div>`;
    if (IS_IOS) {
      overlayEl.querySelector('.doc-preview-dica').innerHTML = DICA_IOS;
    }
    document.body.appendChild(overlayEl);

    overlayEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-acao]');
      if (!btn) return;
      if (btn.dataset.acao === 'voltar') voltarAoSistema();
      else if (btn.dataset.acao === 'abrir-pdf') abrirPdf();
      else if (btn.dataset.acao === 'imprimir') {
        if (IS_IOS) compartilharPdfIOS();
        else window.print();
      }
    });

    // Botão "voltar" do Android / gesto de voltar fecha o documento em vez de sair do sistema
    window.addEventListener('popstate', () => {
      if (estadoHistoricoAtivo) {
        estadoHistoricoAtivo = false;
        fecharVisualizacao();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && overlayEl && !overlayEl.classList.contains('hidden')) voltarAoSistema();
    });

    return overlayEl;
  }

  function abrirVisualizacao(tipo, conteudo, htmlCorpo) {
    const ov = garantirOverlay();
    ov.querySelector('.doc-print-root').innerHTML = htmlCorpo;
    ov.querySelector('.doc-print-root').classList.toggle('doc-especial', tipo === 'receita_especial');

    const nomesTipo = {
      atestado: 'Atestado',
      declaracao: 'Declaração',
      receita_comum: 'Receita',
      receita_especial: 'Receita Controle Especial',
      orcamento: 'Orçamento',
      solicitacao_radiografia: 'Solicitação de Radiografia',
      solicitacao_tomografia: 'Solicitação de Tomografia',
      solicitacao_livre: 'Solicitação'
    };
    const nomeArquivo = `${nomesTipo[tipo] || 'Documento'} - ${conteudo.paciente?.nome || ''} - ${fmtDataBR(conteudo.data).replace(/\//g, '-')}`;
    ov.querySelector('.doc-preview-nome').textContent = nomeArquivo;

    // Orientação da página só enquanto o documento estiver aberto
    let pageStyle = document.getElementById('docPreviewPageStyle');
    if (!pageStyle) {
      pageStyle = document.createElement('style');
      pageStyle.id = 'docPreviewPageStyle';
      document.head.appendChild(pageStyle);
    }
    pageStyle.textContent =
      tipo === 'receita_especial'
        ? '@page { size: A4 landscape; margin: 8mm; }'
        : '@page { size: A4 portrait; margin: 12mm; }';

    // O título da página vira o nome sugerido do PDF
    if (ov.classList.contains('hidden')) {
      tituloOriginal = document.title;
      rolagemAoAbrir = { x: window.scrollX, y: window.scrollY };
    }
    document.title = nomeArquivo;

    ov.dataset.tipo = tipo;
    ov.dataset.nome = nomeArquivo;
    conteudoAtual = { tipo, conteudo };
    if (IS_IOS) gerarPdfIOS(tipo, nomeArquivo);
    else atualizarBotaoImprimir('pronto');

    ov.classList.remove('hidden');
    document.body.classList.add('doc-preview-aberto');
    ov.querySelector('.doc-preview-scroll').scrollTop = 0;

    if (!estadoHistoricoAtivo) {
      try {
        history.pushState({ dopinDocPreview: true }, '');
        estadoHistoricoAtivo = true;
      } catch {
        estadoHistoricoAtivo = false;
      }
    }
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  function voltarAoSistema() {
    if (estadoHistoricoAtivo) {
      history.back(); // dispara popstate → fecharVisualizacao()
    } else {
      fecharVisualizacao();
    }
  }

  function fecharVisualizacao() {
    if (!overlayEl) return;
    overlayEl.classList.add('hidden');
    overlayEl.querySelector('.doc-print-root').innerHTML = '';
    geracaoId++;        // cancela geração de PDF em andamento
    pdfAtual = null;
    document.body.classList.remove('doc-preview-aberto');
    document.getElementById('docPreviewPageStyle')?.remove();
    if (tituloOriginal) document.title = tituloOriginal;
    if (rolagemAoAbrir) {
      const { x, y } = rolagemAoAbrir;
      rolagemAoAbrir = null;
      requestAnimationFrame(() => window.scrollTo(x, y));
    }
  }

  window.DocumentosModule = {
    renderizar,
    trocarAba,
    atualizarSelectMedicamentos,
    removerItemReceita,
    reimprimir,
    fecharVisualizacao,
    imprimirOrcamento,
    dadosCabecalhoPadrao,
    renderizarSolicitacoes,
    trocarAbaSolicitacao
  };
})();
