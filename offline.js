// ==================== MODO OFFLINE (DÔPIN SAÚDE) ====================
// Guarda neste computador (IndexedDB) a última resposta de cada consulta à nuvem,
// para o sistema continuar mostrando os dados quando a internet cair.
// Os dados ficam separados por usuário e são apagados ao sair do sistema.
(function () {
  const DB_NOME = 'dopin-offline';
  const DB_VERSAO = 1;
  const ESCOPO_KEY = 'dopin_offline_escopo';

  let dbPromise = null;
  let escopo = '';
  try { escopo = localStorage.getItem(ESCOPO_KEY) || ''; } catch { /* ignora */ }

  const estado = {
    usouCache: false,      // alguma consulta recente veio da cópia local
    dadosDe: null          // horário (ISO) da cópia local mais antiga usada
  };

  function abrir() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB indisponível')); return; }
      const req = indexedDB.open(DB_NOME, DB_VERSAO);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('respostas')) db.createObjectStore('respostas', { keyPath: 'chave' });
        if (!db.objectStoreNames.contains('fila')) db.createObjectStore('fila', { keyPath: 'id', autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
    return dbPromise;
  }

  async function transacao(store, modo, fn) {
    const db = await abrir();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, modo);
      const os = tx.objectStore(store);
      let resultado;
      Promise.resolve(fn(os)).then((r) => { resultado = r; });
      tx.oncomplete = () => resolve(resultado);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }

  const pedir = (req) => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const chaveDe = (rota) => `${escopo}|${rota}`;

  // Rotas de consulta que valem a pena guardar (dados da clínica)
  function rotaGuardavel(rota) {
    if (!escopo) return false;
    if (rota.startsWith('/master') || rota.startsWith('/auth')) return false;
    if (/^\/documentos\/[^/?]+\/arquivo/.test(rota)) return false;
    return true;
  }

  async function salvar(rota, dados) {
    if (!rotaGuardavel(rota)) return;
    try {
      await transacao('respostas', 'readwrite', (os) => {
        os.put({ chave: chaveDe(rota), escopo, rota, dados, salvoEm: new Date().toISOString() });
      });
    } catch (err) {
      console.warn('[offline] não foi possível guardar cópia local:', err);
    }
  }

  async function ler(rota) {
    if (!rotaGuardavel(rota)) return null;
    try {
      const reg = await transacao('respostas', 'readonly', (os) => pedir(os.get(chaveDe(rota))));
      if (reg) return reg;
      // Agenda: monta o período pedido juntando os meses já guardados
      if (rota.startsWith('/agendamentos?')) return await lerAgendaPorPeriodo(rota);
      return null;
    } catch (err) {
      console.warn('[offline] não foi possível ler cópia local:', err);
      return null;
    }
  }

  async function lerAgendaPorPeriodo(rota) {
    const params = new URLSearchParams(rota.split('?')[1] || '');
    const inicio = params.get('inicio');
    const fim = params.get('fim');
    if (!inicio || !fim) return null;
    const todos = await transacao('respostas', 'readonly', (os) => pedir(os.getAll()));
    const porId = new Map();
    let salvoEm = null;
    let achou = false;
    (todos || [])
      .filter((r) => r.escopo === escopo && r.rota.startsWith('/agendamentos?'))
      .sort((a, b) => String(a.salvoEm).localeCompare(String(b.salvoEm)))
      .forEach((r) => {
        const p = new URLSearchParams(r.rota.split('?')[1] || '');
        if (p.get('fim') < inicio || p.get('inicio') > fim) return;
        achou = true;
        if (!salvoEm || r.salvoEm < salvoEm) salvoEm = r.salvoEm;
        (r.dados?.agendamentos || []).forEach((g) => {
          if (g.data >= inicio && g.data <= fim) porId.set(g.id, g);
        });
      });
    if (!achou) return null;
    const agendamentos = [...porId.values()].sort((a, b) => `${a.data} ${a.hora}`.localeCompare(`${b.data} ${b.hora}`));
    return { dados: { status: 'ok', agendamentos }, salvoEm };
  }

  // Marca de quem é a cópia local. Se outro usuário entrar, a cópia anterior é apagada.
  async function definirEscopo(novo) {
    const anterior = escopo;
    escopo = String(novo || '');
    try { localStorage.setItem(ESCOPO_KEY, escopo); } catch { /* ignora */ }
    if (anterior && anterior !== escopo) await limparRespostas();
  }

  async function limparRespostas() {
    try {
      await transacao('respostas', 'readwrite', (os) => { os.clear(); });
    } catch { /* ignora */ }
  }

  // Ao sair do sistema: apaga a cópia local dos dados
  async function limparTudo() {
    escopo = '';
    try { localStorage.removeItem(ESCOPO_KEY); } catch { /* ignora */ }
    await limparRespostas();
  }

  function registrarUsoDoCache(salvoEm) {
    estado.usouCache = true;
    if (salvoEm && (!estado.dadosDe || salvoEm < estado.dadosDe)) estado.dadosDe = salvoEm;
  }

  function reiniciarIndicador() {
    estado.usouCache = false;
    estado.dadosDe = null;
  }

  function textoDadosDe() {
    if (!estado.dadosDe) return 'dados salvos';
    const d = new Date(estado.dadosDe);
    const hoje = new Date();
    const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === hoje.toDateString()) return `dados de ${hora}`;
    return `dados de ${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${hora}`;
  }

  // Erro de rede (sem internet, servidor fora do ar), não um erro de negócio vindo da API
  function ehErroDeRede(err) {
    return err && (err.name === 'TypeError' || err.name === 'AbortError' || err.semRede === true);
  }

  // ==================== FILA DE ALTERAÇÕES FEITAS SEM INTERNET ====================
  // O que for salvo sem internet fica guardado aqui e é enviado, na mesma ordem,
  // quando a conexão volta. Cada item pertence a um usuário (escopo) e só é enviado
  // com o login desse usuário. Novos registros já nascem com o id definitivo
  // (gerado aqui), para que alterações seguintes possam apontar para eles.

  const RX = {
    pacientes: /^\/pacientes$/,
    paciente: /^\/pacientes\/([^/]+)$/,
    agendamentos: /^\/agendamentos$/,
    agendamento: /^\/agendamentos\/([^/]+)$/,
    subLista: /^\/pacientes\/([^/]+)\/(procedimentos|pagamentos|evolucoes|documentos-emitidos)$/,
    subItem: /^\/pacientes\/([^/]+)\/(procedimentos|pagamentos|evolucoes)\/([^/]+)$/,
    atendimentos: /^\/atendimentos$/,
    saidas: /^\/saidas$/
  };

  // Alterações que podem ser feitas sem internet
  function podeEnfileirar(method, rota) {
    if (!escopo) return false;
    if (RX.pacientes.test(rota)) return method === 'POST';
    if (RX.paciente.test(rota)) return method === 'PUT';
    if (RX.agendamentos.test(rota)) return method === 'POST';
    if (RX.agendamento.test(rota)) return method === 'PUT' || method === 'DELETE';
    const sl = rota.match(RX.subLista);
    if (sl) return method === 'POST';
    const si = rota.match(RX.subItem);
    // Excluir pagamento sem internet só para a Administração (a Recepção faz um pedido com motivo)
    if (si) return si[2] === 'pagamentos'
      ? method === 'DELETE' && window.sessaoAtual?.perfil === 'Administração'
      : (method === 'PUT' || method === 'DELETE');
    if (RX.atendimentos.test(rota) || RX.saidas.test(rota)) return method === 'POST';
    return false;
  }

  const novoId = () => (crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    }));

  const hojeLocal = () => (typeof window.hojeISO === 'function' ? window.hojeISO() : new Date().toISOString().slice(0, 10));
  const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

  let filaMem = [];          // cópia em memória da fila (todos os usuários)
  let filaCarregada = null;

  function carregarFila() {
    if (!filaCarregada) {
      filaCarregada = transacao('fila', 'readonly', (os) => pedir(os.getAll()))
        .then((itens) => { filaMem = (itens || []).sort((a, b) => a.id - b.id); })
        .catch(() => { filaMem = []; });
    }
    return filaCarregada;
  }

  const minhaFila = () => filaMem.filter((i) => i.escopo === escopo);
  const pendentes = () => minhaFila().filter((i) => i.estado !== 'falhou');
  const falhas = () => minhaFila().filter((i) => i.estado === 'falhou');

  function nomePaciente(id) {
    return (window.db?.pacientes || []).find((p) => p.id === id)?.nome || '';
  }

  function descrever(method, rota, body) {
    const b = body || {};
    if (RX.pacientes.test(rota)) return `Novo paciente: ${b.nome || ''}`;
    if (RX.paciente.test(rota)) return `Cadastro do paciente: ${b.nome || nomePaciente(rota.match(RX.paciente)[1])}`;
    if (RX.agendamentos.test(rota)) return `Agendamento: ${b.paciente_nome || ''}, ${dataBR(b.data)} às ${b.hora || ''}`;
    if (RX.agendamento.test(rota)) {
      if (method === 'DELETE') return 'Exclusão de agendamento';
      return `Agendamento alterado: ${b.paciente_nome || ''}, ${dataBR(b.data)} às ${b.hora || ''}`;
    }
    const sl = rota.match(RX.subLista) || rota.match(RX.subItem);
    if (sl) {
      const pac = nomePaciente(sl[1]);
      const acao = method === 'DELETE' ? 'Exclusão de ' : (method === 'PUT' ? 'Alteração de ' : '');
      const nomes = { procedimentos: 'procedimento', pagamentos: 'pagamento', evolucoes: 'evolução clínica', 'documentos-emitidos': 'documento emitido' };
      let det = '';
      if (sl[2] === 'procedimentos' && b.descricao) det = ` (${b.descricao})`;
      if (sl[2] === 'pagamentos' && b.valor) det = ` (${brl(b.valor)})`;
      if (sl[2] === 'documentos-emitidos' && b.titulo) det = ` (${b.titulo})`;
      const txt = `${acao}${nomes[sl[2]]}${det}`;
      return `${txt.charAt(0).toUpperCase()}${txt.slice(1)}${pac ? ` — ${pac}` : ''}`;
    }
    if (RX.atendimentos.test(rota)) return `Atendimento: ${b.paciente || ''}${b.procedimento ? ` — ${b.procedimento}` : ''} (${brl(b.valorPago)})`;
    if (RX.saidas.test(rota)) return `Saída: ${b.descricaoFinal || b.categoria || ''} (${brl(b.valor)})`;
    return 'Alteração';
  }

  // Guarda a alteração e devolve uma resposta no mesmo formato da API
  async function enfileirar(method, rota, body) {
    await carregarFila();
    const corpo = body ? JSON.parse(JSON.stringify(body)) : null;
    let id = null;
    if (method === 'POST' && corpo) {
      id = corpo.id || novoId();
      corpo.id = id;
    }
    const item = {
      escopo,
      method,
      rota,
      body: corpo,
      descricao: descrever(method, rota, corpo),
      criadoEm: new Date().toISOString(),
      diaCriado: hojeLocal(),
      estado: 'pendente'
    };
    item.id = await transacao('fila', 'readwrite', (os) => pedir(os.add(item)));
    filaMem.push(item);
    avisarMudanca();
    mostrarAviso('Sem internet: salvo neste computador. Será enviado quando a conexão voltar.');

    const resposta = { status: 'ok', offline: true };
    if (id) resposta.id = id;
    if (RX.pacientes.test(rota)) {
      resposta.nome = corpo?.nome || '';
      resposta.cadastro_status = corpo?.cadastro_status || 'pendente';
    }
    if (RX.atendimentos.test(rota) || RX.saidas.test(rota)) {
      const retro = corpo?.data && corpo.data < hojeLocal() && String(corpo.justificativaRetroativa || '').trim();
      resposta.status_aprovacao = retro && !ehConsultorio() && window.sessaoAtual?.perfil !== 'Administração' ? 'pendente' : 'aprovado';
    }
    return resposta;
  }

  const ehConsultorio = () => window.sessaoAtual?.modalidade === 'consultorio';

  async function removerDaFila(item) {
    await transacao('fila', 'readwrite', (os) => { os.delete(item.id); });
    filaMem = filaMem.filter((i) => i.id !== item.id);
  }

  async function atualizarNaFila(item) {
    await transacao('fila', 'readwrite', (os) => { os.put(item); });
  }

  async function descartarFalha(idItem) {
    await carregarFila();
    const item = filaMem.find((i) => i.id === idItem && i.escopo === escopo);
    if (item) await removerDaFila(item);
    avisarMudanca();
  }

  // ---------- Como a tela enxerga as alterações ainda não enviadas ----------
  const pendentesDeCriacao = (tipo) => pendentes().filter((i) => i.method === 'POST' && tipo.test(i.rota));

  function pacienteCriadoOffline(pacId) {
    return pendentesDeCriacao(RX.pacientes).some((i) => i.body?.id === pacId);
  }

  // Lista vazia para paciente que foi cadastrado sem internet (ainda não existe na nuvem)
  function respostaVaziaPara(rota) {
    const sl = rota.match(RX.subLista);
    if (sl && pacienteCriadoOffline(sl[1])) {
      const chave = sl[2] === 'documentos-emitidos' ? 'documentos' : sl[2];
      return { status: 'ok', [chave]: [] };
    }
    const mDoc = rota.match(/^\/documentos\?paciente_id=([^&]+)/);
    if (mDoc && pacienteCriadoOffline(decodeURIComponent(mDoc[1]))) return { status: 'ok', documentos: [] };
    return null;
  }

  function aplicarNaLista(lista, item, linhaNova, idAlvo) {
    if (item.method === 'POST') {
      if (!lista.some((x) => x.id === linhaNova.id)) lista.unshift(linhaNova);
    } else if (item.method === 'PUT') {
      const i = lista.findIndex((x) => x.id === idAlvo);
      if (i >= 0) lista[i] = { ...lista[i], ...item.body, id: idAlvo, _pendente: true };
    } else if (item.method === 'DELETE') {
      const i = lista.findIndex((x) => x.id === idAlvo);
      if (i >= 0) lista.splice(i, 1);
    }
  }

  // Aplica as alterações pendentes por cima de uma resposta de consulta (da nuvem ou guardada)
  function aplicarPendentes(rota, dados) {
    const fila = pendentes();
    if (!fila.length || !dados || typeof dados !== 'object') return dados;
    const out = JSON.parse(JSON.stringify(dados));
    const [caminho, query] = rota.split('?');

    if (caminho === '/pacientes' && Array.isArray(out.pacientes)) {
      fila.forEach((item) => {
        if (RX.pacientes.test(item.rota)) {
          aplicarNaLista(out.pacientes, item, {
            ...item.body, status_exclusao: 'ativo', cadastro_status: item.body?.cadastro_status || 'pendente',
            criado_em: item.criadoEm, _pendente: true
          });
        } else if (RX.paciente.test(item.rota)) {
          aplicarNaLista(out.pacientes, item, null, item.rota.match(RX.paciente)[1]);
        }
      });
      return out;
    }

    if (caminho === '/agendamentos' && Array.isArray(out.agendamentos)) {
      const p = new URLSearchParams(query || '');
      const inicio = p.get('inicio') || '';
      const fim = p.get('fim') || '9999';
      const lista = out.agendamentos;
      fila.forEach((item) => {
        if (RX.agendamentos.test(item.rota)) {
          const b = item.body || {};
          if (b.data >= inicio && b.data <= fim && b.status !== 'cancelado') {
            aplicarNaLista(lista, item, {
              duracao_min: 30, status: 'agendado', ...b, criado_em: item.criadoEm,
              paciente_cadastro_status: pacienteCriadoOffline(b.paciente_id) ? 'pendente' : 'completo', _pendente: true
            });
          }
        } else if (RX.agendamento.test(item.rota)) {
          const idAg = item.rota.match(RX.agendamento)[1];
          aplicarNaLista(lista, item, null, idAg);
          const atual = lista.find((x) => x.id === idAg);
          if (atual && (atual.status === 'cancelado' || atual.data < inicio || atual.data > fim)) {
            lista.splice(lista.indexOf(atual), 1);
          }
        }
      });
      lista.sort((a, b) => `${a.data} ${a.hora}`.localeCompare(`${b.data} ${b.hora}`));
      return out;
    }

    const sl = caminho.match(RX.subLista);
    if (sl) {
      const chave = sl[2] === 'documentos-emitidos' ? 'documentos' : sl[2];
      if (!Array.isArray(out[chave])) return out;
      fila.forEach((item) => {
        const criacao = item.method === 'POST' && item.rota === caminho;
        const mItem = item.rota.match(RX.subItem);
        if (criacao) {
          const linha = { ...item.body, paciente_id: sl[1], criado_em: item.criadoEm, _pendente: true };
          if (sl[2] === 'evolucoes') {
            linha.profissional_nome = window.sessaoAtual?.usuario || '';
            linha.profissional_id = window.sessaoAtual?.usuarioId || window.sessaoAtual?.dentistaId || null;
          }
          if (sl[2] === 'procedimentos') {
            linha.status = linha.status || 'Pendente';
            linha.utilizado = 0;
          }
          if (sl[2] === 'pagamentos') linha.data_pagamento = linha.data_pagamento || hojeLocal();
          if (sl[2] === 'documentos-emitidos') linha.emitido_em = item.criadoEm;
          aplicarNaLista(out[chave], item, linha);
        } else if (mItem && mItem[1] === sl[1] && mItem[2] === sl[2]) {
          aplicarNaLista(out[chave], item, null, mItem[3]);
        }
      });
      // A ordem de exibição continua a da tela: procedimentos por criação, demais mais recentes primeiro
      if (sl[2] === 'procedimentos') out[chave].sort((a, b) => String(a.criado_em || '').localeCompare(String(b.criado_em || '')));
      return out;
    }

    if (caminho === '/dados-iniciais') {
      const hoje = out.data_servidor || hojeLocal();
      fila.forEach((item) => {
        const b = item.body || {};
        const aprovadoDireto = !(b.data < hoje) || ehConsultorio();
        if (RX.atendimentos.test(item.rota) && Array.isArray(out.atendimentos) && aprovadoDireto) {
          aplicarNaLista(out.atendimentos, item, {
            id: b.id, data: b.data, paciente_id: b.pacienteId, paciente_nome: b.paciente, procedimento: b.procedimento,
            especialidade_nome: b.espNome, forma_pagamento_id: b.formaId, forma_pagamento_nome: b.formaNome,
            taxa_aplicada: b.taxaAplicada, perc_venda: b.percVenda, perc_especialidade: b.percEspecialidade,
            valor_pago: b.valorPago, valor_final: b.valorFinal, dentista_venda_id: b.dentistaVendaId,
            comissao_venda: b.comissaoVenda, dentista_exec_id: b.dentistaExecId, valor_exec_bruto: b.valorExecBruto,
            valor_exec_liquido: b.valorExecLiquido, valor_lab: b.valorLab, comissao_exec: b.comissaoExec,
            comissao_total: b.comissaoTotal, criado_em: item.criadoEm, _pendente: true
          });
        }
        if (RX.saidas.test(item.rota) && Array.isArray(out.saidas) && aprovadoDireto) {
          aplicarNaLista(out.saidas, item, {
            id: b.id, data: b.data, categoria: b.categoria, descricao_final: b.descricaoFinal,
            dentista_id: b.dentistaId || null, origem: b.origem, valor: b.valor, obs: b.obs || '',
            criado_em: item.criadoEm, _pendente: true
          });
        }
      });
      return out;
    }
    return out;
  }

  // ---------- Conflito de horário na agenda, conferido já no computador ----------
  // Sem internet não dá para perguntar à nuvem; confere com a agenda guardada + o que está na fila.
  // A nuvem confere de novo no envio (outro computador pode ter marcado o mesmo horário).
  async function conflitoAgendaLocal(method, rota, body) {
    const ehNovo = method === 'POST' && RX.agendamentos.test(rota);
    const mEd = method === 'PUT' ? rota.match(RX.agendamento) : null;
    if (!ehNovo && !mEd) return null;
    const idProprio = mEd ? mEd[1] : body?.id;
    let d = { ...(body || {}) };
    const data = d.data;
    if (!data) return null;
    const guardado = await ler(`/agendamentos?inicio=${data}&fim=${data}`);
    const lista = aplicarPendentes(`/agendamentos?inicio=${data}&fim=${data}`, guardado?.dados || { agendamentos: [] }).agendamentos || [];
    if (mEd) {
      const atual = lista.find((g) => g.id === idProprio);
      d = { ...(atual || {}), ...d };
    }
    if (['cancelado', 'desmarcado'].includes(d.status)) return null;
    const outro = lista.find((g) => g.id !== idProprio && g.profissional_id === d.profissional_id && g.data === d.data &&
      g.hora === d.hora && !['cancelado', 'desmarcado'].includes(g.status));
    return outro ? `Horário ocupado: ${d.hora} já está agendado para ${outro.paciente_nome} com este profissional.` : null;
  }

  // ---------- Envio da fila ----------
  let enviando = null;

  // Lançamento financeiro feito sem internet e enviado em outro dia entra como retroativo:
  // segue para a aprovação da Administração com a justificativa preenchida automaticamente.
  function prepararCorpoParaEnvio(item) {
    const b = item.body ? { ...item.body } : null;
    if (b && (RX.atendimentos.test(item.rota) || RX.saidas.test(item.rota))) {
      if (b.data < hojeLocal() && !String(b.justificativaRetroativa || '').trim()) {
        const quando = new Date(item.criadoEm);
        b.justificativaRetroativa = `Lançado sem internet em ${quando.toLocaleDateString('pt-BR')} às ${quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}; enviado quando a conexão voltou.`;
      }
    }
    return b;
  }

  async function enviarItem(item) {
    const token = typeof DopinAPI !== 'undefined' ? DopinAPI.getToken() : ''; // eslint-disable-line no-undef
    if (!token) return { parar: true };
    const headers = { Authorization: `Bearer ${token}` };
    const corpo = prepararCorpoParaEnvio(item);
    if (corpo) headers['Content-Type'] = 'application/json';
    let resp;
    try {
      resp = await fetch(`${API_BASE_URL}${item.rota}`, { // eslint-disable-line no-undef
        method: item.method,
        headers,
        body: corpo ? JSON.stringify(corpo) : null
      });
    } catch {
      return { parar: true }; // continua sem internet
    }
    const dados = await resp.json().catch(() => ({}));
    if (resp.ok) return { ok: true, dados };
    // Exclusão de algo que já não existe: o resultado desejado já está na nuvem
    if (resp.status === 404 && item.method === 'DELETE') return { ok: true, dados };
    if (resp.status === 401 || resp.status === 402 || resp.status >= 500 || resp.status === 429) return { parar: true };
    return { erro: dados.erro || `Erro HTTP ${resp.status}`, status: resp.status };
  }

  async function enviarPendentes() {
    if (enviando) return enviando;
    enviando = (async () => {
      await carregarFila();
      let enviados = 0;
      let falharam = 0;
      for (const item of pendentes()) {
        if (!navigator.onLine) break;
        const r = await enviarItem(item);
        if (r.parar) break;
        if (r.ok) {
          await removerDaFila(item);
          enviados += 1;
        } else {
          item.estado = 'falhou';
          item.erro = r.erro;
          item.falhouEm = new Date().toISOString();
          await atualizarNaFila(item);
          falharam += 1;
        }
        avisarMudanca();
      }
      if (enviados || falharam) {
        window.dispatchEvent(new CustomEvent('dopin:sincronizado', { detail: { enviados, falharam } }));
        if (falharam) {
          mostrarAviso(`${falharam} alteração(ões) feitas sem internet não puderam ser enviadas. Clique no selo de conexão para ver.`, true);
        } else {
          mostrarAviso(`Internet de volta: ${enviados} alteração(ões) feitas sem internet foram enviadas.`);
        }
      }
      return { enviados, falharam };
    })().finally(() => { enviando = null; });
    return enviando;
  }

  // ---------- Avisos na tela ----------
  const ouvintes = new Set();
  function avisarMudanca() {
    ouvintes.forEach((fn) => { try { fn(); } catch { /* ignora */ } });
    if (document.getElementById('dopinPainelOffline')) renderizarPainel();
  }

  function mostrarAviso(texto, alerta = false) {
    let el = document.getElementById('dopinAvisoOffline');
    if (!el) {
      el = document.createElement('div');
      el.id = 'dopinAvisoOffline';
      el.className = 'dopin-aviso-offline no-print';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = texto;
    el.classList.toggle('alerta', alerta);
    el.classList.add('visivel');
    clearTimeout(el._timer);
    el._timer = setTimeout(() => el.classList.remove('visivel'), alerta ? 9000 : 4500);
  }

  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function renderizarPainel() {
    const box = document.getElementById('dopinPainelOffline');
    if (!box) return;
    const pend = pendentes();
    const fal = falhas();
    const hora = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const online = navigator.onLine;
    box.querySelector('.dopin-offline-corpo').innerHTML = `
      <p class="dopin-offline-situacao">${online ? 'Conectado à internet.' : 'Sem internet no momento.'}
        ${window.DopinOffline.estado.usouCache ? ` A tela mostra ${esc(textoDadosDe())} guardados neste computador.` : ''}</p>
      ${fal.length ? `<h4>Não foi possível enviar (${fal.length})</h4>
        <ul class="dopin-offline-lista">${fal.map((i) => `
          <li class="falha"><div><strong>${esc(i.descricao)}</strong><small>Feito em ${hora(i.criadoEm)} · ${esc(i.erro || '')}</small></div>
          <button type="button" class="btn btn-outline btn-sm" data-descartar="${i.id}">Descartar</button></li>`).join('')}</ul>
        <p class="hint">Confira e refaça essas alterações com a internet, se ainda forem necessárias.</p>` : ''}
      <h4>Aguardando envio (${pend.length})</h4>
      ${pend.length ? `<ul class="dopin-offline-lista">${pend.map((i) => `
          <li><div><strong>${esc(i.descricao)}</strong><small>Feito em ${hora(i.criadoEm)}</small></div></li>`).join('')}</ul>`
        : '<p class="hint">Nada pendente. Tudo o que foi feito já foi salvo.</p>'}`;
    const btnEnviar = box.querySelector('[data-acao="enviar"]');
    if (btnEnviar) btnEnviar.disabled = !pend.length || !online;
  }

  async function abrirPainel() {
    await carregarFila();
    let box = document.getElementById('dopinPainelOffline');
    if (!box) {
      box = document.createElement('div');
      box.id = 'dopinPainelOffline';
      box.className = 'modal-backdrop no-print';
      box.innerHTML = `
        <div class="modal-box modal-lg" role="dialog" aria-modal="true" aria-labelledby="dopinPainelOfflineTitulo">
          <h3 id="dopinPainelOfflineTitulo">Alterações feitas sem internet</h3>
          <div class="dopin-offline-corpo"></div>
          <div class="modal-actions">
            <button type="button" class="btn btn-primary" data-acao="enviar">Enviar agora</button>
            <button type="button" class="btn btn-outline" data-acao="fechar">Fechar</button>
          </div>
        </div>`;
      box.addEventListener('click', async (e) => {
        if (e.target === box || e.target.closest('[data-acao="fechar"]')) { box.remove(); return; }
        if (e.target.closest('[data-acao="enviar"]')) { await enviarPendentes(); renderizarPainel(); return; }
        const desc = e.target.closest('[data-descartar]');
        if (desc && confirm('Descartar esta alteração? Ela não será enviada.')) {
          await descartarFalha(Number(desc.dataset.descartar));
        }
      });
      document.body.appendChild(box);
    }
    renderizarPainel();
  }

  // Tenta enviar quando a internet volta e, por garantia, a cada minuto enquanto houver pendências
  window.addEventListener('online', () => { setTimeout(enviarPendentes, 1500); });
  setInterval(() => { if (navigator.onLine && escopo && pendentes().length) enviarPendentes(); }, 60000);
  carregarFila().then(avisarMudanca);

  // ---------- Preparo: com internet, guarda o que a clínica vai precisar se ela cair ----------
  // Agenda do mês atual e do próximo + prontuários dos pacientes agendados nos próximos 7 dias.
  let ultimoPreparo = 0;
  async function prepararUsoOffline() {
    if (!escopo || typeof DopinAPI === 'undefined' || !navigator.onLine) return;
    const api = DopinAPI; // eslint-disable-line no-undef
    if (Date.now() - ultimoPreparo < 30 * 60 * 1000) return;
    ultimoPreparo = Date.now();
    try {
      const hoje = typeof window.hojeISO === 'function' ? window.hojeISO() : new Date().toISOString().slice(0, 10);
      const [a, m] = hoje.split('-').map(Number);
      const iso = (ano, mes0, dia) => {
        const d = new Date(ano, mes0, dia);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      };
      // Mesmo formato de período usado pela tela da Agenda (1º ao último dia do mês)
      const meses = [[a, m - 1], [a, m]].map(([ano, mes0]) => ({
        inicio: iso(ano, mes0, 1),
        fim: iso(ano, mes0 + 1, 0)
      }));
      const ate = iso(a, m - 1, Number(hoje.slice(8, 10)) + 6);
      const pacientes = new Set();
      for (const p of meses) {
        const res = await api.listarAgendamentos(p.inicio, p.fim).catch(() => null);
        (res?.agendamentos || []).forEach((g) => {
          if (g.data >= hoje && g.data <= ate && g.paciente_id) pacientes.add(g.paciente_id);
        });
      }
      for (const id of [...pacientes].slice(0, 150)) {
        if (!navigator.onLine) break;
        await Promise.all([
          api.listarProcedimentos(id),
          api.listarPagamentosPaciente(id),
          api.listarEvolucoes(id),
          api.listarDocumentos(id),
          api.listarDocumentosEmitidos(id)
        ].map((pr) => pr.catch(() => null)));
      }
    } catch (err) {
      console.warn('[offline] preparo incompleto:', err);
    }
  }

  // ---------- Service worker: guarda os arquivos do sistema para ele abrir sem internet ----------
  function registrarServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => console.warn('[offline] service worker não registrado:', err));
    });
  }
  registrarServiceWorker();

  window.DopinOffline = {
    novoId,
    podeEnfileirar,
    enfileirar,
    conflitoAgendaLocal,
    aplicarPendentes,
    respostaVaziaPara,
    enviarPendentes,
    abrirPainel,
    carregarFila,
    pendentes,
    falhas,
    aoMudar: (fn) => ouvintes.add(fn),
    mostrarAviso,
    salvar,
    ler,
    definirEscopo,
    limparTudo,
    registrarUsoDoCache,
    reiniciarIndicador,
    textoDadosDe,
    ehErroDeRede,
    prepararUsoOffline,
    estado,
    _abrir: abrir,
    _transacao: transacao,
    _pedir: pedir
  };
})();
