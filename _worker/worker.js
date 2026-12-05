const ORIGENS_PERMITIDAS = [
  'https://dopinsaude.com.br',
  'https://www.dopinsaude.com.br',
  'http://dopinsaude.com.br',
  'http://www.dopinsaude.com.br',
  'https://pedrosindeaux-dot.github.io',
  'http://localhost:5500',
  'http://127.0.0.1:5500'
];

const MIME_PERMITIDOS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf'
};

const MIME_LOGO_PERMITIDOS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

const TAMANHO_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const TAMANHO_MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB

const ESPECIALIDADES_PADRAO = [
  { nome: 'IMPLANTE', percentual: 30 },
  { nome: 'PROTESE', percentual: 25 },
  { nome: 'ORTO', percentual: 30 },
  { nome: 'ENDO', percentual: 30 },
  { nome: 'FACETA', percentual: 30 },
  { nome: 'CLINICO', percentual: 25 }
];

const TAXAS_PADRAO = [
  { codigo: 'dinheiro', nome: 'Dinheiro', taxa: 0 },
  { codigo: 'pix', nome: 'Pix', taxa: 0 },
  { codigo: 'debito', nome: 'Débito', taxa: 2 },
  { codigo: 'credito_3x', nome: 'Crédito até 3x', taxa: 7 },
  { codigo: 'credito_6x', nome: 'Crédito até 6x', taxa: 10 },
  { codigo: 'credito_12x', nome: 'Crédito até 12x', taxa: 15 }
];

const CATEGORIAS_SAIDA_PADRAO = [
  'LABORATÓRIO', 'PROD. LIMP/HIG.', 'IMPOSTOS', 'SALÁRIOS', 'MARKETING',
  'ALUGUEL', 'MERCANTIL', 'SERV. ESSENCIAIS', 'FAXINA', 'PAG. DENTISTAS',
  'GRAF./PAPELARIA', 'MANUTENÇÃO', 'OUTROS'
];

// ==================== SAÍDAS AUTOMÁTICAS (REPASSE DENTISTA / SALÁRIO) ====================
// Formas aceitas ao pagar dentista ou funcionário. "Dinheiro" sai da gaveta;
// as demais saem da conta/Pix — é isso que alimenta o saldo acumulado da gaveta.
const FORMAS_PAGAMENTO_SAIDA = ['Dinheiro', 'Pix', 'Transferência'];
const origemPorForma = (forma) => (forma === 'Dinheiro' ? 'Gaveta' : 'Conta/Pix');
const RE_DATA = /^\d{4}-\d{2}-\d{2}$/;
const RE_COMPETENCIA = /^\d{4}-(0[1-9]|1[0-2])$/;
const arred2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

function dataHojeBrasilia() {
  const agora = new Date(Date.now() - 3 * 60 * 60 * 1000);
  return agora.toISOString().slice(0, 10);
}

// ==================== PACIENTES: CPF, STATUS DE CADASTRO E PRIVACIDADE ====================
const normalizarCPF = (cpf) => String(cpf || '').replace(/\D/g, '');

function cpfValido(cpf) {
  const d = normalizarCPF(cpf);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  for (let t = 9; t < 11; t++) {
    let soma = 0;
    for (let i = 0; i < t; i++) soma += Number(d[i]) * (t + 1 - i);
    if (((soma * 10) % 11) % 10 !== Number(d[t])) return false;
  }
  return true;
}

function formatarCPF(cpf) {
  const d = normalizarCPF(cpf);
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : '';
}

// Mesma regra do frontend (CAMPOS_OBRIGATORIOS_CADASTRO em prontuario.js)
function statusCadastro(p) {
  const completo =
    String(p.nome || '').trim() &&
    cpfValido(p.cpf) &&
    String(p.data_nascimento || '').trim() &&
    String(p.telefone || '').trim();
  return completo ? 'completo' : 'pendente';
}

// Dados de contato que o perfil Profissional não recebe nem altera
const CAMPOS_RESTRITOS_PROFISSIONAL = ['telefone', 'email'];

// Valida CPF e procura duplicidade na clínica. Retorna uma Response de erro ou null.
async function validarCpfPaciente(request, env, cid, cpfNorm, ignorarId = '') {
  if (!cpfNorm) return null;
  if (!cpfValido(cpfNorm)) {
    return responderJson(request, { erro: 'CPF inválido. Confira os 11 dígitos.' }, 400);
  }
  const dup = await env.DB.prepare(
    'SELECT id, nome FROM pacientes WHERE clinica_id = ? AND cpf_normalizado = ? AND id <> ? LIMIT 1'
  ).bind(cid, cpfNorm, ignorarId).first();
  if (dup) {
    return responderJson(request, {
      erro: `Já existe um paciente cadastrado com este CPF: ${dup.nome}.`,
      paciente_id: dup.id,
      paciente_nome: dup.nome
    }, 409);
  }
  return null;
}

const erroCpfDuplicadoBanco = (e) => String(e?.message || '').includes('UNIQUE');

// ==================== ATENDIMENTOS: CÁLCULO NO SERVIDOR ====================
// Taxa da maquineta, % da especialidade e % de venda vêm do BANCO (não do navegador),
// com a mesma fórmula do frontend (inclui a exceção da Ortodontia).
async function calcularAtendimentoServidor(env, cid, b) {
  if (!b?.pacienteId || !String(b?.procedimento || '').trim()) {
    return { erro: 'Informe o paciente (cadastrado ou provisório) e o procedimento.', status: 400 };
  }
  const pac = await env.DB.prepare('SELECT id, nome FROM pacientes WHERE id = ? AND clinica_id = ?')
    .bind(b.pacienteId, cid).first();
  if (!pac) return { erro: 'Paciente não encontrado nesta clínica.', status: 404 };

  const forma = await env.DB.prepare('SELECT codigo, nome, taxa FROM taxas_pagamento WHERE clinica_id = ? AND codigo = ?')
    .bind(cid, String(b.formaId || '')).first();
  if (!forma) return { erro: 'Forma de pagamento inválida.', status: 400 };

  const esp = await env.DB.prepare('SELECT nome, percentual FROM especialidades WHERE clinica_id = ? AND nome = ?')
    .bind(cid, String(b.espNome || '')).first();
  if (!esp) return { erro: 'Especialidade inválida.', status: 400 };

  const clinica = await env.DB.prepare('SELECT * FROM clinicas WHERE id = ?').bind(cid).first();
  // Consultório: o próprio profissional atende e recebe tudo — não existe comissão/repasse
  const semComissao = normalizarModalidade(clinica?.modalidade) === 'consultorio';

  for (const campo of ['dentistaVendaId', 'dentistaExecId']) {
    const v = String(b[campo] || '');
    if (v === 'AUSENTE') continue;
    const dent = await env.DB.prepare(
      `SELECT id FROM usuarios WHERE id = ? AND clinica_id = ? AND ${SQL_USUARIO_PROFISSIONAL}`
    ).bind(v, cid).first();
    if (!dent) return { erro: 'Dentista selecionado é inválido.', status: 400 };
  }

  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  const taxa = Number(forma.taxa || 0);
  const fatorLiquido = 1 - taxa / 100;
  const valorPago = num(b.valorPago);
  const valorFinal = valorPago * fatorLiquido;
  const percVenda = semComissao ? 0 : Number(clinica?.percentual_venda ?? 5);
  const comissaoVenda = String(b.dentistaVendaId) === 'AUSENTE' ? 0 : valorFinal * (percVenda / 100);

  const espNorm = String(esp.nome || '').trim().toUpperCase();
  const isOrto = espNorm === 'ORTO' || espNorm === 'ORTODONTIA';
  const valorExecBruto = num(b.valorExecBruto);
  const valorExecLiquido = isOrto ? valorExecBruto : valorExecBruto * fatorLiquido;
  const valorLab = num(b.valorLab);
  const percEsp = semComissao ? 0 : Number(esp.percentual || 0);
  const baseExec = Math.max(0, valorExecLiquido - valorLab);
  const comissaoExec = String(b.dentistaExecId) === 'AUSENTE' ? 0 : baseExec * (percEsp / 100);

  return {
    dados: {
      paciente_id: pac.id,
      paciente_nome: pac.nome,
      procedimento: String(b.procedimento).trim(),
      especialidade_nome: esp.nome,
      forma_pagamento_id: forma.codigo,
      forma_pagamento_nome: forma.nome,
      taxa_aplicada: taxa,
      perc_venda: percVenda,
      perc_especialidade: percEsp,
      valor_pago: valorPago,
      valor_final: valorFinal,
      dentista_venda_id: String(b.dentistaVendaId),
      comissao_venda: comissaoVenda,
      dentista_exec_id: String(b.dentistaExecId),
      valor_exec_bruto: valorExecBruto,
      valor_exec_liquido: valorExecLiquido,
      valor_lab: valorLab,
      comissao_exec: comissaoExec,
      comissao_total: comissaoVenda + comissaoExec
    }
  };
}

// Campos que uma edição pode alterar (a DATA não muda: evita contornar a regra de retroativo)
const CAMPOS_EDITAVEIS_ATENDIMENTO = [
  'paciente_id', 'paciente_nome', 'procedimento', 'especialidade_nome', 'forma_pagamento_id',
  'forma_pagamento_nome', 'taxa_aplicada', 'perc_venda', 'perc_especialidade', 'valor_pago', 'valor_final',
  'dentista_venda_id', 'comissao_venda', 'dentista_exec_id', 'valor_exec_bruto', 'valor_exec_liquido',
  'valor_lab', 'comissao_exec', 'comissao_total'
];

async function aplicarEdicaoAtendimento(env, cid, id, dados) {
  const sets = CAMPOS_EDITAVEIS_ATENDIMENTO.map((c) => `${c} = ?`).join(', ');
  await env.DB.prepare(`UPDATE atendimentos SET ${sets} WHERE id = ? AND clinica_id = ?`)
    .bind(...CAMPOS_EDITAVEIS_ATENDIMENTO.map((c) => dados[c]), id, cid).run();
}

const snapshotAtendimento = (row) =>
  Object.fromEntries(CAMPOS_EDITAVEIS_ATENDIMENTO.map((c) => [c, row?.[c] ?? null]));

// ==================== AGENDA ====================
const STATUS_AGENDAMENTO = ['agendado', 'confirmado', 'atendido', 'faltou', 'desmarcado'];
// Status que liberam o horário (não contam como ocupação da grade)
const STATUS_LIBERA_HORARIO = ['cancelado', 'desmarcado'];
const dataValida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const horaValida = (h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(h || ''));
const podeAgendar = (perfil) => perfil === 'Administração' || perfil === 'Recepção';

// Valida e normaliza o corpo de um agendamento. Retorna { erro, status } ou { dados }.
async function validarAgendamento(env, cid, b) {
  const profissionalId = String(b?.profissional_id || '');
  const prof = await env.DB.prepare(
    `SELECT id, nome FROM usuarios WHERE id = ? AND clinica_id = ? AND ${SQL_USUARIO_PROFISSIONAL} AND ativo = 1`
  ).bind(profissionalId, cid).first();
  if (!prof) return { erro: 'Selecione um profissional válido.', status: 400 };
  if (!dataValida(b?.data)) return { erro: 'Data inválida.', status: 400 };
  if (!horaValida(b?.hora)) return { erro: 'Horário inválido (use HH:MM).', status: 400 };

  let pacienteId = b?.paciente_id ? String(b.paciente_id) : null;
  let pacienteNome = String(b?.paciente_nome || '').trim();
  if (pacienteId) {
    const pac = await env.DB.prepare('SELECT id, nome FROM pacientes WHERE id = ? AND clinica_id = ?')
      .bind(pacienteId, cid).first();
    if (!pac) return { erro: 'Paciente não encontrado nesta clínica.', status: 404 };
    pacienteNome = pac.nome;
  }
  if (pacienteNome.length < 2) return { erro: 'Informe o nome do paciente.', status: 400 };

  let especialidade = String(b?.especialidade || '').trim();
  if (especialidade) {
    const esp = await env.DB.prepare('SELECT nome FROM especialidades WHERE clinica_id = ? AND nome = ?')
      .bind(cid, especialidade).first();
    if (!esp) return { erro: 'Especialidade inválida.', status: 400 };
  }

  const duracao = Math.min(480, Math.max(10, Math.round(Number(b?.duracao_min) || 30)));
  const status = STATUS_AGENDAMENTO.includes(b?.status) ? b.status : 'agendado';
  const observacao = String(b?.observacao || '').trim().slice(0, 1000);

  return {
    dados: {
      paciente_id: pacienteId,
      paciente_nome: pacienteNome.slice(0, 160),
      profissional_id: prof.id,
      especialidade,
      data: b.data,
      hora: b.hora,
      duracao_min: duracao,
      observacao,
      status
    }
  };
}

async function conflitoAgendamento(env, cid, dados, ignorarId = '') {
  return env.DB.prepare(
    `SELECT id, paciente_nome FROM agendamentos
     WHERE clinica_id = ? AND profissional_id = ? AND data = ? AND hora = ? AND status NOT IN ('cancelado', 'desmarcado') AND id <> ? LIMIT 1`
  ).bind(cid, dados.profissional_id, dados.data, dados.hora, ignorarId).first();
}

function obterHeadersCors(request, contentType = 'application/json; charset=utf-8') {
  const origin = request.headers.get('Origin') || '';
  const permitida = ORIGENS_PERMITIDAS.includes(origin) ? origin : ORIGENS_PERMITIDAS[0];
  const headers = {
    'Access-Control-Allow-Origin': permitida,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Expose-Headers': 'X-Assinatura-Status, X-Assinatura-Ate'
  };
  if (contentType) headers['Content-Type'] = contentType;
  // Aviso de assinatura (trial / carência) calculado pelo middleware para esta requisição
  const aviso = typeof AVISOS_ASSINATURA !== 'undefined' ? AVISOS_ASSINATURA.get(request) : null;
  if (aviso) {
    headers['X-Assinatura-Status'] = aviso.status;
    if (aviso.ate) headers['X-Assinatura-Ate'] = aviso.ate;
  }
  return headers;
}

function responderJson(request, dados, status = 200) {
  return new Response(JSON.stringify(dados, null, 2), {
    status,
    headers: obterHeadersCors(request)
  });
}

async function registrarLog(env, clinicaId, usuarioId, acao, detalhes = '') {
  try {
    await env.DB.prepare(
      'INSERT INTO logs_auditoria (id, clinica_id, usuario_id, acao, detalhes) VALUES (?, ?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), clinicaId, usuarioId || null, acao, String(detalhes || '')).run();
  } catch {
    // falha de log não interrompe operação principal
  }
}

// ==================== SEGURANÇA: HASH (PBKDF2) E JWT ====================
function bytesParaHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ==================== CONTA MASTER: SENHA PRÓPRIA (D1) + RECUPERAÇÃO POR E-MAIL ====================
// Enquanto a senha master não for trocada pelo painel, vale o Secret MASTER_PASSWORD.
// Depois da primeira troca, vale o hash PBKDF2 gravado em master_conta.
const URL_SITE = 'https://dopinsaude.com.br';
const REMETENTE_PADRAO = 'nao-responda@dopinsaude.com.br';
const VALIDADE_LINK_RESET_S = 30 * 60;     // 30 minutos
const INTERVALO_MIN_RESET_S = 2 * 60;      // no máximo um e-mail a cada 2 minutos
const MIN_SENHA_MASTER = 8;
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function lerContaMaster(env) {
  try {
    return await env.DB.prepare("SELECT * FROM master_conta WHERE id = 'master'").first();
  } catch {
    return null; // tabela ainda não criada: segue valendo o Secret
  }
}

async function senhaMasterConfere(env, senha, conta) {
  if (conta?.senha_hash) return verificarSenha(String(senha), conta.senha_hash);
  return Boolean(env.MASTER_PASSWORD) && String(senha) === String(env.MASTER_PASSWORD);
}

async function sha256Hex(texto) {
  return bytesParaHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto)));
}

function tokenAleatorio() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesParaHex(bytes.buffer);
}

function envioEmailConfigurado(env) {
  return Boolean(
    (env.EMAIL && typeof env.EMAIL.send === 'function') || env.RESEND_API_KEY || (env.CF_EMAIL_TOKEN && env.CF_ACCOUNT_ID)
  );
}

// Envio de e-mail, na ordem:
// 1) Cloudflare Email Service (binding "EMAIL") — quando o domínio estiver na Cloudflare;
// 2) Resend (Secret RESEND_API_KEY) — sem domínio verificado, envia de onboarding@resend.dev
//    e SÓ para o e-mail dono da conta Resend (suficiente para a recuperação da senha master);
// 3) Cloudflare REST API (Secrets CF_EMAIL_TOKEN + CF_ACCOUNT_ID).
async function enviarEmail(env, { para, assunto, html, texto }) {
  const remetente = String(env.EMAIL_REMETENTE || REMETENTE_PADRAO);
  if (!(env.EMAIL && typeof env.EMAIL.send === 'function') && env.RESEND_API_KEY) {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: String(env.RESEND_REMETENTE || 'DôPin Saúde <onboarding@resend.dev>'),
        to: [para],
        subject: assunto,
        html,
        text: texto
      })
    });
    if (!resp.ok) {
      const dados = await resp.json().catch(() => ({}));
      throw new Error(dados?.message || `Falha no envio pelo Resend (HTTP ${resp.status}).`);
    }
    return;
  }
  if (env.EMAIL && typeof env.EMAIL.send === 'function') {
    await env.EMAIL.send({ to: para, from: { email: remetente, name: 'DôPin Saúde' }, subject: assunto, html, text: texto });
    return;
  }
  if (env.CF_EMAIL_TOKEN && env.CF_ACCOUNT_ID) {
    const resp = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/email/sending/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CF_EMAIL_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: para, from: { address: remetente, name: 'DôPin Saúde' }, subject: assunto, html, text: texto })
    });
    const dados = await resp.json().catch(() => ({}));
    if (!resp.ok || dados.success === false) {
      throw new Error(dados?.errors?.[0]?.message || `Falha no envio (HTTP ${resp.status}).`);
    }
    return;
  }
  throw new Error('Envio de e-mail não configurado no Worker (falta o Secret RESEND_API_KEY).');
}

function htmlEmailDopin(titulo, corpoHtml) {
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
  <div style="max-width:520px;margin:0 auto;padding:28px 20px">
    <div style="font-size:26px;font-weight:800;color:#0F2747;letter-spacing:-1px">dôpin <span style="font-size:13px;font-weight:500;color:#0f766e;letter-spacing:3px">saúde</span></div>
    <div style="background:#ffffff;border:1px solid #d5e2ea;border-radius:12px;padding:24px;margin-top:16px">
      <h1 style="font-size:18px;margin:0 0 12px;color:#0F2747">${titulo}</h1>
      ${corpoHtml}
    </div>
    <p style="font-size:12px;color:#64748b;margin-top:16px">Mensagem automática do DôPin Saúde. Não responda este e-mail.</p>
  </div></body></html>`;
}

function hexParaBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function gerarHashSenha(senha) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const chaveBase = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, chaveBase, 256
  );
  return `${bytesParaHex(salt)}:${bytesParaHex(bits)}`;
}

async function verificarSenha(senha, hashGuardado) {
  const [saltHex, hashHex] = String(hashGuardado || '').split(':');
  if (!saltHex || !hashHex) return false;
  const chaveBase = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexParaBytes(saltHex), iterations: 100000, hash: 'SHA-256' }, chaveBase, 256
  );
  return bytesParaHex(bits) === hashHex;
}

function base64UrlEncode(str) {
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return atob(padded);
}

async function assinarToken(payload, secret) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(
    JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 12 })
  );
  const dados = `${header}.${body}`;
  const chave = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const assinatura = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(dados));
  const sigB64 = base64UrlEncode(String.fromCharCode(...new Uint8Array(assinatura)));
  return `${dados}.${sigB64}`;
}

async function autenticarRequisicao(request, env) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const partes = auth.slice(7).trim().split('.');
  if (partes.length !== 3) return null;

  try {
    const [header, body, sig] = partes;
    const chave = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(env.JWT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
    );
    const sigBytes = Uint8Array.from(base64UrlDecode(sig), (c) => c.charCodeAt(0));
    const valido = await crypto.subtle.verify(
      'HMAC', chave, sigBytes, new TextEncoder().encode(`${header}.${body}`)
    );
    if (!valido) return null;

    const payload = JSON.parse(base64UrlDecode(body));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// ==================== ASSINATURA RECORRENTE (ASAAS · CARTÃO DE CRÉDITO) ====================
// Variáveis do Worker:
//   ASAAS_API_KEY (Secret) · ASAAS_ENV ("sandbox" | "production") · ASAAS_WEBHOOK_TOKEN (Secret, 32–255 caracteres)
//   PLAN_PRICE (ex.: 149.00) · TRIAL_DAYS (ex.: 14) · GRACE_DAYS (padrão 3) · ADMIN_SECRET (Secret, opcional)
// Segurança do cartão: os dados passam pelo Worker só em memória, vão direto ao Asaas (HTTPS) e nunca
// são gravados nem registrados em log. No D1 ficam apenas os 4 últimos dígitos e a bandeira.
const DIAS_VENCIMENTO = [5, 10, 15, 20];
const AVISOS_ASSINATURA = new WeakMap(); // request → { status, ate } (vira header na resposta)

const inteiroEntre = (valor, padrao, min, max) => {
  const n = Number.parseInt(valor, 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : padrao;
};
const precoPlano = (env) => {
  const v = Number(String(env.PLAN_PRICE ?? '149').replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 149;
};
const arredondar2 = (v) => Math.round(Number(v) * 100) / 100;

// ==================== MODALIDADES: CLÍNICA x CONSULTÓRIO ====================
// Clínica: equipe (Administração, Recepção, Profissionais). Consultório: um único login,
// que é ao mesmo tempo administrador e profissional (perfil 'Administração' no banco).
const MODALIDADES = ['clinica', 'consultorio'];
const normalizarModalidade = (m) => (String(m || '').trim().toLowerCase() === 'consultorio' ? 'consultorio' : 'clinica');
const PRECO_PADRAO_CONSULTORIO = 89;
const CHAVE_PRECO_MODALIDADE = { clinica: 'preco_plano', consultorio: 'preco_plano_consultorio' };

// Condição SQL (tabela usuarios) para "pode ser o profissional de um atendimento/agenda":
// perfil Profissional, ou o login único de um Consultório.
const SQL_USUARIO_PROFISSIONAL = `(perfil = 'Profissional' OR (perfil = 'Administração' AND clinica_id IN (SELECT id FROM clinicas WHERE modalidade = 'consultorio')))`;

async function modalidadeDaClinica(env, cid) {
  try {
    const r = await env.DB.prepare('SELECT modalidade FROM clinicas WHERE id = ?').bind(cid).first();
    return normalizarModalidade(r?.modalidade);
  } catch { return 'clinica'; } // coluna ainda não migrada
}

// Preço base do plano: o que o Master definiu no painel (tabela config_sistema) ou, se não houver,
// PLAN_PRICE (Clínica) / R$ 89,00 (Consultório)
async function precoBase(env, modalidade = 'clinica') {
  const mod = normalizarModalidade(modalidade);
  try {
    const r = await env.DB.prepare('SELECT valor FROM config_sistema WHERE chave = ?').bind(CHAVE_PRECO_MODALIDADE[mod]).first();
    const v = Number(r?.valor);
    if (Number.isFinite(v) && v > 0) return arredondar2(v);
  } catch { /* tabela ainda não migrada */ }
  return mod === 'consultorio' ? PRECO_PADRAO_CONSULTORIO : precoPlano(env);
}

const precoBaseDaClinica = async (env, cid) => precoBase(env, await modalidadeDaClinica(env, cid));

// Preço especial da clínica (desconto) vale até preco_especial_ate (inclusive) ou para sempre se for NULL
function precoEspecialAtivo(a, dataRef) {
  const p = Number(a?.preco_especial);
  if (!(p > 0)) return false;
  return !a.preco_especial_ate || String(dataRef || dataHojeBrasilia()) <= a.preco_especial_ate;
}

// Valor que a clínica paga numa cobrança com vencimento em dataRef
function valorDaClinica(a, base, dataRef) {
  if (precoEspecialAtivo(a, dataRef)) return arredondar2(a.preco_especial);
  const v = Number(a?.valor_plano);
  return v > 0 ? arredondar2(v) : arredondar2(base);
}

function somarMesesISO(dataISO, meses) {
  const [ano, mes, dia] = dataISO.split('-').map(Number);
  const alvo = new Date(Date.UTC(ano, mes - 1 + meses, 1));
  const ultimoDia = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  alvo.setUTCDate(Math.min(dia, ultimoDia));
  return alvo.toISOString().slice(0, 10);
}

const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const diasTrial = (env) => inteiroEntre(env.TRIAL_DAYS, 14, 0, 365);
const diasCarencia = (env) => inteiroEntre(env.GRACE_DAYS, 3, 0, 30);
const asaasBaseUrl = (env) =>
  String(env.ASAAS_ENV || 'sandbox').trim().toLowerCase() === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3';

function somarDiasISO(dataISO, dias) {
  const d = new Date(`${dataISO}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Primeira data >= base (AAAA-MM-DD) que cai no dia escolhido (5, 10, 15 ou 20)
function proximaDataVencimento(baseISO, dia) {
  const [ano, mes, d] = baseISO.split('-').map(Number);
  if (d <= dia) return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  const prox = new Date(Date.UTC(ano, mes, dia)); // mês seguinte (mes já é 1-based)
  return prox.toISOString().slice(0, 10);
}

async function asaasFetch(env, metodo, rota, corpo) {
  const resp = await fetch(`${asaasBaseUrl(env)}${rota}`, {
    method: metodo,
    headers: {
      access_token: String(env.ASAAS_API_KEY || ''),
      'Content-Type': 'application/json',
      'User-Agent': 'DoPinSaude/1.0 (Cloudflare Workers)'
    },
    body: corpo ? JSON.stringify(corpo) : undefined
  });
  const dados = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, dados };
}

