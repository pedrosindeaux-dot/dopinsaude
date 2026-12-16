// ==================== GERADOR DE PDF NATIVO (SEM BIBLIOTECAS) ====================
// Escreve o arquivo PDF diretamente (texto vetorial com as fontes padrão do PDF),
// sem "fotografar" a tela e sem depender da impressão do navegador.
// Usado no iPhone/iPad, onde window.print() e a captura por canvas não são confiáveis.
(function () {
  // Larguras oficiais (1/1000 em) das fontes padrão Helvetica, códigos WinAnsi 32–255
  const LARG = {
    F1: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 761, 556, 0, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 556, 537, 278, 333, 333, 365, 556, 834, 834, 834, 611, 667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 584, 611, 556, 556, 556, 556, 500, 556, 500],
    F2: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 761, 556, 0, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 0, 611, 0, 0, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 0, 500, 667, 278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 333, 400, 584, 333, 333, 333, 611, 556, 278, 333, 333, 365, 556, 834, 834, 834, 611, 722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611, 556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 584, 611, 611, 611, 611, 611, 556, 611, 556]
  };

  // Unicode → WinAnsi (cp1252). Latin-1 (0xA0–0xFF) é direto; 0x80–0x9F tem símbolos próprios.
  const CP1252_EXTRA = {
    0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
    0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91,
    0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98,
    0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f
  };

  function codigo(ch) {
    const u = ch.codePointAt(0);
    if (u === 9) return 32;
    if (u >= 32 && u <= 126) return u;
    if (u >= 0xa0 && u <= 0xff) return u;
    if (CP1252_EXTRA[u]) return CP1252_EXTRA[u];
    return 63; // '?'
  }

  const limpar = (s) => String(s ?? '').normalize('NFC').replace(/\r/g, '');

  function largura(texto, tam, negrito) {
    const t = LARG[negrito ? 'F2' : 'F1'];
    let soma = 0;
    for (const ch of limpar(texto)) soma += t[codigo(ch) - 32] || 556;
    return (soma * tam) / 1000;
  }

  function hexTexto(texto) {
    let h = '';
    for (const ch of limpar(texto)) h += codigo(ch).toString(16).padStart(2, '0');
    return `<${h}>`;
  }

  const COR = {
    petroleo: [0.024, 0.157, 0.239],
    texto: [0.059, 0.09, 0.165],
    cinza: [0.278, 0.333, 0.412],
    turquesa: [0.051, 0.58, 0.533],
    borda: [0.796, 0.835, 0.882],
    fundo: [0.973, 0.98, 0.988],
    fundoTurq: [0.941, 0.992, 0.98]
  };
  const n = (v) => (Math.round(v * 100) / 100).toString();
  const cor = (c) => c.map(n).join(' ');

  function fmtData(iso) {
    if (!iso) return new Date().toLocaleDateString('pt-BR');
    const p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : String(iso);
  }

  // ---------- Documento / páginas ----------
  function novoDoc(paisagem) {
    return { W: paisagem ? 841.89 : 595.28, H: paisagem ? 595.28 : 841.89, paginas: [], imagem: null };
  }

  function pagina(doc, i) {
    while (doc.paginas.length <= i) doc.paginas.push({ ops: [] });
    return doc.paginas[i];
  }

  // Coordenadas de cima para baixo (y = distância do topo)
  function texto(doc, pi, x, y, str, tam, negrito = false, c = COR.texto) {
    if (!String(str ?? '').length) return;
    pagina(doc, pi).ops.push(
      `BT /${negrito ? 'F2' : 'F1'} ${n(tam)} Tf ${cor(c)} rg 1 0 0 1 ${n(x)} ${n(doc.H - y)} Tm ${hexTexto(str)} Tj ET`
    );
  }

  function linha(doc, pi, x1, y1, x2, y2, esp = 0.8, c = COR.borda, tracejado = false) {
    pagina(doc, pi).ops.push(
      `${tracejado ? '[2 2] 0 d ' : ''}${cor(c)} RG ${n(esp)} w ${n(x1)} ${n(doc.H - y1)} m ${n(x2)} ${n(doc.H - y2)} l S${tracejado ? ' [] 0 d' : ''}`
    );
  }

  function retangulo(doc, pi, x, y, w, h, { preenchimento = null, contorno = null, esp = 0.8 } = {}) {
    const op = preenchimento && contorno ? 'B' : preenchimento ? 'f' : 'S';
    pagina(doc, pi).ops.push(
      `${preenchimento ? cor(preenchimento) + ' rg ' : ''}${contorno ? cor(contorno) + ' RG ' : ''}${n(esp)} w ${n(x)} ${n(doc.H - y - h)} ${n(w)} ${n(h)} re ${op}`
    );
  }

  function imagem(doc, pi, x, y, w, h) {
    pagina(doc, pi).ops.push(`q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(doc.H - y - h)} cm /Im1 Do Q`);
  }

  // Quebra de linhas com trechos em negrito: runs = [{ t: 'texto', b: true }]
  function quebrarRuns(runs, tam, maxW) {
    const linhas = [];
    let atual = [];
    let larg = 0;
    let espacoPendente = false;
    const pushPalavra = (palavra, b) => {
      const esp = espacoPendente && atual.length ? largura(' ', tam, b) : 0;
      const w = largura(palavra, tam, b);
      if (atual.length && larg + esp + w > maxW) {
        linhas.push(atual);
        atual = [];
        larg = 0;
        espacoPendente = false;
        return pushPalavra(palavra, b);
      }
      if (!atual.length && w > maxW) {
        // palavra maior que a linha: quebra por caracteres
        let pedaco = '';
        for (const ch of palavra) {
          if (largura(pedaco + ch, tam, b) > maxW && pedaco) {
            linhas.push([{ t: pedaco, b }]);
            pedaco = '';
          }
          pedaco += ch;
        }
        atual = [{ t: pedaco, b }];
        larg = largura(pedaco, tam, b);
        espacoPendente = false;
        return;
      }
      const ult = atual[atual.length - 1];
      const txt = (esp ? ' ' : '') + palavra;
      if (ult && ult.b === b) ult.t += txt;
      else atual.push({ t: txt, b });
      larg += esp + w;
      espacoPendente = false;
    };
    for (const run of runs) {
      const partes = limpar(run.t).split(/(\n|[ \t]+)/);
      for (const p of partes) {
        if (!p) continue;
        if (p === '\n') {
          linhas.push(atual);
          atual = [];
          larg = 0;
          espacoPendente = false;
        } else if (/^[ \t]+$/.test(p)) espacoPendente = true;
        else pushPalavra(p, Boolean(run.b));
      }
    }
    if (atual.length) linhas.push(atual);
    return linhas;
  }

  const quebrar = (str, tam, maxW, negrito = false) => quebrarRuns([{ t: str, b: negrito }], tam, maxW);

  function desenharLinhaRuns(doc, pi, x, y, runs, tam, c = COR.texto, alinhar = 'left', maxW = 0) {
    const total = runs.reduce((s, r) => s + largura(r.t, tam, r.b), 0);
    let cx = alinhar === 'center' ? x + (maxW - total) / 2 : alinhar === 'right' ? x + maxW - total : x;
    for (const r of runs) {
      texto(doc, pi, cx, y, r.t, tam, r.b, c);
      cx += largura(r.t, tam, r.b);
    }
  }

  // ---------- Fluxo (quebra de página automática) ----------
  function criarFluxo(doc, x, w, topo, base) {
    return { doc, x, w, topo, base, pi: 0, y: topo };
  }
  function garantir(f, h) {
    if (f.y + h > f.base) {
      f.pi += 1;
      f.y = f.topo;
    }
  }

  function paragrafo(f, runs, tam, { entre = 1.45, c = COR.texto, alinhar = 'left' } = {}) {
    const alt = tam * entre;
    for (const l of quebrarRuns(runs, tam, f.w)) {
      garantir(f, alt);
      f.y += alt;
      desenharLinhaRuns(f.doc, f.pi, f.x, f.y - (alt - tam) / 2 - tam * 0.18, l, tam, c, alinhar, f.w);
    }
  }

  // ---------- Logo (JPEG embutido; PNG/WEBP convertidos para JPEG) ----------
  async function prepararLogo(dataUrl) {
    if (!dataUrl || !String(dataUrl).startsWith('data:image/')) return null;
    const img = await new Promise((res) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = dataUrl;
    });
    if (!img || !img.naturalWidth) return null;
    let jpegUrl = dataUrl;
    if (!/^data:image\/jpe?g/i.test(dataUrl)) {
      const cv = document.createElement('canvas');
      const escala = Math.min(1, 600 / img.naturalWidth);
      cv.width = Math.max(1, Math.round(img.naturalWidth * escala));
      cv.height = Math.max(1, Math.round(img.naturalHeight * escala));
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      jpegUrl = cv.toDataURL('image/jpeg', 0.92);
    }
    const bin = atob(jpegUrl.split(',')[1] || '');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    // dimensões reais do JPEG (marcador SOF)
    let w = img.naturalWidth, h = img.naturalHeight;
    for (let i = 2; i < bytes.length - 9; ) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const m = bytes[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        h = (bytes[i + 5] << 8) | bytes[i + 6];
        w = (bytes[i + 7] << 8) | bytes[i + 8];
        break;
      }
      i += 2 + ((bytes[i + 2] << 8) | bytes[i + 3]);
    }
    return { bytes, w, h };
  }

  // Corta as margens brancas/transparentes da logo, para ela aparecer grande no cabeçalho
  async function recortarMargensLogo(dataUrl) {
    if (!dataUrl || !String(dataUrl).startsWith('data:image/')) return dataUrl;
    const img = await new Promise((res) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = dataUrl;
    });
    if (!img || !img.naturalWidth) return dataUrl;
    const escala = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
    const W = Math.max(1, Math.round(img.naturalWidth * escala));
    const H = Math.max(1, Math.round(img.naturalHeight * escala));
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, W, H);
    let px;
    try { px = ctx.getImageData(0, 0, W, H).data; } catch { return dataUrl; }
    const vazio = (i) => px[i + 3] < 16 || (px[i] > 235 && px[i + 1] > 235 && px[i + 2] > 235);
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (vazio((y * W + x) * 4)) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) return dataUrl; // imagem toda branca
    const folga = Math.round(Math.max(x1 - x0, y1 - y0) * 0.02);
    x0 = Math.max(0, x0 - folga); y0 = Math.max(0, y0 - folga);
    x1 = Math.min(W - 1, x1 + folga); y1 = Math.min(H - 1, y1 + folga);
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w >= W * 0.97 && h >= H * 0.97) return dataUrl; // já não tem margem
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(cv, x0, y0, w, h, 0, 0, w, h);
    return out.toDataURL('image/png');
  }

  // ---------- Blocos comuns ----------
  // Linhas do cabeçalho (compartilhadas com a visualização HTML em documentos.js)
  function linhasCabecalho(cab = {}) {
    const cro = cab.clinicaCro ? (cab.croSemRotulo ? cab.clinicaCro : `CRO: ${cab.clinicaCro}`) : '';
    const detalhe = [
      cab.subtitulo || '',
      cab.clinicaRazao || '',
      cab.clinicaCnpj ? `CNPJ/CPF: ${cab.clinicaCnpj}` : ''
    ].filter(Boolean).join(' • ');
    const contato = [
      cab.clinicaEndereco || '',
      cab.clinicaTelefone ? `Tel/WhatsApp: ${cab.clinicaTelefone}` : ''
    ].filter(Boolean).join(' | ');
    return { nome: cab.clinicaNome || 'DôPin Saúde', cro, detalhe, contato };
  }

  // Logo grande à esquerda; à direita o nome em destaque, CRO, especialidade e contato
  function cabecalho(doc, pi, x, y, w, cab, escala) {
    const L = linhasCabecalho(cab);
    const altLogoMax = 82 * escala;
    let lw = 0, lh = 0, xTexto = x;
    if (doc.imagem) {
      const prop = doc.imagem.w / doc.imagem.h;
      lh = altLogoMax; lw = lh * prop;
      const lwMax = Math.min(175 * escala, w * 0.4);
      if (lw > lwMax) { lw = lwMax; lh = lw / prop; }
      xTexto = x + lw + 22 * escala;
    }
    const wTexto = x + w - xTexto;

    // Monta os blocos de texto para medir a altura antes de desenhar (centraliza com a logo)
    const blocos = [];
    const add = (str, tam, negrito, c, espAntes = 0) => {
      if (!str) return;
      blocos.push({ linhas: quebrar(str, tam, wTexto, negrito), tam, negrito, c, espAntes });
    };
    add(L.nome, 17 * escala, true, COR.petroleo);
    add(L.cro, 10 * escala, true, COR.turquesa, 3 * escala);
    add(L.detalhe, 9.5 * escala, false, COR.cinza, 2 * escala);
    add(L.contato, 8.5 * escala, false, COR.cinza, 2 * escala);
    const altTexto = blocos.reduce((s, b) => s + b.espAntes + b.linhas.length * b.tam * 1.3, 0);

    const altCab = Math.max(lh, altTexto);
    if (doc.imagem) imagem(doc, pi, x, y + (altCab - lh) / 2, lw, lh);
    let cy = y + (altCab - altTexto) / 2;
    for (const b of blocos) {
      cy += b.espAntes;
      for (const l of b.linhas) {
        cy += b.tam * 1.3;
        desenharLinhaRuns(doc, pi, xTexto, cy - b.tam * 0.28, l, b.tam, b.c);
      }
    }
    const fim = y + altCab + 12 * escala;
    linha(doc, pi, x, fim, x + w, fim, 1.2 * escala, COR.petroleo);
    return fim;
  }

  function tituloCentral(f, str, tam) {
    garantir(f, tam * 2.2);
    f.y += tam * 1.9;
    desenharLinhaRuns(f.doc, f.pi, f.x, f.y, [{ t: str, b: true }], tam, COR.petroleo, 'center', f.w);
  }

  function rodapeAssinatura(f, data, prof, escala) {
    const altura = 70 * escala;
    garantir(f, altura);
    f.y += 44 * escala;
    const tam = 9.5 * escala;
    const larguraAss = Math.min(190 * escala, f.w * 0.55);
    const xAss = f.x + f.w - larguraAss;
    linha(f.doc, f.pi, xAss, f.y, xAss + larguraAss, f.y, 0.8, COR.cinza);
    desenharLinhaRuns(f.doc, f.pi, xAss, f.y + tam * 1.4, [{ t: prof?.nome || '', b: true }], tam, COR.texto, 'center', larguraAss);
    desenharLinhaRuns(f.doc, f.pi, xAss, f.y + tam * 2.7, [{ t: prof?.cro || '', b: false }], tam * 0.95, COR.cinza, 'center', larguraAss);
    texto(f.doc, f.pi, f.x, f.y + tam * 2.7, `Data: ${fmtData(data)}`, tam, false, COR.texto);
    f.y += tam * 3.2;
  }

  // ---------- Atestado / Declaração ----------
  function montarAtestado(doc, tipo, c) {
    const m = 50;
    const x = m, w = doc.W - 2 * m;
    const topoConteudo = cabecalho(doc, 0, x, m, w, c.cabecalho || {}, 1);
    const f = criarFluxo(doc, x, w, m, doc.H - m);
    f.y = topoConteudo;
    const isDecl = tipo === 'declaracao';
    tituloCentral(f, isDecl ? 'DECLARAÇÃO DE COMPARECIMENTO' : 'ATESTADO ODONTOLÓGICO', 13);
    f.y += 18;

    const nome = c.paciente?.nome || '';
    const cpf = c.paciente?.cpf ? `, portador(a) do CPF ${c.paciente.cpf}` : '';
    const runs = isDecl
      ? [
          { t: 'Declaro para os devidos fins que o(a) paciente ' }, { t: nome, b: true },
          { t: `${cpf}, compareceu a este consultório odontológico na data de ` }, { t: fmtData(c.data), b: true },
          { t: `${c.horario ? `, no horário ${c.horario}` : ''}, para atendimento odontológico.` }
        ]
      : [
          { t: 'Atesto para os devidos fins que o(a) paciente ' }, { t: nome, b: true },
          { t: `${cpf}, esteve sob meus cuidados profissionais na data de ` }, { t: fmtData(c.data), b: true },
          { t: ', necessitando de ' }, { t: `${c.dias || '1'} dia(s)`, b: true },
          { t: ' de afastamento de suas atividades para recuperação.' }
        ];
    paragrafo(f, runs, 12, { entre: 1.75 });
    if (c.texto) { f.y += 12; paragrafo(f, [{ t: c.texto }], 12, { entre: 1.75 }); }
    if (!isDecl && c.cid) { f.y += 12; paragrafo(f, [{ t: 'CID: ', b: true }, { t: c.cid }], 12, { entre: 1.75 }); }
    f.y += 24;
    rodapeAssinatura(f, c.data, c.profissional, 1);
  }

  // ---------- Solicitações (radiografia, tomografia e em branco) ----------
  const TITULOS_SOLICITACAO = {
    solicitacao_radiografia: 'SOLICITAÇÃO DE EXAME RADIOGRÁFICO',
    solicitacao_tomografia: 'SOLICITAÇÃO DE TOMOGRAFIA COMPUTADORIZADA',
    solicitacao_livre: 'SOLICITAÇÃO'
  };

  function subtitulo(f, str) {
    garantir(f, 30);
    f.y += 22;
    texto(f.doc, f.pi, f.x, f.y, str, 11, true, COR.petroleo);
    f.y += 4;
  }

  function montarSolicitacao(doc, tipo, c) {
    const m = 50;
    const x = m, w = doc.W - 2 * m;
    const topoConteudo = cabecalho(doc, 0, x, m, w, c.cabecalho || {}, 1);
    const f = criarFluxo(doc, x, w, m, doc.H - m);
    f.y = topoConteudo;
    const titulo = tipo === 'solicitacao_livre' && c.assunto
      ? String(c.assunto).toUpperCase()
      : (TITULOS_SOLICITACAO[tipo] || 'SOLICITAÇÃO');
    for (const l of quebrar(titulo, 13, w, true)) {
      garantir(f, 13 * 2);
      f.y += 13 * 1.7;
      desenharLinhaRuns(doc, f.pi, x, f.y, l, 13, COR.petroleo, 'center', w);
    }
    f.y += 16;
    const pac = c.paciente || {};
    const prof = c.profissional || {};

    if (tipo === 'solicitacao_tomografia') {
      // Dois quadros lado a lado: profissional e paciente
      const gap = 12, wq = (w - gap) / 2, pad = 10, tt = 9.5;
      const montar = (rotulo, linhas) => {
        const ls = [];
        linhas.filter((l) => l.t).forEach((l) => quebrar(l.t, tt, wq - 2 * pad, l.b).forEach((q) => ls.push({ q, b: l.b })));
        return { rotulo, ls };
      };
      const quadros = [
        montar('PROFISSIONAL SOLICITANTE', [
          { t: [prof.nome, prof.cro].filter(Boolean).join(' — '), b: true },
          { t: prof.telefone ? `Tel.: ${prof.telefone}` : '' },
          { t: prof.email ? `E-mail: ${prof.email}` : '' }
        ]),
        montar('PACIENTE', [
          { t: pac.nome || '', b: true },
          { t: pac.telefone ? `Tel.: ${pac.telefone}` : '' },
          { t: pac.email ? `E-mail: ${pac.email}` : '' }
        ])
      ];
      const altQ = Math.max(...quadros.map((q) => q.ls.length)) * tt * 1.4 + 8 * 1.3 + 2 * pad + 4;
      garantir(f, altQ);
      quadros.forEach((q, i) => {
        const qx = x + i * (wq + gap);
        retangulo(doc, f.pi, qx, f.y, wq, altQ, { preenchimento: COR.fundo, contorno: COR.borda });
        let cy = f.y + pad + 8;
        texto(doc, f.pi, qx + pad, cy, q.rotulo, 8, true, COR.turquesa);
        cy += 4;
        q.ls.forEach(({ q: l }) => {
          cy += tt * 1.4;
          desenharLinhaRuns(doc, f.pi, qx + pad, cy, l, tt, COR.texto);
        });
      });
      f.y += altQ;

      subtitulo(f, 'Motivo do exame');
      paragrafo(f, [{ t: c.motivo || '' }], 11, { entre: 1.6 });

      subtitulo(f, 'Tomografia Cone Beam');
      const cb = c.coneBeam || {};
      const marcadas = cb.regioes || [];
      const opcoes = cb.opcoes || ['Zigomático', 'Maxila', 'Mandíbula', 'Unitário/Segmento (até 4 elementos)'];
      const lado = 11;
      opcoes.forEach((o) => {
        garantir(f, 22);
        f.y += 8;
        retangulo(doc, f.pi, x, f.y, lado, lado, { contorno: COR.petroleo, esp: 1 });
        if (marcadas.includes(o)) {
          linha(doc, f.pi, x + 2.5, f.y + 2.5, x + lado - 2.5, f.y + lado - 2.5, 1.4, COR.petroleo);
          linha(doc, f.pi, x + lado - 2.5, f.y + 2.5, x + 2.5, f.y + lado - 2.5, 1.4, COR.petroleo);
        }
        texto(doc, f.pi, x + lado + 8, f.y + lado - 2, o, 11, marcadas.includes(o), COR.texto);
        f.y += lado + 4;
      });
      if (cb.dentes) {
        f.y += 6;
        paragrafo(f, [{ t: 'Dentes / região: ', b: true }, { t: cb.dentes }], 11, { entre: 1.6 });
      }
    } else {
      // Quadro do paciente (como no receituário)
      const linhaPac = [{ t: 'Paciente: ', b: true }, { t: pac.nome || '' }];
      if (pac.cpf) linhaPac.push({ t: '  |  ' }, { t: 'CPF: ', b: true }, { t: pac.cpf });
      const lp = quebrarRuns(linhaPac, 10, w - 20);
      const altP = lp.length * 14 + 14;
      garantir(f, altP);
      retangulo(doc, f.pi, x, f.y, w, altP, { preenchimento: COR.fundo, contorno: COR.borda });
      lp.forEach((l, i) => desenharLinhaRuns(doc, f.pi, x + 10, f.y + 7 + (i + 1) * 14 - 4, l, 10, COR.texto));
      f.y += altP + 10;
      if (tipo === 'solicitacao_radiografia') {
        paragrafo(f, [{ t: 'Solicito o(s) seguinte(s) exame(s) radiográfico(s):' }], 11, { entre: 1.6 });
        f.y += 4;
      }
      paragrafo(f, [{ t: c.texto || '' }], 11.5, { entre: 1.65 });
    }
    f.y += 24;
    rodapeAssinatura(f, c.data, prof, 1);
  }

  // ---------- Receituário (comum = 1 folha retrato; especial = 2 vias lado a lado) ----------
  function montarReceitaColuna(doc, c, x, w, topo, base, via, escala) {
    const f = criarFluxo(doc, x, w, topo, base);
    f.y = cabecalho(doc, 0, x, topo, w, c.cabecalho || {}, escala);
    tituloCentral(f, via ? 'RECEITUÁRIO DE CONTROLE ESPECIAL' : 'RECEITUÁRIO ODONTOLÓGICO', 13 * escala);
    if (via) {
      const tv = 8 * escala;
      const lv = largura(via, tv, true) + 18 * escala;
      const lvMax = Math.min(lv, w);
      // folga de 2pt evita quebra indevida por arredondamento (as duas vias precisam ter a mesma altura)
      const linhasVia = quebrar(via, tv, lvMax - 16 * escala, true);
      const hv = linhasVia.length * tv * 1.35 + 8 * escala;
      f.y += 6 * escala;
      const xv = x + (w - lvMax) / 2;
      retangulo(doc, f.pi, xv, f.y, lvMax, hv, { preenchimento: COR.fundoTurq, contorno: COR.turquesa, esp: 0.8 });
      let yv = f.y + 4 * escala;
      for (const l of linhasVia) {
        yv += tv * 1.35;
        desenharLinhaRuns(doc, f.pi, xv, yv - tv * 0.3, l, tv, COR.turquesa, 'center', lvMax);
      }
      f.y += hv;
    }
    f.y += 14 * escala;

    // Caixa do paciente
    const tp = 9.5 * escala;
    const linhasPac = quebrarRuns(
      [{ t: 'Paciente: ', b: true }, { t: c.paciente?.nome || '' },
       ...(c.paciente?.cpf ? [{ t: '  |  ' }, { t: 'CPF: ', b: true }, { t: c.paciente.cpf }] : []),
       ...(c.paciente?.endereco ? [{ t: '\n' }, { t: 'Endereço: ', b: true }, { t: c.paciente.endereco }] : [])],
      tp, w - 20 * escala
    );
    const hp = linhasPac.length * tp * 1.45 + 12 * escala;
    garantir(f, hp);
    retangulo(doc, f.pi, x, f.y, w, hp, { preenchimento: COR.fundo, contorno: COR.borda });
    let yp = f.y + 6 * escala;
    for (const l of linhasPac) {
      yp += tp * 1.45;
      desenharLinhaRuns(doc, f.pi, x + 10 * escala, yp - tp * 0.35, l, tp);
    }
    f.y += hp + 6 * escala;

    // Itens
    const ti = 10 * escala, ts = 8.5 * escala;
    (c.itens || []).forEach((it, i) => {
      const qtd = it.quantidade || '';
      const wQtd = qtd ? largura(qtd, ti, false) + 10 * escala : 0;
      const tituloRuns = [{ t: `${i + 1}. ` }, { t: it.nome || '', b: true },
        { t: `${it.concentracao ? ' ' + it.concentracao : ''}${it.forma ? ' — ' + it.forma : ''}` }];
      const lt = quebrarRuns(tituloRuns, ti, w - wQtd);
      const lpa = it.principio_ativo ? quebrar(`Princípio ativo: ${it.principio_ativo}`, ts, w) : [];
      const lpos = quebrarRuns([...(it.via ? [{ t: `${it.via}: `, b: true }] : []), { t: it.posologia || '' },
        ...(it.duracao ? [{ t: ` (Duração: ${it.duracao})` }] : [])], 9.5 * escala, w);
      const lori = it.orientacoes ? quebrar(`Orientações: ${it.orientacoes}`, ts, w) : [];
      const altItem = 10 * escala + lt.length * ti * 1.35 + lpa.length * ts * 1.4 + 4 * escala +
        lpos.length * 9.5 * escala * 1.4 + lori.length * ts * 1.4 + 10 * escala;
      garantir(f, Math.min(altItem, f.base - f.topo));
      f.y += 10 * escala;
      lt.forEach((l, k) => {
        f.y += ti * 1.35;
        desenharLinhaRuns(doc, f.pi, x, f.y - ti * 0.3, l, ti);
        if (k === 0 && qtd) desenharLinhaRuns(doc, f.pi, x, f.y - ti * 0.3, [{ t: qtd }], ti, COR.texto, 'right', w);
      });
      lpa.forEach((l) => { f.y += ts * 1.4; desenharLinhaRuns(doc, f.pi, x, f.y - ts * 0.3, l, ts, COR.cinza); });
      f.y += 4 * escala;
      lpos.forEach((l) => { f.y += 9.5 * escala * 1.4; desenharLinhaRuns(doc, f.pi, x, f.y - 9.5 * escala * 0.3, l, 9.5 * escala); });
      lori.forEach((l) => { f.y += ts * 1.4; desenharLinhaRuns(doc, f.pi, x, f.y - ts * 0.3, l, ts, COR.cinza); });
      f.y += 10 * escala;
      linha(doc, f.pi, x, f.y, x + w, f.y, 0.7, COR.borda, true);
    });

    f.y += 10 * escala;
    rodapeAssinatura(f, c.data, c.profissional, escala);
    return f.pi;
  }

  function montarReceita(doc, tipo, c) {
    if (tipo !== 'receita_especial') {
      const m = 50;
      montarReceitaColuna(doc, c, m, doc.W - 2 * m, m, doc.H - m, '', 1);
      return;
    }
    // 2 vias lado a lado em A4 paisagem (paginação idêntica nas duas colunas)
    const m = 22, gap = 18, pad = 14;
    const wCol = (doc.W - 2 * m - gap) / 2;
    const vias = ['1ª VIA — Retenção da farmácia ou estabelecimento dispensador', '2ª VIA — Orientação do paciente'];
    let ultima = 0;
    vias.forEach((via, k) => {
      const xCol = m + k * (wCol + gap);
      ultima = Math.max(ultima, montarReceitaColuna(doc, c, xCol + pad, wCol - 2 * pad, m + pad, doc.H - m - pad, via, 0.86));
    });
    for (let p = 0; p <= ultima; p++) {
      vias.forEach((_, k) => {
        const xCol = m + k * (wCol + gap);
        retangulo(doc, p, xCol, m, wCol, doc.H - 2 * m, { contorno: COR.borda, esp: 0.9 });
      });
    }
  }

  // ---------- Orçamento do paciente ----------
  function brl(v) {
    const num = Number(v) || 0;
    return 'R$ ' + num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function montarOrcamento(doc, c) {
    const m = 50;
    const x = m, w = doc.W - 2 * m;
    const BRANCO = [1, 1, 1];
    const COR_SIT = { concluido: COR.turquesa, andamento: [0.706, 0.325, 0.035], afazer: COR.cinza };
    const f = criarFluxo(doc, x, w, m, doc.H - m);
    f.y = cabecalho(doc, 0, x, m, w, c.cabecalho || {}, 1);
    tituloCentral(f, 'ORÇAMENTO DO TRATAMENTO', 13);
    f.y += 14;

    // Paciente
    const tp = 10;
    const linhasPac = quebrarRuns(
      [{ t: 'Paciente: ', b: true }, { t: c.paciente?.nome || '' },
       ...(c.paciente?.cpf ? [{ t: '  |  ' }, { t: 'CPF: ', b: true }, { t: c.paciente.cpf }] : []),
       { t: '\n' }, { t: 'Data: ', b: true }, { t: fmtData(c.data) }],
      tp, w - 20
    );
    const hp = linhasPac.length * tp * 1.45 + 12;
    retangulo(doc, f.pi, x, f.y, w, hp, { preenchimento: COR.fundo, contorno: COR.borda });
    let yp = f.y + 6;
    for (const l of linhasPac) { yp += tp * 1.45; desenharLinhaRuns(doc, f.pi, x + 10, yp - tp * 0.35, l, tp); }
    f.y += hp + 16;

    const subtitulo = (str) => {
      garantir(f, 40);
      f.y += 12;
      texto(doc, f.pi, x, f.y, str, 11, true, COR.petroleo);
      f.y += 8;
    };

    // Tabela de procedimentos
    subtitulo('O que será feito');
    const tt = 9.5, pad = 6;
    const cols = [
      { k: 'num', w: 26, t: 'Nº', al: 'center' },
      { k: 'dente', w: 52, t: 'Dente' },
      { k: 'descricao', w: 0, t: 'Procedimento' },
      { k: 'situacao', w: 86, t: 'Situação' },
      { k: 'valor', w: 82, t: 'Valor', al: 'right' }
    ];
    cols[2].w = w - cols.reduce((s, col) => s + col.w, 0);
    const cabecalhoTabela = (colunas) => {
      const h = tt * 1.4 + 2 * pad;
      retangulo(doc, f.pi, x, f.y, w, h, { preenchimento: COR.petroleo });
      let cx = x;
      colunas.forEach((col) => {
        desenharLinhaRuns(doc, f.pi, cx + pad, f.y + pad + tt, [{ t: col.t, b: true }], tt, BRANCO, col.al || 'left', col.w - 2 * pad);
        cx += col.w;
      });
      f.y += h;
    };
    const desenharTabela = (colunas, linhas, comZebra = true) => {
      garantir(f, 3 * (tt * 1.4 + 2 * pad));
      cabecalhoTabela(colunas);
      linhas.forEach((row, i) => {
        const quebras = colunas.map((col) => quebrar(String(row[col.k] ?? ''), tt, col.w - 2 * pad, col.k === 'valor'));
        const nl = Math.max(1, ...quebras.map((q) => q.length));
        const h = nl * tt * 1.35 + 2 * pad;
        if (f.y + h > f.base) { f.pi += 1; f.y = f.topo; cabecalhoTabela(colunas); }
        if (comZebra && i % 2 === 1) retangulo(doc, f.pi, x, f.y, w, h, { preenchimento: COR.fundo });
        let cx = x;
        colunas.forEach((col, k) => {
          const corTxt = col.k === 'situacao' ? (COR_SIT[row.classe] || COR.cinza) : COR.texto;
          const negrito = col.k === 'situacao' || col.k === 'valor';
          quebras[k].forEach((l, j) => {
            const runs = l.map((r) => ({ t: r.t, b: negrito }));
            desenharLinhaRuns(doc, f.pi, cx + pad, f.y + pad + tt + j * tt * 1.35, runs, tt, corTxt, col.al || 'left', col.w - 2 * pad);
          });
          cx += col.w;
        });
        f.y += h;
        linha(doc, f.pi, x, f.y, x + w, f.y, 0.6, COR.borda);
      });
    };
    const itens = (c.itens || []).map((it, i) => ({ ...it, num: String(i + 1), valor: brl(it.valor) }));
    desenharTabela(cols, itens);
    const t = c.totais || {};
    garantir(f, 26);
    linha(doc, f.pi, x, f.y, x + w, f.y, 1.4, COR.petroleo);
    f.y += 18;
    texto(doc, f.pi, x + pad, f.y, 'Valor total do tratamento', 10, true, COR.petroleo);
    desenharLinhaRuns(doc, f.pi, x, f.y, [{ t: brl(t.orcado), b: true }], 10, COR.petroleo, 'right', w - pad);
    f.y += 10;

    // Resumo: total / já pago / falta pagar
    const hr = 50, gapR = 10, wr = (w - 2 * gapR) / 3;
    garantir(f, hr + 20);
    f.y += 14;
    [['Valor total', t.orcado, false], ['Já pago', t.pago, false], ['Falta pagar', t.falta, true]].forEach(([rot, val, destaque], k) => {
      const xr = x + k * (wr + gapR);
      retangulo(doc, f.pi, xr, f.y, wr, hr, destaque
        ? { preenchimento: COR.petroleo, contorno: COR.petroleo }
        : { contorno: COR.borda });
      desenharLinhaRuns(doc, f.pi, xr, f.y + 18, [{ t: rot, b: true }], 8.5, destaque ? [0.8, 0.835, 0.882] : COR.cinza, 'center', wr);
      desenharLinhaRuns(doc, f.pi, xr, f.y + 38, [{ t: brl(val), b: true }], 13, destaque ? BRANCO : COR.petroleo, 'center', wr);
    });
    f.y += hr;

    // Pagamentos já feitos
    if ((c.pagamentos || []).length) {
      f.y += 6;
      subtitulo('Pagamentos já feitos');
      const colsPag = [
        { k: 'data', w: 110, t: 'Data' },
        { k: 'forma', w: 0, t: 'Forma' },
        { k: 'valor', w: 110, t: 'Valor', al: 'right' }
      ];
      colsPag[1].w = w - 220;
      desenharTabela(colsPag, c.pagamentos.map((p) => ({ data: fmtData(p.data), forma: p.forma || '-', valor: brl(p.valor) })));
    }

    // Nota
    f.y += 14;
    paragrafo(f, [{ t: `Este orçamento é válido por ${c.validadeDias || 30} dias a partir da data acima. Os valores podem ser revistos se o planejamento do tratamento mudar.` }], 8.5, { c: COR.cinza });

    // Assinaturas: profissional e paciente
    garantir(f, 80);
    f.y += 52;
    const ta = 9.5, wa = (w - 40) / 2;
    [[c.profissional?.nome || '', c.profissional?.cro || 'Profissional responsável'], [c.paciente?.nome || '', 'Paciente ou responsável']].forEach(([nome, sub], k) => {
      const xa = x + k * (wa + 40);
      linha(doc, f.pi, xa, f.y, xa + wa, f.y, 0.8, COR.cinza);
      desenharLinhaRuns(doc, f.pi, xa, f.y + ta * 1.4, [{ t: nome, b: true }], ta, COR.texto, 'center', wa);
      desenharLinhaRuns(doc, f.pi, xa, f.y + ta * 2.7, [{ t: sub }], ta * 0.95, COR.cinza, 'center', wa);
    });
  }

  // ---------- Serialização do arquivo PDF ----------
  function serializar(doc) {
    const enc = new TextEncoder();
    const partes = [];
    const offsets = [];
    let tamanho = 0;
    const add = (dado) => {
      const b = typeof dado === 'string' ? enc.encode(dado) : dado;
      partes.push(b);
      tamanho += b.length;
    };

    const objs = []; // cada item: string ou { dicionario, stream(Uint8Array) }
    const novoObj = (conteudo) => { objs.push(conteudo); return objs.length; };

    const idCatalogo = novoObj(null);
    const idPaginas = novoObj(null);
    const idF1 = novoObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const idF2 = novoObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    let idImg = null;
    if (doc.imagem) {
      idImg = novoObj({
        dic: `<< /Type /XObject /Subtype /Image /Width ${doc.imagem.w} /Height ${doc.imagem.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${doc.imagem.bytes.length} >>`,
        stream: doc.imagem.bytes
      });
    }
    const recursos = `<< /Font << /F1 ${idF1} 0 R /F2 ${idF2} 0 R >>${idImg ? ` /XObject << /Im1 ${idImg} 0 R >>` : ''} >>`;
    const idsPag = [];
    (doc.paginas.length ? doc.paginas : [{ ops: [] }]).forEach((pg) => {
      const conteudo = enc.encode(pg.ops.join('\n'));
      const idCont = novoObj({ dic: `<< /Length ${conteudo.length} >>`, stream: conteudo });
      idsPag.push(novoObj(
        `<< /Type /Page /Parent ${idPaginas} 0 R /MediaBox [0 0 ${n(doc.W)} ${n(doc.H)}] /Resources ${recursos} /Contents ${idCont} 0 R >>`
      ));
    });
    objs[idCatalogo - 1] = `<< /Type /Catalog /Pages ${idPaginas} 0 R >>`;
    objs[idPaginas - 1] = `<< /Type /Pages /Kids [${idsPag.map((i) => `${i} 0 R`).join(' ')}] /Count ${idsPag.length} >>`;

    add('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'); // comentário com bytes > 127 (recomendado pela especificação PDF)
    objs.forEach((o, i) => {
      offsets[i] = tamanho;
      add(`${i + 1} 0 obj\n`);
      if (typeof o === 'string') add(`${o}\n`);
      else { add(`${o.dic}\nstream\n`); add(o.stream); add('\nendstream\n'); }
      add('endobj\n');
    });
    const inicioXref = tamanho;
    add(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`);
    offsets.forEach((off) => add(`${String(off).padStart(10, '0')} 00000 n \n`));
    add(`trailer\n<< /Size ${objs.length + 1} /Root ${idCatalogo} 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`);
    return new Blob(partes, { type: 'application/pdf' });
  }

  async function gerar(tipo, conteudo) {
    const doc = novoDoc(tipo === 'receita_especial');
    try {
      doc.imagem = await prepararLogo(conteudo?.cabecalho?.logoDataUrl);
    } catch {
      doc.imagem = null; // sem logo o documento continua válido
    }
    if (tipo === 'atestado' || tipo === 'declaracao') montarAtestado(doc, tipo, conteudo || {});
    else if (tipo === 'orcamento') montarOrcamento(doc, conteudo || {});
    else if (String(tipo).startsWith('solicitacao_')) montarSolicitacao(doc, tipo, conteudo || {});
    else montarReceita(doc, tipo, conteudo || {});
    return serializar(doc);
  }

  window.PdfDocumentos = { gerar, linhasCabecalho, recortarMargensLogo };
})();
