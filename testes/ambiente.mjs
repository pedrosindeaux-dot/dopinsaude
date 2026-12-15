// Ambiente de teste do Worker: banco D1 simulado em memória (node:sqlite) com o esquema
// de produção, tokens de sessão assinados e um atalho para chamar as rotas.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../_worker/worker.js';

const ESQUEMA = readFileSync(new URL('./esquema.sql', import.meta.url), 'utf8');
export const JWT_SECRET = 'segredo-de-teste';

function d1Simulado(db) {
  const comando = (sql, args = []) => ({
    bind: (...a) => comando(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    _executar: () => {
      const st = db.prepare(sql);
      if (/\bRETURNING\b/i.test(sql) || /^\s*SELECT/i.test(sql)) return { results: st.all(...args), meta: { changes: 0 } };
      return { meta: { changes: Number(st.run(...args).changes) } };
    }
  });
  return {
    prepare: (sql) => comando(sql),
    // batch do D1 é uma transação: se um comando falha, nada é gravado
    batch: async (lista) => {
      db.exec('BEGIN');
      try {
        const res = lista.map((c) => c._executar());
        db.exec('COMMIT');
        return res;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    }
  };
}

function r2Simulado() {
  const objetos = new Map();
  return {
    objetos,
    put: async (k, v, o) => { objetos.set(k, { v, o }); },
    get: async (k) => (objetos.has(k) ? { body: objetos.get(k).v, httpMetadata: objetos.get(k).o?.httpMetadata } : null),
    delete: async (k) => { [].concat(k).forEach((x) => objetos.delete(x)); },
    list: async ({ prefix }) => ({ objects: [...objetos.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false })
  };
}

const b64 = (s) => Buffer.from(s).toString('base64url');
export async function token(payload, segredo = JWT_SECRET) {
  const h = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const b = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + 3600 }));
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = Buffer.from(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${h}.${b}`))).toString('base64url');
  return `${h}.${b}.${s}`;
}

export const hojeBrasilia = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

// Cria um banco novo com duas clínicas (c1 e c2, cortesia) e usuários de cada perfil.
// Senha de todos: "senha123".
export async function novoAmbiente() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(ESQUEMA);
  const env = { JWT_SECRET, DB: d1Simulado(db), ARQUIVOS: r2Simulado() };
  const senha = await (async () => {
    // mesmo formato do worker (PBKDF2 salt:hash), gerado pelo próprio cadastro de usuário
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode('senha123'), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, base, 256);
    const hex = (b) => Buffer.from(b).toString('hex');
    return `${hex(salt)}:${hex(bits)}`;
  })();
  db.exec(`INSERT INTO clinicas (id, nome) VALUES ('c1', 'Clínica Um'), ('c2', 'Clínica Dois');
    INSERT INTO assinaturas (clinica_id, is_exempt) VALUES ('c1', 1), ('c2', 1);
    INSERT INTO especialidades (id, clinica_id, nome, percentual) VALUES ('e1', 'c1', 'CLINICO', 25), ('e2', 'c1', 'ORTO', 30);
    INSERT INTO taxas_pagamento (id, clinica_id, codigo, nome, taxa) VALUES ('t1', 'c1', 'pix', 'Pix', 0), ('t2', 'c1', 'debito', 'Débito', 2);`);
  const ins = db.prepare('INSERT INTO usuarios (id, clinica_id, nome, usuario, senha_hash, perfil) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run('adm1', 'c1', 'Admin Um', 'admin1', senha, 'Administração');
  ins.run('rec1', 'c1', 'Recepção Um', 'recepcao1', senha, 'Recepção');
  ins.run('pro1', 'c1', 'Dra. Ana', 'ana', senha, 'Profissional');
  ins.run('pro2', 'c1', 'Dr. Bruno', 'bruno', senha, 'Profissional');
  ins.run('adm2', 'c2', 'Admin Dois', 'admin2', senha, 'Administração');
  db.exec(`INSERT INTO pacientes (id, clinica_id, nome) VALUES ('p1', 'c1', 'Paciente Teste'), ('p2', 'c2', 'Paciente da Outra');`);

  const tokens = {};
  for (const [id, cid, perfil] of [['adm1', 'c1', 'Administração'], ['rec1', 'c1', 'Recepção'], ['pro1', 'c1', 'Profissional'], ['pro2', 'c1', 'Profissional'], ['adm2', 'c2', 'Administração']]) {
    tokens[id] = await token({ usuario_id: id, clinica_id: cid, perfil });
  }

  async function chamar(metodo, rota, corpo, quem = 'adm1') {
    const headers = { 'Content-Type': 'application/json' };
    if (quem) headers.Authorization = `Bearer ${tokens[quem] || quem}`;
    const resp = await worker.fetch(new Request(`https://api.teste${rota}`, {
      method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo)
    }), env);
    const texto = await resp.text();
    let json = null;
    try { json = JSON.parse(texto); } catch { /* resposta binária */ }
    return { status: resp.status, json };
  }

  return { db, env, chamar, tokens };
}
