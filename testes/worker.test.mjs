// Testes automáticos do servidor (Worker). Rodar: node --test testes/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { novoAmbiente, hojeBrasilia } from './ambiente.mjs';

test('rotas protegidas exigem sessão válida', async () => {
  const { chamar } = await novoAmbiente();
  assert.equal((await chamar('GET', '/dados-iniciais', undefined, null)).status, 401);
  assert.equal((await chamar('GET', '/dados-iniciais', undefined, 'a.b.c')).status, 401);
  assert.equal((await chamar('GET', '/dados-iniciais')).status, 200);
});

test('login: senha certa entra, errada não, e usuário desativado perde o acesso na hora', async () => {
  const { chamar, db } = await novoAmbiente();
  const ok = await chamar('POST', '/auth/login', { usuario: 'Admin1', senha: 'senha123' }, null);
  assert.equal(ok.status, 200);
  assert.ok(ok.json.token);
  assert.equal(ok.json.usuario.clinica_id, 'c1');
  assert.equal((await chamar('POST', '/auth/login', { usuario: 'admin1', senha: 'errada' }, null)).status, 401);
  assert.equal((await chamar('POST', '/auth/login', { usuario: 123, senha: 'x' }, null)).status, 401);
  db.exec("UPDATE usuarios SET ativo = 0 WHERE id = 'rec1'");
  assert.equal((await chamar('GET', '/dados-iniciais', undefined, 'rec1')).status, 401);
});

test('login: 5 senhas erradas bloqueiam temporariamente', async () => {
  const { chamar } = await novoAmbiente();
  for (let i = 0; i < 4; i++) assert.equal((await chamar('POST', '/auth/login', { usuario: 'ana', senha: 'x' }, null)).status, 401);
  assert.equal((await chamar('POST', '/auth/login', { usuario: 'ana', senha: 'x' }, null)).status, 429);
  assert.equal((await chamar('POST', '/auth/login', { usuario: 'ana', senha: 'senha123' }, null)).status, 429);
});

test('uma clínica não vê nem grava dados de outra', async () => {
  const { chamar } = await novoAmbiente();
  const lista = await chamar('GET', '/pacientes', undefined, 'adm2');
  assert.deepEqual(lista.json.pacientes.map((p) => p.id), ['p2']);
  assert.equal((await chamar('POST', '/pacientes/p2/evolucoes', { data_atendimento: hojeBrasilia(), descricao: 'x' }, 'pro1')).status, 404);
  assert.equal((await chamar('POST', '/pacientes/p2/procedimentos', { descricao: 'x' })).status, 404);
  assert.equal((await chamar('POST', '/pacientes/p2/pagamentos', { valor: 10 })).status, 404);
  assert.equal((await chamar('PUT', '/pacientes/p2', { nome: 'Invadido' })).status, 404);
});

test('profissional não recebe telefone/e-mail do paciente', async () => {
  const { chamar, db } = await novoAmbiente();
  db.exec("UPDATE pacientes SET telefone = '11999999999', email = 'a@b.com' WHERE id = 'p1'");
  const p = (await chamar('GET', '/pacientes', undefined, 'pro1')).json.pacientes[0];
  assert.equal(p.telefone, undefined);
  assert.equal(p.email, undefined);
  assert.equal((await chamar('GET', '/pacientes')).json.pacientes[0].telefone, '11999999999');
});

test('usuários: login único no sistema, perfil válido e sem autodesativação', async () => {
  const { chamar } = await novoAmbiente();
  assert.equal((await chamar('POST', '/usuarios', { nome: 'X', usuario: 'ANA', senha: '123456', perfil: 'Recepção' }, 'adm2')).status, 409);
  assert.equal((await chamar('POST', '/usuarios', { nome: 'X', usuario: 'x', senha: '123456', perfil: 'SuperAdmin' })).status, 400);
  assert.equal((await chamar('POST', '/usuarios', { nome: 'X', usuario: 'x', senha: '12', perfil: 'Recepção' })).status, 400);
  assert.equal((await chamar('POST', '/usuarios', { nome: 'Joana', usuario: 'joana', senha: '123456', perfil: 'Recepção' })).status, 201);
  assert.equal((await chamar('DELETE', '/usuarios/adm1')).status, 400);
  assert.equal((await chamar('DELETE', '/usuarios/adm2')).status, 404);
});

