/* =========================================================
   DôPin Saúde — Master: importar dados de outro sistema (ex.: Clinicorp).
   Lê o arquivo .json preparado pelo suporte e envia em lotes para
   POST /master/importar. O Worker ignora o que já existe (idempotente).
   ========================================================= */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ETAPAS = [
    { chave: 'pacientes', tipo: 'pacientes', nome: 'Pacientes', lote: 300 },
    { chave: 'atualizacoes', tipo: 'atualizacoes', nome: 'Pacientes já existentes', lote: 200 },
    { chave: 'procedimentos', tipo: 'procedimentos', nome: 'Procedimentos / orçamentos', lote: 400 },
    { chave: 'evolucoes', tipo: 'evolucoes', nome: 'Evoluções clínicas', lote: 200 }
  ];
  let arquivo = null;

  const num = (n) => Number(n || 0).toLocaleString('pt-BR');

  async function lerArquivo(e) {
    arquivo = null;
    $('btnImpIniciar').disabled = true;
    $('impProgresso').classList.add('hidden');
    const f = e.target.files?.[0];
    const resumo = $('impResumo');
    if (!f) { resumo.classList.add('hidden'); return; }
    try {
      const dados = JSON.parse(await f.text());
      if (dados?.formato !== 'dopin-importacao-v1' || !dados.clinica_id) throw new Error('Arquivo de importação inválido.');
      const clinica = (window.db?.masterClinicas || []).find((c) => String(c.id) === String(dados.clinica_id));
      if (!clinica) throw new Error('A clínica de destino deste arquivo não existe mais.');
      arquivo = dados;
      resumo.innerHTML =
        `Origem: <strong>${window.escapeHTML(dados.origem || '—')}</strong> → clínica <strong>${window.escapeHTML(clinica.nome)}</strong><br>` +
        ETAPAS.map((et) => `${et.nome}: <strong>${num((dados[et.chave] || []).length)}</strong>`).join(' · ');
      resumo.classList.remove('hidden');
      $('btnImpIniciar').disabled = false;
    } catch (err) {
      resumo.textContent = err.message || 'Não foi possível ler o arquivo.';
      resumo.classList.remove('hidden');
    }
  }

  async function importar() {
    if (!arquivo) return;
    if (!confirm('Iniciar a importação? Não feche esta página até terminar.')) return;
    const btn = $('btnImpIniciar');
    btn.disabled = true;
    $('impArquivo').disabled = true;
    $('impProgresso').classList.remove('hidden');
    const total = ETAPAS.reduce((s, et) => s + (arquivo[et.chave] || []).length, 0) || 1;
    let feitos = 0;
    const gravados = {};
    try {
      for (const et of ETAPAS) {
        const lista = arquivo[et.chave] || [];
        gravados[et.nome] = 0;
        for (let i = 0; i < lista.length; i += et.lote) {
          const lote = lista.slice(i, i + et.lote);
          let r = null;
          for (let tentativa = 1; tentativa <= 3; tentativa++) {
            try {
              r = await DopinAPI.masterImportar(arquivo.clinica_id, et.tipo, lote);
              break;
            } catch (err) {
              if (tentativa === 3) throw err;
              await new Promise((ok) => setTimeout(ok, 1500 * tentativa));
            }
          }
          gravados[et.nome] += Number(r?.gravados || 0);
          feitos += lote.length;
          $('impBarra').value = Math.round((feitos / total) * 100);
          $('impEtapa').textContent = `${et.nome}: ${num(Math.min(i + et.lote, lista.length))} de ${num(lista.length)}`;
        }
      }
      await DopinAPI.masterImportar(arquivo.clinica_id, 'finalizar', []);
      $('impEtapa').textContent = 'Importação concluída. ' +
        Object.entries(gravados).map(([k, n]) => `${k}: ${num(n)} gravado(s)`).join(' · ');
      if (typeof window.carregarDadosMaster === 'function') await window.carregarDadosMaster();
    } catch (err) {
      $('impEtapa').textContent = `Parou com erro: ${err.message || err}. Pode clicar em Importar de novo — o que já entrou não será duplicado.`;
      btn.disabled = false;
    } finally {
      $('impArquivo').disabled = false;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('impArquivo')?.addEventListener('change', lerArquivo);
    $('btnImpIniciar')?.addEventListener('click', importar);
  });
})();
