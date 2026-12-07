// ==================== TRANSIÇÃO DôPin (circunflexo caindo e achatando o "o") ====================
// Uso: DopinTransicao.executar(() => { ...troca de tela... })  — aceita função síncrona ou async.
// - Mostra o overlay, espera o navegador pintar a 1ª quadro da animação e só então executa a troca.
// - Mantém a animação por um tempo mínimo (um "pulo" completo) e some quando o destino está pronto.
// - Chamadas aninhadas não abrem um segundo overlay; erros e demoras nunca deixam a tela presa
//   (try/finally + trava de segurança de 12 s).
(function () {
  'use strict';

  const DURACAO_MINIMA_MS = 620; // tempo para o "ô" cair, achatar e voltar ao lugar
  const SAIDA_MS = 160;          // fade-out do overlay (igual ao CSS)
  const TRAVA_SEGURANCA_MS = 12000;

  let overlay = null;
  let profundidade = 0;
  let inicioExibicao = 0;
  let timerSeguranca = null;
  let timerSaida = null;

  const reduzirMovimento = () =>
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function criarOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'dopinTransicao';
    overlay.className = 'dopin-transicao no-print';
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    overlay.innerHTML = `
      <div class="dopin-transicao__marca" aria-hidden="true">
        <svg viewBox="0 0 100 104" width="76" height="79" focusable="false">
          <ellipse class="dt-sombra" cx="50" cy="98" rx="19" ry="3.2"/>
          <circle class="dt-anel" cx="50" cy="66" r="20" fill="none" stroke-width="11"/>
          <path class="dt-acento" d="M32 34 L50 18 L68 34" fill="none" stroke-width="10"
                stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <span class="sr-only">Carregando…</span>`;
    document.body.appendChild(overlay);
    return overlay;
  }

  // Duas viradas de quadro garantem que o overlay já foi pintado antes do trabalho pesado
  const esperarPintura = () =>
    new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
  const esperar = (ms) => new Promise((res) => setTimeout(res, ms));

  function mostrar() {
    const el = criarOverlay();
    clearTimeout(timerSaida);
    el.classList.remove('saindo');
    // Reinicia a animação do começo a cada exibição
    el.classList.remove('ativo');
    void el.offsetWidth;
    el.classList.add('ativo');
    inicioExibicao = performance.now();
    clearTimeout(timerSeguranca);
    timerSeguranca = setTimeout(forcarOcultar, TRAVA_SEGURANCA_MS);
  }

  function ocultar() {
    if (!overlay) return;
    clearTimeout(timerSeguranca);
    overlay.classList.add('saindo');
    clearTimeout(timerSaida);
    timerSaida = setTimeout(() => overlay.classList.remove('ativo', 'saindo'), SAIDA_MS);
  }

  function forcarOcultar() {
    profundidade = 0;
    ocultar();
  }

  async function executar(fn) {
    // Sem animação (acessibilidade) ou já dentro de outra transição: só executa
    if (profundidade > 0 || reduzirMovimento() || !document.body) {
      return typeof fn === 'function' ? fn() : undefined;
    }
    profundidade = 1;
    try {
      mostrar();
      await esperarPintura();
      const resultado = typeof fn === 'function' ? await fn() : undefined;
      const restante = DURACAO_MINIMA_MS - (performance.now() - inicioExibicao);
      if (restante > 0) await esperar(restante);
      return resultado;
    } finally {
      profundidade = 0;
      ocultar();
    }
  }

  // Se a aba voltar do segundo plano com o overlay aberto sem trabalho pendente, libera a tela
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && profundidade === 0 && overlay?.classList.contains('ativo')) {
      ocultar();
    }
  });

  window.DopinTransicao = { executar, ocultar: forcarOcultar };
})();