test('atendimento: valores calculados no servidor (taxa, comissões)', async () => {
  const { chamar, db } = await novoAmbiente();
  const r = await chamar('POST', '/atendimentos', {
    data: hojeBrasilia(), pacienteId: 'p1', procedimento: 'Restauração', espNome: 'CLINICO', formaId: 'debito',
    dentistaVendaId: 'pro1', dentistaExecId: 'pro2', valorPago: 1000, valorExecBruto: 1000, valorLab: 100
  }, 'rec1');
  assert.equal(r.status, 201);
  assert.equal(r.json.valorFinal, 980);          // 2% de taxa
  assert.equal(r.json.comissaoVenda, 49);        // 5% de venda
  assert.equal(r.json.comissaoExec, 220);        // 25% de (980 − 100)
  assert.equal(db.prepare("SELECT status_aprovacao s FROM atendimentos").get().s, 'aprovado');
  assert.equal((await chamar('POST', '/atendimentos', { data: hojeBrasilia(), pacienteId: 'p1', procedimento: 'x', espNome: 'CLINICO', formaId: 'pix', dentistaVendaId: 'AUSENTE', dentistaExecId: 'AUSENTE', valorPago: 1 }, 'pro1')).status, 403);
});

test('atendimento retroativo exige justificativa e fica pendente', async () => {
  const { chamar } = await novoAmbiente();
  const base = { data: '2020-01-02', pacienteId: 'p1', procedimento: 'x', espNome: 'CLINICO', formaId: 'pix', dentistaVendaId: 'AUSENTE', dentistaExecId: 'AUSENTE', valorPago: 50 };
  assert.equal((await chamar('POST', '/atendimentos', base, 'rec1')).status, 400);
  const r = await chamar('POST', '/atendimentos', { ...base, justificativaRetroativa: 'Esqueci' }, 'rec1');
  assert.equal(r.json.status_aprovacao, 'pendente');
});

test('Administração lança atendimento e saída retroativos sem justificativa nem aprovação', async () => {
  const { chamar, db } = await novoAmbiente();
  const r = await chamar('POST', '/atendimentos', { data: '2020-01-02', pacienteId: 'p1', procedimento: 'x', espNome: 'CLINICO', formaId: 'pix', dentistaVendaId: 'AUSENTE', dentistaExecId: 'AUSENTE', valorPago: 50 }, 'adm1');
  assert.equal(r.status, 201);
  assert.equal(r.json.status_aprovacao, 'aprovado');
  const s = await chamar('POST', '/saidas', { data: '2020-01-02', categoria: 'OUTROS', descricaoFinal: 'Café', origem: 'Gaveta', valor: 10 }, 'adm1');
  assert.equal(s.status, 201);
  assert.equal(s.json.status_aprovacao, 'aprovado');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM atendimentos WHERE status_aprovacao = 'pendente'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM saidas WHERE status_aprovacao = 'pendente'").get().n, 0);
});