// Traduz o erro do Asaas numa mensagem para o usuário (recusa de cartão, dados inválidos etc.)
function mensagemErroAsaas(resposta, acao = 'processar o pagamento') {
  const desc = String(resposta?.dados?.errors?.[0]?.description || '').trim();
  if (resposta?.status === 401) return 'O pagamento ainda não está configurado corretamente. Avise o suporte DôPin.';
  if (resposta?.status >= 500 || !resposta?.status) return `O serviço de pagamento está instável no momento. Tente novamente em alguns minutos.`;
  if (/recusad|não autorizad|nao autorizad|negad|declin/i.test(desc)) {
    return 'O cartão foi recusado pelo banco emissor. Confira os dados ou use outro cartão.';
  }
  return desc ? `Não foi possível ${acao}: ${desc}` : `Não foi possível ${acao}. Confira os dados do cartão e tente novamente.`;
}

function cartaoPassaLuhn(numero) {
  let soma = 0;
  let dobrar = false;
  for (let i = numero.length - 1; i >= 0; i--) {
    let n = Number(numero[i]);
    if (dobrar) { n *= 2; if (n > 9) n -= 9; }
    soma += n;
    dobrar = !dobrar;
  }
  return soma % 10 === 0;
}

function bandeiraDoCartao(numero) {
  if (/^4/.test(numero)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(numero)) return 'Mastercard';
  if (/^3[47]/.test(numero)) return 'Amex';
  if (/^(4011|4312|4389|4514|4576|5041|5066|5067|509|6277|6362|6363|650|6516|6550)/.test(numero)) return 'Elo';
  if (/^(606282|3841)/.test(numero)) return 'Hipercard';
  if (/^3(0[0-5]|[68])/.test(numero)) return 'Diners';
  return 'Cartão';
}

// Valida e monta os objetos creditCard / creditCardHolderInfo do Asaas (sem guardar nada)
function lerDadosCartao(b) {
  const c = b?.cartao || {};
  const t = b?.titular || {};
  const numero = String(c.numero || '').replace(/\D/g, '');
  const mes = String(c.mesValidade || '').replace(/\D/g, '').padStart(2, '0');
  let ano = String(c.anoValidade || '').replace(/\D/g, '');
  if (ano.length === 2) ano = `20${ano}`;
  const cvv = String(c.cvv || '').replace(/\D/g, '');
  const nomeCartao = String(c.nomeImpresso || '').trim();
  const doc = String(t.cpfCnpj || '').replace(/\D/g, '');
  const cep = String(t.cep || '').replace(/\D/g, '');
  const fone = String(t.telefone || '').replace(/\D/g, '');
  const email = String(t.email || '').trim().toLowerCase();
  const nomeTitular = String(t.nome || nomeCartao).trim();
  const numeroEndereco = String(t.numeroEndereco || '').trim();

  if (numero.length < 13 || numero.length > 19 || !cartaoPassaLuhn(numero)) return { erro: 'Número do cartão inválido.' };
  if (!nomeCartao) return { erro: 'Informe o nome impresso no cartão.' };
  const mesN = Number(mes);
  if (!(mesN >= 1 && mesN <= 12) || !/^\d{4}$/.test(ano)) return { erro: 'Validade do cartão inválida.' };
  const hojeBR = dataHojeBrasilia();
  if (`${ano}-${mes}` < hojeBR.slice(0, 7)) return { erro: 'O cartão está vencido.' };
  if (!/^\d{3,4}$/.test(cvv)) return { erro: 'Código de segurança (CVV) inválido.' };
  if (!(doc.length === 11 && cpfValido(doc)) && doc.length !== 14) return { erro: 'CPF ou CNPJ do titular inválido.' };
  if (!RE_EMAIL.test(email)) return { erro: 'E-mail do titular inválido.' };
  if (cep.length !== 8) return { erro: 'CEP do titular inválido.' };
  if (!numeroEndereco) return { erro: 'Informe o número do endereço do titular.' };
  if (fone.length < 10 || fone.length > 11) return { erro: 'Telefone do titular inválido (com DDD).' };

  return {
    creditCard: { holderName: nomeCartao, number: numero, expiryMonth: mes, expiryYear: ano, ccv: cvv },
    creditCardHolderInfo: {
      name: nomeTitular, email, cpfCnpj: doc, postalCode: cep, addressNumber: numeroEndereco,
      addressComplement: String(t.complemento || '').trim() || null, phone: fone, mobilePhone: fone
    },
    final: numero.slice(-4),
    bandeira: bandeiraDoCartao(numero),
    titular: { nome: nomeTitular, email, doc, fone, cep, numeroEndereco }
  };
}

async function lerOuCriarAssinatura(env, cid) {
  let a = await env.DB.prepare('SELECT * FROM assinaturas WHERE clinica_id = ?').bind(cid).first();
  if (!a) {
    // Clínica excluída pelo Master (sessões antigas ainda podem chegar aqui): não recria nada
    const existe = await env.DB.prepare('SELECT 1 AS ok FROM clinicas WHERE id = ?').bind(cid).first();
    if (!existe) return null;
    const fimTrial = somarDiasISO(dataHojeBrasilia(), diasTrial(env));
    await env.DB.prepare(
      "INSERT OR IGNORE INTO assinaturas (clinica_id, subscription_status, trial_ends_at, valor_plano) VALUES (?, 'TRIAL', ?, ?)"
    ).bind(cid, fimTrial, await precoBaseDaClinica(env, cid)).run();
    a = await env.DB.prepare('SELECT * FROM assinaturas WHERE clinica_id = ?').bind(cid).first();
  }
  return a;
}

async function suspenderAssinatura(env, cid, motivo) {
  await env.DB.prepare(
    "UPDATE assinaturas SET subscription_status = 'SUSPENDED', motivo_bloqueio = ?, updated_at = datetime('now') WHERE clinica_id = ?"
  ).bind(motivo, cid).run();
}

const MENSAGENS_BLOQUEIO = {
  trial_expirado: 'O período de teste gratuito terminou. Assine para continuar usando o DôPin Saúde.',
  pagamento_nao_confirmado: 'O pagamento da assinatura não foi confirmado dentro do prazo de carência. Atualize o cartão para liberar o acesso.',
  assinatura_cancelada: 'A assinatura foi cancelada. Assine novamente para voltar a usar o DôPin Saúde.',
  clinica_excluida: 'Esta clínica não está mais cadastrada no DôPin Saúde.',
  suspensa: 'O acesso da clínica está suspenso. Regularize a assinatura para voltar a usar o sistema.'
};

// Middleware de acesso (ordem pedida): isenta → trial no prazo → ativa → carência → suspensa
async function avaliarAssinatura(env, cid) {
  let a;
  try {
    a = await lerOuCriarAssinatura(env, cid);
  } catch {
    return { liberado: true, status: 'INDISPONIVEL' }; // tabela ainda não migrada: não bloqueia ninguém
  }
  if (!a) return { liberado: false, inexistente: true, status: 'SUSPENDED', motivo: 'clinica_excluida' };
  if (Number(a.is_exempt) === 1) return { liberado: true, status: 'EXEMPT', a };

  const hoje = dataHojeBrasilia();
  const st = a.subscription_status;
  if (st === 'TRIAL') {
    if (a.trial_ends_at && hoje <= a.trial_ends_at) return { liberado: true, status: 'TRIAL', aviso: { status: 'TRIAL', ate: a.trial_ends_at }, a };
    await suspenderAssinatura(env, cid, 'trial_expirado');
    return { liberado: false, status: 'SUSPENDED', motivo: 'trial_expirado', a };
  }
  if (st === 'ACTIVE') return { liberado: true, status: 'ACTIVE', a };
  if (st === 'OVERDUE_GRACE') {
    if (a.grace_period_ends_at && new Date() <= new Date(a.grace_period_ends_at)) {
      return { liberado: true, status: 'OVERDUE_GRACE', aviso: { status: 'OVERDUE_GRACE', ate: a.grace_period_ends_at }, a };
    }
    await suspenderAssinatura(env, cid, 'pagamento_nao_confirmado');
    return { liberado: false, status: 'SUSPENDED', motivo: 'pagamento_nao_confirmado', a };
  }
  return { liberado: false, status: 'SUSPENDED', motivo: a.motivo_bloqueio || 'suspensa', a };
}

function resumoAssinatura(av, env, perfil) {
  const a = av?.a || {};
  const motivo = av?.motivo || null;
  return {
    status: av?.status || 'INDISPONIVEL',
    liberado: Boolean(av?.liberado),
    isento: Number(a.is_exempt) === 1,
    motivo,
    mensagem: motivo ? MENSAGENS_BLOQUEIO[motivo] || MENSAGENS_BLOQUEIO.suspensa : null,
    trial_ends_at: a.trial_ends_at || null,
    grace_period_ends_at: a.grace_period_ends_at || null,
    billing_day: a.billing_day || null,
    proxima_cobranca: a.proxima_cobranca || null,
    cartao_final: a.cartao_final || null,
    cartao_bandeira: a.cartao_bandeira || null,
    tem_assinatura: Boolean(a.asaas_subscription_id),
    valor_plano: valorDaClinica(a, precoPlano(env), a.proxima_cobranca && a.proxima_cobranca >= dataHojeBrasilia() ? a.proxima_cobranca : dataHojeBrasilia()),
    valor_cheio: Number(a.valor_plano) > 0 ? arredondar2(a.valor_plano) : precoPlano(env),
    preco_especial_ate: precoEspecialAtivo(a, dataHojeBrasilia()) ? a.preco_especial_ate || null : null,
    tem_preco_especial: precoEspecialAtivo(a, dataHojeBrasilia()),
    dias_trial: diasTrial(env),
    dias_carencia: diasCarencia(env),
    dias_vencimento: DIAS_VENCIMENTO,
    pode_pagar: perfil === 'Administração',
    pagamento_configurado: Boolean(env.ASAAS_API_KEY)
  };
}

async function iguaisSeguro(a, b) {
  const [ha, hb] = await Promise.all([sha256Hex(String(a || '')), sha256Hex(String(b || ''))]);
  let dif = ha.length ^ hb.length;
  for (let i = 0; i < ha.length; i++) dif |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return dif === 0 && Boolean(b);
}

// ==================== VERIFICAÇÃO DIÁRIA DA CHAVE DO ASAAS ====================
// O Asaas desabilita chaves de API sem uso por 3 meses. Uma consulta diária (somente leitura)
// mantém a chave em uso e registra se ela continua funcionando (o Master vê o resultado).
async function verificarChaveAsaas(env, origem = 'agendada') {
  const resultado = {
    ok: false,
    erro: null,
    em: new Date().toISOString(),
    ambiente: String(env.ASAAS_ENV || 'sandbox').trim().toLowerCase() === 'production' ? 'production' : 'sandbox',
    origem
  };
  if (!env.ASAAS_API_KEY) {
    resultado.erro = 'A chave do Asaas (ASAAS_API_KEY) não está configurada no Worker.';
  } else {
    try {
      const r = await asaasFetch(env, 'GET', '/customers?limit=1');
      resultado.ok = r.ok;
      if (!r.ok) {
        resultado.erro = r.status === 401
          ? 'O Asaas recusou a chave (401). Gere uma nova chave de API no Asaas e atualize ASAAS_API_KEY no Worker.'
          : `O Asaas respondeu com erro ${r.status}. Tente "Verificar agora" mais tarde.`;
      }
    } catch (e) {
      resultado.erro = `Sem resposta do Asaas: ${e?.message || e}`;
    }
  }
  try {
    await env.DB.prepare(
      "INSERT INTO config_sistema (chave, valor, updated_at) VALUES ('asaas_verificacao', ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, updated_at = excluded.updated_at"
    ).bind(JSON.stringify(resultado)).run();
    if (!resultado.ok) await registrarLog(env, 'MASTER', null, 'ASAAS_CHAVE_FALHOU', resultado.erro);
  } catch { /* não impede o restante */ }
  return resultado;
}

async function lerVerificacaoAsaas(env) {
  try {
    const r = await env.DB.prepare("SELECT valor FROM config_sistema WHERE chave = 'asaas_verificacao'").first();
    return r?.valor ? JSON.parse(r.valor) : null;
  } catch {
    return null;
  }
}

// ==================== GOOGLE AGENDA (INTEGRAÇÃO OPCIONAL) ====================
// A agenda do DôPin continua sendo a principal. Com a conta Google conectada e o modo "espelhar",
// cada agendamento criado, alterado ou excluído aqui é copiado (só de ida) para o Google Agenda.
// Variáveis do Worker (Cloudflare → Workers → dopinsaude-api → Settings → Variables and Secrets):
//   GOOGLE_CLIENT_ID (texto) · GOOGLE_CLIENT_SECRET (Secret)
//   GOOGLE_REDIRECT_URI (opcional; padrão: https://<este worker>/google/callback)
// O refresh token fica no D1 (tabela google_agenda) cifrado com AES-GCM (chave derivada do JWT_SECRET).
const GOOGLE_ESCOPOS = 'openid email https://www.googleapis.com/auth/calendar.events';
const GOOGLE_FUSO = 'America/Sao_Paulo';
const GOOGLE_SYNC_LOTE = 20;     // agendamentos por chamada de "Sincronizar agora" (limite de subrequisições)
const GOOGLE_SYNC_DIAS = 90;     // sincronização completa: de hoje até 90 dias à frente
const googleTokensCache = new Map(); // clinica_id → { token, exp }

const googleConfigurado = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const googleRedirectUri = (env, url) => env.GOOGLE_REDIRECT_URI || `${url.origin}/google/callback`;
const segredoEstadoGoogle = (env) => `${env.JWT_SECRET}:google-oauth`;

const bytesParaB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const b64ParaBytes = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

async function chaveCriptoGoogle(env) {
  const bruto = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`google-agenda:${env.JWT_SECRET}`));
  return crypto.subtle.importKey('raw', bruto, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function cifrarGoogle(env, texto) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await chaveCriptoGoogle(env), new TextEncoder().encode(texto));
  return `${bytesParaB64(iv)}.${bytesParaB64(ct)}`;
}

async function decifrarGoogle(env, guardado) {
  const [iv, ct] = String(guardado || '').split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ParaBytes(iv) }, await chaveCriptoGoogle(env), b64ParaBytes(ct));
  return new TextDecoder().decode(pt);
}

// Confere um token assinado (mesmo formato do JWT de sessão) com um segredo específico
async function verificarAssinaturaToken(token, secret) {
  const partes = String(token || '').split('.');
  if (partes.length !== 3) return null;
  try {
    const [header, body, sig] = partes;
    const chave = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
    );
    const ok = await crypto.subtle.verify(
      'HMAC', chave, Uint8Array.from(base64UrlDecode(sig), (c) => c.charCodeAt(0)), new TextEncoder().encode(`${header}.${body}`)
    );
    if (!ok) return null;
    const payload = JSON.parse(base64UrlDecode(body));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

async function lerGoogle(env, cid) {
  try {
    return await env.DB.prepare('SELECT * FROM google_agenda WHERE clinica_id = ?').bind(cid).first();
  } catch {
    return null; // tabela ainda não criada: integração desligada
  }
}

async function marcarSyncGoogle(env, cid, erro) {
  try {
    await env.DB.prepare(
      `UPDATE google_agenda SET ultimo_erro = ?, ultima_sincronizacao = CASE WHEN ? IS NULL THEN datetime('now') ELSE ultima_sincronizacao END,
         atualizado_em = datetime('now') WHERE clinica_id = ?`
    ).bind(erro ? String(erro).slice(0, 300) : null, erro ? String(erro) : null, cid).run();
  } catch { /* não interrompe a agenda */ }
}

async function googleAccessToken(env, cfg) {
  const emCache = googleTokensCache.get(cfg.clinica_id);
  if (emCache && emCache.exp > Date.now() + 60000) return emCache.token;
  const refresh = await decifrarGoogle(env, cfg.refresh_token);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refresh,
      grant_type: 'refresh_token'
    })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    if (j.error === 'invalid_grant') {
      // Acesso revogado/expirado no Google: volta para a agenda interna e pede nova conexão
      const msg = 'O acesso ao Google Agenda foi revogado ou expirou. Conecte a conta novamente.';
      await env.DB.prepare(
        "UPDATE google_agenda SET refresh_token = NULL, modo = 'interna', ultimo_erro = ?, atualizado_em = datetime('now') WHERE clinica_id = ?"
      ).bind(msg, cfg.clinica_id).run();
      googleTokensCache.delete(cfg.clinica_id);
      const e = new Error(msg);
      e.revogado = true;
      throw e;
    }
    throw new Error(`O Google recusou a renovação do acesso (${j.error || r.status}).`);
  }
  googleTokensCache.set(cfg.clinica_id, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3000) * 1000 });
  return j.access_token;
}

// ID fixo do evento no Google (base32hex: 0-9 e a-v) — o mesmo agendamento sempre atualiza o mesmo evento
async function googleEventoId(agendamentoId) {
  return `dopin${(await sha256Hex(`dopin:${agendamentoId}`)).slice(0, 40)}`;
}

function horarioMaisMinutos(data, hora, minutos) {
  const [a, m, d] = String(data).split('-').map(Number);
  const [hh, mm] = String(hora).split(':').map(Number);
  return new Date(Date.UTC(a, m - 1, d, hh, mm + Number(minutos || 30))).toISOString().slice(0, 19);
}

function eventoGoogle(ag) {
  const rotulo = { confirmado: 'Confirmado', atendido: 'Atendido', faltou: 'Faltou' }[ag.status];
  const descricao = [
    ag.especialidade ? `Atendimento: ${ag.especialidade}` : '',
    rotulo ? `Status: ${rotulo}` : 'Status: Agendado',
    ag.observacao ? `Observação: ${ag.observacao}` : '',
    '',
    'Agendamento do DôPin Saúde. Altere pelo DôPin para manter as duas agendas iguais.'
  ].filter((l, i, arr) => l !== '' || (i > 0 && arr[i - 1] !== '')).join('\n');
  return {
    summary: `${ag.paciente_nome}${rotulo ? ` (${rotulo})` : ''}`,
    description: descricao,
    start: { dateTime: `${ag.data}T${ag.hora}:00`, timeZone: GOOGLE_FUSO },
    end: { dateTime: horarioMaisMinutos(ag.data, ag.hora, ag.duracao_min), timeZone: GOOGLE_FUSO },
    status: 'confirmed',
    extendedProperties: { private: { dopin_agendamento_id: String(ag.id) } }
  };
}

