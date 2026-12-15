// Conferências rápidas da interface (sem navegador)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const raiz = new URL('../', import.meta.url);
const ler = (f) => readFileSync(new URL(f, raiz), 'utf8');
const jsDaRaiz = readdirSync(raiz).filter((f) => f.endsWith('.js'));

test('todos os .js têm sintaxe válida', () => {
  for (const f of [...jsDaRaiz, '_worker/worker.js']) {
    execFileSync(process.execPath, ['--check', new URL(f, raiz).pathname]);
  }
});

test('todo script do index.html existe e está na lista do modo offline (sw.js)', () => {
  const index = ler('index.html');
  const sw = ler('sw.js');
  const scripts = [...index.matchAll(/<script src="([^"?:]+)(\?v=[^"]+)?"/g)].map((m) => m[1]);
  assert.ok(scripts.length > 5);
  for (const s of scripts) {
    assert.ok(jsDaRaiz.includes(s), `${s} não existe`);
    assert.ok(sw.includes(`'${s}'`), `${s} falta na lista ARQUIVOS do sw.js`);
  }
});

test('ids do index.html não se repetem', () => {
  const ids = [...ler('index.html').matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  const repetidos = ids.filter((id, i) => ids.indexOf(id) !== i);
  assert.deepEqual(repetidos, []);
});

test('planilha .csv: separador ";", acentos (BOM), aspas e proteção contra fórmula', async () => {
  const vm = await import('node:vm');
  const window = { };
  const contexto = vm.createContext({ window, document: { readyState: 'complete', getElementById: () => null }, setTimeout });
  vm.runInContext(ler('exportar.js'), contexto);
  const csv = window.ExportarModule.montarCSV(['Nome', 'Obs'], [['José; Silva', '=SOMA(A1)'], ['Ana "Bia"', '-12,50']]);
  assert.ok(csv.startsWith('﻿'));
  assert.equal(csv.slice(1), 'Nome;Obs\r\n"José; Silva";\'=SOMA(A1)\r\n"Ana ""Bia""";-12,50');
});