test('registro criado sem internet não duplica ao ser reenviado', async () => {
  const { chamar, db } = await novoAmbiente();
  const id = crypto.randomUUID();
  const corpo = { id, nome: 'Novo Paciente' };
  assert.equal((await chamar('POST', '/pacientes', corpo, 'rec1')).status, 201);
  const de_novo = await chamar('POST', '/pacientes', corpo, 'rec1');
  assert.equal(de_novo.json.ja_registrado, true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pacientes WHERE id = ?').get(id).n, 1);
});

test('agenda: horário ocupado é recusado e profissional só vê a própria agenda', async () => {
  const { chamar } = await novoAmbiente();
  const ag = { profissional_id: 'pro1', paciente_id: 'p1', data: '2030-01-10', hora: '09:00' };
  assert.equal((await chamar('POST', '/agendamentos', ag, 'rec1')).status, 201);
  assert.equal((await chamar('POST', '/agendamentos', ag, 'rec1')).status, 409);
  assert.equal((await chamar('POST', '/agendamentos', { ...ag, profissional_id: 'pro2' }, 'rec1')).status, 201);
  assert.equal((await chamar('POST', '/agendamentos', ag, 'pro1')).status, 403);
  const vis = await chamar('GET', '/agendamentos?inicio=2030-01-01&fim=2030-01-31', undefined, 'pro2');
  assert.deepEqual(vis.json.agendamentos.map((g) => g.profissional_id), ['pro2']);
});

test('exclusões de atendimento e saída ficam no registro de auditoria', async () => {
  const { chamar, db } = await novoAmbiente();
  db.exec(`INSERT INTO saidas (id, clinica_id, data, categoria, descricao_final, origem, valor) VALUES ('s1', 'c1', '${hojeBrasilia()}', 'OUTROS', 'Café', 'Gaveta', 10)`);
  assert.equal((await chamar('DELETE', '/saidas/s1')).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM logs_auditoria WHERE acao = 'SAIDA_EXCLUIDA'").get().n, 1);
});

test('assinatura suspensa bloqueia com 402', async () => {
  const { chamar, db } = await novoAmbiente();
  db.exec("UPDATE assinaturas SET is_exempt = 0, subscription_status = 'SUSPENDED' WHERE clinica_id = 'c1'");
  const r = await chamar('GET', '/dados-iniciais');
  assert.equal(r.status, 402);
  assert.equal(r.json.codigo, 'ASSINATURA_BLOQUEADA');
});

test('evolução clínica: edita só o autor; exclui só a Administração (com registro)', async () => {
  const { chamar, db } = await novoAmbiente();
  const nova = await chamar('POST', '/pacientes/p1/evolucoes', { data_atendimento: hojeBrasilia(), descricao: 'Restauração 16' }, 'pro1');
  assert.equal(nova.status, 201);
  const rota = `/pacientes/p1/evolucoes/${nova.json.id}`;
  const corpo = { data_atendimento: hojeBrasilia(), descricao: 'Alterada' };
  assert.equal((await chamar('PUT', rota, corpo, 'pro2')).status, 403);
  assert.equal((await chamar('PUT', rota, corpo, 'adm1')).status, 403);
  assert.equal((await chamar('PUT', rota, corpo, 'pro1')).status, 200);
  assert.equal((await chamar('DELETE', rota, undefined, 'pro1')).status, 403);
  assert.equal((await chamar('DELETE', rota, undefined, 'rec1')).status, 403);
  assert.equal((await chamar('DELETE', rota, undefined, 'adm1')).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM evolucoes_clinicas').get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM logs_auditoria WHERE acao = 'EVOLUCAO_EXCLUIDA'").get().n, 1);
});

test('exclusão de atendimento: Recepção pede, Administração aprova ou rejeita', async () => {
  const { chamar, db } = await novoAmbiente();
  const novo = async () => (await chamar('POST', '/atendimentos', {
    data: hojeBrasilia(), pacienteId: 'p1', procedimento: 'Limpeza', espNome: 'CLINICO', formaId: 'pix',
    dentistaVendaId: 'AUSENTE', dentistaExecId: 'AUSENTE', valorPago: 100
  }, 'rec1')).json.id;
  const total = () => db.prepare('SELECT COUNT(*) n FROM atendimentos').get().n;

  const a1 = await novo();
  assert.equal((await chamar('DELETE', `/atendimentos/${a1}`, {}, 'rec1')).status, 400); // sem motivo
  const pedido = await chamar('DELETE', `/atendimentos/${a1}`, { motivo: 'Lançado em duplicidade' }, 'rec1');
  assert.equal(pedido.status, 202);
  assert.equal(pedido.json.modo, 'pendente');
  assert.equal(total(), 1); // continua até a Administração decidir
  assert.equal((await chamar('DELETE', `/atendimentos/${a1}`, { motivo: 'de novo' }, 'rec1')).status, 409);
  assert.deepEqual((await chamar('GET', '/dados-iniciais', undefined, 'rec1')).json.exclusoes_pendentes, [a1]);

  const aprov = await chamar('GET', '/aprovacoes');
  assert.equal(aprov.json.exclusoes.length, 1);
  assert.equal((await chamar('POST', `/aprovacoes/exclusao/${aprov.json.exclusoes[0].id}`, { decisao: 'aprovado' }, 'rec1')).status, 403);
  assert.equal((await chamar('POST', `/aprovacoes/exclusao/${aprov.json.exclusoes[0].id}`, { decisao: 'aprovado' })).status, 200);
  assert.equal(total(), 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM logs_auditoria WHERE acao = 'EXCLUSAO_ATENDIMENTO_APROVADA'").get().n, 1);

  const a2 = await novo();
  await chamar('DELETE', `/atendimentos/${a2}`, { motivo: 'Teste' }, 'rec1');
  const sol2 = (await chamar('GET', '/aprovacoes')).json.exclusoes[0].id;
  assert.equal((await chamar('POST', `/aprovacoes/exclusao/${sol2}`, { decisao: 'rejeitado' })).status, 200);
  assert.equal(total(), 1);
  assert.deepEqual((await chamar('GET', '/dados-iniciais', undefined, 'rec1')).json.exclusoes_pendentes, []);

  // Administração exclui direto
  assert.equal((await chamar('DELETE', `/atendimentos/${a2}`)).json.modo, 'excluido');
  assert.equal(total(), 0);
});

test('histórico de alterações: só a Administração, só da própria clínica, por período', async () => {
  const { chamar, db } = await novoAmbiente();
  db.exec(`INSERT INTO logs_auditoria (id, clinica_id, usuario_id, acao, detalhes, criado_em) VALUES
    ('l1', 'c1', 'rec1', 'SAIDA_EXCLUIDA', '{}', '2026-12-10 12:00:00'),
    ('l2', 'c1', 'adm1', 'USUARIO_DESATIVADO', 'x', '2026-12-11 02:00:00'),
    ('l3', 'c2', 'adm2', 'SAIDA_EXCLUIDA', '{}', '2026-12-10 12:00:00')`);
  assert.equal((await chamar('GET', '/historico?inicio=2026-12-01&fim=2026-12-31', undefined, 'rec1')).status, 403);
  assert.equal((await chamar('GET', '/historico?inicio=2026-12-31&fim=2026-12-01')).status, 400);
  const r = await chamar('GET', '/historico?inicio=2026-12-10&fim=2026-12-10');
  // l2 foi gravado 02:00 UTC do dia 11 = 23:00 do dia 10 em Brasília
  assert.deepEqual(r.json.registros.map((x) => x.id), ['l2', 'l1']);
  assert.equal(r.json.registros[1].usuario_nome, 'Recepção Um');
  assert.equal(r.json.registros[0].criado_em, '2026-12-10 23:00:00');
});

test('anexo do paciente: envia, lista e exclui', async () => {
  const { env, tokens, db } = await novoAmbiente();
  const { default: worker } = await import('../_worker/worker.js');
  const fd = new FormData();
  fd.append('arquivo', new File([new Uint8Array([1, 2, 3])], 'exame.pdf', { type: 'application/pdf' }));
  fd.append('paciente_id', 'p1');
  const r = await worker.fetch(new Request('https://api.teste/documentos/upload', {
    method: 'POST', headers: { Authorization: `Bearer ${tokens.adm1}` }, body: fd
  }), env);
  assert.equal(r.status, 201);
  const { documento_id } = await r.json();
  assert.equal(db.prepare('SELECT nome_original FROM documentos WHERE id = ?').get(documento_id).nome_original, 'exame.pdf');
  db.exec("DELETE FROM pacientes WHERE id = 'p1'");
  assert.equal(db.prepare('SELECT count(*) n FROM documentos').get().n, 0);
});

test('procedimento do dente pode trocar entre permanente e decíduo (15 <-> 55)', async () => {
  const { chamar, db } = await novoAmbiente();
  const criado = await chamar('POST', '/pacientes/p1/procedimentos', { dente_fdi: '15', descricao: 'Restauração', valor: 100 });
  assert.equal(criado.status, 201);
  const dente = () => db.prepare('SELECT dente_fdi FROM procedimentos_paciente WHERE id = ?').get(criado.json.id).dente_fdi;
  await chamar('PUT', `/pacientes/p1/procedimentos/${criado.json.id}`, { dente_fdi: '55', descricao: 'Restauração', valor: 100 });
  assert.equal(dente(), '55');
  await chamar('PUT', `/pacientes/p1/procedimentos/${criado.json.id}`, { descricao: 'Restauração', valor: 100 });
  assert.equal(dente(), '55'); // sem dente_fdi no corpo, mantém
  await chamar('PUT', `/pacientes/p1/procedimentos/${criado.json.id}`, { dente_fdi: '58', descricao: 'Restauração', valor: 100 });
  assert.equal(dente(), '55'); // 58 não existe na dentição decídua
});

test('odontograma: apagar a descrição não salva item vazio (o item sai do orçamento pelo DELETE)', async () => {
  const { chamar, db } = await novoAmbiente();
  const id = '11111111-2222-4333-8444-555555555555';
  assert.equal((await chamar('POST', '/pacientes/p1/procedimentos', { id, dente_fdi: '16', descricao: 'Coroa', valor: 900 })).status, 201);
  // reenvio com o mesmo id (autossalvamento/offline) não duplica
  assert.equal((await chamar('POST', '/pacientes/p1/procedimentos', { id, dente_fdi: '16', descricao: 'Coroa', valor: 900 })).json.ja_registrado, true);
  assert.equal((await chamar('PUT', `/pacientes/p1/procedimentos/${id}`, { descricao: '   ', valor: 0 })).status, 400);
  assert.equal(db.prepare('SELECT descricao FROM procedimentos_paciente WHERE id = ?').get(id).descricao, 'Coroa');
  await chamar('DELETE', `/pacientes/p1/procedimentos/${id}`);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM procedimentos_paciente').get().n, 0);
});

test('registrar utilização lança uma única evolução clínica (autor = quem registrou)', async () => {
  for (const modalidade of ['clinica', 'consultorio']) {
    const { chamar, db } = await novoAmbiente();
    if (modalidade === 'consultorio') db.exec("UPDATE clinicas SET modalidade = 'consultorio' WHERE id = 'c1'");
    const proc = await chamar('POST', '/pacientes/p1/procedimentos', { dente_fdi: '55', descricao: 'Restauração', valor: 150 });
    const r = await chamar('POST', `/pacientes/p1/procedimentos/${proc.json.id}/utilizar`, {
      dentista_id: 'pro2', especialidade: 'CLINICO', valor_utilizado: 150, data_utilizacao: hojeBrasilia()
    }, 'pro1');
    assert.equal(r.status, 200, modalidade);
    assert.equal(r.json.evolucao_id, `util-evol-${proc.json.id}`);
    const evols = (await chamar('GET', '/pacientes/p1/evolucoes')).json.evolucoes;
    assert.equal(evols.length, 1);
    assert.equal(evols[0].profissional_id, 'pro1');
    assert.equal(evols[0].data_atendimento, hojeBrasilia());
    assert.match(evols[0].descricao, /Dente 55: Restauração/);
    assert.match(evols[0].descricao, /Profissional: Dr\. Bruno/);
    // segundo clique: recusado e sem nova evolução
    assert.equal((await chamar('POST', `/pacientes/p1/procedimentos/${proc.json.id}/utilizar`, { valor_utilizado: 150 }, 'pro1')).status, 409);
    assert.equal((await chamar('GET', '/pacientes/p1/evolucoes')).json.evolucoes.length, 1);
    const atend = db.prepare("SELECT COUNT(*) AS n FROM atendimentos WHERE id = ?").get(`util-${proc.json.id}`).n;
    assert.equal(atend, modalidade === 'consultorio' ? 1 : 0);
    // quem registrou pode editar o texto da evolução
    assert.equal((await chamar('PUT', `/pacientes/p1/evolucoes/${evols[0].id}`, { data_atendimento: hojeBrasilia(), descricao: 'Ajustado' }, 'pro1')).status, 200);
  }
});

test('desfazer utilização: quem registrou ou a Administração; evolução fica com nota e novo registro gera outra', async () => {
  for (const modalidade of ['clinica', 'consultorio']) {
    const { chamar, db } = await novoAmbiente();
    if (modalidade === 'consultorio') db.exec("UPDATE clinicas SET modalidade = 'consultorio' WHERE id = 'c1'");
    const proc = (await chamar('POST', '/pacientes/p1/procedimentos', { dente_fdi: '16', descricao: 'Coroa', valor: 900 })).json.id;
    const utilizar = (quem) => chamar('POST', `/pacientes/p1/procedimentos/${proc}/utilizar`, { valor_utilizado: 900, data_utilizacao: hojeBrasilia() }, quem);
    const desfazer = (quem) => chamar('POST', `/pacientes/p1/procedimentos/${proc}/desfazer-utilizacao`, { motivo: 'clique errado' }, quem);
    assert.equal((await utilizar('pro1')).status, 200);

    assert.equal((await desfazer('pro2')).status, 403, modalidade); // outro profissional
    assert.equal((await desfazer('rec1')).status, 403);
    assert.equal((await desfazer('pro1')).status, 200); // quem registrou
    assert.equal((await desfazer('pro1')).status, 409); // já desfeita

    const p = db.prepare('SELECT utilizado, status, valor_utilizado, data_utilizacao FROM procedimentos_paciente WHERE id = ?').get(proc);
    assert.deepEqual({ ...p }, { utilizado: 0, status: 'Pendente', valor_utilizado: 0, data_utilizacao: null });
    let evols = (await chamar('GET', '/pacientes/p1/evolucoes')).json.evolucoes;
    assert.equal(evols.length, 1); // não apaga o registro clínico
    assert.match(evols[0].descricao, /Utilização desfeita em .* por Dra\. Ana — clique errado/);
    assert.notEqual(evols[0].id, `util-evol-${proc}`);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM atendimentos').get().n, 0);
    assert.ok(db.prepare("SELECT 1 FROM logs_auditoria WHERE acao = 'UTILIZACAO_DESFEITA'").get());

    // registrar de novo gera nova evolução (e novo atendimento no consultório); Administração também desfaz
    assert.equal((await utilizar('pro2')).status, 200);
    evols = (await chamar('GET', '/pacientes/p1/evolucoes')).json.evolucoes;
    assert.equal(evols.length, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM atendimentos').get().n, modalidade === 'consultorio' ? 1 : 0);
    assert.equal((await desfazer('pro1')).status, 403); // agora quem registrou foi pro2
    assert.equal((await desfazer('adm1')).status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM atendimentos').get().n, 0);
  }
});

test('excluir item já utilizado tira o atendimento do faturamento e anota a evolução', async () => {
  const { chamar, db } = await novoAmbiente();
  db.exec("UPDATE clinicas SET modalidade = 'consultorio' WHERE id = 'c1'");
  const proc = (await chamar('POST', '/pacientes/p1/procedimentos', { descricao: 'Limpeza', valor: 200 })).json.id;
  await chamar('POST', `/pacientes/p1/procedimentos/${proc}/utilizar`, { valor_utilizado: 200, data_utilizacao: hojeBrasilia() }, 'pro1');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM atendimentos').get().n, 1);
  assert.equal((await chamar('DELETE', `/pacientes/p1/procedimentos/${proc}`, undefined, 'pro2')).status, 403);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM atendimentos').get().n, 1);
  assert.equal((await chamar('DELETE', `/pacientes/p1/procedimentos/${proc}`, undefined, 'pro1')).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM procedimentos_paciente').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM atendimentos').get().n, 0);
  const ev = (await chamar('GET', '/pacientes/p1/evolucoes')).json.evolucoes;
  assert.equal(ev.length, 1);
  assert.match(ev[0].descricao, /Procedimento utilizado excluído do orçamento/);
  assert.equal((await chamar('DELETE', `/pacientes/p1/procedimentos/${proc}`, undefined, 'pro1')).status, 200); // repetido

  // atendimento órfão (versões antigas) sai junto com o procedimento não utilizado
  const p2 = (await chamar('POST', '/pacientes/p1/procedimentos', { descricao: 'Raspagem', valor: 50 })).json.id;
  db.prepare(`INSERT INTO atendimentos (id, clinica_id, paciente_id, paciente_nome, data, procedimento, especialidade_nome, forma_pagamento_id, forma_pagamento_nome,
    valor_pago, valor_final, dentista_venda_id, dentista_exec_id, status_aprovacao) VALUES (?, 'c1', 'p1', 'Paciente Teste', ?, 'Raspagem', '', 'orcamento', 'Orçamento', 50, 50, 'AUSENTE', 'pro1', 'aprovado')`)
    .run(`util-${p2}`, hojeBrasilia());
  assert.equal((await chamar('DELETE', `/pacientes/p1/procedimentos/${p2}`)).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM atendimentos').get().n, 0);
});

test('procedimento: dente inválido é recusado e item utilizado não é editado (só depois de desfazer)', async () => {
  const { chamar, db } = await novoAmbiente();
  assert.equal((await chamar('POST', '/pacientes/p1/procedimentos', { dente_fdi: '99', descricao: 'X', valor: 1 })).status, 400);
  assert.equal((await chamar('POST', '/pacientes/p1/procedimentos', { dente_fdi: '', descricao: 'Profilaxia', valor: 100 })).status, 201);
  const { json } = await chamar('POST', '/pacientes/p1/procedimentos', { dente_fdi: '55', descricao: 'Restauração', valor: 200 });
  assert.equal((await chamar('POST', `/pacientes/p1/procedimentos/${json.id}/utilizar`, {})).status, 200);
  const editar = await chamar('PUT', `/pacientes/p1/procedimentos/${json.id}`, { descricao: 'Outra', valor: 1, status: 'Pendente' });
  assert.equal(editar.status, 409);
  const linha = db.prepare('SELECT descricao, status, utilizado FROM procedimentos_paciente WHERE id = ?').get(json.id);
  assert.deepEqual({ ...linha }, { descricao: 'Restauração', status: 'Realizado', utilizado: 1 });
  assert.equal((await chamar('POST', `/pacientes/p1/procedimentos/${json.id}/desfazer-utilizacao`, {})).status, 200);
  assert.equal((await chamar('PUT', `/pacientes/p1/procedimentos/${json.id}`, { descricao: 'Outra', valor: 1 })).status, 200);
});

test('dentista desativado continua com nome disponível (usuarios_inativos), fora da lista de ativos', async () => {
  const { chamar, db } = await novoAmbiente();
  db.exec("UPDATE usuarios SET ativo = 0 WHERE id = 'pro2'");
  const r = await chamar('GET', '/dados-iniciais');
  assert.ok(!r.json.usuarios.some((u) => u.id === 'pro2'));
  assert.deepEqual(r.json.usuarios_inativos.map((u) => [u.id, u.nome]), [['pro2', 'Dr. Bruno']]);
});

test('editar atendimento mantém a taxa e os percentuais do dia do lançamento', async () => {
  const { chamar, db } = await novoAmbiente();
  const base = { data: hojeBrasilia(), pacienteId: 'p1', procedimento: 'Restauração', espNome: 'CLINICO', formaId: 'debito',
    dentistaVendaId: 'pro1', dentistaExecId: 'pro2', valorPago: 1000, valorExecBruto: 1000, valorLab: 100 };
  const { json } = await chamar('POST', '/atendimentos', base);
  // Configurações mudam depois do lançamento
  db.exec("UPDATE taxas_pagamento SET taxa = 10 WHERE codigo = 'debito'; UPDATE especialidades SET percentual = 50 WHERE nome = 'CLINICO'; UPDATE clinicas SET percentual_venda = 20 WHERE id = 'c1'");
  assert.equal((await chamar('PUT', `/atendimentos/${json.id}`, { ...base, procedimento: 'Restauração corrigida' })).status, 200);
  const a = db.prepare('SELECT * FROM atendimentos WHERE id = ?').get(json.id);
  assert.equal(a.valor_final, 980);
  assert.equal(a.comissao_venda, 49);
  assert.equal(a.comissao_exec, 220);
  // Trocar a forma de pagamento usa a taxa atual da nova forma
  db.exec("UPDATE taxas_pagamento SET taxa = 1 WHERE codigo = 'pix'");
  await chamar('PUT', `/atendimentos/${json.id}`, { ...base, formaId: 'pix' });
  assert.equal(db.prepare('SELECT valor_final v FROM atendimentos WHERE id = ?').get(json.id).v, 990);
});

test('Recepção pede exclusão de saída; Administração aprova', async () => {
  const { chamar, db } = await novoAmbiente();
  db.exec(`INSERT INTO saidas (id, clinica_id, data, categoria, descricao_final, origem, valor) VALUES ('s1', 'c1', '${hojeBrasilia()}', 'OUTROS', 'Café', 'Gaveta', 10)`);
  assert.equal((await chamar('DELETE', '/saidas/s1', {}, 'rec1')).status, 400);
  assert.equal((await chamar('DELETE', '/saidas/s1', { motivo: 'Duplicada' }, 'rec1')).status, 202);
  assert.equal((await chamar('DELETE', '/saidas/s1', { motivo: 'De novo' }, 'rec1')).status, 409);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM saidas WHERE id = 's1'").get().n, 1);
  const ini = await chamar('GET', '/dados-iniciais', undefined, 'rec1');
  assert.deepEqual(ini.json.exclusoes_saidas_pendentes, ['s1']);
  const ap = await chamar('GET', '/aprovacoes');
  assert.equal(ap.json.exclusoes.length, 1);
  assert.equal(ap.json.exclusoes[0].tipo, 'exclusao_saida');
  assert.equal((await chamar('POST', `/aprovacoes/exclusao/${ap.json.exclusoes[0].id}`, { decisao: 'aprovado' })).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM saidas WHERE id = 's1'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM logs_auditoria WHERE acao = 'EXCLUSAO_SAIDA_APROVADA'").get().n, 1);
});

test('pagamento do paciente: Recepção pede exclusão, Administração exclui com registro', async () => {
  const { chamar, db } = await novoAmbiente();
  const { json } = await chamar('POST', '/pacientes/p1/pagamentos', { valor: 100, forma_pagamento: 'Pix' }, 'rec1');
  assert.equal((await chamar('DELETE', `/pacientes/p1/pagamentos/${json.id}`, { motivo: 'Lançado errado' }, 'rec1')).status, 202);
  const lista = await chamar('GET', '/pacientes/p1/pagamentos', undefined, 'rec1');
  assert.equal(lista.json.pagamentos[0].exclusao_pendente, 1);
  const ap = await chamar('GET', '/aprovacoes');
  const pedido = ap.json.exclusoes.find((e) => e.tipo === 'exclusao_pagamento_paciente');
  assert.ok(pedido);
  assert.equal((await chamar('POST', `/aprovacoes/exclusao/${pedido.id}`, { decisao: 'rejeitado' })).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pagamentos_pacientes').get().n, 1);
  assert.equal((await chamar('DELETE', `/pacientes/p1/pagamentos/${json.id}`)).status, 200);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM pagamentos_pacientes').get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM logs_auditoria WHERE acao = 'PAGAMENTO_PACIENTE_EXCLUIDO'").get().n, 1);
});

test('saída: valor zero/negativo e data inválida são recusados; retroativa da Recepção vai para o histórico', async () => {
  const { chamar, db } = await novoAmbiente();
  const base = { data: hojeBrasilia(), categoria: 'OUTROS', descricaoFinal: 'Café', origem: 'Gaveta', valor: 10 };
  assert.equal((await chamar('POST', '/saidas', { ...base, valor: 0 }, 'rec1')).status, 400);
  assert.equal((await chamar('POST', '/saidas', { ...base, valor: -5 }, 'rec1')).status, 400);
  assert.equal((await chamar('POST', '/saidas', { ...base, data: '2026-13-45' }, 'rec1')).status, 400);
  assert.equal((await chamar('POST', '/saidas', { ...base, dentistaId: 'pro-de-outra' }, 'rec1')).status, 400);
  const r = await chamar('POST', '/saidas', { ...base, data: '2020-01-02', justificativaRetroativa: 'Esqueci' }, 'rec1');
  assert.equal(r.json.status_aprovacao, 'pendente');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM logs_auditoria WHERE acao = 'SAIDA_RETROATIVA'").get().n, 1);
});

test('aprovações: lançamento já aprovado não pode ser rejeitado depois', async () => {
  const { chamar, db } = await novoAmbiente();
  const r = await chamar('POST', '/atendimentos', { data: '2020-01-02', pacienteId: 'p1', procedimento: 'x', espNome: 'CLINICO', formaId: 'pix', dentistaVendaId: 'AUSENTE', dentistaExecId: 'AUSENTE', valorPago: 50, justificativaRetroativa: 'Esqueci' }, 'rec1');
  assert.equal((await chamar('POST', `/aprovacoes/atendimento/${r.json.id}`, { decisao: 'aprovado' })).status, 200);
  assert.equal((await chamar('POST', `/aprovacoes/atendimento/${r.json.id}`, { decisao: 'rejeitado' })).status, 409);
  assert.equal(db.prepare('SELECT status_aprovacao s FROM atendimentos WHERE id = ?').get(r.json.id).s, 'aprovado');
  assert.equal((await chamar('POST', '/aprovacoes/paciente/p1', { decisao: 'aprovado' })).status, 409);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM pacientes WHERE id = 'p1'").get().n, 1);
});
