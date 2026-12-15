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

  // ---------- Preparo: com internet, guarda o que a clínica vai precisar se ela cair ----------
  // Agenda do mês atual e do próximo + prontuários dos pacientes agendados hoje e amanhã.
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
      const amanha = iso(a, m - 1, Number(hoje.slice(8, 10)) + 1);
      const pacientes = new Set();
      for (const p of meses) {
        const res = await api.listarAgendamentos(p.inicio, p.fim).catch(() => null);
        (res?.agendamentos || []).forEach((g) => {
          if ((g.data === hoje || g.data === amanha) && g.paciente_id) pacientes.add(g.paciente_id);
        });
      }
      for (const id of [...pacientes].slice(0, 60)) {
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
