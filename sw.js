// ==================== SERVICE WORKER (DÔPIN SAÚDE) ====================
// Guarda os arquivos do sistema (telas, scripts, estilos, ícones) para que o
// DôPin abra mesmo sem internet. Os DADOS da clínica não passam por aqui:
// eles são guardados pelo offline.js. A API (workers.dev) nunca é interceptada.
const VERSAO = 'dopin-app-v1';

const ARQUIVOS = [
  './',
  'index.html',
  'style.css',
  'offline.js',
  'transicao.js',
  'api.js',
  'billing.js',
  'medicamentos.js',
  'pdf-documentos.js',
  'documentos.js',
  'prontuario.js',
  'agenda.js',
  'financeiro.js',
  'historico.js',
  'exportar.js',
  'master-conta.js',
  'master-precos.js',
  'master-excluir.js',
  'master-importar.js',
  'consultorio.js',
  'script.js',
  'responsive.js',
  'celular.js',
  'favicon.svg',
  'favicon.ico',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'dopin-icone.svg',
  'dopin-simbolo.svg'
];

// Bibliotecas e fontes de fora que o sistema usa (versões fixas)
const ORIGENS_EXTERNAS = ['https://unpkg.com', 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSAO);
    // Um arquivo que falhar não impede os outros
    await Promise.all(ARQUIVOS.map((url) =>
      cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
    ));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const nomes = await caches.keys();
    await Promise.all(nomes.filter((n) => n.startsWith('dopin-app-') && n !== VERSAO).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

const guardavel = (resp) => resp && (resp.ok || resp.type === 'opaque');

async function guardar(request, resp) {
  if (!guardavel(resp)) return;
  try {
    const cache = await caches.open(VERSAO);
    await cache.put(request, resp);
  } catch { /* cota cheia etc.: ignora */ }
}

async function doCache(request) {
  const cache = await caches.open(VERSAO);
  return (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
}

// Página: busca na internet (até 8 s); sem resposta, abre a cópia guardada
async function paginaRedePrimeiro(request) {
  const rede = fetch(request).then((resp) => {
    if (resp.ok) guardar(new Request(new URL('index.html', self.registration.scope).href), resp.clone());
    return resp;
  });
  const tempo = new Promise((resolve) => setTimeout(() => resolve(null), 8000));
  try {
    const resp = await Promise.race([rede, tempo]);
    if (resp) return resp;
  } catch { /* sem internet */ }
  const guardada = (await doCache(new Request(new URL('index.html', self.registration.scope).href))) || (await doCache(request));
  if (guardada) return guardada;
  return rede; // nada guardado: deixa o navegador mostrar o erro
}

// Arquivos com versão (?v=...) e bibliotecas externas: usa a cópia guardada; senão busca e guarda
async function cachePrimeiro(request) {
  const cache = await caches.open(VERSAO);
  const exato = await cache.match(request);
  if (exato) return exato;
  try {
    const resp = await fetch(request);
    guardar(request, resp.clone());
    return resp;
  } catch (err) {
    const parecido = await cache.match(request, { ignoreSearch: true });
    if (parecido) return parecido;
    throw err;
  }
}

// Demais arquivos do site: busca na internet e guarda; sem internet, usa a cópia
async function redeComReserva(request) {
  try {
    const resp = await fetch(request);
    guardar(request, resp.clone());
    return resp;
  } catch (err) {
    const guardado = await doCache(request);
    if (guardado) return guardado;
    throw err;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (request.mode === 'navigate') {
      event.respondWith(paginaRedePrimeiro(request));
    } else if (url.pathname.endsWith('/sw.js')) {
      return;
    } else if (url.searchParams.has('v')) {
      event.respondWith(cachePrimeiro(request));
    } else {
      event.respondWith(redeComReserva(request));
    }
    return;
  }

  if (ORIGENS_EXTERNAS.includes(url.origin)) {
    event.respondWith(cachePrimeiro(request));
  }
  // Qualquer outra origem (inclusive a API) segue direto para a internet
});