// Espelha um agendamento no Google. acao: 'salvar' | 'excluir'. Retorna 'ignorado' | 'enviado' | 'removido'.
async function googleEspelharAgendamento(env, cid, ag, acao = 'salvar', { cfg = null, registrar = true } = {}) {
  const conf = cfg || (await lerGoogle(env, cid));
  if (!conf?.refresh_token || conf.modo !== 'espelhar' || !googleConfigurado(env) || !ag?.id) return 'ignorado';
  try {
    const token = await googleAccessToken(env, conf);
    const base = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(conf.calendar_id || 'primary')}/events`;
    const evId = await googleEventoId(ag.id);
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    let resultado;

    if (acao === 'excluir' || STATUS_LIBERA_HORARIO.includes(ag.status)) {
      const r = await fetch(`${base}/${evId}?sendUpdates=none`, { method: 'DELETE', headers });
      if (!r.ok && r.status !== 404 && r.status !== 410) {
        const j = await r.json().catch(() => ({}));
        throw new Error(`Google Agenda: ${j?.error?.message || `erro ${r.status}`} (ao remover evento).`);
      }
      resultado = 'removido';
    } else {
      const evento = eventoGoogle(ag);
      let r = await fetch(`${base}/${evId}?sendUpdates=none`, { method: 'PUT', headers, body: JSON.stringify(evento) });
      if (r.status === 404) {
        r = await fetch(`${base}?sendUpdates=none`, { method: 'POST', headers, body: JSON.stringify({ id: evId, ...evento }) });
      }
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(`Google Agenda: ${j?.error?.message || `erro ${r.status}`}.`);
      }
      resultado = 'enviado';
    }
    if (registrar) await marcarSyncGoogle(env, cid, null);
    return resultado;
  } catch (e) {
    if (registrar && !e.revogado) await marcarSyncGoogle(env, cid, e.message);
    throw e;
  }
}

// Roda em segundo plano (não atrasa a resposta da agenda; falhas ficam em google_agenda.ultimo_erro)
function agendarEspelhoGoogle(ctx, env, cid, ag, acao = 'salvar') {
  const tarefa = googleEspelharAgendamento(env, cid, ag, acao).catch(() => {});
  if (ctx?.waitUntil) ctx.waitUntil(tarefa);
}

// ==================== ROUTER PRINCIPAL ====================
export default {
  // Cron Trigger (configurado no painel do Worker): verificação diária da chave do Asaas
  async scheduled(event, env, ctx) {
    ctx.waitUntil(verificarChaveAsaas(env, 'agendada'));
  },

  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: obterHeadersCors(request, null) });
    }

    try {
    const url = new URL(request.url);
    const path = url.pathname;

    // 1. HEALTH CHECK
    if (path === '/health' && request.method === 'GET') {
      const testeD1 = await env.DB.prepare('SELECT 1 AS conectado').first();
      return responderJson(request, {
        status: 'ok',
        servico: 'DôPin Saúde API v2',
        d1_conectado: testeD1?.conectado === 1,
        r2_conectado: Boolean(env.ARQUIVOS),
        secret_configurado: Boolean(env.JWT_SECRET),
        data_servidor_br: dataHojeBrasilia(),
        horario_servidor: new Date().toISOString()
      });
    }

    // 2. REGISTRAR NOVA CLÍNICA + ADMIN + CONFIG PADRÃO (SAAS)
    if (path === '/auth/registrar-clinica' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body?.nome_clinica || !body?.nome_admin || !body?.usuario || !body?.senha) {
        return responderJson(request, { erro: 'Preencha nome_clinica, nome_admin, usuario e senha.' }, 400);
      }
      if (String(body.senha).length < 6) {
        return responderJson(request, { erro: 'A senha deve ter pelo menos 6 caracteres.' }, 400);
      }

      const usuarioNovo = body.usuario.trim().toLowerCase();
      const jaExisteLogin = await env.DB.prepare('SELECT id FROM usuarios WHERE usuario = ?').bind(usuarioNovo).first();
      if (jaExisteLogin) return responderJson(request, { erro: `O login "${usuarioNovo}" já está em uso no sistema.` }, 409);

      const clinicaId = crypto.randomUUID();
      const adminId = crypto.randomUUID();
      const senhaHash = await gerarHashSenha(body.senha);
      const modalidadeNova = normalizarModalidade(body.modalidade);

      await env.DB.prepare(
        'INSERT INTO clinicas (id, nome, email, percentual_venda, modalidade, profissional_nome) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(
        clinicaId, body.nome_clinica.trim(), body.email || null, modalidadeNova === 'consultorio' ? 0 : 5,
        modalidadeNova, modalidadeNova === 'consultorio' ? body.nome_admin.trim() : null
      ).run();
      await lerOuCriarAssinatura(env, clinicaId).catch(() => {}); // começa em TRIAL

      await env.DB.prepare(
        'INSERT INTO usuarios (id, clinica_id, nome, usuario, senha_hash, perfil) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(adminId, clinicaId, body.nome_admin.trim(), usuarioNovo, senhaHash, 'Administração').run();

      for (const esp of ESPECIALIDADES_PADRAO) {
        await env.DB.prepare(
          'INSERT INTO especialidades (id, clinica_id, nome, percentual) VALUES (?, ?, ?, ?)'
        ).bind(crypto.randomUUID(), clinicaId, esp.nome, modalidadeNova === 'consultorio' ? 0 : esp.percentual).run();
      }
      for (const tx of TAXAS_PADRAO) {
        await env.DB.prepare(
          'INSERT INTO taxas_pagamento (id, clinica_id, codigo, nome, taxa) VALUES (?, ?, ?, ?, ?)'
        ).bind(crypto.randomUUID(), clinicaId, tx.codigo, tx.nome, tx.taxa).run();
      }
      for (const cat of CATEGORIAS_SAIDA_PADRAO) {
        await env.DB.prepare(
          'INSERT INTO categorias_saida (id, clinica_id, nome) VALUES (?, ?, ?)'
        ).bind(crypto.randomUUID(), clinicaId, cat).run();
      }

      const token = await assinarToken(
        { usuario_id: adminId, clinica_id: clinicaId, perfil: 'Administração', nome: body.nome_admin.trim() },
        env.JWT_SECRET
      );

      return responderJson(request, { status: 'ok', clinica_id: clinicaId, usuario_id: adminId, modalidade: modalidadeNova, token }, 201);
    }

    // 3. LOGIN (INCLUI SUPER ADMIN MASTER VIA SECRETS + BLOQUEIO DE ASSINATURA SUSPENSA)
    if (path === '/auth/login' && request.method === 'POST') {
      const body = await request.json().catch(() => null);
      if (!body?.usuario || !body?.senha) {
        return responderJson(request, { erro: 'Informe usuário e senha.' }, 400);
      }

      const userDigitado = body.usuario.trim().toLowerCase();
      const senhaDigitada = String(body.senha);

      // Acesso Master: usuário do Secret MASTER_USER; senha do D1 (se já trocada) ou do Secret MASTER_PASSWORD
      if (env.MASTER_USER && userDigitado === String(env.MASTER_USER).trim().toLowerCase()) {
        const contaMaster = await lerContaMaster(env);
        if (!(await senhaMasterConfere(env, senhaDigitada, contaMaster))) {
          await registrarLog(env, 'MASTER', 'MASTER', 'LOGIN_MASTER_FALHOU', '');
          return responderJson(request, { erro: 'Usuário ou senha incorretos.' }, 401);
        }
        const tokenMaster = await assinarToken(
          { usuario_id: 'MASTER', clinica_id: 'MASTER', perfil: 'SuperAdmin', nome: 'Master DôPin' },
          env.JWT_SECRET
        );
        return responderJson(request, {
          status: 'ok',
          token: tokenMaster,
          usuario: {
            id: 'MASTER',
            nome: 'Master DôPin',
            usuario: userDigitado,
            perfil: 'SuperAdmin',
            clinica_id: 'MASTER',
            trocar_senha: false
          }
        });
      }

      const utilizador = await env.DB.prepare(
        'SELECT * FROM usuarios WHERE usuario = ? AND ativo = 1'
      ).bind(userDigitado).first();

      if (!utilizador || !(await verificarSenha(senhaDigitada, utilizador.senha_hash))) {
        return responderJson(request, { erro: 'Usuário ou senha incorretos.' }, 401);
      }

      const clinica = await env.DB.prepare(
        'SELECT * FROM clinicas WHERE id = ?'
      ).bind(utilizador.clinica_id).first();
      const modalidadeConta = normalizarModalidade(clinica?.modalidade);

      // A tela inicial informa a modalidade escolhida (Clínica ou Consultório); se não bater, orienta
      if (body.modalidade && normalizarModalidade(body.modalidade) !== modalidadeConta) {
        return responderJson(request, {
          erro: modalidadeConta === 'consultorio'
            ? 'Este acesso é de um Consultório. Selecione "Consultório" acima e entre novamente.'
            : 'Este acesso é de uma Clínica. Selecione "Clínica" acima e entre novamente.',
          modalidade_correta: modalidadeConta
        }, 409);
      }

      if (clinica && clinica.status_assinatura === 'suspensa') {
        return responderJson(
          request,
          { erro: 'Acesso temporariamente suspenso. Entre em contato com o suporte DôPin Saúde.' },
          403
        );
      }

      const token = await assinarToken(
        { usuario_id: utilizador.id, clinica_id: utilizador.clinica_id, perfil: utilizador.perfil, nome: utilizador.nome },
        env.JWT_SECRET
      );

      // Situação da assinatura: se estiver bloqueada, o front mostra a tela de regularização
      const avLogin = await avaliarAssinatura(env, utilizador.clinica_id);
      if (avLogin.aviso) AVISOS_ASSINATURA.set(request, avLogin.aviso);

      return responderJson(request, {
        status: 'ok',
        token,
        assinatura: resumoAssinatura(avLogin, env, utilizador.perfil),
        usuario: {
          id: utilizador.id,
          nome: utilizador.nome,
          usuario: utilizador.usuario,
          perfil: utilizador.perfil,
          clinica_id: utilizador.clinica_id,
          modalidade: modalidadeConta,
          trocar_senha: Number(utilizador.trocar_senha || 0) === 1
        }
      });
    }

    // 3B. MASTER — ESQUECI A SENHA (PÚBLICA). Resposta sempre igual, para não revelar se o usuário existe.
    if (path === '/auth/master/esqueci-senha' && request.method === 'POST') {
      const b = await request.json().catch(() => null);
      const respostaPadrao = {
        status: 'ok',
        mensagem: 'Se este for o usuário master e houver e-mail de recuperação cadastrado, enviamos um link válido por 30 minutos.'
      };
      const usuario = String(b?.usuario || '').trim().toLowerCase();
      if (!env.MASTER_USER || usuario !== String(env.MASTER_USER).trim().toLowerCase()) {
        return responderJson(request, respostaPadrao);
      }
      const conta = await lerContaMaster(env);
      if (!conta?.email) {
        await registrarLog(env, 'MASTER', 'MASTER', 'RESET_MASTER_SEM_EMAIL', 'Pedido de redefinição sem e-mail de recuperação cadastrado.');
        return responderJson(request, respostaPadrao);
      }
      const agora = Math.floor(Date.now() / 1000);
      const recente = await env.DB.prepare('SELECT MAX(criado_em) AS ultimo FROM master_reset_tokens').first();
      if (recente?.ultimo && agora - Number(recente.ultimo) < INTERVALO_MIN_RESET_S) {
        return responderJson(request, respostaPadrao); // evita disparo repetido de e-mails
      }
      const token = tokenAleatorio();
      await env.DB.batch([
        env.DB.prepare('UPDATE master_reset_tokens SET usado = 1 WHERE usado = 0'), // só o link mais novo vale
        env.DB.prepare('INSERT INTO master_reset_tokens (token_hash, expira_em, usado, criado_em) VALUES (?, ?, 0, ?)')
          .bind(await sha256Hex(token), agora + VALIDADE_LINK_RESET_S, agora)
      ]);
      const link = `${URL_SITE}/?redefinir-master=${token}`;
      try {
        await enviarEmail(env, {
          para: conta.email,
          assunto: 'Redefinição da senha master — DôPin Saúde',
          texto: `Recebemos um pedido para redefinir a senha do acesso master do DôPin Saúde.\n\nPara criar uma nova senha, abra o link (válido por 30 minutos, uso único):\n${link}\n\nSe não foi você, ignore este e-mail: a senha atual continua valendo.`,
          html: htmlEmailDopin('Redefinir a senha master', `
            <p style="font-size:14px;line-height:1.5">Recebemos um pedido para redefinir a senha do acesso master do DôPin Saúde.</p>
            <p style="margin:20px 0"><a href="${link}" style="background:#0F2747;color:#ffffff;text-decoration:none;padding:12px 18px;border-radius:8px;font-weight:bold;display:inline-block">Criar nova senha</a></p>
            <p style="font-size:13px;color:#52647a;line-height:1.5">O link vale por 30 minutos e só pode ser usado uma vez. Se não foi você, ignore este e-mail: a senha atual continua valendo.</p>`)
        });
        await registrarLog(env, 'MASTER', 'MASTER', 'RESET_MASTER_EMAIL_ENVIADO', '');
      } catch (e) {
        await registrarLog(env, 'MASTER', 'MASTER', 'RESET_MASTER_EMAIL_FALHOU', String(e?.message || e));
      }
      return responderJson(request, respostaPadrao);
    }

    // 3C. MASTER — REDEFINIR SENHA COM O LINK DO E-MAIL (PÚBLICA)
    if (path === '/auth/master/redefinir-senha' && request.method === 'POST') {
      const b = await request.json().catch(() => null);
      const token = String(b?.token || '');
      const nova = String(b?.nova_senha || '');
      if (!/^[0-9a-f]{64}$/.test(token)) {
        return responderJson(request, { erro: 'Link inválido ou expirado. Peça um novo em "Esqueci minha senha".' }, 400);
      }
      if (nova.length < MIN_SENHA_MASTER) {
        return responderJson(request, { erro: `A nova senha deve ter no mínimo ${MIN_SENHA_MASTER} caracteres.` }, 400);
      }
      if (nova !== String(b?.confirmacao_senha || '')) {
        return responderJson(request, { erro: 'A nova senha e a confirmação não conferem.' }, 400);
      }
      const agora = Math.floor(Date.now() / 1000);
      const tokenHash = await sha256Hex(token);
      const registro = await env.DB.prepare(
        'SELECT token_hash FROM master_reset_tokens WHERE token_hash = ? AND usado = 0 AND expira_em > ?'
      ).bind(tokenHash, agora).first();
      if (!registro) {
        return responderJson(request, { erro: 'Link inválido ou expirado. Peça um novo em "Esqueci minha senha".' }, 400);
      }
      const novoHash = await gerarHashSenha(nova);
      await env.DB.batch([
        env.DB.prepare('UPDATE master_reset_tokens SET usado = 1 WHERE usado = 0'),
        env.DB.prepare(
          `INSERT INTO master_conta (id, senha_hash, atualizado_em) VALUES ('master', ?, datetime('now'))
           ON CONFLICT(id) DO UPDATE SET senha_hash = excluded.senha_hash, atualizado_em = datetime('now')`
        ).bind(novoHash)
      ]);
      await registrarLog(env, 'MASTER', 'MASTER', 'SENHA_MASTER_REDEFINIDA_POR_EMAIL', '');
      return responderJson(request, { status: 'ok', mensagem: 'Senha redefinida. Entre com a nova senha.' });
    }

    // 3D. WEBHOOK DO ASAAS (PÚBLICO, AUTENTICADO PELO HEADER asaas-access-token)
    if (path === '/webhooks/asaas' && request.method === 'POST') {
      if (!env.ASAAS_WEBHOOK_TOKEN || !(await iguaisSeguro(request.headers.get('asaas-access-token'), env.ASAAS_WEBHOOK_TOKEN))) {
        return responderJson(request, { erro: 'Token do webhook inválido.' }, 401);
      }
      const evt = await request.json().catch(() => null);
      if (!evt?.event) return responderJson(request, { status: 'ignorado' }); // 200: não trava a fila do Asaas
      const eventoId = String(evt.id || '');
      if (eventoId) {
        const ja = await env.DB.prepare('SELECT id FROM asaas_webhook_eventos WHERE id = ?').bind(eventoId).first();
        if (ja) return responderJson(request, { status: 'duplicado' });
      }

      const pag = evt.payment || null;
      const sub = evt.subscription || null;
      const subId = pag?.subscription || sub?.id || null;
      let a = null;
      if (subId) a = await env.DB.prepare('SELECT * FROM assinaturas WHERE asaas_subscription_id = ?').bind(subId).first();
      const ref = pag?.externalReference || sub?.externalReference || null;
      if (!a && ref) a = await env.DB.prepare('SELECT * FROM assinaturas WHERE clinica_id = ?').bind(ref).first();

      if (a) {
        const cidW = a.clinica_id;
        const ev = evt.event;
        if (ev === 'PAYMENT_CONFIRMED' || ev === 'PAYMENT_RECEIVED') {
          await env.DB.prepare(
            `UPDATE assinaturas SET subscription_status = 'ACTIVE', grace_period_ends_at = NULL, motivo_bloqueio = NULL,
               ultimo_pagamento_em = datetime('now'), updated_at = datetime('now') WHERE clinica_id = ?`
          ).bind(cidW).run();
        } else if (ev === 'PAYMENT_OVERDUE' || ev === 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED') {
          // Ignora se a cobrança já consta paga (eventos podem chegar fora de ordem)
          const pagoJa = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(String(pag?.status || ''));
          if (!pagoJa && ['ACTIVE', 'TRIAL'].includes(a.subscription_status)) {
            const fimCarencia = new Date(Date.now() + diasCarencia(env) * 86400000).toISOString();
            await env.DB.prepare(
              `UPDATE assinaturas SET subscription_status = 'OVERDUE_GRACE', grace_period_ends_at = ?, updated_at = datetime('now')
               WHERE clinica_id = ? AND subscription_status IN ('ACTIVE', 'TRIAL')`
            ).bind(fimCarencia, cidW).run();
          }
        } else if (ev === 'SUBSCRIPTION_DELETED' || ev === 'SUBSCRIPTION_INACTIVATED') {
          await env.DB.prepare(
            `UPDATE assinaturas SET subscription_status = 'SUSPENDED', motivo_bloqueio = 'assinatura_cancelada',
               asaas_subscription_id = NULL, updated_at = datetime('now') WHERE clinica_id = ?`
          ).bind(cidW).run();
        }
        if (pag?.dueDate && pag?.subscription && ['PAYMENT_CREATED', 'PAYMENT_UPDATED'].includes(ev)) {
          await env.DB.prepare(
            "UPDATE assinaturas SET proxima_cobranca = ?, updated_at = datetime('now') WHERE clinica_id = ? AND (proxima_cobranca IS NULL OR proxima_cobranca <= ? OR proxima_cobranca > ?)"
          ).bind(pag.dueDate, cidW, dataHojeBrasilia(), pag.dueDate).run();
        }
        // Nova cobrança gerada: confere se o valor bate com o preço da clínica naquela data
        // (ex.: o preço especial por X meses acabou → volta ao preço cheio a partir desta cobrança)
        if (ev === 'PAYMENT_CREATED' && pag?.subscription && pag?.dueDate && String(pag?.status || '') === 'PENDING') {
          try {
            const base = await precoBaseDaClinica(env, cidW);
            const esperado = valorDaClinica(a, base, pag.dueDate);
            if (Number(a.preco_especial) > 0 && a.preco_especial_ate && pag.dueDate > a.preco_especial_ate) {
              await env.DB.prepare(
                "UPDATE assinaturas SET preco_especial = NULL, preco_especial_ate = NULL, updated_at = datetime('now') WHERE clinica_id = ?"
              ).bind(cidW).run();
              await registrarLog(env, cidW, null, 'PRECO_ESPECIAL_ENCERRADO', JSON.stringify({ ate: a.preco_especial_ate, volta_para: esperado }));
            }
            if (Math.abs(esperado - Number(pag.value)) >= 0.01) {
              const rAj = await asaasFetch(env, 'PUT', `/subscriptions/${encodeURIComponent(pag.subscription)}`, { value: esperado, updatePendingPayments: true });
              await registrarLog(env, cidW, null, rAj.ok ? 'VALOR_COBRANCA_AJUSTADO' : 'FALHA_AJUSTE_VALOR', JSON.stringify({ cobranca: pag.id, de: pag.value, para: esperado }));
            }
          } catch (e) {
            await registrarLog(env, cidW, null, 'FALHA_AJUSTE_VALOR', String(e?.message || e));
          }
        }
        await registrarLog(env, cidW, null, `ASAAS_${ev}`, JSON.stringify({ evento: eventoId, cobranca: pag?.id || null, status: pag?.status || null }));
      }
      if (eventoId) {
        await env.DB.prepare('INSERT OR IGNORE INTO asaas_webhook_eventos (id, evento) VALUES (?, ?)').bind(eventoId, String(evt.event)).run();
      }
      return responderJson(request, { status: 'ok' });
    }

    // 3E. CORTESIA VITALÍCIA (is_exempt) — chave ADMIN_SECRET no header X-Admin-Secret OU sessão Master
    if (path === '/admin/toggle-exempt' && request.method === 'POST') {
      const sessaoAdm = await autenticarRequisicao(request, env);
      const viaChave = env.ADMIN_SECRET && (await iguaisSeguro(request.headers.get('x-admin-secret'), env.ADMIN_SECRET));
      if (!viaChave && sessaoAdm?.perfil !== 'SuperAdmin') {
        return responderJson(request, { erro: 'Não autorizado.' }, 401);
      }
      const b = await request.json().catch(() => null);
      const clinicaAlvo = String(b?.clinica_id || '');
      const existe = await env.DB.prepare('SELECT id, nome FROM clinicas WHERE id = ?').bind(clinicaAlvo).first();
      if (!existe) return responderJson(request, { erro: 'Clínica não encontrada.' }, 404);
      const atual = await lerOuCriarAssinatura(env, clinicaAlvo);
      const novo = typeof b?.is_exempt === 'boolean' ? (b.is_exempt ? 1 : 0) : (Number(atual?.is_exempt) === 1 ? 0 : 1);
      if (novo === 1) {
        await env.DB.prepare(
          "UPDATE assinaturas SET is_exempt = 1, motivo_bloqueio = NULL, updated_at = datetime('now') WHERE clinica_id = ?"
        ).bind(clinicaAlvo).run();
      } else {
        // Ao tirar a cortesia: com assinatura no Asaas segue ACTIVE; sem assinatura, ganha um novo período de teste
        const temAssinatura = Boolean(atual?.asaas_subscription_id);
        await env.DB.prepare(
          `UPDATE assinaturas SET is_exempt = 0, subscription_status = ?, trial_ends_at = ?, grace_period_ends_at = NULL,
             motivo_bloqueio = NULL, valor_plano = COALESCE(valor_plano, ?), updated_at = datetime('now') WHERE clinica_id = ?`
        ).bind(temAssinatura ? 'ACTIVE' : 'TRIAL', temAssinatura ? atual.trial_ends_at : somarDiasISO(dataHojeBrasilia(), diasTrial(env)), await precoBaseDaClinica(env, clinicaAlvo), clinicaAlvo).run();
      }
      await registrarLog(env, clinicaAlvo, sessaoAdm?.usuario_id || 'ADMIN_SECRET', novo ? 'CORTESIA_ATIVADA' : 'CORTESIA_REMOVIDA', existe.nome);
      return responderJson(request, { status: 'ok', clinica_id: clinicaAlvo, is_exempt: novo === 1 });
    }

    // 3F. GOOGLE AGENDA — retorno da autorização (o Google redireciona o navegador para cá)
    if (path === '/google/callback' && request.method === 'GET') {
      const estado = await verificarAssinaturaToken(url.searchParams.get('state'), segredoEstadoGoogle(env));
      const voltar = (situacao, mensagem = '') => {
        const origem = ORIGENS_PERMITIDAS.includes(estado?.origem) ? estado.origem : ORIGENS_PERMITIDAS[0];
        const destino = new URL('/', origem);
        destino.searchParams.set('google', situacao);
        if (mensagem) destino.searchParams.set('google_msg', String(mensagem).slice(0, 200));
        return Response.redirect(destino.toString(), 302);
      };
      if (!estado || estado.tipo !== 'google_oauth' || !estado.cid || Math.floor(Date.now() / 1000) - Number(estado.iat || 0) > 900) {
        return voltar('erro', 'O link de autorização expirou. Clique em "Conectar conta Google" de novo.');
      }
      if (url.searchParams.get('error')) return voltar('cancelado', 'A autorização foi cancelada na tela do Google.');
      if (!googleConfigurado(env)) return voltar('erro', 'A integração com o Google ainda não foi configurada no servidor.');
      const clinicaOk = await env.DB.prepare('SELECT id FROM clinicas WHERE id = ?').bind(estado.cid).first();
      if (!clinicaOk) return voltar('erro', 'Conta não encontrada.');

      const rTok = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: url.searchParams.get('code') || '',
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: googleRedirectUri(env, url),
          grant_type: 'authorization_code'
        })
      });
      const tok = await rTok.json().catch(() => ({}));
      if (!rTok.ok || !tok.access_token) {
        return voltar('erro', `O Google não confirmou a autorização (${tok.error_description || tok.error || rTok.status}).`);
      }
      if (!String(tok.scope || '').includes('calendar.events')) {
        return voltar('erro', 'É preciso marcar a permissão de acesso ao Google Agenda na tela do Google.');
      }
      if (!tok.refresh_token) {
        return voltar('erro', 'O Google não liberou o acesso contínuo. Remova o DôPin em myaccount.google.com/permissions e conecte de novo.');
      }
      let email = '';
      try { email = JSON.parse(base64UrlDecode(String(tok.id_token || '').split('.')[1] || '')).email || ''; } catch { /* sem e-mail */ }

      await env.DB.prepare(
        `INSERT INTO google_agenda (clinica_id, usuario_id, email, refresh_token, calendar_id, modo, ultimo_erro, conectado_em, atualizado_em)
         VALUES (?, ?, ?, ?, 'primary', 'interna', NULL, datetime('now'), datetime('now'))
         ON CONFLICT(clinica_id) DO UPDATE SET usuario_id = excluded.usuario_id, email = excluded.email,
           refresh_token = excluded.refresh_token, ultimo_erro = NULL, conectado_em = excluded.conectado_em,
           atualizado_em = excluded.atualizado_em`
      ).bind(estado.cid, estado.uid || null, String(email).slice(0, 200), await cifrarGoogle(env, tok.refresh_token)).run();
      googleTokensCache.set(estado.cid, { token: tok.access_token, exp: Date.now() + (Number(tok.expires_in) || 3000) * 1000 });
      await registrarLog(env, estado.cid, estado.uid, 'GOOGLE_AGENDA_CONECTADO', email);
      return voltar('conectado');
    }

    // ==================== ROTAS PROTEGIDAS ====================
    const sessao = await autenticarRequisicao(request, env);
    if (!sessao) {
      return responderJson(request, { erro: 'Sessão expirada ou não autorizada.' }, 401);
    }

    const cid = sessao.clinica_id;

    // ==================== ROTAS EXCLUSIVAS SUPER ADMIN (MASTER) ====================
    if (path.startsWith('/master/')) {
      if (sessao.perfil !== 'SuperAdmin') {
        return responderJson(request, { erro: 'Acesso restrito ao Master DôPin.' }, 403);
      }

      // Listar todas as clínicas + admin principal de cada uma
      if (path === '/master/clinicas' && request.method === 'GET') {
        const { results: clinicas } = await env.DB.prepare(
          `SELECT c.id, c.nome, c.email, c.telefone, c.cnpj, c.plano, c.status_assinatura, c.criado_em, c.modalidade,
                  (SELECT u.id FROM usuarios u WHERE u.clinica_id = c.id AND u.perfil = 'Administração' AND u.ativo = 1 LIMIT 1) AS admin_id,
                  (SELECT u.nome FROM usuarios u WHERE u.clinica_id = c.id AND u.perfil = 'Administração' AND u.ativo = 1 LIMIT 1) AS admin_nome,
                  (SELECT u.usuario FROM usuarios u WHERE u.clinica_id = c.id AND u.perfil = 'Administração' AND u.ativo = 1 LIMIT 1) AS admin_usuario,
                  (SELECT COUNT(*) FROM usuarios u WHERE u.clinica_id = c.id AND u.ativo = 1) AS total_usuarios,
                  (SELECT COUNT(*) FROM pacientes p WHERE p.clinica_id = c.id) AS total_pacientes,
                  a.subscription_status AS assin_status, a.is_exempt AS assin_isenta, a.trial_ends_at AS assin_trial_ate,
                  a.grace_period_ends_at AS assin_carencia_ate, a.billing_day AS assin_dia, a.proxima_cobranca AS assin_proxima,
                  a.cartao_final AS assin_cartao_final, a.motivo_bloqueio AS assin_motivo,
                  a.valor_plano AS assin_valor, a.preco_especial AS assin_preco_especial, a.preco_especial_ate AS assin_especial_ate
           FROM clinicas c LEFT JOIN assinaturas a ON a.clinica_id = c.id ORDER BY c.criado_em DESC`
        ).all();
        return responderJson(request, {
          status: 'ok', clinicas,
          preco_base: await precoBase(env, 'clinica'),
          preco_base_consultorio: await precoBase(env, 'consultorio'),
          asaas: await lerVerificacaoAsaas(env)
        });
      }

      // Verificação manual da chave do Asaas (botão "Verificar agora" no Master)
      if (path === '/master/asaas/verificar' && request.method === 'POST') {
        return responderJson(request, { status: 'ok', asaas: await verificarChaveAsaas(env, 'manual') });
      }

      // Importação de dados de outro sistema (ex.: Clinicorp). O arquivo é preparado fora do sistema
      // e enviado em lotes pelo painel Master. Idempotente: reenviar o mesmo lote não duplica nada.
      if (path === '/master/importar' && request.method === 'POST') {
        const b = await request.json().catch(() => null);
        const alvo = String(b?.clinica_id || '');
        const clinica = alvo ? await env.DB.prepare('SELECT id FROM clinicas WHERE id = ?').bind(alvo).first() : null;
        if (!clinica) return responderJson(request, { erro: 'Clínica de destino não encontrada.' }, 404);
        const itens = Array.isArray(b.itens) ? b.itens.slice(0, 500) : [];
        const v = (v) => (v === undefined || v === null ? '' : String(v));
        const stmts = [];

        if (b.tipo === 'pacientes') {
          for (const p of itens) {
            const cpfN = normalizarCPF(p.cpfn);
            const cpfOk = cpfValido(cpfN) ? cpfN : '';
            stmts.push(env.DB.prepare(
              `INSERT OR IGNORE INTO pacientes (id, clinica_id, nome, cpf, cpf_normalizado, data_nascimento, telefone, email, endereco,
                 observacoes, cadastro_status, origem_cadastro, criado_em, atualizado_em)
               SELECT ?1, ?2, ?3,
                 CASE WHEN ?4 = '' OR EXISTS (SELECT 1 FROM pacientes x WHERE x.clinica_id = ?2 AND x.cpf_normalizado = ?4) THEN NULL ELSE ?5 END,
                 CASE WHEN ?4 = '' OR EXISTS (SELECT 1 FROM pacientes x WHERE x.clinica_id = ?2 AND x.cpf_normalizado = ?4) THEN NULL ELSE ?4 END,
                 NULLIF(?6, ''), NULLIF(?7, ''), NULLIF(?8, ''), NULLIF(?9, ''), NULLIF(?10, ''),
                 CASE WHEN ?4 <> '' AND ?6 <> '' AND ?7 <> ''
                       AND NOT EXISTS (SELECT 1 FROM pacientes x WHERE x.clinica_id = ?2 AND x.cpf_normalizado = ?4)
                      THEN 'completo' ELSE 'pendente' END,
                 'importacao', COALESCE(NULLIF(?11, ''), datetime('now')), datetime('now')`
            ).bind(v(p.id), alvo, v(p.nome).trim() || 'Paciente sem nome', cpfOk, cpfOk ? formatarCPF(cpfOk) : '',
              v(p.nasc), v(p.tel), v(p.email), v(p.end), v(p.obs), v(p.criado)));
          }
        } else if (b.tipo === 'atualizacoes') {
          // Paciente que já existia no DôPin: só preenche o que está vazio; observações são acrescentadas
          for (const p of itens) {
            const cpfN = normalizarCPF(p.cpf);
            const cpfOk = cpfValido(cpfN) ? cpfN : '';
            stmts.push(env.DB.prepare(
              `UPDATE pacientes SET
                 cpf_normalizado = CASE WHEN IFNULL(cpf_normalizado, '') = '' AND ?3 <> ''
                   AND NOT EXISTS (SELECT 1 FROM pacientes x WHERE x.clinica_id = ?2 AND x.cpf_normalizado = ?3) THEN ?3 ELSE cpf_normalizado END,
                 cpf = CASE WHEN IFNULL(cpf_normalizado, '') = '' AND ?3 <> ''
                   AND NOT EXISTS (SELECT 1 FROM pacientes x WHERE x.clinica_id = ?2 AND x.cpf_normalizado = ?3) THEN ?4 ELSE cpf END,
                 data_nascimento = COALESCE(NULLIF(data_nascimento, ''), NULLIF(?5, '')),
                 telefone = COALESCE(NULLIF(telefone, ''), NULLIF(?6, '')),
                 email = COALESCE(NULLIF(email, ''), NULLIF(?7, '')),
                 endereco = COALESCE(NULLIF(endereco, ''), NULLIF(?8, '')),
                 observacoes = CASE WHEN ?9 = '' THEN observacoes
                   WHEN IFNULL(observacoes, '') = '' THEN ?9
                   WHEN instr(observacoes, ?9) > 0 THEN observacoes
                   ELSE observacoes || char(10) || ?9 END,
                 atualizado_em = datetime('now')
               WHERE id = ?1 AND clinica_id = ?2`
            ).bind(v(p.id), alvo, cpfOk, cpfOk ? formatarCPF(cpfOk) : '', v(p.nasc), v(p.tel), v(p.email), v(p.end), v(p.obs)));
          }
        } else if (b.tipo === 'procedimentos') {
          for (const p of itens) {
            const status = ['Pendente', 'Em andamento', 'Realizado'].includes(p.status) ? p.status : 'Pendente';
            stmts.push(env.DB.prepare(
              `INSERT OR IGNORE INTO procedimentos_paciente (id, clinica_id, paciente_id, dente_fdi, descricao, valor, status,
                 utilizado, valor_utilizado, data_utilizacao, dentista_id, especialidade, criado_em, atualizado_em)
               SELECT ?1, ?2, ?3, NULLIF(?4, ''), ?5, 0, ?6, ?7, 0, NULLIF(?8, ''), NULLIF(?9, ''), NULLIF(?10, ''),
                 COALESCE(NULLIF(?11, ''), datetime('now')), datetime('now')
               WHERE EXISTS (SELECT 1 FROM pacientes x WHERE x.id = ?3 AND x.clinica_id = ?2)`
            ).bind(v(p.id), alvo, v(p.pid), v(p.dente), v(p.desc) || 'Procedimento', status, Number(p.util) === 1 ? 1 : 0,
              v(p.dutil), v(p.did), v(p.esp), v(p.criado)));
          }
        } else if (b.tipo === 'evolucoes') {
          for (const e of itens) {
            stmts.push(env.DB.prepare(
              `INSERT OR IGNORE INTO evolucoes_clinicas (id, clinica_id, paciente_id, profissional_id, profissional_nome,
                 data_atendimento, descricao, criado_em, atualizado_em)
               SELECT ?1, ?2, ?3, ?4, NULLIF(?5, ''), ?6, ?7, datetime('now'), datetime('now')
               WHERE EXISTS (SELECT 1 FROM pacientes x WHERE x.id = ?3 AND x.clinica_id = ?2)`
            ).bind(v(e.id), alvo, v(e.pid), v(e.did), v(e.dnome), v(e.data), v(e.desc) || '[Importado]'));
          }
        } else if (b.tipo === 'finalizar') {
          stmts.push(env.DB.prepare(
            `UPDATE pacientes SET cadastro_status = 'completo', atualizado_em = datetime('now')
             WHERE clinica_id = ? AND cadastro_status = 'pendente' AND IFNULL(cpf_normalizado, '') <> ''
               AND IFNULL(data_nascimento, '') <> '' AND IFNULL(telefone, '') <> ''`
          ).bind(alvo));
        } else {
          return responderJson(request, { erro: 'Tipo de importação inválido.' }, 400);
        }

        let gravados = 0;
        for (let i = 0; i < stmts.length; i += 100) {
          const res = await env.DB.batch(stmts.slice(i, i + 100));
          gravados += res.reduce((s, r) => s + Number(r?.meta?.changes || 0), 0);
        }
        return responderJson(request, { status: 'ok', recebidos: itens.length, gravados });
      }

      // Preço base do plano (vale para clínicas novas; opcionalmente também para as atuais)
      if (path === '/master/plano' && request.method === 'GET') {
        return responderJson(request, {
          status: 'ok',
          preco_base: await precoBase(env, 'clinica'),
          preco_base_consultorio: await precoBase(env, 'consultorio')
        });
      }

      if (path === '/master/plano' && request.method === 'PUT') {
        const b = await request.json().catch(() => null);
        const preco = arredondar2(String(b?.preco ?? '').replace(',', '.'));
        if (!(preco >= 5 && preco <= 100000)) return responderJson(request, { erro: 'Informe um preço válido (mínimo R$ 5,00, exigido pelo Asaas para cartão).' }, 400);
        const aplicarAtuais = b?.aplicarAtuais === true;
        const modPreco = normalizarModalidade(b?.modalidade);
        const rotuloMod = modPreco === 'consultorio' ? 'Consultório' : 'Clínica';
        const anterior = await precoBase(env, modPreco);
        await env.DB.prepare(
          "INSERT INTO config_sistema (chave, valor, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, updated_at = excluded.updated_at"
        ).bind(CHAVE_PRECO_MODALIDADE[modPreco], String(preco)).run();

        let atualizadas = 0;
        const falhas = [];
        if (aplicarAtuais) {
          const { results: linhas } = await env.DB.prepare(
            `SELECT a.*, c.nome AS clinica_nome FROM assinaturas a JOIN clinicas c ON c.id = a.clinica_id
             WHERE a.is_exempt = 0 AND COALESCE(c.modalidade, 'clinica') = ?`
          ).bind(modPreco).all();
          await env.DB.prepare(
            `UPDATE assinaturas SET valor_plano = ?, updated_at = datetime('now')
             WHERE is_exempt = 0 AND clinica_id IN (SELECT id FROM clinicas WHERE COALESCE(modalidade, 'clinica') = ?)`
          ).bind(preco, modPreco).run();
          atualizadas = linhas.length;
          const hoje = dataHojeBrasilia();
          for (const l of linhas) {
            if (!l.asaas_subscription_id || precoEspecialAtivo(l, hoje)) continue; // preço especial ativo continua valendo
            const r = await asaasFetch(env, 'PUT', `/subscriptions/${encodeURIComponent(l.asaas_subscription_id)}`, { value: preco, updatePendingPayments: true });
            if (!r.ok) falhas.push(l.clinica_nome);
          }
        }
        await registrarLog(env, 'MASTER', 'MASTER', 'PRECO_BASE_ALTERADO', JSON.stringify({ modalidade: modPreco, de: anterior, para: preco, aplicarAtuais, atualizadas, falhas }));
        let mensagem = `Preço base (${rotuloMod}) alterado para ${brl(preco)}.`;
        mensagem += aplicarAtuais
          ? ` ${atualizadas} cadastro(s) atual(is) de ${rotuloMod} passam a pagar o novo valor a partir da próxima cobrança (quem tem preço especial ativo continua com ele até acabar).`
          : ` Vale para novos cadastros de ${rotuloMod}; os atuais continuam com o preço que já tinham.`;
        if (falhas.length) mensagem += ` Atenção: não foi possível atualizar no Asaas: ${falhas.join(', ')}.`;
        return responderJson(request, { status: 'ok', modalidade: modPreco, preco_base: preco, atualizadas, falhas, mensagem });
      }

      // Preço especial (desconto) de uma clínica: preço final, permanente ou por X meses
      const mPreco = path.match(/^\/master\/clinicas\/([^/]+)\/preco$/);
      if (mPreco && request.method === 'PUT') {
        const alvo = decodeURIComponent(mPreco[1]);
        const clinica = await env.DB.prepare('SELECT id, nome FROM clinicas WHERE id = ?').bind(alvo).first();
        if (!clinica) return responderJson(request, { erro: 'Clínica não encontrada.' }, 404);
        const a = await lerOuCriarAssinatura(env, alvo);
        const b = await request.json().catch(() => null);
        const base = await precoBaseDaClinica(env, alvo);
        const hoje = dataHojeBrasilia();

        let novoPreco = null;
        let ate = null;
        if (b?.remover !== true) {
          novoPreco = arredondar2(String(b?.preco ?? '').replace(',', '.'));
          if (!(novoPreco >= 5 && novoPreco <= 100000)) return responderJson(request, { erro: 'Informe um preço válido (mínimo R$ 5,00, exigido pelo Asaas para cartão).' }, 400);
          if (b?.meses !== null && b?.meses !== undefined && b?.meses !== '') {
            const meses = Number.parseInt(b.meses, 10);
            if (!(meses >= 1 && meses <= 36)) return responderJson(request, { erro: 'A duração deve ser de 1 a 36 meses.' }, 400);
            // Conta a partir da próxima cobrança (ou do fim do teste): cobre exatamente "meses" mensalidades
            let inicio = hoje;
            if (a.proxima_cobranca && a.proxima_cobranca >= hoje) inicio = a.proxima_cobranca;
            else if (a.subscription_status === 'TRIAL' && a.trial_ends_at && a.trial_ends_at >= hoje) inicio = somarDiasISO(a.trial_ends_at, 1);
            ate = somarDiasISO(somarMesesISO(inicio, meses), -1);
          }
        }

        // Atualiza o Asaas primeiro (cobranças pendentes inclusive); só grava no D1 se der certo
        const valorCheio = Number(a.valor_plano) > 0 ? arredondar2(a.valor_plano) : base;
        const novoValor = novoPreco ?? valorCheio;
        if (a.asaas_subscription_id) {
          const r = await asaasFetch(env, 'PUT', `/subscriptions/${encodeURIComponent(a.asaas_subscription_id)}`, { value: novoValor, updatePendingPayments: true });
          if (!r.ok) return responderJson(request, { erro: mensagemErroAsaas(r, 'atualizar o valor no Asaas') }, r.status >= 500 ? 502 : 400);
        }
        await env.DB.prepare(
          "UPDATE assinaturas SET preco_especial = ?, preco_especial_ate = ?, valor_plano = COALESCE(valor_plano, ?), updated_at = datetime('now') WHERE clinica_id = ?"
        ).bind(novoPreco, ate, base, alvo).run();
        await registrarLog(env, alvo, 'MASTER', novoPreco ? 'PRECO_ESPECIAL_DEFINIDO' : 'PRECO_ESPECIAL_REMOVIDO', JSON.stringify({ preco: novoPreco, ate, valor_cheio: valorCheio }));
        let mensagem = `Preço especial removido. ${clinica.nome} volta a pagar ${brl(valorCheio)}.`;
        if (novoPreco) {
          mensagem = ate
            ? `${clinica.nome} passa a pagar ${brl(novoPreco)} até ${ate.split('-').reverse().join('/')}. Depois volta para ${brl(valorCheio)} automaticamente.`
            : `${clinica.nome} passa a pagar ${brl(novoPreco)}, sem prazo para acabar.`;
        }
        return responderJson(request, { status: 'ok', mensagem });
      }

      // Criar nova clínica + 1º acesso Admin com senha provisória (trocar_senha = 1)
      if (path === '/master/clinicas' && request.method === 'POST') {
        const b = await request.json().catch(() => null);
        if (!b?.nome_clinica || !b?.nome_admin || !b?.usuario || !b?.senha_provisoria) {
          return responderJson(request, { erro: 'Preencha nome da clínica, nome do admin, usuário e senha provisória.' }, 400);
        }
        if (String(b.senha_provisoria).length < 6) {
          return responderJson(request, { erro: 'A senha provisória deve ter no mínimo 6 caracteres.' }, 400);
        }

        const userNorm = b.usuario.trim().toLowerCase();
        const jaExiste = await env.DB.prepare('SELECT id FROM usuarios WHERE usuario = ?').bind(userNorm).first();
        if (jaExiste) {
          return responderJson(request, { erro: `O login "${userNorm}" já está em uso no sistema.` }, 409);
        }

        const clinicaId = crypto.randomUUID();
        const adminId = crypto.randomUUID();
        const senhaHash = await gerarHashSenha(b.senha_provisoria);
        const statusAssinatura = b.status_assinatura || 'ativa';
        const modalidadeNova = normalizarModalidade(b.modalidade);
        const ehConsultorio = modalidadeNova === 'consultorio';
        const plano = ehConsultorio ? 'consultorio' : (b.plano || 'basico');

        await env.DB.prepare(
          `INSERT INTO clinicas (id, nome, email, telefone, cnpj, percentual_venda, plano, status_assinatura, modalidade, profissional_nome)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          clinicaId, b.nome_clinica.trim(), b.email || null, b.telefone || null, b.cnpj || null,
          ehConsultorio ? 0 : 5, plano, statusAssinatura, modalidadeNova, ehConsultorio ? b.nome_admin.trim() : null
        ).run();
        await lerOuCriarAssinatura(env, clinicaId).catch(() => {}); // começa em TRIAL (período de teste)

        await env.DB.prepare(
          'INSERT INTO usuarios (id, clinica_id, nome, usuario, senha_hash, perfil, trocar_senha) VALUES (?, ?, ?, ?, ?, ?, 1)'
        ).bind(adminId, clinicaId, b.nome_admin.trim(), userNorm, senhaHash, 'Administração').run();

        for (const esp of ESPECIALIDADES_PADRAO) {
          await env.DB.prepare(
            'INSERT INTO especialidades (id, clinica_id, nome, percentual) VALUES (?, ?, ?, ?)'
          ).bind(crypto.randomUUID(), clinicaId, esp.nome, ehConsultorio ? 0 : esp.percentual).run();
        }
        for (const tx of TAXAS_PADRAO) {
          await env.DB.prepare(
            'INSERT INTO taxas_pagamento (id, clinica_id, codigo, nome, taxa) VALUES (?, ?, ?, ?, ?)'
          ).bind(crypto.randomUUID(), clinicaId, tx.codigo, tx.nome, tx.taxa).run();
        }
        for (const cat of CATEGORIAS_SAIDA_PADRAO) {
          await env.DB.prepare(
            'INSERT INTO categorias_saida (id, clinica_id, nome) VALUES (?, ?, ?)'
          ).bind(crypto.randomUUID(), clinicaId, cat).run();
        }

        return responderJson(request, { status: 'ok', clinica_id: clinicaId, admin_id: adminId, modalidade: modalidadeNova }, 201);
      }

      // Atualizar plano ou status da assinatura (ativa / teste / suspensa)
      // Excluir clínica DEFINITIVAMENTE: cancela a assinatura no Asaas, apaga todos os dados no D1 e os arquivos no R2.
      // Exige digitar o nome exato da clínica no corpo ({ confirmacao: "<nome>" }).
      const mExcluir = path.match(/^\/master\/clinicas\/([^/]+)$/);
      if (mExcluir && request.method === 'DELETE') {
        const alvo = decodeURIComponent(mExcluir[1]);
        const clinica = await env.DB.prepare('SELECT id, nome FROM clinicas WHERE id = ?').bind(alvo).first();
        if (!clinica) return responderJson(request, { erro: 'Clínica não encontrada.' }, 404);
        const b = await request.json().catch(() => null);
        const normalizar = (t) => String(t || '').trim().replace(/\s+/g, ' ').toLowerCase();
        if (normalizar(b?.confirmacao) !== normalizar(clinica.nome)) {
          return responderJson(request, { erro: 'Para excluir, digite exatamente o nome da clínica.' }, 400);
        }

        // 1) Cancela a cobrança recorrente no Asaas (se falhar, não exclui nada: evita cobrar uma clínica que não existe mais)
        const assin = await env.DB.prepare('SELECT asaas_subscription_id FROM assinaturas WHERE clinica_id = ?').bind(alvo).first().catch(() => null);
        if (assin?.asaas_subscription_id) {
          if (!env.ASAAS_API_KEY) return responderJson(request, { erro: 'A clínica tem assinatura no Asaas, mas a chave do Asaas não está configurada. Cancele a assinatura no painel do Asaas antes de excluir.' }, 409);
          const r = await asaasFetch(env, 'DELETE', `/subscriptions/${encodeURIComponent(assin.asaas_subscription_id)}`);
          if (!r.ok && r.status !== 404) {
            return responderJson(request, { erro: `${mensagemErroAsaas(r, 'cancelar a assinatura no Asaas')} Nada foi excluído.` }, r.status >= 500 ? 502 : 400);
          }
        }

        // 2) Apaga todos os dados da clínica numa única transação (filhos antes dos pais)
        const tabelas = [
          'documentos_emitidos', 'documentos', 'evolucoes_clinicas', 'prontuarios', 'planos_tratamento', 'procedimentos_paciente',
          'pagamentos_pacientes', 'atendimentos', 'agendamentos', 'solicitacoes_edicao', 'pagamentos_funcionarios', 'funcionarios',
          'caixa_movimentos', 'saidas', 'pagamentos_dentistas', 'banco_medicamentos', 'pacientes', 'especialidades',
          'taxas_pagamento', 'categorias_saida', 'assinaturas', 'google_agenda', 'logs_auditoria', 'usuarios'
        ];
        const { results: existentes } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
        const nomes = new Set(existentes.map((t) => t.name));
        const comandos = tabelas.filter((t) => nomes.has(t)).map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE clinica_id = ?`).bind(alvo));
        comandos.push(env.DB.prepare('DELETE FROM clinicas WHERE id = ?').bind(alvo));
        const resultados = await env.DB.batch(comandos);
        const linhas = resultados.reduce((t, r) => t + Number(r?.meta?.changes || 0), 0);

        // 3) Arquivos no R2 (logo e documentos de pacientes ficam em "<clinica_id>/...")
        let arquivos = 0;
        if (env.ARQUIVOS) {
          try {
            let cursor;
            do {
              const lista = await env.ARQUIVOS.list({ prefix: `${alvo}/`, cursor, limit: 1000 });
              const chaves = (lista.objects || []).map((o) => o.key);
              if (chaves.length) { await env.ARQUIVOS.delete(chaves); arquivos += chaves.length; }
              cursor = lista.truncated ? lista.cursor : undefined;
            } while (cursor);
          } catch { /* dados já foram apagados; arquivos órfãos não impedem a exclusão */ }
        }

        await registrarLog(env, 'MASTER', 'MASTER', 'CLINICA_EXCLUIDA', JSON.stringify({ clinica_id: alvo, nome: clinica.nome, registros: linhas, arquivos, assinatura_cancelada: Boolean(assin?.asaas_subscription_id) }));
        return responderJson(request, {
          status: 'ok',
          mensagem: `A clínica "${clinica.nome}" foi excluída definitivamente${assin?.asaas_subscription_id ? ' e a assinatura no Asaas foi cancelada' : ''}.`
        });
      }

      const matchAssin = path.match(/^\/master\/clinicas\/([^/]+)\/assinatura$/);
      if (matchAssin && request.method === 'PUT') {
        const b = await request.json().catch(() => null);
        const statusAssin = ['ativa', 'teste', 'suspensa'].includes(b?.status_assinatura) ? b.status_assinatura : null;
        if (!statusAssin) return responderJson(request, { erro: 'Status inválido. Use ativa, teste ou suspensa.' }, 400);

        await env.DB.prepare(
          "UPDATE clinicas SET status_assinatura = ?, plano = COALESCE(?, plano), atualizado_em = datetime('now') WHERE id = ?"
        ).bind(statusAssin, b?.plano || null, matchAssin[1]).run();
        return responderJson(request, { status: 'ok' });
      }

      // Reset de senha do admin da clínica (gera nova senha provisória com trocar_senha = 1)
      if (path === '/master/reset-senha' && request.method === 'POST') {
        const b = await request.json().catch(() => null);
        if (!b?.clinica_id || !b?.nova_senha_provisoria) {
          return responderJson(request, { erro: 'Selecione a clínica e informe a nova senha provisória.' }, 400);
        }
        if (String(b.nova_senha_provisoria).length < 6) {
          return responderJson(request, { erro: 'A senha provisória deve ter no mínimo 6 caracteres.' }, 400);
        }

        const adminUser = await env.DB.prepare(
          "SELECT id, usuario FROM usuarios WHERE clinica_id = ? AND perfil = 'Administração' AND ativo = 1 LIMIT 1"
        ).bind(b.clinica_id).first();

        if (!adminUser) {
          return responderJson(request, { erro: 'Administrador ativo não encontrado para esta clínica.' }, 404);
        }

        const novoHash = await gerarHashSenha(b.nova_senha_provisoria);
        await env.DB.prepare('UPDATE usuarios SET senha_hash = ?, trocar_senha = 1 WHERE id = ?')
          .bind(novoHash, adminUser.id).run();

        return responderJson(request, { status: 'ok', usuario: adminUser.usuario });
      }

      // Minha Conta (Master): senha própria e e-mail de recuperação
      if (path === '/master/conta' && request.method === 'GET') {
        const conta = await lerContaMaster(env);
        return responderJson(request, {
          status: 'ok',
          email: conta?.email || '',
          senha_personalizada: Boolean(conta?.senha_hash),
          envio_email_configurado: envioEmailConfigurado(env)
        });
      }

      if (path === '/master/conta/senha' && request.method === 'PUT') {
        const b = await request.json().catch(() => null);
        const nova = String(b?.nova_senha || '');
        if (!b?.senha_atual || !nova) return responderJson(request, { erro: 'Preencha a senha atual e a nova senha.' }, 400);
        if (nova.length < MIN_SENHA_MASTER) {
          return responderJson(request, { erro: `A nova senha deve ter no mínimo ${MIN_SENHA_MASTER} caracteres.` }, 400);
        }
        if (nova !== String(b?.confirmacao_senha || '')) {
          return responderJson(request, { erro: 'A nova senha e a confirmação não conferem.' }, 400);
        }
        const conta = await lerContaMaster(env);
        if (!(await senhaMasterConfere(env, b.senha_atual, conta))) {
          return responderJson(request, { erro: 'Senha atual incorreta.' }, 401);
        }
        await env.DB.prepare(
          `INSERT INTO master_conta (id, senha_hash, atualizado_em) VALUES ('master', ?, datetime('now'))
           ON CONFLICT(id) DO UPDATE SET senha_hash = excluded.senha_hash, atualizado_em = datetime('now')`
        ).bind(await gerarHashSenha(nova)).run();
        await env.DB.prepare('UPDATE master_reset_tokens SET usado = 1 WHERE usado = 0').run(); // links antigos deixam de valer
        await registrarLog(env, 'MASTER', 'MASTER', 'SENHA_MASTER_ALTERADA', '');
        return responderJson(request, { status: 'ok', mensagem: 'Senha master alterada com sucesso.' });
      }

      if (path === '/master/conta/email' && request.method === 'PUT') {
        const b = await request.json().catch(() => null);
        const email = String(b?.email || '').trim().toLowerCase();
        if (!RE_EMAIL.test(email)) return responderJson(request, { erro: 'Informe um e-mail válido.' }, 400);
        const conta = await lerContaMaster(env);
        if (!(await senhaMasterConfere(env, b?.senha_atual || '', conta))) {
          return responderJson(request, { erro: 'Senha atual incorreta.' }, 401);
        }
        await env.DB.prepare(
          `INSERT INTO master_conta (id, email, atualizado_em) VALUES ('master', ?, datetime('now'))
           ON CONFLICT(id) DO UPDATE SET email = excluded.email, atualizado_em = datetime('now')`
        ).bind(email).run();
        await registrarLog(env, 'MASTER', 'MASTER', 'EMAIL_RECUPERACAO_MASTER_ALTERADO', email);
        return responderJson(request, { status: 'ok', email });
      }

      if (path === '/master/conta/email-teste' && request.method === 'POST') {
        const conta = await lerContaMaster(env);
        if (!conta?.email) return responderJson(request, { erro: 'Cadastre o e-mail de recuperação primeiro.' }, 400);
        try {
          await enviarEmail(env, {
            para: conta.email,
            assunto: 'Teste de e-mail — DôPin Saúde',
            texto: 'Tudo certo! Este é o e-mail de recuperação da senha master do DôPin Saúde.',
            html: htmlEmailDopin('Tudo certo!', '<p style="font-size:14px;line-height:1.5">Este é o e-mail de recuperação da senha master do DôPin Saúde. Se você recebeu esta mensagem, a redefinição por e-mail está funcionando.</p>')
          });
        } catch (e) {
          return responderJson(request, { erro: `Não foi possível enviar: ${e?.message || e}` }, 502);
        }
        return responderJson(request, { status: 'ok', mensagem: `E-mail de teste enviado para ${conta.email}.` });
      }

      return responderJson(request, { erro: 'Rota Master não encontrada.' }, 404);
    }

    // ==================== ASSINATURA: STATUS, ASSINAR E ATUALIZAR CARTÃO ====================
    // Ficam ANTES do middleware: precisam funcionar justamente quando a clínica está bloqueada.
    if (path === '/billing/status' && request.method === 'GET') {
      const av = await avaliarAssinatura(env, cid);
      if (av.inexistente) return responderJson(request, { erro: MENSAGENS_BLOQUEIO.clinica_excluida }, 401);
      if (av.aviso) AVISOS_ASSINATURA.set(request, av.aviso);
      return responderJson(request, { status: 'ok', assinatura: resumoAssinatura(av, env, sessao.perfil) });
    }

    if ((path === '/billing/subscribe' || path === '/billing/update-card') && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Somente a Administração da clínica pode gerenciar a assinatura.' }, 403);
      }
      if (!env.ASAAS_API_KEY) {
        return responderJson(request, { erro: 'O pagamento ainda não está configurado. Avise o suporte DôPin.' }, 503);
      }
      const b = await request.json().catch(() => null);
      const cartao = lerDadosCartao(b);
      if (cartao.erro) return responderJson(request, { erro: cartao.erro }, 400);
      const remoteIp = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || '';
      const a = await lerOuCriarAssinatura(env, cid);
      if (!a) return responderJson(request, { erro: MENSAGENS_BLOQUEIO.clinica_excluida }, 401);
      if (Number(a.is_exempt) === 1) {
        return responderJson(request, { erro: 'Esta clínica tem cortesia vitalícia: não é preciso cadastrar cartão.' }, 400);
      }

      // ---------- ASSINAR ----------
      if (path === '/billing/subscribe') {
        const dia = Number(b?.diaVencimento);
        if (!DIAS_VENCIMENTO.includes(dia)) return responderJson(request, { erro: 'Escolha o dia de vencimento: 5, 10, 15 ou 20.' }, 400);
        if (a.asaas_subscription_id) {
          return responderJson(request, { erro: 'A clínica já tem uma assinatura. Use "Atualizar cartão" para trocar o cartão.' }, 409);
        }
        const clinica = await env.DB.prepare('SELECT nome, cnpj, email, telefone FROM clinicas WHERE id = ?').bind(cid).first();

        // 1) Cliente no Asaas (reaproveita se já existir)
        let customerId = a.asaas_customer_id;
        if (!customerId) {
          const docClinica = String(clinica?.cnpj || '').replace(/\D/g, '');
          const rCli = await asaasFetch(env, 'POST', '/customers', {
            name: String(clinica?.nome || cartao.titular.nome),
            cpfCnpj: docClinica.length === 14 ? docClinica : cartao.titular.doc,
            email: cartao.titular.email,
            mobilePhone: cartao.titular.fone,
            postalCode: cartao.titular.cep,
            addressNumber: cartao.titular.numeroEndereco,
            externalReference: cid
          });
          if (!rCli.ok || !rCli.dados?.id) {
            return responderJson(request, { erro: mensagemErroAsaas(rCli, 'cadastrar a clínica no sistema de pagamento') }, rCli.status >= 500 ? 502 : 400);
          }
          customerId = rCli.dados.id;
          await env.DB.prepare("UPDATE assinaturas SET asaas_customer_id = ?, updated_at = datetime('now') WHERE clinica_id = ?")
            .bind(customerId, cid).run();
        }

        // 2) Primeira cobrança: dia escolhido, depois do fim do período de teste (se ainda estiver nele)
        const hoje = dataHojeBrasilia();
        const emTrial = a.subscription_status === 'TRIAL' && a.trial_ends_at && hoje <= a.trial_ends_at;
        const base = emTrial ? somarDiasISO(a.trial_ends_at, 1) : hoje;
        const nextDueDate = proximaDataVencimento(base, dia);
        const valor = valorDaClinica(a, await precoBaseDaClinica(env, cid), nextDueDate);

        // 3) Assinatura recorrente mensal no cartão (o Asaas valida o cartão agora e cobra no vencimento)
        const rSub = await asaasFetch(env, 'POST', '/subscriptions', {
          customer: customerId,
          billingType: 'CREDIT_CARD',
          value: valor,
          nextDueDate,
          cycle: 'MONTHLY',
          description: 'Assinatura DôPin Saúde — plano único',
          externalReference: cid,
          creditCard: cartao.creditCard,
          creditCardHolderInfo: cartao.creditCardHolderInfo,
          remoteIp
        });
        if (!rSub.ok || !rSub.dados?.id) {
          await registrarLog(env, cid, sessao.usuario_id, 'ASSINATURA_RECUSADA', String(rSub.dados?.errors?.[0]?.code || rSub.status));
          return responderJson(request, { erro: mensagemErroAsaas(rSub, 'criar a assinatura') }, rSub.status >= 500 ? 502 : 400);
        }
        await env.DB.prepare(
          `UPDATE assinaturas SET asaas_subscription_id = ?, subscription_status = 'ACTIVE', billing_day = ?, valor_plano = ?,
             proxima_cobranca = ?, cartao_final = ?, cartao_bandeira = ?, grace_period_ends_at = NULL, motivo_bloqueio = NULL,
             updated_at = datetime('now') WHERE clinica_id = ?`
        ).bind(rSub.dados.id, dia, Number(a.valor_plano) > 0 ? arredondar2(a.valor_plano) : await precoBaseDaClinica(env, cid), nextDueDate, cartao.final, rSub.dados?.creditCard?.creditCardBrand || cartao.bandeira, cid).run();
        await registrarLog(env, cid, sessao.usuario_id, 'ASSINATURA_CRIADA', JSON.stringify({ dia, valor, primeira_cobranca: nextDueDate }));
        const av = await avaliarAssinatura(env, cid);
        return responderJson(request, {
          status: 'ok',
          mensagem: `Assinatura confirmada! A primeira cobrança de ${brl(valor)} será em ${nextDueDate.split('-').reverse().join('/')}.`,
          assinatura: resumoAssinatura(av, env, sessao.perfil)
        }, 201);
      }

      // ---------- ATUALIZAR CARTÃO ----------
      if (!a.asaas_subscription_id) {
        return responderJson(request, { erro: 'A clínica ainda não tem assinatura ativa. Use "Assinar" para cadastrar o cartão.', codigo: 'SEM_ASSINATURA' }, 409);
      }
      const rCard = await asaasFetch(env, 'PUT', `/subscriptions/${encodeURIComponent(a.asaas_subscription_id)}/creditCard`, {
        creditCard: cartao.creditCard,
        creditCardHolderInfo: cartao.creditCardHolderInfo,
        remoteIp
      });
      if (!rCard.ok) {
        await registrarLog(env, cid, sessao.usuario_id, 'CARTAO_RECUSADO', String(rCard.dados?.errors?.[0]?.code || rCard.status));
        return responderJson(request, { erro: mensagemErroAsaas(rCard, 'atualizar o cartão') }, rCard.status >= 500 ? 502 : 400);
      }
      await env.DB.prepare(
        "UPDATE assinaturas SET cartao_final = ?, cartao_bandeira = ?, updated_at = datetime('now') WHERE clinica_id = ?"
      ).bind(cartao.final, cartao.bandeira, cid).run();

      // Em carência ou suspensa: paga já, com o cartão novo, as cobranças vencidas da assinatura
      let regularizou = false;
      let falhaCobranca = null;
      if (['OVERDUE_GRACE', 'SUSPENDED'].includes(a.subscription_status)) {
        const rLista = await asaasFetch(env, 'GET', `/payments?subscription=${encodeURIComponent(a.asaas_subscription_id)}&status=OVERDUE&limit=10`);
        const vencidas = Array.isArray(rLista.dados?.data) ? rLista.dados.data : [];
        let todasPagas = rLista.ok;
        for (const cob of vencidas) {
          const rPag = await asaasFetch(env, 'POST', `/payments/${encodeURIComponent(cob.id)}/payWithCreditCard`, {
            creditCard: cartao.creditCard,
            creditCardHolderInfo: cartao.creditCardHolderInfo
          });
          const st = String(rPag.dados?.status || '');
          if (!rPag.ok || !['CONFIRMED', 'RECEIVED'].includes(st)) {
            todasPagas = false;
            falhaCobranca = mensagemErroAsaas(rPag, 'cobrar a mensalidade em atraso');
            break;
          }
        }
        if (todasPagas) {
          regularizou = true;
          await env.DB.prepare(
            `UPDATE assinaturas SET subscription_status = 'ACTIVE', grace_period_ends_at = NULL, motivo_bloqueio = NULL,
               ultimo_pagamento_em = CASE WHEN ? > 0 THEN datetime('now') ELSE ultimo_pagamento_em END, updated_at = datetime('now')
             WHERE clinica_id = ?`
          ).bind(vencidas.length, cid).run();
        }
      }
      await registrarLog(env, cid, sessao.usuario_id, 'CARTAO_ATUALIZADO', JSON.stringify({ final: cartao.final, regularizou }));
      const avNovo = await avaliarAssinatura(env, cid);
      if (falhaCobranca) {
        return responderJson(request, { erro: `O cartão foi trocado, mas ${falhaCobranca.charAt(0).toLowerCase()}${falhaCobranca.slice(1)}`, assinatura: resumoAssinatura(avNovo, env, sessao.perfil) }, 402);
      }
      return responderJson(request, {
        status: 'ok',
        mensagem: regularizou ? 'Cartão atualizado e mensalidade em atraso paga. Acesso liberado!' : 'Cartão atualizado. As próximas cobranças usarão o novo cartão.',
        assinatura: resumoAssinatura(avNovo, env, sessao.perfil)
      });
    }

    // ==================== MIDDLEWARE DE ACESSO PELA ASSINATURA ====================
    // Isenta → libera · TRIAL no prazo → libera (com aviso) · ACTIVE → libera ·
    // OVERDUE_GRACE no prazo → libera (com aviso) · prazo vencido / SUSPENDED → 402 Payment Required
    if (sessao.perfil !== 'SuperAdmin' && path !== '/auth/alterar-senha') {
      const av = await avaliarAssinatura(env, cid);
      if (av.inexistente) return responderJson(request, { erro: MENSAGENS_BLOQUEIO.clinica_excluida }, 401);
      if (!av.liberado) {
        return responderJson(request, {
          erro: resumoAssinatura(av, env, sessao.perfil).mensagem,
          codigo: 'ASSINATURA_BLOQUEADA',
          assinatura: resumoAssinatura(av, env, sessao.perfil)
        }, 402);
      }
      if (av.aviso) AVISOS_ASSINATURA.set(request, av.aviso);
    }

    // 3B. ALTERAR SENHA ADMINISTRATIVA (OU DO PRÓPRIO USUÁRIO)
    if (path === '/auth/alterar-senha' && request.method === 'PUT') {
      const b = await request.json().catch(() => null);
      if (!b?.senha_atual || !b?.nova_senha || !b?.confirmacao_senha) {
        return responderJson(request, { erro: 'Preencha senha atual, nova senha e confirmação.' }, 400);
      }
      if (b.nova_senha !== b.confirmacao_senha) {
        return responderJson(request, { erro: 'A nova senha e a confirmação não conferem.' }, 400);
      }
      if (String(b.nova_senha).length < 6) {
        return responderJson(request, { erro: 'A nova senha deve ter no mínimo 6 caracteres.' }, 400);
      }

      const userRow = await env.DB.prepare(
        'SELECT * FROM usuarios WHERE id = ? AND clinica_id = ? AND ativo = 1'
      ).bind(sessao.usuario_id, cid).first();

      if (!userRow || !(await verificarSenha(b.senha_atual, userRow.senha_hash))) {
        return responderJson(request, { erro: 'Senha atual incorreta.' }, 401);
      }

      const novoHash = await gerarHashSenha(b.nova_senha);
      await env.DB.prepare('UPDATE usuarios SET senha_hash = ?, trocar_senha = 0 WHERE id = ? AND clinica_id = ?')
        .bind(novoHash, sessao.usuario_id, cid).run();
      await registrarLog(env, cid, sessao.usuario_id, 'ALTERAR_SENHA', `Usuário ${userRow.usuario} alterou a própria senha.`);

      return responderJson(request, { status: 'ok', mensagem: 'Senha alterada com sucesso.' });
    }

    // 4. DADOS INICIAIS DA CLÍNICA
    if (path === '/dados-iniciais' && request.method === 'GET') {
      const clinica = await env.DB.prepare('SELECT * FROM clinicas WHERE id = ?').bind(cid).first();
      const { results: usuarios } = await env.DB.prepare(
        'SELECT id, nome, usuario, perfil FROM usuarios WHERE clinica_id = ? AND ativo = 1 ORDER BY nome ASC'
      ).bind(cid).all();
      const { results: especialidades } = await env.DB.prepare(
        'SELECT id, nome, percentual FROM especialidades WHERE clinica_id = ? ORDER BY nome ASC'
      ).bind(cid).all();
      const { results: taxas } = await env.DB.prepare(
        'SELECT id, codigo, nome, taxa FROM taxas_pagamento WHERE clinica_id = ?'
      ).bind(cid).all();
      const { results: categoriasSaida } = await env.DB.prepare(
        'SELECT id, nome FROM categorias_saida WHERE clinica_id = ? ORDER BY nome ASC'
      ).bind(cid).all();
      // Profissional recebe somente os próprios atendimentos, descontos e pagamentos
      // (comissões de outros dentistas e o caixa da clínica não saem da API).
      const isProf = sessao.perfil === 'Profissional';
      const meuId = sessao.usuario_id;

      const { results: atendimentos } = isProf
        ? await env.DB.prepare(
            "SELECT * FROM atendimentos WHERE clinica_id = ? AND COALESCE(status_aprovacao, 'aprovado') = 'aprovado' AND (dentista_venda_id = ? OR dentista_exec_id = ?) ORDER BY data DESC, criado_em DESC"
          ).bind(cid, meuId, meuId).all()
        : await env.DB.prepare(
            "SELECT * FROM atendimentos WHERE clinica_id = ? AND COALESCE(status_aprovacao, 'aprovado') = 'aprovado' ORDER BY data DESC, criado_em DESC"
          ).bind(cid).all();
      const { results: saidas } = isProf
        ? await env.DB.prepare(
            "SELECT * FROM saidas WHERE clinica_id = ? AND COALESCE(status_aprovacao, 'aprovado') = 'aprovado' AND dentista_id = ? ORDER BY data DESC, criado_em DESC"
          ).bind(cid, meuId).all()
        : await env.DB.prepare(
            "SELECT * FROM saidas WHERE clinica_id = ? AND COALESCE(status_aprovacao, 'aprovado') = 'aprovado' ORDER BY data DESC, criado_em DESC"
          ).bind(cid).all();
      const { results: pagamentos } = isProf
        ? await env.DB.prepare(
            'SELECT data, dentista_id, valor_pago FROM pagamentos_dentistas WHERE clinica_id = ? AND dentista_id = ?'
          ).bind(cid, meuId).all()
        : await env.DB.prepare(
            'SELECT data, dentista_id, valor_pago, forma_pagamento FROM pagamentos_dentistas WHERE clinica_id = ?'
          ).bind(cid).all();

      // Movimentos da gaveta (abertura/suprimento/sangria): caixa da clínica, não vai para o Profissional
      const { results: caixaMovimentos } = isProf
        ? { results: [] }
        : await env.DB.prepare(
            'SELECT id, data, tipo, valor, descricao, criado_em FROM caixa_movimentos WHERE clinica_id = ? ORDER BY data ASC, criado_em ASC'
          ).bind(cid).all();

      // Lançamentos com solicitação de edição aguardando a Administração (etiqueta no Mapa)
      const { results: edicoesPend } = isProf
        ? { results: [] }
        : await env.DB.prepare(
            "SELECT registro_id FROM solicitacoes_edicao WHERE clinica_id = ? AND tipo = 'atendimento' AND status = 'pendente'"
          ).bind(cid).all();

      return responderJson(request, {
        status: 'ok',
        data_servidor: dataHojeBrasilia(),
        edicoes_pendentes: (edicoesPend || []).map((e) => e.registro_id),
        clinica,
        usuarios,
        especialidades,
        taxas,
        categoriasSaida,
        atendimentos,
        saidas,
        pagamentos,
        caixaMovimentos
      });
    }

    // 5. ATENDIMENTOS (MAPA DIÁRIO) — COM PACIENTE OBRIGATÓRIO, EXCEÇÃO ORTO E RETROATIVO
    if (path === '/atendimentos' && request.method === 'POST') {
      if (sessao.perfil === 'Profissional') {
        return responderJson(request, { erro: 'Perfil Profissional não pode lançar atendimentos financeiros.' }, 403);
      }
      const b = await request.json().catch(() => null);
      if (!dataValida(b?.data)) {
        return responderJson(request, { erro: 'Informe uma data válida para o lançamento.' }, 400);
      }

      const hoje = dataHojeBrasilia();
      const isRetroativo = String(b.data) < hoje;
      if (isRetroativo && !String(b.justificativaRetroativa || '').trim()) {
        return responderJson(request, { erro: 'Lançamentos com data retroativa exigem uma justificativa obrigatória.' }, 400);
      }

      const calc = await calcularAtendimentoServidor(env, cid, b);
      if (calc.erro) return responderJson(request, { erro: calc.erro }, calc.status);
      const d = calc.dados;

      const statusAprovacao = isRetroativo ? 'pendente' : 'aprovado';
      const id = crypto.randomUUID();

      await env.DB.prepare(
        `INSERT INTO atendimentos (
          id, clinica_id, paciente_id, paciente_nome, data, procedimento, especialidade_nome,
          forma_pagamento_id, forma_pagamento_nome, taxa_aplicada, perc_venda, perc_especialidade,
          valor_pago, valor_final, dentista_venda_id, comissao_venda, dentista_exec_id,
          valor_exec_bruto, valor_exec_liquido, valor_lab, comissao_exec, comissao_total,
          status_aprovacao, justificativa_retroativa, criado_por_usuario_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id, cid, d.paciente_id, d.paciente_nome, b.data, d.procedimento, d.especialidade_nome,
        d.forma_pagamento_id, d.forma_pagamento_nome, d.taxa_aplicada, d.perc_venda, d.perc_especialidade,
        d.valor_pago, d.valor_final, d.dentista_venda_id, d.comissao_venda, d.dentista_exec_id,
        d.valor_exec_bruto, d.valor_exec_liquido, d.valor_lab, d.comissao_exec, d.comissao_total,
        statusAprovacao, isRetroativo ? String(b.justificativaRetroativa).trim() : null, sessao.usuario_id
      ).run();

      if (isRetroativo) {
        await registrarLog(env, cid, sessao.usuario_id, 'ATENDIMENTO_RETROATIVO', `ID ${id} data ${b.data}: ${b.justificativaRetroativa}`);
      }

      return responderJson(request, {
        status: 'ok',
        id,
        status_aprovacao: statusAprovacao,
        valorFinal: d.valor_final,
        comissaoVenda: d.comissao_venda,
        valorExecLiquido: d.valor_exec_liquido,
        comissaoExec: d.comissao_exec,
        comissaoTotal: d.comissao_total
      }, 201);
    }

    // 5B. EDITAR LANÇAMENTO DO MAPA
    //  • Administração: aplica direto.
    //  • Recepção: cria solicitação que só é aplicada após aprovação da Administração.
    //  • Profissional: sem permissão.
    const matchEditAtend = path.match(/^\/atendimentos\/([^/]+)$/);
    if (matchEditAtend && request.method === 'PUT') {
      if (sessao.perfil !== 'Administração' && sessao.perfil !== 'Recepção') {
        return responderJson(request, { erro: 'Sem permissão para editar lançamentos.' }, 403);
      }
      const atendId = matchEditAtend[1];
      const atual = await env.DB.prepare('SELECT * FROM atendimentos WHERE id = ? AND clinica_id = ?')
        .bind(atendId, cid).first();
      if (!atual) return responderJson(request, { erro: 'Lançamento não encontrado.' }, 404);
      if ((atual.status_aprovacao || 'aprovado') !== 'aprovado') {
        return responderJson(request, { erro: 'Este lançamento ainda aguarda aprovação de retroativo e não pode ser editado.' }, 409);
      }

      const b = await request.json().catch(() => null);
      const calc = await calcularAtendimentoServidor(env, cid, b);
      if (calc.erro) return responderJson(request, { erro: calc.erro }, calc.status);

      if (sessao.perfil === 'Administração') {
        await aplicarEdicaoAtendimento(env, cid, atendId, calc.dados);
        await registrarLog(env, cid, sessao.usuario_id, 'EDICAO_ATENDIMENTO',
          JSON.stringify({ id: atendId, antes: snapshotAtendimento(atual), depois: calc.dados }));
        return responderJson(request, { status: 'ok', modo: 'aplicado' });
      }

      const motivo = String(b?.motivo || '').trim();
      if (!motivo) return responderJson(request, { erro: 'Informe o motivo da alteração para a Administração.' }, 400);

      const pendente = await env.DB.prepare(
        "SELECT id FROM solicitacoes_edicao WHERE clinica_id = ? AND tipo = 'atendimento' AND registro_id = ? AND status = 'pendente'"
      ).bind(cid, atendId).first();
      if (pendente) {
        return responderJson(request, { erro: 'Já existe uma solicitação de edição pendente para este lançamento.' }, 409);
      }

      const solicId = crypto.randomUUID();
      // Guarda o pedido ORIGINAL: os valores são recalculados de novo no momento da aprovação
      const pedido = {
        pacienteId: b.pacienteId, procedimento: b.procedimento, espNome: b.espNome, formaId: b.formaId,
        dentistaVendaId: b.dentistaVendaId, dentistaExecId: b.dentistaExecId,
        valorPago: b.valorPago, valorExecBruto: b.valorExecBruto, valorLab: b.valorLab
      };
      await env.DB.prepare(
        `INSERT INTO solicitacoes_edicao
          (id, clinica_id, tipo, registro_id, dados_json, previa_json, dados_anteriores_json, motivo, status, solicitado_por_usuario_id)
         VALUES (?, ?, 'atendimento', ?, ?, ?, ?, ?, 'pendente', ?)`
      ).bind(
        solicId, cid, atendId, JSON.stringify(pedido), JSON.stringify(calc.dados),
        JSON.stringify(snapshotAtendimento(atual)), motivo.slice(0, 500), sessao.usuario_id
      ).run();
      await registrarLog(env, cid, sessao.usuario_id, 'SOLICITACAO_EDICAO_ATENDIMENTO', `Lançamento ${atendId}: ${motivo}`);
      return responderJson(request, { status: 'ok', modo: 'pendente', solicitacao_id: solicId }, 202);
    }

    const matchDelAtend = path.match(/^\/atendimentos\/([^/]+)$/);
    if (matchDelAtend && request.method === 'DELETE') {
      if (sessao.perfil === 'Profissional') {
        return responderJson(request, { erro: 'Sem permissão para excluir.' }, 403);
      }
      await env.DB.prepare('DELETE FROM atendimentos WHERE id = ? AND clinica_id = ?')
        .bind(matchDelAtend[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    // 6. SAÍDAS DE CAIXA — COM VALIDAÇÃO DE DATA RETROATIVA
    if (path === '/saidas' && request.method === 'POST') {
      if (sessao.perfil === 'Profissional') {
        return responderJson(request, { erro: 'Sem permissão para lançar saídas.' }, 403);
      }
      const b = await request.json().catch(() => null);
      if (!b?.data || !b?.categoria) return responderJson(request, { erro: 'Dados obrigatórios ausentes.' }, 400);

      const hoje = dataHojeBrasilia();
      // Consultório: login único, sem aba de aprovações — saída de outro dia entra aprovada
      const ehConsultorio = (await modalidadeDaClinica(env, cid)) === 'consultorio';
      const isRetroativo = String(b.data) < hoje && !ehConsultorio;
      if (isRetroativo && !String(b.justificativaRetroativa || '').trim()) {
        return responderJson(request, { erro: 'Saídas com data retroativa exigem justificativa obrigatória.' }, 400);
      }

      const statusAprovacao = isRetroativo ? 'pendente' : 'aprovado';
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO saidas (
          id, clinica_id, data, categoria, descricao_final, dentista_id, origem, valor, obs,
          status_aprovacao, justificativa_retroativa, criado_por_usuario_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id, cid, b.data, b.categoria, b.descricaoFinal,
        b.dentistaId || null, b.origem, Number(b.valor || 0), b.obs || '',
        statusAprovacao, isRetroativo ? String(b.justificativaRetroativa).trim() : null, sessao.usuario_id
      ).run();

      return responderJson(request, { status: 'ok', id, status_aprovacao: statusAprovacao }, 201);
    }

    const matchDelSaida = path.match(/^\/saidas\/([^/]+)$/);
    if (matchDelSaida && request.method === 'DELETE') {
      if (sessao.perfil === 'Profissional') {
        return responderJson(request, { erro: 'Sem permissão para excluir.' }, 403);
      }
      // Saídas lançadas automaticamente só mudam pela origem (evita repasse/salário "pago" sem saída)
      const saidaAlvo = await env.DB.prepare('SELECT vinculo_tipo FROM saidas WHERE id = ? AND clinica_id = ?')
        .bind(matchDelSaida[1], cid).first();
      if (saidaAlvo?.vinculo_tipo) {
        const onde = saidaAlvo.vinculo_tipo === 'salario'
          ? 'em Configurações › Funcionários CLT (Estornar)'
          : 'na aba Pagamento Dentista (zerando o valor pago)';
        return responderJson(request, { erro: `Esta saída foi lançada automaticamente. Para desfazer, altere ${onde}.` }, 409);
      }
      await env.DB.prepare('DELETE FROM saidas WHERE id = ? AND clinica_id = ?')
        .bind(matchDelSaida[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    // 6B. APROVAÇÃO DE LANÇAMENTOS RETROATIVOS (SOMENTE ADMINISTRAÇÃO)
    if (path === '/aprovacoes' && request.method === 'GET') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas Administração pode visualizar aprovações.' }, 403);
      }
      const { results: atendPendentes } = await env.DB.prepare(
        `SELECT a.*, u.nome AS criado_por_nome
         FROM atendimentos a LEFT JOIN usuarios u ON u.id = a.criado_por_usuario_id
         WHERE a.clinica_id = ? AND a.status_aprovacao = 'pendente' ORDER BY a.criado_em DESC`
      ).bind(cid).all();

      const { results: saidasPendentes } = await env.DB.prepare(
        `SELECT s.*, u.nome AS criado_por_nome
         FROM saidas s LEFT JOIN usuarios u ON u.id = s.criado_por_usuario_id
         WHERE s.clinica_id = ? AND s.status_aprovacao = 'pendente' ORDER BY s.criado_em DESC`
      ).bind(cid).all();

      const { results: pacPendentes } = await env.DB.prepare(
        `SELECT p.id, p.nome, p.cpf, p.motivo_exclusao, p.exclusao_solicitada_em, u.nome AS solicitado_por_nome
         FROM pacientes p LEFT JOIN usuarios u ON u.id = p.exclusao_solicitada_por
         WHERE p.clinica_id = ? AND p.status_exclusao = 'pendente' ORDER BY p.exclusao_solicitada_em DESC`
      ).bind(cid).all();

      const { results: edicoesPendentes } = await env.DB.prepare(
        `SELECT s.id, s.registro_id, s.previa_json, s.dados_anteriores_json, s.motivo, s.criado_em,
                u.nome AS solicitado_por_nome, a.data AS atendimento_data
         FROM solicitacoes_edicao s
         LEFT JOIN usuarios u ON u.id = s.solicitado_por_usuario_id
         LEFT JOIN atendimentos a ON a.id = s.registro_id AND a.clinica_id = s.clinica_id
         WHERE s.clinica_id = ? AND s.tipo = 'atendimento' AND s.status = 'pendente' ORDER BY s.criado_em DESC`
      ).bind(cid).all();

      return responderJson(request, {
        status: 'ok', atendimentos: atendPendentes, saidas: saidasPendentes, pacientes: pacPendentes, edicoes: edicoesPendentes
      });
    }

    const matchAprovEdicao = path.match(/^\/aprovacoes\/edicao\/([^/]+)$/);
    if (matchAprovEdicao && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas Administração pode aprovar ou rejeitar edições.' }, 403);
      }
      const b = await request.json().catch(() => null);
      const decisao = b?.decisao === 'aprovado' ? 'aprovado' : b?.decisao === 'rejeitado' ? 'rejeitado' : null;
      if (!decisao) return responderJson(request, { erro: 'Informe decisao: aprovado ou rejeitado.' }, 400);

      const solic = await env.DB.prepare(
        "SELECT * FROM solicitacoes_edicao WHERE id = ? AND clinica_id = ? AND status = 'pendente'"
      ).bind(matchAprovEdicao[1], cid).first();
      if (!solic) return responderJson(request, { erro: 'Solicitação não encontrada ou já decidida.' }, 404);

      if (decisao === 'aprovado') {
        const atual = await env.DB.prepare('SELECT * FROM atendimentos WHERE id = ? AND clinica_id = ?')
          .bind(solic.registro_id, cid).first();
        if (!atual) {
          await env.DB.prepare(
            "UPDATE solicitacoes_edicao SET status = 'rejeitado', decidido_por_usuario_id = ?, decidido_em = datetime('now') WHERE id = ?"
          ).bind(sessao.usuario_id, solic.id).run();
          return responderJson(request, { erro: 'O lançamento foi excluído; a solicitação foi encerrada.' }, 409);
        }
        const calc = await calcularAtendimentoServidor(env, cid, JSON.parse(solic.dados_json || '{}'));
        if (calc.erro) return responderJson(request, { erro: `Não foi possível aplicar: ${calc.erro}` }, calc.status);
        await aplicarEdicaoAtendimento(env, cid, solic.registro_id, calc.dados);
        await registrarLog(env, cid, sessao.usuario_id, 'EDICAO_ATENDIMENTO_APROVADA',
          JSON.stringify({ id: solic.registro_id, solicitacao: solic.id, antes: snapshotAtendimento(atual), depois: calc.dados }));
      } else {
        await registrarLog(env, cid, sessao.usuario_id, 'EDICAO_ATENDIMENTO_REJEITADA', `Solicitação ${solic.id}`);
      }
      await env.DB.prepare(
        "UPDATE solicitacoes_edicao SET status = ?, decidido_por_usuario_id = ?, decidido_em = datetime('now') WHERE id = ?"
      ).bind(decisao, sessao.usuario_id, solic.id).run();
      return responderJson(request, { status: 'ok', decisao });
    }

    const matchAprovPac = path.match(/^\/aprovacoes\/paciente\/([^/]+)$/);
    if (matchAprovPac && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas Administração pode aprovar ou rejeitar exclusão de pacientes.' }, 403);
      }
      const pacId = matchAprovPac[1];
      const b = await request.json().catch(() => null);
      const decisao = b?.decisao === 'aprovado' ? 'aprovado' : b?.decisao === 'rejeitado' ? 'rejeitado' : null;
      if (!decisao) return responderJson(request, { erro: 'Informe decisao: aprovado ou rejeitado.' }, 400);

      if (decisao === 'aprovado') {
        const { results: docs } = await env.DB.prepare(
          'SELECT r2_key FROM documentos WHERE paciente_id = ? AND clinica_id = ?'
        ).bind(pacId, cid).all();
        for (const d of docs || []) {
          if (d.r2_key) await env.ARQUIVOS.delete(d.r2_key).catch(() => {});
        }
        await env.DB.prepare('DELETE FROM agendamentos WHERE paciente_id = ? AND clinica_id = ?').bind(pacId, cid).run();
        await env.DB.prepare('DELETE FROM pacientes WHERE id = ? AND clinica_id = ?').bind(pacId, cid).run();
        await registrarLog(env, cid, sessao.usuario_id, 'EXCLUSAO_PACIENTE_APROVADA', `Paciente ${pacId}`);
      } else {
        await env.DB.prepare(
          "UPDATE pacientes SET status_exclusao = 'ativo', motivo_exclusao = NULL, exclusao_solicitada_por = NULL, exclusao_solicitada_em = NULL WHERE id = ? AND clinica_id = ?"
        ).bind(pacId, cid).run();
        await registrarLog(env, cid, sessao.usuario_id, 'EXCLUSAO_PACIENTE_REJEITADA', `Paciente ${pacId}`);
      }
      return responderJson(request, { status: 'ok', decisao });
    }

    const matchAprov = path.match(/^\/aprovacoes\/(atendimento|saida)\/([^/]+)$/);
    if (matchAprov && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas Administração pode aprovar ou rejeitar.' }, 403);
      }
      const tipo = matchAprov[1];
      const itemId = matchAprov[2];
      const b = await request.json().catch(() => null);
      const decisao = b?.decisao === 'aprovado' ? 'aprovado' : b?.decisao === 'rejeitado' ? 'rejeitado' : null;
      if (!decisao) return responderJson(request, { erro: 'Informe decisao: aprovado ou rejeitado.' }, 400);

      const tabela = tipo === 'atendimento' ? 'atendimentos' : 'saidas';
      await env.DB.prepare(
        `UPDATE ${tabela} SET status_aprovacao = ?, aprovado_por_usuario_id = ?, aprovado_em = datetime('now')
         WHERE id = ? AND clinica_id = ?`
      ).bind(decisao, sessao.usuario_id, itemId, cid).run();

      await registrarLog(env, cid, sessao.usuario_id, `RETROATIVO_${decisao.toUpperCase()}`, `${tipo} ${itemId}`);
      return responderJson(request, { status: 'ok', decisao });
    }

    // 7. PAGAMENTO DENTISTA
    if (path === '/pagamentos' && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas Administração pode registrar pagamentos.' }, 403);
      }
      const b = await request.json().catch(() => null);
      // O valor pode cobrir o saldo acumulado de dias anteriores (transporte de saldo),
      // por isso não é limitado à produção do dia; apenas valores inválidos são recusados.
      const valorPagoDent = Number(b?.valorPago);
      if (!b?.data || !b?.dentistaId || !Number.isFinite(valorPagoDent) || valorPagoDent < 0) {
        return responderJson(request, { erro: 'Informe data, dentista e um valor pago válido (não negativo).' }, 400);
      }
      if (!RE_DATA.test(String(b.data))) {
        return responderJson(request, { erro: 'Data inválida.' }, 400);
      }
      const valorDent = arred2(valorPagoDent);
      const formaDent = valorDent > 0 ? String(b.formaPagamento || '') : null;
      if (valorDent > 0 && !FORMAS_PAGAMENTO_SAIDA.includes(formaDent)) {
        return responderJson(request, { erro: `Informe a forma de pagamento (${FORMAS_PAGAMENTO_SAIDA.join(', ')}).` }, 400);
      }
      const dentista = await env.DB.prepare(
        "SELECT id, nome FROM usuarios WHERE id = ? AND clinica_id = ? AND perfil = 'Profissional'"
      ).bind(b.dentistaId, cid).first();
      if (!dentista) return responderJson(request, { erro: 'Dentista não encontrado.' }, 404);

      // Um pagamento por dentista/dia ↔ uma saída vinculada. Tudo num batch (transação):
      // gravar de novo o mesmo dia substitui a saída anterior, nunca duplica; valor 0 remove.
      const vinculoId = `${b.data}_${b.dentistaId}`;
      const operacoes = [
        env.DB.prepare(
          `INSERT INTO pagamentos_dentistas (id, clinica_id, data, dentista_id, valor_pago, forma_pagamento)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(clinica_id, data, dentista_id)
           DO UPDATE SET valor_pago = excluded.valor_pago, forma_pagamento = excluded.forma_pagamento, atualizado_em = datetime('now')`
        ).bind(crypto.randomUUID(), cid, b.data, b.dentistaId, valorDent, formaDent),
        env.DB.prepare(
          "DELETE FROM saidas WHERE clinica_id = ? AND vinculo_tipo = 'pagamento_dentista' AND vinculo_id = ?"
        ).bind(cid, vinculoId)
      ];
      let saidaId = null;
      if (valorDent > 0) {
        saidaId = crypto.randomUUID();
        operacoes.push(env.DB.prepare(
          `INSERT INTO saidas (
            id, clinica_id, data, categoria, descricao_final, dentista_id, origem, valor, obs,
            status_aprovacao, criado_por_usuario_id, aprovado_por_usuario_id, aprovado_em, vinculo_tipo, vinculo_id
          ) VALUES (?, ?, ?, 'PAG. DENTISTAS', ?, NULL, ?, ?, ?, 'aprovado', ?, ?, datetime('now'), 'pagamento_dentista', ?)`
        ).bind(
          saidaId, cid, b.data, `Repasse dentista — ${dentista.nome}`, origemPorForma(formaDent), valorDent,
          `Pago via ${formaDent} (lançado automaticamente pelo Pagamento Dentista)`,
          sessao.usuario_id, sessao.usuario_id, vinculoId
        ));
      }
      await env.DB.batch(operacoes);
      await registrarLog(env, cid, sessao.usuario_id, 'PAGAMENTO_DENTISTA',
        JSON.stringify({ data: b.data, dentista: dentista.nome, valor: valorDent, forma: formaDent }));
      return responderJson(request, { status: 'ok', saida_id: saidaId, forma_pagamento: formaDent });
    }

    // 7B. GAVETA — MOVIMENTOS (ABERTURA / SUPRIMENTO / SANGRIA) — SOMENTE ADMINISTRAÇÃO
    if (path === '/caixa/movimentos' && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas Administração pode movimentar a gaveta.' }, 403);
      }
      const b = await request.json().catch(() => null);
      const tipo = String(b?.tipo || '');
      const valor = arred2(b?.valor);
      if (!['abertura', 'suprimento', 'sangria'].includes(tipo)) {
        return responderJson(request, { erro: 'Tipo inválido (abertura, suprimento ou sangria).' }, 400);
      }
      if (!RE_DATA.test(String(b?.data || ''))) return responderJson(request, { erro: 'Data inválida.' }, 400);
      if (!Number.isFinite(valor) || valor < 0 || (tipo !== 'abertura' && valor === 0)) {
        return responderJson(request, { erro: 'Informe um valor válido.' }, 400);
      }
      const id = crypto.randomUUID();
      await env.DB.prepare(
        'INSERT INTO caixa_movimentos (id, clinica_id, data, tipo, valor, descricao, criado_por_usuario_id) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(id, cid, b.data, tipo, valor, String(b.descricao || '').trim().slice(0, 200), sessao.usuario_id).run();
      await registrarLog(env, cid, sessao.usuario_id, 'GAVETA_MOVIMENTO', JSON.stringify({ data: b.data, tipo, valor }));
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchCaixaMov = path.match(/^\/caixa\/movimentos\/([^/]+)$/);
    if (matchCaixaMov && request.method === 'DELETE') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas Administração pode movimentar a gaveta.' }, 403);
      }
      const mov = await env.DB.prepare('SELECT * FROM caixa_movimentos WHERE id = ? AND clinica_id = ?')
        .bind(matchCaixaMov[1], cid).first();
      if (!mov) return responderJson(request, { erro: 'Movimento não encontrado.' }, 404);
      await env.DB.prepare('DELETE FROM caixa_movimentos WHERE id = ? AND clinica_id = ?').bind(mov.id, cid).run();
      await registrarLog(env, cid, sessao.usuario_id, 'GAVETA_MOVIMENTO_EXCLUIDO',
        JSON.stringify({ data: mov.data, tipo: mov.tipo, valor: mov.valor }));
      return responderJson(request, { status: 'ok' });
    }

    // 7C. FECHAMENTO POR PERÍODO (DATA INICIAL E FINAL) — SOMENTE ADMINISTRAÇÃO
    if (path === '/fechamento' && request.method === 'GET') {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas Administração pode consultar o fechamento.' }, 403);
      }
      const inicio = url.searchParams.get('inicio') || '';
      const fim = url.searchParams.get('fim') || '';
      if (!RE_DATA.test(inicio) || !RE_DATA.test(fim) || inicio > fim) {
        return responderJson(request, { erro: 'Informe data inicial e final válidas (inicial ≤ final).' }, 400);
      }
      const aprovado = "COALESCE(status_aprovacao, 'aprovado') = 'aprovado'";

      const [resTotais, resModalidades, resVenda, resExec, resDescontos, resPagos, resSaidas] = await env.DB.batch([
        env.DB.prepare(
          `SELECT COUNT(*) AS atendimentos, COALESCE(SUM(valor_pago), 0) AS bruto, COALESCE(SUM(valor_final), 0) AS liquido,
                  COALESCE(SUM(valor_lab), 0) AS lab, COALESCE(SUM(comissao_total), 0) AS comissoes
           FROM atendimentos WHERE clinica_id = ? AND data BETWEEN ? AND ? AND ${aprovado}`
        ).bind(cid, inicio, fim),
        env.DB.prepare(
          `SELECT forma_pagamento_id AS id, forma_pagamento_nome AS nome, COUNT(*) AS qtd,
                  COALESCE(SUM(valor_pago), 0) AS bruto, COALESCE(SUM(valor_final), 0) AS liquido
           FROM atendimentos WHERE clinica_id = ? AND data BETWEEN ? AND ? AND ${aprovado}
           GROUP BY forma_pagamento_id, forma_pagamento_nome ORDER BY bruto DESC`
        ).bind(cid, inicio, fim),
        env.DB.prepare(
          `SELECT dentista_venda_id AS dentista_id, COALESCE(SUM(valor_final), 0) AS vendido, COALESCE(SUM(comissao_venda), 0) AS comissao
           FROM atendimentos WHERE clinica_id = ? AND data BETWEEN ? AND ? AND ${aprovado} GROUP BY dentista_venda_id`
        ).bind(cid, inicio, fim),
        env.DB.prepare(
          `SELECT dentista_exec_id AS dentista_id, COUNT(*) AS qtd, COALESCE(SUM(comissao_exec), 0) AS comissao
           FROM atendimentos WHERE clinica_id = ? AND data BETWEEN ? AND ? AND ${aprovado} GROUP BY dentista_exec_id`
        ).bind(cid, inicio, fim),
        env.DB.prepare(
          `SELECT dentista_id, COALESCE(SUM(valor), 0) AS descontos FROM saidas
           WHERE clinica_id = ? AND data BETWEEN ? AND ? AND ${aprovado} AND dentista_id IS NOT NULL AND vinculo_tipo IS NULL
           GROUP BY dentista_id`
        ).bind(cid, inicio, fim),
        env.DB.prepare(
          `SELECT dentista_id, COALESCE(SUM(valor_pago), 0) AS pago FROM pagamentos_dentistas
           WHERE clinica_id = ? AND data BETWEEN ? AND ? GROUP BY dentista_id`
        ).bind(cid, inicio, fim),
        env.DB.prepare(
          `SELECT id, data, categoria, descricao_final, dentista_id, origem, valor, obs, vinculo_tipo
           FROM saidas WHERE clinica_id = ? AND data BETWEEN ? AND ? AND ${aprovado}
           ORDER BY data ASC, criado_em ASC`
        ).bind(cid, inicio, fim)
      ]);

      const { results: usuariosClinica } = await env.DB.prepare(
        `SELECT id, nome FROM usuarios WHERE clinica_id = ? AND ${SQL_USUARIO_PROFISSIONAL}`
      ).bind(cid).all();
      const nomes = Object.fromEntries((usuariosClinica || []).map((u) => [u.id, u.nome]));

      const porDentista = {};
      const dent = (id) => {
        if (!id || id === 'AUSENTE') return null;
        if (!porDentista[id]) {
          porDentista[id] = { dentista_id: id, nome: nomes[id] || 'Removido', vendido: 0, comissao_venda: 0, comissao_exec: 0, atendimentos_exec: 0, descontos: 0, pago: 0 };
        }
        return porDentista[id];
      };
      (resVenda.results || []).forEach((r) => { const d = dent(r.dentista_id); if (d) { d.vendido = r.vendido; d.comissao_venda = r.comissao; } });
      (resExec.results || []).forEach((r) => { const d = dent(r.dentista_id); if (d) { d.comissao_exec = r.comissao; d.atendimentos_exec = r.qtd; } });
      (resDescontos.results || []).forEach((r) => { const d = dent(r.dentista_id); if (d) d.descontos = r.descontos; });
      (resPagos.results || []).forEach((r) => { const d = dent(r.dentista_id); if (d) d.pago = r.pago; });
      const dentistas = Object.values(porDentista).map((d) => ({
        ...d,
        producao: arred2(d.comissao_venda + d.comissao_exec),
        liquido: arred2(d.comissao_venda + d.comissao_exec - d.descontos)
      })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

      const saidas = (resSaidas.results || []).map((s) => ({ ...s, dentista_nome: s.dentista_id ? nomes[s.dentista_id] || 'Removido' : null }));
      const saidasCaixa = saidas.filter((s) => s.origem !== 'Desconto Produção');
      const porCategoria = {};
      saidasCaixa.forEach((s) => { porCategoria[s.categoria] = arred2((porCategoria[s.categoria] || 0) + Number(s.valor || 0)); });

      const totais = resTotais.results?.[0] || {};
      const totalSaidas = arred2(saidasCaixa.reduce((t, s) => t + Number(s.valor || 0), 0));
      return responderJson(request, {
        status: 'ok',
        inicio,
        fim,
        faturamento: {
          atendimentos: totais.atendimentos || 0,
          bruto: arred2(totais.bruto),
          liquido: arred2(totais.liquido),
          taxas: arred2((totais.bruto || 0) - (totais.liquido || 0)),
          lab: arred2(totais.lab),
          comissoes: arred2(totais.comissoes)
        },
        modalidades: resModalidades.results || [],
        dentistas,
        saidas: {
          total: totalSaidas,
          descontos_producao: arred2(saidas.filter((s) => s.origem === 'Desconto Produção').reduce((t, s) => t + Number(s.valor || 0), 0)),
          por_categoria: Object.entries(porCategoria).map(([categoria, total]) => ({ categoria, total })).sort((a, b) => b.total - a.total),
          itens: saidas
        },
        resultado: arred2((totais.liquido || 0) - totalSaidas)
      });
    }

    // 7D. FUNCIONÁRIOS CLT + PAGAMENTO DE SALÁRIO (LANÇA EM SAÍDAS) — SOMENTE ADMINISTRAÇÃO
    if (path.startsWith('/funcionarios') && sessao.perfil !== 'Administração') {
      return responderJson(request, { erro: 'Apenas Administração pode gerenciar funcionários.' }, 403);
    }

    const lerFuncionario = (b) => {
      const nome = String(b?.nome || '').trim();
      const cpfNorm = normalizarCPF(b?.cpf);
      const salario = arred2(b?.salario);
      const dia = b?.diaPagamento === null || b?.diaPagamento === '' || b?.diaPagamento === undefined ? null : Number(b.diaPagamento);
      if (!nome) return { erro: 'Informe o nome do funcionário.' };
      if (cpfNorm && !cpfValido(cpfNorm)) return { erro: 'CPF inválido.' };
      if (!Number.isFinite(salario) || salario <= 0) return { erro: 'Informe um salário válido.' };
      if (dia !== null && (!Number.isInteger(dia) || dia < 1 || dia > 31)) return { erro: 'Dia de pagamento deve ser de 1 a 31 (ou vazio para 5º dia útil).' };
      return { dados: { nome, cpf: cpfNorm ? formatarCPF(cpfNorm) : null, cpfNorm: cpfNorm || null, salario, dia } };
    };

    if (path === '/funcionarios' && request.method === 'GET') {
      const { results: funcionarios } = await env.DB.prepare(
        'SELECT id, nome, cpf, salario, dia_pagamento, criado_em FROM funcionarios WHERE clinica_id = ? AND ativo = 1 ORDER BY nome ASC'
      ).bind(cid).all();
      const { results: pagamentos } = await env.DB.prepare(
        `SELECT p.id, p.funcionario_id, p.competencia, p.valor, p.data_pagamento, p.forma_pagamento
         FROM pagamentos_funcionarios p JOIN funcionarios f ON f.id = p.funcionario_id AND f.clinica_id = p.clinica_id
         WHERE p.clinica_id = ? AND f.ativo = 1 ORDER BY p.competencia DESC`
      ).bind(cid).all();
      return responderJson(request, { status: 'ok', data_servidor: dataHojeBrasilia(), funcionarios, pagamentos });
    }

    if (path === '/funcionarios' && request.method === 'POST') {
      const lido = lerFuncionario(await request.json().catch(() => null));
      if (lido.erro) return responderJson(request, { erro: lido.erro }, 400);
      const f = lido.dados;
      const id = crypto.randomUUID();
      try {
        await env.DB.prepare(
          'INSERT INTO funcionarios (id, clinica_id, nome, cpf, cpf_normalizado, salario, dia_pagamento) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).bind(id, cid, f.nome, f.cpf, f.cpfNorm, f.salario, f.dia).run();
      } catch (e) {
        if (String(e?.message || '').includes('UNIQUE')) return responderJson(request, { erro: 'Já existe um funcionário ativo com este CPF.' }, 409);
        throw e;
      }
      await registrarLog(env, cid, sessao.usuario_id, 'FUNCIONARIO_CRIADO', f.nome);
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchFunc = path.match(/^\/funcionarios\/([^/]+)$/);
    if (matchFunc && (request.method === 'PUT' || request.method === 'DELETE')) {
      const atual = await env.DB.prepare('SELECT * FROM funcionarios WHERE id = ? AND clinica_id = ? AND ativo = 1')
        .bind(matchFunc[1], cid).first();
      if (!atual) return responderJson(request, { erro: 'Funcionário não encontrado.' }, 404);

      if (request.method === 'DELETE') {
        // Desativa (mantém o histórico de salários pagos e as saídas já lançadas)
        await env.DB.prepare("UPDATE funcionarios SET ativo = 0, atualizado_em = datetime('now') WHERE id = ? AND clinica_id = ?")
          .bind(atual.id, cid).run();
        await registrarLog(env, cid, sessao.usuario_id, 'FUNCIONARIO_DESATIVADO', atual.nome);
        return responderJson(request, { status: 'ok' });
      }

      const lido = lerFuncionario(await request.json().catch(() => null));
      if (lido.erro) return responderJson(request, { erro: lido.erro }, 400);
      const f = lido.dados;
      try {
        await env.DB.prepare(
          "UPDATE funcionarios SET nome = ?, cpf = ?, cpf_normalizado = ?, salario = ?, dia_pagamento = ?, atualizado_em = datetime('now') WHERE id = ? AND clinica_id = ?"
        ).bind(f.nome, f.cpf, f.cpfNorm, f.salario, f.dia, atual.id, cid).run();
      } catch (e) {
        if (String(e?.message || '').includes('UNIQUE')) return responderJson(request, { erro: 'Já existe um funcionário ativo com este CPF.' }, 409);
        throw e;
      }
      await registrarLog(env, cid, sessao.usuario_id, 'FUNCIONARIO_EDITADO', f.nome);
      return responderJson(request, { status: 'ok' });
    }

    const matchPagarFunc = path.match(/^\/funcionarios\/([^/]+)\/pagar$/);
    if (matchPagarFunc && request.method === 'POST') {
      const func = await env.DB.prepare('SELECT * FROM funcionarios WHERE id = ? AND clinica_id = ? AND ativo = 1')
        .bind(matchPagarFunc[1], cid).first();
      if (!func) return responderJson(request, { erro: 'Funcionário não encontrado.' }, 404);
      const b = await request.json().catch(() => null);
      const competencia = String(b?.competencia || '');
      const dataPag = String(b?.data || dataHojeBrasilia());
      const forma = String(b?.formaPagamento || '');
      const valor = arred2(b?.valor ?? func.salario);
      if (!RE_COMPETENCIA.test(competencia)) return responderJson(request, { erro: 'Competência inválida (AAAA-MM).' }, 400);
      if (!RE_DATA.test(dataPag)) return responderJson(request, { erro: 'Data de pagamento inválida.' }, 400);
      if (!FORMAS_PAGAMENTO_SAIDA.includes(forma)) {
        return responderJson(request, { erro: `Informe a forma de pagamento (${FORMAS_PAGAMENTO_SAIDA.join(', ')}).` }, 400);
      }
      if (!Number.isFinite(valor) || valor <= 0) return responderJson(request, { erro: 'Valor inválido.' }, 400);

      const jaPago = await env.DB.prepare(
        'SELECT data_pagamento FROM pagamentos_funcionarios WHERE clinica_id = ? AND funcionario_id = ? AND competencia = ?'
      ).bind(cid, func.id, competencia).first();
      if (jaPago) {
        return responderJson(request, { erro: `O salário de ${competencia.slice(5)}/${competencia.slice(0, 4)} já foi pago em ${jaPago.data_pagamento.split('-').reverse().join('/')}.` }, 409);
      }

      const pagId = crypto.randomUUID();
      const saidaId = crypto.randomUUID();
      const compBR = `${competencia.slice(5)}/${competencia.slice(0, 4)}`;
      try {
        // Batch = transação: o UNIQUE (funcionário + competência) barra clique duplo — e aí a saída também não entra.
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO pagamentos_funcionarios (id, clinica_id, funcionario_id, competencia, valor, data_pagamento, forma_pagamento, saida_id, pago_por_usuario_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(pagId, cid, func.id, competencia, valor, dataPag, forma, saidaId, sessao.usuario_id),
          env.DB.prepare(
            `INSERT INTO saidas (
              id, clinica_id, data, categoria, descricao_final, dentista_id, origem, valor, obs,
              status_aprovacao, criado_por_usuario_id, aprovado_por_usuario_id, aprovado_em, vinculo_tipo, vinculo_id
            ) VALUES (?, ?, ?, 'SALÁRIOS', ?, NULL, ?, ?, ?, 'aprovado', ?, ?, datetime('now'), 'salario', ?)`
          ).bind(
            saidaId, cid, dataPag, `Salário — ${func.nome} — competência ${compBR}`, origemPorForma(forma), valor,
            `Pago via ${forma} (lançado automaticamente por Funcionários CLT)`, sessao.usuario_id, sessao.usuario_id, pagId
          )
        ]);
      } catch (e) {
        if (String(e?.message || '').includes('UNIQUE')) return responderJson(request, { erro: `O salário de ${compBR} já foi pago.` }, 409);
        throw e;
      }
      await registrarLog(env, cid, sessao.usuario_id, 'SALARIO_PAGO', JSON.stringify({ funcionario: func.nome, competencia, valor, forma }));
      return responderJson(request, { status: 'ok', id: pagId, saida_id: saidaId }, 201);
    }

    const matchEstornoFunc = path.match(/^\/funcionarios\/([^/]+)\/pagamentos\/(\d{4}-\d{2})$/);
    if (matchEstornoFunc && request.method === 'DELETE') {
      const pag = await env.DB.prepare(
        'SELECT p.*, f.nome FROM pagamentos_funcionarios p JOIN funcionarios f ON f.id = p.funcionario_id WHERE p.clinica_id = ? AND p.funcionario_id = ? AND p.competencia = ?'
      ).bind(cid, matchEstornoFunc[1], matchEstornoFunc[2]).first();
      if (!pag) return responderJson(request, { erro: 'Pagamento não encontrado.' }, 404);
      await env.DB.batch([
        env.DB.prepare("DELETE FROM saidas WHERE clinica_id = ? AND vinculo_tipo = 'salario' AND vinculo_id = ?").bind(cid, pag.id),
        env.DB.prepare('DELETE FROM pagamentos_funcionarios WHERE id = ? AND clinica_id = ?').bind(pag.id, cid)
      ]);
      await registrarLog(env, cid, sessao.usuario_id, 'SALARIO_ESTORNADO', JSON.stringify({ funcionario: pag.nome, competencia: pag.competencia, valor: pag.valor }));
      return responderJson(request, { status: 'ok' });
    }

    // 8. CONFIGURAÇÕES DA CLÍNICA, LOGO (R2) E USUÁRIOS
    if (path === '/config/clinica' && request.method === 'PUT') {
      if (sessao.perfil !== 'Administração') return responderJson(request, { erro: 'Acesso negado.' }, 403);
      const b = await request.json().catch(() => null);
      if (!b) return responderJson(request, { erro: 'Dados inválidos.' }, 400);
      const txt = (v, max = 200) => (v === undefined || v === null ? null : String(v).trim().slice(0, max));
      await env.DB.prepare(
        `UPDATE clinicas SET nome=?, razao_social=?, cnpj=?, cro=?, telefone=?, email=?, endereco=?,
         percentual_venda=COALESCE(?, percentual_venda),
         profissional_nome=COALESCE(?, profissional_nome),
         profissional_especialidade=COALESCE(?, profissional_especialidade),
         atualizado_em=datetime('now') WHERE id=?`
      ).bind(
        b.nome || '', b.razaoSocial || '', b.cnpj || '', b.cro || '',
        b.telefone || '', b.email || '', b.endereco || '',
        b.percentualVenda !== undefined ? Number(b.percentualVenda) : null,
        txt(b.profissionalNome, 160), txt(b.profissionalEspecialidade, 160),
        cid
      ).run();
      return responderJson(request, { status: 'ok' });
    }

    if (path === '/config/logo' && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') return responderJson(request, { erro: 'Apenas Administração pode alterar a logo.' }, 403);
      const formData = await request.formData();
      const arquivo = formData.get('logo');
      if (!arquivo || typeof arquivo === 'string') return responderJson(request, { erro: 'Envie uma imagem no campo logo.' }, 400);

      const ext = MIME_LOGO_PERMITIDOS[arquivo.type];
      if (!ext) return responderJson(request, { erro: 'Formato inválido. Use JPG, PNG ou WEBP.' }, 400);
      if (arquivo.size > TAMANHO_MAX_LOGO_BYTES) return responderJson(request, { erro: 'A logo deve ter no máximo 2 MB.' }, 400);

      const r2Key = `${cid}/branding/logo.${ext}`;
      await env.ARQUIVOS.put(r2Key, await arquivo.arrayBuffer(), {
        httpMetadata: { contentType: arquivo.type }
      });

      await env.DB.prepare("UPDATE clinicas SET logo_r2_key = ?, atualizado_em = datetime('now') WHERE id = ?")
        .bind(r2Key, cid).run();

      return responderJson(request, { status: 'ok', logo_r2_key: r2Key });
    }

    if (path === '/config/logo' && request.method === 'GET') {
      const clinica = await env.DB.prepare('SELECT logo_r2_key FROM clinicas WHERE id = ?').bind(cid).first();
      if (!clinica?.logo_r2_key) return responderJson(request, { erro: 'Logo não cadastrada.' }, 404);
      const obj = await env.ARQUIVOS.get(clinica.logo_r2_key);
      if (!obj) return responderJson(request, { erro: 'Arquivo de logo ausente no R2.' }, 404);
      return new Response(obj.body, {
        status: 200,
        headers: obterHeadersCors(request, obj.httpMetadata?.contentType || 'image/png')
      });
    }

    // 8B. ESPECIALIDADES E TAXAS DA MAQUINETA EDITÁVEIS (SOMENTE ADMIN)
    if (path === '/config/especialidades' && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') return responderJson(request, { erro: 'Acesso negado.' }, 403);
      const b = await request.json().catch(() => null);
      if (!b?.nome) return responderJson(request, { erro: 'Informe o nome da especialidade.' }, 400);
      const id = crypto.randomUUID();
      await env.DB.prepare(
        'INSERT INTO especialidades (id, clinica_id, nome, percentual) VALUES (?, ?, ?, ?)'
      ).bind(id, cid, String(b.nome).trim().toUpperCase(), Math.max(0, Number(b.percentual || 0))).run();
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchEspId = path.match(/^\/config\/especialidades\/([^/]+)$/);
    if (matchEspId && request.method === 'PUT') {
      if (sessao.perfil !== 'Administração') return responderJson(request, { erro: 'Acesso negado.' }, 403);
      const b = await request.json().catch(() => null);
      await env.DB.prepare(
        'UPDATE especialidades SET percentual = ? WHERE id = ? AND clinica_id = ?'
      ).bind(Math.max(0, Number(b?.percentual || 0)), matchEspId[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    if (matchEspId && request.method === 'DELETE') {
      if (sessao.perfil !== 'Administração') return responderJson(request, { erro: 'Acesso negado.' }, 403);
      await env.DB.prepare('DELETE FROM especialidades WHERE id = ? AND clinica_id = ?')
        .bind(matchEspId[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    const matchTaxaId = path.match(/^\/config\/taxas\/([^/]+)$/);
    if (matchTaxaId && request.method === 'PUT') {
      if (sessao.perfil !== 'Administração') return responderJson(request, { erro: 'Acesso negado.' }, 403);
      const b = await request.json().catch(() => null);
      await env.DB.prepare(
        'UPDATE taxas_pagamento SET taxa = ? WHERE id = ? AND clinica_id = ?'
      ).bind(Math.max(0, Number(b?.taxa || 0)), matchTaxaId[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    if (path === '/usuarios' && request.method === 'POST') {
      if (sessao.perfil !== 'Administração') return responderJson(request, { erro: 'Acesso negado.' }, 403);
      if ((await modalidadeDaClinica(env, cid)) === 'consultorio') {
        return responderJson(request, { erro: 'O Consultório tem acesso único (login e senha do profissional). Para equipe com recepção e outros profissionais, use a modalidade Clínica.' }, 403);
      }
      const b = await request.json().catch(() => null);
      if (!b?.nome || !b?.usuario || !b?.senha || !b?.perfil) {
        return responderJson(request, { erro: 'Preencha nome, usuario, senha e perfil.' }, 400);
      }

      const usuarioNorm = b.usuario.trim().toLowerCase();
      const existente = await env.DB.prepare(
        'SELECT id, ativo FROM usuarios WHERE clinica_id = ? AND usuario = ?'
      ).bind(cid, usuarioNorm).first();

      const senhaHash = await gerarHashSenha(b.senha);

      if (existente) {
        if (Number(existente.ativo) === 1) {
          return responderJson(request, { erro: `O usuário "${usuarioNorm}" já está em uso nesta clínica.` }, 409);
        }
        await env.DB.prepare(
          'UPDATE usuarios SET nome = ?, senha_hash = ?, perfil = ?, ativo = 1 WHERE id = ? AND clinica_id = ?'
        ).bind(b.nome.trim(), senhaHash, b.perfil, existente.id, cid).run();
        return responderJson(request, { status: 'ok', id: existente.id, reativado: true }, 200);
      }

      const id = crypto.randomUUID();
      await env.DB.prepare(
        'INSERT INTO usuarios (id, clinica_id, nome, usuario, senha_hash, perfil) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(id, cid, b.nome.trim(), usuarioNorm, senhaHash, b.perfil).run();
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchDelUser = path.match(/^\/usuarios\/([^/]+)$/);
    if (matchDelUser && request.method === 'DELETE') {
      if (sessao.perfil !== 'Administração') return responderJson(request, { erro: 'Acesso negado.' }, 403);
      await env.DB.prepare('UPDATE usuarios SET ativo = 0 WHERE id = ? AND clinica_id = ?')
        .bind(matchDelUser[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    // 8D. GOOGLE AGENDA (opcional) — só a Administração (no Consultório, o próprio profissional)
    if (path.startsWith('/google/')) {
      if (sessao.perfil !== 'Administração') {
        return responderJson(request, { erro: 'Apenas a Administração pode configurar a integração com o Google Agenda.' }, 403);
      }
      const cfg = await lerGoogle(env, cid);
      const conectado = Boolean(cfg?.refresh_token);

      if (path === '/google/status' && request.method === 'GET') {
        return responderJson(request, {
          status: 'ok',
          configurado: googleConfigurado(env),
          conectado,
          email: cfg?.email || '',
          modo: conectado && cfg.modo === 'espelhar' ? 'espelhar' : 'interna',
          conectado_em: cfg?.conectado_em || null,
          ultima_sincronizacao: cfg?.ultima_sincronizacao || null,
          ultimo_erro: cfg?.ultimo_erro || null,
          redirect_uri: googleRedirectUri(env, url)
        });
      }

      if (path === '/google/conectar' && request.method === 'POST') {
        if (!googleConfigurado(env)) {
          return responderJson(request, {
            erro: 'Integração ainda não configurada no servidor: faltam GOOGLE_CLIENT_ID e/ou GOOGLE_CLIENT_SECRET no Worker.'
          }, 503);
        }
        const origemReq = request.headers.get('Origin') || '';
        const state = await assinarToken({
          tipo: 'google_oauth',
          cid,
          uid: sessao.usuario_id,
          origem: ORIGENS_PERMITIDAS.includes(origemReq) ? origemReq : ORIGENS_PERMITIDAS[0],
          iat: Math.floor(Date.now() / 1000)
        }, segredoEstadoGoogle(env));
        const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        auth.search = new URLSearchParams({
          client_id: env.GOOGLE_CLIENT_ID,
          redirect_uri: googleRedirectUri(env, url),
          response_type: 'code',
          scope: GOOGLE_ESCOPOS,
          access_type: 'offline',
          prompt: 'consent',
          include_granted_scopes: 'true',
          state
        }).toString();
        return responderJson(request, { status: 'ok', url: auth.toString() });
      }

      if (path === '/google/preferencia' && request.method === 'PUT') {
        const b = await request.json().catch(() => null);
        const modo = b?.modo === 'espelhar' ? 'espelhar' : b?.modo === 'interna' ? 'interna' : null;
        if (!modo) return responderJson(request, { erro: 'Modo inválido.' }, 400);
        if (modo === 'espelhar' && !conectado) {
          return responderJson(request, { erro: 'Conecte sua conta Google antes de ativar o espelhamento.' }, 400);
        }
        if (cfg) {
          await env.DB.prepare("UPDATE google_agenda SET modo = ?, atualizado_em = datetime('now') WHERE clinica_id = ?").bind(modo, cid).run();
          await registrarLog(env, cid, sessao.usuario_id, 'GOOGLE_AGENDA_MODO', modo);
        }
        return responderJson(request, { status: 'ok', modo });
      }

      if (path === '/google/sincronizar' && request.method === 'POST') {
        if (!conectado || cfg.modo !== 'espelhar') {
          return responderJson(request, { erro: 'Ative "Espelhar no Google Agenda" para sincronizar.' }, 400);
        }
        const b = await request.json().catch(() => ({}));
        const offset = inteiroEntre(b?.offset, 0, 0, 1000000);
        const inicio = dataHojeBrasilia();
        const fim = somarDiasISO(inicio, GOOGLE_SYNC_DIAS);
        const filtro = "clinica_id = ? AND data BETWEEN ? AND ? AND status <> 'cancelado'";
        const total = Number((await env.DB.prepare(`SELECT COUNT(*) AS n FROM agendamentos WHERE ${filtro}`).bind(cid, inicio, fim).first())?.n || 0);
        const { results: lote } = await env.DB.prepare(
          `SELECT * FROM agendamentos WHERE ${filtro} ORDER BY data, hora, id LIMIT ? OFFSET ?`
        ).bind(cid, inicio, fim, GOOGLE_SYNC_LOTE, offset).all();

        let enviados = 0, removidos = 0, falhas = 0, erro = '';
        for (const ag of lote || []) {
          try {
            const r = await googleEspelharAgendamento(env, cid, ag, 'salvar', { cfg, registrar: false });
            if (r === 'enviado') enviados++;
            else if (r === 'removido') removidos++;
          } catch (e) {
            falhas++;
            erro = e.message;
            if (e.revogado) break;
          }
        }
        await marcarSyncGoogle(env, cid, falhas ? erro : null);
        const processados = offset + (lote?.length || 0);
        return responderJson(request, {
          status: 'ok', total, processados, restantes: Math.max(0, total - processados),
          enviados, removidos, falhas, erro, periodo: { inicio, fim }
        });
      }

      if (path === '/google/conexao' && request.method === 'DELETE') {
        if (cfg?.refresh_token) {
          try {
            const refresh = await decifrarGoogle(env, cfg.refresh_token);
            await fetch('https://oauth2.googleapis.com/revoke', {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams({ token: refresh })
            });
          } catch { /* desconecta mesmo assim */ }
        }
        await env.DB.prepare('DELETE FROM google_agenda WHERE clinica_id = ?').bind(cid).run().catch(() => {});
        googleTokensCache.delete(cid);
        await registrarLog(env, cid, sessao.usuario_id, 'GOOGLE_AGENDA_DESCONECTADO', cfg?.email || '');
        return responderJson(request, { status: 'ok' });
      }

      return responderJson(request, { erro: 'Rota do Google Agenda não encontrada.' }, 404);
    }

    // 8C. AGENDA
    //  • Administração e Recepção: veem tudo, criam, editam e excluem.
    //  • Profissional: vê SOMENTE os próprios agendamentos (filtro feito aqui no servidor).
    if (path === '/agendamentos' && request.method === 'GET') {
      const inicio = url.searchParams.get('inicio');
      const fim = url.searchParams.get('fim');
      if (!dataValida(inicio) || !dataValida(fim) || fim < inicio) {
        return responderJson(request, { erro: 'Informe inicio e fim no formato AAAA-MM-DD.' }, 400);
      }
      const dias = (Date.parse(`${fim}T00:00:00Z`) - Date.parse(`${inicio}T00:00:00Z`)) / 86400000;
      if (dias > 62) return responderJson(request, { erro: 'Período máximo de consulta: 62 dias.' }, 400);

      const colunasAg = `g.id, g.paciente_id, g.paciente_nome, g.profissional_id, g.especialidade, g.data, g.hora,
        g.duracao_min, g.observacao, g.status, g.criado_em, COALESCE(p.cadastro_status, 'completo') AS paciente_cadastro_status`;
      const base = `SELECT ${colunasAg} FROM agendamentos g
        LEFT JOIN pacientes p ON p.id = g.paciente_id AND p.clinica_id = g.clinica_id
        WHERE g.clinica_id = ? AND g.data BETWEEN ? AND ? AND g.status <> 'cancelado'`;
      const { results } = sessao.perfil === 'Profissional'
        ? await env.DB.prepare(`${base} AND g.profissional_id = ? ORDER BY g.data, g.hora`)
            .bind(cid, inicio, fim, sessao.usuario_id).all()
        : await env.DB.prepare(`${base} ORDER BY g.data, g.hora`).bind(cid, inicio, fim).all();
      return responderJson(request, { status: 'ok', agendamentos: results });
    }

    if (path === '/agendamentos' && request.method === 'POST') {
      if (!podeAgendar(sessao.perfil)) {
        return responderJson(request, { erro: 'Apenas Recepção e Administração podem criar agendamentos.' }, 403);
      }
      const b = await request.json().catch(() => null);
      const val = await validarAgendamento(env, cid, b);
      if (val.erro) return responderJson(request, { erro: val.erro }, val.status);
      const d = val.dados;

      const conflito = STATUS_LIBERA_HORARIO.includes(d.status) ? null : await conflitoAgendamento(env, cid, d);
      if (conflito) {
        return responderJson(request, { erro: `Horário ocupado: ${d.hora} já está agendado para ${conflito.paciente_nome} com este profissional.` }, 409);
      }

      const id = crypto.randomUUID();
      try {
        await env.DB.prepare(
          `INSERT INTO agendamentos (id, clinica_id, paciente_id, paciente_nome, profissional_id, especialidade, data, hora,
             duracao_min, observacao, status, criado_por_usuario_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(id, cid, d.paciente_id, d.paciente_nome, d.profissional_id, d.especialidade || null, d.data, d.hora,
          d.duracao_min, d.observacao, d.status, sessao.usuario_id).run();
      } catch (e) {
        if (String(e?.message || '').includes('UNIQUE')) {
          return responderJson(request, { erro: 'Este horário acabou de ser ocupado. Atualize a agenda.' }, 409);
        }
        throw e;
      }
      agendarEspelhoGoogle(ctx, env, cid, { id, ...d });
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchAgId = path.match(/^\/agendamentos\/([^/]+)$/);
    if (matchAgId && (request.method === 'PUT' || request.method === 'DELETE')) {
      if (!podeAgendar(sessao.perfil)) {
        return responderJson(request, { erro: 'Apenas Recepção e Administração podem alterar agendamentos.' }, 403);
      }
      const agId = matchAgId[1];
      const atual = await env.DB.prepare('SELECT * FROM agendamentos WHERE id = ? AND clinica_id = ?')
        .bind(agId, cid).first();
      if (!atual) return responderJson(request, { erro: 'Agendamento não encontrado.' }, 404);

      if (request.method === 'DELETE') {
        await env.DB.prepare('DELETE FROM agendamentos WHERE id = ? AND clinica_id = ?').bind(agId, cid).run();
        await registrarLog(env, cid, sessao.usuario_id, 'AGENDAMENTO_EXCLUIDO',
          `${atual.data} ${atual.hora} — ${atual.paciente_nome} (prof. ${atual.profissional_id})`);
        agendarEspelhoGoogle(ctx, env, cid, atual, 'excluir');
        return responderJson(request, { status: 'ok' });
      }

      const b = await request.json().catch(() => null);
      const val = await validarAgendamento(env, cid, { ...atual, ...b });
      if (val.erro) return responderJson(request, { erro: val.erro }, val.status);
      const d = val.dados;
      const conflito = STATUS_LIBERA_HORARIO.includes(d.status) ? null : await conflitoAgendamento(env, cid, d, agId);
      if (conflito) {
        return responderJson(request, { erro: `Horário ocupado: ${d.hora} já está agendado para ${conflito.paciente_nome} com este profissional.` }, 409);
      }
      try {
        await env.DB.prepare(
          `UPDATE agendamentos SET paciente_id = ?, paciente_nome = ?, profissional_id = ?, especialidade = ?, data = ?, hora = ?,
             duracao_min = ?, observacao = ?, status = ?, atualizado_por_usuario_id = ?, atualizado_em = datetime('now')
           WHERE id = ? AND clinica_id = ?`
        ).bind(d.paciente_id, d.paciente_nome, d.profissional_id, d.especialidade || null, d.data, d.hora,
          d.duracao_min, d.observacao, d.status, sessao.usuario_id, agId, cid).run();
      } catch (e) {
        if (String(e?.message || '').includes('UNIQUE')) {
          return responderJson(request, { erro: 'Este horário acabou de ser ocupado. Atualize a agenda.' }, 409);
        }
        throw e;
      }
      agendarEspelhoGoogle(ctx, env, cid, { id: agId, ...d });
      return responderJson(request, { status: 'ok' });
    }

    // 9. PACIENTES + ANAMNESE
    if (path === '/pacientes' && request.method === 'GET') {
      // Profissional: telefone e e-mail NÃO são selecionados (lista explícita de colunas)
      const colunasBase = `id, nome, cpf, data_nascimento, endereco, observacoes,
         historico_medico, doencas_sistemicas, alergias, medicamentos_uso, historico_odontologico, observacoes_anamnese,
         COALESCE(status_exclusao, 'ativo') AS status_exclusao,
         COALESCE(cadastro_status, 'completo') AS cadastro_status, criado_em`;
      const isProfPac = sessao.perfil === 'Profissional';
      const colunas = isProfPac
        ? colunasBase
        : `${colunasBase}, telefone, email, motivo_exclusao, origem_cadastro`;

      // Indicadores para os filtros da lista (última consulta, orçamento, retorno...)
      // "hoje" é gerado pelo próprio servidor (AAAA-MM-DD), nunca vem do usuário.
      const hojeSql = dataHojeBrasilia();
      const indicadores = `,
        NULLIF(MAX(
          COALESCE((SELECT MAX(a.data) FROM atendimentos a WHERE a.clinica_id = p.clinica_id AND a.paciente_id = p.id
                     AND COALESCE(a.status_aprovacao, 'aprovado') = 'aprovado' AND a.data <= '${hojeSql}'), ''),
          COALESCE((SELECT MAX(e.data_atendimento) FROM evolucoes_clinicas e WHERE e.clinica_id = p.clinica_id AND e.paciente_id = p.id
                     AND e.data_atendimento <= '${hojeSql}'), ''),
          COALESCE((SELECT MAX(g.data) FROM agendamentos g WHERE g.clinica_id = p.clinica_id AND g.paciente_id = p.id
                     AND g.status = 'atendido' AND g.data <= '${hojeSql}'), '')
        ), '') AS ultima_consulta,
        (SELECT a.especialidade_nome FROM atendimentos a WHERE a.clinica_id = p.clinica_id AND a.paciente_id = p.id
           AND COALESCE(a.status_aprovacao, 'aprovado') = 'aprovado' ORDER BY a.data DESC, a.criado_em DESC LIMIT 1) AS ultima_especialidade,
        (SELECT COUNT(*) FROM procedimentos_paciente pr WHERE pr.clinica_id = p.clinica_id AND pr.paciente_id = p.id
           AND COALESCE(pr.status, 'Pendente') <> 'Realizado') AS procedimentos_abertos,
        (SELECT COALESCE(SUM(pr.valor), 0) FROM procedimentos_paciente pr WHERE pr.clinica_id = p.clinica_id AND pr.paciente_id = p.id) AS total_orcado,
        (SELECT MIN(g.data || ' ' || g.hora) FROM agendamentos g WHERE g.clinica_id = p.clinica_id AND g.paciente_id = p.id
           AND g.data >= ? AND g.status IN ('agendado', 'confirmado')) AS proximo_agendamento`
        + (isProfPac ? '' : `,
        (SELECT COALESCE(SUM(pg.valor), 0) FROM pagamentos_pacientes pg WHERE pg.clinica_id = p.clinica_id AND pg.paciente_id = p.id) AS total_pago`);

      const { results } = await env.DB.prepare(
        `SELECT ${colunas} ${indicadores}
         FROM pacientes p WHERE p.clinica_id = ? ORDER BY p.nome ASC`
      ).bind(hojeSql, cid).all();
      return responderJson(request, { status: 'ok', pacientes: results });
    }

    if (path === '/pacientes' && request.method === 'POST') {
      const b = await request.json().catch(() => null);
      if (!String(b?.nome || '').trim()) return responderJson(request, { erro: 'O nome do paciente é obrigatório.' }, 400);
      if (sessao.perfil === 'Profissional') CAMPOS_RESTRITOS_PROFISSIONAL.forEach((c) => delete b[c]);

      const cpfNorm = normalizarCPF(b.cpf);
      const erroCpf = await validarCpfPaciente(request, env, cid, cpfNorm);
      if (erroCpf) return erroCpf;

      const dados = { ...b, nome: String(b.nome).trim(), cpf: cpfNorm ? formatarCPF(cpfNorm) : '' };
      const statusCad = statusCadastro(dados); // nunca confia no status enviado pelo cliente
      const origem = ['mapa_diario', 'agenda'].includes(b.origem_cadastro) ? b.origem_cadastro : 'cadastro';
      const id = crypto.randomUUID();

      try {
        await env.DB.prepare(
          `INSERT INTO pacientes (
            id, clinica_id, nome, cpf, cpf_normalizado, data_nascimento, telefone, email, endereco,
            historico_medico, doencas_sistemicas, alergias, medicamentos_uso, historico_odontologico, observacoes_anamnese,
            cadastro_status, origem_cadastro
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id, cid, dados.nome, dados.cpf || null, cpfNorm || null, b.data_nascimento || null, b.telefone || null,
          b.email || null, b.endereco || null,
          b.historico_medico || '', b.doencas_sistemicas || '', b.alergias || '',
          b.medicamentos_uso || '', b.historico_odontologico || '', b.observacoes_anamnese || '',
          statusCad, origem
        ).run();
      } catch (e) {
        if (erroCpfDuplicadoBanco(e)) {
          return (await validarCpfPaciente(request, env, cid, cpfNorm)) ||
            responderJson(request, { erro: 'Já existe um paciente cadastrado com este CPF.' }, 409);
        }
        throw e;
      }

      if (origem !== 'cadastro') {
        await registrarLog(env, cid, sessao.usuario_id, 'PACIENTE_PROVISORIO', `Paciente ${id} (${dados.nome}) via ${origem}`);
      }
      return responderJson(request, { status: 'ok', id, nome: dados.nome, cadastro_status: statusCad }, 201);
    }

    const matchPacId = path.match(/^\/pacientes\/([^/]+)$/);
    if (matchPacId && request.method === 'PUT') {
      const pacId = matchPacId[1];
      const b = await request.json().catch(() => null);
      if (!String(b?.nome || '').trim()) return responderJson(request, { erro: 'O nome do paciente é obrigatório.' }, 400);

      const atual = await env.DB.prepare('SELECT * FROM pacientes WHERE id = ? AND clinica_id = ?')
        .bind(pacId, cid).first();
      if (!atual) return responderJson(request, { erro: 'Paciente não encontrado.' }, 404);

      // Profissional: telefone/e-mail do banco são mantidos, ignorando o que vier na requisição
      if (sessao.perfil === 'Profissional') CAMPOS_RESTRITOS_PROFISSIONAL.forEach((c) => delete b[c]);
      const dados = { ...atual, ...b }; // campos ausentes mantêm o valor atual (mesmo id: atendimentos preservados)
      dados.nome = String(dados.nome).trim();

      const cpfNorm = normalizarCPF(dados.cpf);
      const erroCpf = await validarCpfPaciente(request, env, cid, cpfNorm, pacId);
      if (erroCpf) return erroCpf;
      dados.cpf = cpfNorm ? formatarCPF(cpfNorm) : '';
      const statusCad = statusCadastro(dados); // pendente → completo automaticamente quando os dados ficam completos

      try {
        await env.DB.prepare(
          `UPDATE pacientes SET
            nome = ?, cpf = ?, cpf_normalizado = ?, data_nascimento = ?, telefone = ?, email = ?, endereco = ?,
            historico_medico = ?, doencas_sistemicas = ?, alergias = ?, medicamentos_uso = ?,
            historico_odontologico = ?, observacoes_anamnese = ?, cadastro_status = ?, atualizado_em = datetime('now')
           WHERE id = ? AND clinica_id = ?`
        ).bind(
          dados.nome, dados.cpf || null, cpfNorm || null, dados.data_nascimento || null, dados.telefone || null,
          dados.email || null, dados.endereco || null,
          dados.historico_medico || '', dados.doencas_sistemicas || '', dados.alergias || '',
          dados.medicamentos_uso || '', dados.historico_odontologico || '', dados.observacoes_anamnese || '',
          statusCad, pacId, cid
        ).run();
      } catch (e) {
        if (erroCpfDuplicadoBanco(e)) {
          return (await validarCpfPaciente(request, env, cid, cpfNorm, pacId)) ||
            responderJson(request, { erro: 'Já existe um paciente cadastrado com este CPF.' }, 409);
        }
        throw e;
      }

      if (atual.cadastro_status === 'pendente' && statusCad === 'completo') {
        await registrarLog(env, cid, sessao.usuario_id, 'CADASTRO_PACIENTE_COMPLETADO', `Paciente ${pacId}`);
      }
      return responderJson(request, { status: 'ok', cadastro_status: statusCad });
    }

    if (matchPacId && request.method === 'DELETE') {
      const pacId = matchPacId[1];
      if (sessao.perfil === 'Profissional') {
        return responderJson(request, { erro: 'Perfil Profissional não pode excluir pacientes.' }, 403);
      }

      if (sessao.perfil === 'Administração') {
        const { results: docs } = await env.DB.prepare(
          'SELECT r2_key FROM documentos WHERE paciente_id = ? AND clinica_id = ?'
        ).bind(pacId, cid).all();
        for (const d of docs || []) {
          if (d.r2_key) await env.ARQUIVOS.delete(d.r2_key).catch(() => {});
        }
        await env.DB.prepare('DELETE FROM agendamentos WHERE paciente_id = ? AND clinica_id = ?').bind(pacId, cid).run();
        await env.DB.prepare('DELETE FROM pacientes WHERE id = ? AND clinica_id = ?').bind(pacId, cid).run();
        await registrarLog(env, cid, sessao.usuario_id, 'EXCLUSAO_PACIENTE_ADMIN', `Paciente ${pacId}`);
        return responderJson(request, { status: 'ok', modo: 'excluido' });
      }

      // Recepção: solicita exclusão pendente de aprovação administrativa
      const b = await request.json().catch(() => null);
      const motivo = String(b?.motivo || '').trim();
      if (!motivo) {
        return responderJson(request, { erro: 'Informe o motivo para solicitar a exclusão do paciente.' }, 400);
      }
      await env.DB.prepare(
        `UPDATE pacientes SET status_exclusao = 'pendente', motivo_exclusao = ?,
         exclusao_solicitada_por = ?, exclusao_solicitada_em = datetime('now')
         WHERE id = ? AND clinica_id = ?`
      ).bind(motivo, sessao.usuario_id, pacId, cid).run();
      await registrarLog(env, cid, sessao.usuario_id, 'SOLICITACAO_EXCLUSAO_PACIENTE', `Paciente ${pacId}: ${motivo}`);
      return responderJson(request, { status: 'ok', modo: 'pendente' });
    }

    // 10. ODONTOGRAMA / PROCEDIMENTOS DO PACIENTE + UTILIZAÇÃO DO ORÇAMENTO
    const matchProcList = path.match(/^\/pacientes\/([^/]+)\/procedimentos$/);
    if (matchProcList && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM procedimentos_paciente WHERE clinica_id = ? AND paciente_id = ? ORDER BY criado_em ASC'
      ).bind(cid, matchProcList[1]).all();
      return responderJson(request, { status: 'ok', procedimentos: results });
    }

    if (matchProcList && request.method === 'POST') {
      const pacId = matchProcList[1];
      const b = await request.json().catch(() => null);
      if (!b?.descricao) return responderJson(request, { erro: 'Descrição do procedimento é obrigatória.' }, 400);
      const statusVal = ['Pendente', 'Em andamento', 'Realizado'].includes(b.status) ? b.status : 'Pendente';
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO procedimentos_paciente (id, clinica_id, paciente_id, dente_fdi, descricao, valor, status)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, cid, pacId, b.dente_fdi || null, b.descricao.trim(), Number(b.valor || 0), statusVal).run();
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchProcItem = path.match(/^\/pacientes\/([^/]+)\/procedimentos\/([^/]+)$/);
    if (matchProcItem && request.method === 'PUT') {
      const [, pacId, procId] = matchProcItem;
      const b = await request.json().catch(() => null);
      const statusVal = ['Pendente', 'Em andamento', 'Realizado'].includes(b?.status) ? b.status : 'Pendente';
      await env.DB.prepare(
        `UPDATE procedimentos_paciente SET descricao = ?, valor = ?, status = ?, atualizado_em = datetime('now')
         WHERE id = ? AND paciente_id = ? AND clinica_id = ?`
      ).bind(String(b?.descricao || '').trim(), Number(b?.valor || 0), statusVal, procId, pacId, cid).run();
      return responderJson(request, { status: 'ok' });
    }

    if (matchProcItem && request.method === 'DELETE') {
      const [, pacId, procId] = matchProcItem;
      await env.DB.prepare(
        'DELETE FROM procedimentos_paciente WHERE id = ? AND paciente_id = ? AND clinica_id = ?'
      ).bind(procId, pacId, cid).run();
      return responderJson(request, { status: 'ok' });
    }

    const matchProcUtilizar = path.match(/^\/pacientes\/([^/]+)\/procedimentos\/([^/]+)\/utilizar$/);
    if (matchProcUtilizar && request.method === 'POST') {
      const [, pacId, procId] = matchProcUtilizar;
      const b = await request.json().catch(() => null);
      const proc = await env.DB.prepare(
        'SELECT * FROM procedimentos_paciente WHERE id = ? AND paciente_id = ? AND clinica_id = ?'
      ).bind(procId, pacId, cid).first();

      if (!proc) return responderJson(request, { erro: 'Procedimento não encontrado.' }, 404);
      if (proc.utilizado === 1) {
        return responderJson(request, { erro: 'Este procedimento já foi lançado como utilizado (evitando duplicidade).' }, 409);
      }

      const valorUtilizado = b?.valor_utilizado !== undefined ? Number(b.valor_utilizado) : Number(proc.valor || 0);
      const dataUtil = dataValida(b?.data_utilizacao) ? b.data_utilizacao : dataHojeBrasilia();
      const profissionalId = b?.dentista_id || sessao.usuario_id;

      // "AND utilizado = 0" garante que dois cliques simultâneos não registrem a mesma utilização duas vezes
      const marcarUtilizado = env.DB.prepare(
        `UPDATE procedimentos_paciente
         SET status = 'Realizado', utilizado = 1, valor_utilizado = ?, data_utilizacao = ?,
             dentista_id = ?, especialidade = ?, atualizado_em = datetime('now')
         WHERE id = ? AND clinica_id = ? AND COALESCE(utilizado, 0) = 0`
      ).bind(valorUtilizado, dataUtil, profissionalId, b?.especialidade || '', procId, cid);

      // Consultório: a utilização também vira atendimento do dia (Resumo dia / total faturado).
      // ID fixo por procedimento + INSERT OR IGNORE = nunca duplica, mesmo com reenvio ou recarga.
      if ((await modalidadeDaClinica(env, cid)) === 'consultorio') {
        const pac = await env.DB.prepare('SELECT nome FROM pacientes WHERE id = ? AND clinica_id = ?').bind(pacId, cid).first();
        const descricaoProc = `${proc.dente_fdi ? `Dente ${proc.dente_fdi} — ` : ''}${proc.descricao || 'Procedimento'}`;
        const sqlAtendimento = (condicao) => env.DB.prepare(
            `INSERT OR IGNORE INTO atendimentos (
              id, clinica_id, paciente_id, paciente_nome, data, procedimento, especialidade_nome,
              forma_pagamento_id, forma_pagamento_nome, taxa_aplicada, perc_venda, perc_especialidade,
              valor_pago, valor_final, dentista_venda_id, comissao_venda, dentista_exec_id,
              valor_exec_bruto, valor_exec_liquido, valor_lab, comissao_exec, comissao_total,
              status_aprovacao, justificativa_retroativa, criado_por_usuario_id
            )
            SELECT ?, ?, ?, ?, ?, ?, ?, 'orcamento', 'Orçamento (utilização)', 0, 0, 0,
                   ?, ?, 'AUSENTE', 0, ?, ?, ?, 0, 0, 0, 'aprovado', NULL, ?
            ${condicao}`
          ).bind(
            `util-${procId}`, cid, pacId, pac?.nome || '', dataUtil, descricaoProc, b?.especialidade || '',
            valorUtilizado, valorUtilizado, profissionalId, valorUtilizado, valorUtilizado, sessao.usuario_id
          );
        // Mesma transação: só cria o atendimento se o procedimento acabou de ser marcado como utilizado
        const [upd, ins] = await env.DB.batch([marcarUtilizado, sqlAtendimento('WHERE changes() > 0')]);
        if (!upd?.meta?.changes) {
          return responderJson(request, { erro: 'Este procedimento já foi lançado como utilizado (evitando duplicidade).' }, 409);
        }
        if (!ins?.meta?.changes) await sqlAtendimento('').run(); // garantia; o ID fixo impede duplicar
        return responderJson(request, { status: 'ok', atendimento_id: `util-${procId}` });
      }

      const upd = await marcarUtilizado.run();
      if (!upd?.meta?.changes) {
        return responderJson(request, { erro: 'Este procedimento já foi lançado como utilizado (evitando duplicidade).' }, 409);
      }
      return responderJson(request, { status: 'ok' });
    }

    // 11. PAGAMENTOS DO PACIENTE (CONTROLE DE ORÇAMENTO E SALDO)
    const matchPagPac = path.match(/^\/pacientes\/([^/]+)\/pagamentos$/);
    if (matchPagPac && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM pagamentos_pacientes WHERE clinica_id = ? AND paciente_id = ? ORDER BY data_pagamento DESC, criado_em DESC'
      ).bind(cid, matchPagPac[1]).all();
      return responderJson(request, { status: 'ok', pagamentos: results });
    }

    if (matchPagPac && request.method === 'POST') {
      if (sessao.perfil === 'Profissional') {
        return responderJson(request, { erro: 'Profissional não pode registrar pagamentos financeiros.' }, 403);
      }
      const b = await request.json().catch(() => null);
      if (!b?.valor || Number(b.valor) <= 0) return responderJson(request, { erro: 'Informe um valor positivo.' }, 400);
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO pagamentos_pacientes (id, clinica_id, paciente_id, valor, forma_pagamento, data_pagamento, observacao, registrado_por_usuario_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id, cid, matchPagPac[1], Number(b.valor), b.forma_pagamento || 'Pix',
        b.data_pagamento || dataHojeBrasilia(), b.observacao || '', sessao.usuario_id
      ).run();
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchDelPagPac = path.match(/^\/pacientes\/([^/]+)\/pagamentos\/([^/]+)$/);
    if (matchDelPagPac && request.method === 'DELETE') {
      if (sessao.perfil === 'Profissional') return responderJson(request, { erro: 'Sem permissão.' }, 403);
      await env.DB.prepare(
        'DELETE FROM pagamentos_pacientes WHERE id = ? AND paciente_id = ? AND clinica_id = ?'
      ).bind(matchDelPagPac[2], matchDelPagPac[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    // 12. EVOLUÇÃO CLÍNICA
    const matchEvolList = path.match(/^\/pacientes\/([^/]+)\/evolucoes$/);
    if (matchEvolList && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM evolucoes_clinicas WHERE clinica_id = ? AND paciente_id = ? ORDER BY data_atendimento DESC, criado_em DESC'
      ).bind(cid, matchEvolList[1]).all();
      return responderJson(request, { status: 'ok', evolucoes: results });
    }

    if (matchEvolList && request.method === 'POST') {
      const b = await request.json().catch(() => null);
      if (!b?.data_atendimento || !b?.descricao) {
        return responderJson(request, { erro: 'Informe a data e a descrição da evolução.' }, 400);
      }
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO evolucoes_clinicas (id, clinica_id, paciente_id, profissional_id, profissional_nome, data_atendimento, descricao)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, cid, matchEvolList[1], sessao.usuario_id, sessao.nome, b.data_atendimento, b.descricao.trim()).run();
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchEvolItem = path.match(/^\/pacientes\/([^/]+)\/evolucoes\/([^/]+)$/);
    if (matchEvolItem && request.method === 'PUT') {
      const [, pacId, evolId] = matchEvolItem;
      const b = await request.json().catch(() => null);
      if (!b?.data_atendimento || !b?.descricao) {
        return responderJson(request, { erro: 'Informe a data e a descrição.' }, 400);
      }
      await env.DB.prepare(
        `UPDATE evolucoes_clinicas SET data_atendimento = ?, descricao = ?, atualizado_em = datetime('now')
         WHERE id = ? AND paciente_id = ? AND clinica_id = ?`
      ).bind(b.data_atendimento, b.descricao.trim(), evolId, pacId, cid).run();
      return responderJson(request, { status: 'ok' });
    }

    if (matchEvolItem && request.method === 'DELETE') {
      const [, pacId, evolId] = matchEvolItem;
      await env.DB.prepare(
        'DELETE FROM evolucoes_clinicas WHERE id = ? AND paciente_id = ? AND clinica_id = ?'
      ).bind(evolId, pacId, cid).run();
      return responderJson(request, { status: 'ok' });
    }

    // 13. BANCO DE MEDICAMENTOS (POR CLÍNICA NO D1)
    if (path === '/medicamentos' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM banco_medicamentos WHERE clinica_id = ? ORDER BY nome ASC'
      ).bind(cid).all();
      return responderJson(request, { status: 'ok', medicamentos: results });
    }

    if (path === '/medicamentos' && request.method === 'POST') {
      if (sessao.perfil === 'Recepção') return responderJson(request, { erro: 'Sem permissão para gerenciar medicamentos.' }, 403);
      const b = await request.json().catch(() => null);
      if (!b?.nome) return responderJson(request, { erro: 'Nome do medicamento é obrigatório.' }, 400);
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO banco_medicamentos (
          id, clinica_id, nome, principio_ativo, concentracao, forma_farmaceutica,
          apresentacao, via_administracao, posologia, duracao, quantidade_sugerida,
          orientacoes, categoria, controle_especial
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        id, cid, b.nome.trim(), b.principio_ativo || '', b.concentracao || '',
        b.forma_farmaceutica || '', b.apresentacao || '', b.via_administracao || '',
        b.posologia || '', b.duracao || '', b.quantidade_sugerida || '',
        b.orientacoes || '', b.categoria || 'Outros', b.controle_especial ? 1 : 0
      ).run();
      return responderJson(request, { status: 'ok', id }, 201);
    }

    const matchMedItem = path.match(/^\/medicamentos\/([^/]+)$/);
    if (matchMedItem && request.method === 'PUT') {
      if (sessao.perfil === 'Recepção') return responderJson(request, { erro: 'Sem permissão.' }, 403);
      const b = await request.json().catch(() => null);
      if (!b?.nome) return responderJson(request, { erro: 'Nome do medicamento é obrigatório.' }, 400);
      await env.DB.prepare(
        `UPDATE banco_medicamentos SET
          nome=?, principio_ativo=?, concentracao=?, forma_farmaceutica=?, apresentacao=?,
          via_administracao=?, posologia=?, duracao=?, quantidade_sugerida=?, orientacoes=?,
          categoria=?, controle_especial=?, atualizado_em=datetime('now')
         WHERE id = ? AND clinica_id = ?`
      ).bind(
        b.nome.trim(), b.principio_ativo || '', b.concentracao || '',
        b.forma_farmaceutica || '', b.apresentacao || '', b.via_administracao || '',
        b.posologia || '', b.duracao || '', b.quantidade_sugerida || '',
        b.orientacoes || '', b.categoria || 'Outros', b.controle_especial ? 1 : 0,
        matchMedItem[1], cid
      ).run();
      return responderJson(request, { status: 'ok' });
    }

    if (matchMedItem && request.method === 'DELETE') {
      if (sessao.perfil === 'Recepção') return responderJson(request, { erro: 'Sem permissão.' }, 403);
      await env.DB.prepare('DELETE FROM banco_medicamentos WHERE id = ? AND clinica_id = ?')
        .bind(matchMedItem[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    // 14. DOCUMENTOS EMITIDOS (HISTÓRICO IMUTÁVEL DE RECEITAS, ATESTADOS E DECLARAÇÕES)
    const matchDocsEmitidos = path.match(/^\/pacientes\/([^/]+)\/documentos-emitidos$/);
    if (matchDocsEmitidos && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        'SELECT * FROM documentos_emitidos WHERE clinica_id = ? AND paciente_id = ? ORDER BY criado_em DESC'
      ).bind(cid, matchDocsEmitidos[1]).all();
      return responderJson(request, { status: 'ok', documentos: results });
    }

    if (matchDocsEmitidos && request.method === 'POST') {
      // Só o profissional emite (no Consultório, o acesso único é o próprio profissional)
      const podeEmitirDoc = sessao.perfil === 'Profissional' ||
        (sessao.perfil === 'Administração' && (await modalidadeDaClinica(env, cid)) === 'consultorio');
      if (!podeEmitirDoc) {
        return responderJson(request, { erro: 'Somente o profissional pode emitir receituários, atestados e declarações.' }, 403);
      }
      const b = await request.json().catch(() => null);
      if (!b?.tipo || !b?.conteudo) return responderJson(request, { erro: 'Dados do documento incompletos.' }, 400);
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO documentos_emitidos (id, clinica_id, paciente_id, profissional_id, tipo, titulo, conteudo_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(id, cid, matchDocsEmitidos[1], sessao.usuario_id, b.tipo, b.titulo || b.tipo, JSON.stringify(b.conteudo)).run();
      return responderJson(request, { status: 'ok', id }, 201);
    }

    // 15. ANEXOS / DOCUMENTOS PRIVADOS NO R2
    if (path === '/documentos/upload' && request.method === 'POST') {
      const formData = await request.formData();
      const ficheiro = formData.get('arquivo');
      const pacienteId = formData.get('paciente_id');
      const prontuarioId = formData.get('prontuario_id') || null;
      const categoria = formData.get('categoria') || 'exame';

      if (!ficheiro || typeof ficheiro === 'string' || !pacienteId) {
        return responderJson(request, { erro: 'Envie os campos arquivo e paciente_id.' }, 400);
      }
      const extensao = MIME_PERMITIDOS[ficheiro.type];
      if (!extensao) return responderJson(request, { erro: 'Use JPG, PNG, WEBP ou PDF.' }, 400);
      if (ficheiro.size > TAMANHO_MAX_BYTES) return responderJson(request, { erro: 'Limite máximo de 10 MB.' }, 400);

      const paciente = await env.DB.prepare('SELECT id FROM pacientes WHERE id = ? AND clinica_id = ?')
        .bind(pacienteId, cid).first();
      if (!paciente) return responderJson(request, { erro: 'Paciente não encontrado.' }, 404);

      const docId = crypto.randomUUID();
      const r2Key = `${cid}/pacientes/${pacienteId}/${docId}.${extensao}`;

      await env.ARQUIVOS.put(r2Key, await ficheiro.arrayBuffer(), {
        httpMetadata: { contentType: ficheiro.type }
      });

      await env.DB.prepare(
        `INSERT INTO documentos
         (id, clinica_id, paciente_id, prontuario_id, enviado_por_usuario_id, nome_original, r2_key, mime_type, tamanho_bytes, categoria)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        docId, cid, pacienteId, prontuarioId, sessao.usuario_id,
        ficheiro.name || `documento.${extensao}`, r2Key, ficheiro.type, ficheiro.size, categoria
      ).run();

      return responderJson(request, { status: 'ok', documento_id: docId, r2_key: r2Key }, 201);
    }

    if (path === '/documentos' && request.method === 'GET') {
      const pacienteId = url.searchParams.get('paciente_id');
      if (!pacienteId) return responderJson(request, { erro: 'Informe paciente_id.' }, 400);
      const { results } = await env.DB.prepare(
        `SELECT id, nome_original, mime_type, tamanho_bytes, categoria, criado_em
         FROM documentos WHERE clinica_id = ? AND paciente_id = ? ORDER BY criado_em DESC`
      ).bind(cid, pacienteId).all();
      return responderJson(request, { status: 'ok', documentos: results });
    }

    const matchArquivo = path.match(/^\/documentos\/([^/]+)\/arquivo$/);
    if (matchArquivo && request.method === 'GET') {
      const doc = await env.DB.prepare('SELECT * FROM documentos WHERE id = ? AND clinica_id = ?')
        .bind(matchArquivo[1], cid).first();
      if (!doc) return responderJson(request, { erro: 'Documento não encontrado.' }, 404);

      const objeto = await env.ARQUIVOS.get(doc.r2_key);
      if (!objeto) return responderJson(request, { erro: 'Ficheiro ausente no R2.' }, 404);

      return new Response(objeto.body, {
        status: 200,
        headers: {
          ...obterHeadersCors(request, doc.mime_type),
          'Content-Disposition': `inline; filename="${doc.nome_original}"`
        }
      });
    }

    const matchDeleteDoc = path.match(/^\/documentos\/([^/]+)$/);
    if (matchDeleteDoc && request.method === 'DELETE') {
      const doc = await env.DB.prepare('SELECT * FROM documentos WHERE id = ? AND clinica_id = ?')
        .bind(matchDeleteDoc[1], cid).first();
      if (!doc) return responderJson(request, { erro: 'Documento não encontrado.' }, 404);

      await env.ARQUIVOS.delete(doc.r2_key);
      await env.DB.prepare('DELETE FROM documentos WHERE id = ? AND clinica_id = ?')
        .bind(matchDeleteDoc[1], cid).run();
      return responderJson(request, { status: 'ok' });
    }

    return responderJson(request, { erro: 'Rota não encontrada.' }, 404);
    } catch (erro) {
      return responderJson(
        request,
        { erro: erro?.message || 'Erro interno no servidor.' },
        500
      );
    }
  }
};
