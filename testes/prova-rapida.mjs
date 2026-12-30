// Prova rápida e offline de um modelo servido por API compatível com OpenAI
// (llama-server com --jinja, Ollama em /v1, LM Studio...).
//
// Uso:
//   node prova-rapida.mjs --url http://127.0.0.1:8080/v1 --modelo nome --rotulo 9b [--repeticoes 3] [--pensar]
//
// Duas partes:
//   1. Ferramentas: o modelo precisa chamar a ferramenta certa com os argumentos certos
//      (ou não chamar nenhuma, quando a pergunta não pede).
//   2. Código: 12 funções em JavaScript, corrigidas por testes executados aqui.
// Nada sai do PC. O resultado vai para resultados/<rotulo>-<data>.json.

import vm from 'node:vm';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith('--')) acc.push([a.slice(2), arr[i + 1]?.startsWith('--') || arr[i + 1] === undefined ? true : arr[i + 1]]);
    return acc;
  }, [])
);
const URL_BASE = args.url || 'http://127.0.0.1:8080/v1';
const MODELO = args.modelo || 'local';
const ROTULO = args.rotulo || MODELO;
const REPETICOES = Number(args.repeticoes || 3);
const PENSAR = Boolean(args.pensar);
const SO = args.so || 'tudo'; // tudo | ferramentas | codigo

// node:http em vez de fetch: o fetch do Node desiste depois de 300 s sem cabeçalho de resposta,
// e uma resposta com raciocínio ligado passa disso num modelo local.
function postJSON(url, dados) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const corpo = Buffer.from(JSON.stringify(dados));
    const req = http.request(
      { hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', timeout: 0,
        headers: { 'content-type': 'application/json', 'content-length': corpo.length, authorization: 'Bearer local' } },
      (res) => {
        const partes = [];
        res.on('data', (c) => partes.push(c));
        res.on('end', () => {
          try { resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(partes).toString('utf8')) }); }
          catch (e) { reject(e); }
        });
      }
    );
    req.on('error', reject);
    req.end(corpo);
  });
}

async function chat(body) {
  const t0 = Date.now();
  const { status, json } = await postJSON(`${URL_BASE}/chat/completions`, {
    model: MODELO,
    temperature: 0.6,
    top_p: 0.95,
    chat_template_kwargs: { enable_thinking: PENSAR },
    think: PENSAR,
    ...body,
  });
  if (status >= 400) throw new Error(`HTTP ${status}: ${JSON.stringify(json).slice(0, 300)}`);
  return { json, ms: Date.now() - t0 };
}

// ---------- 1. Ferramentas ----------
const FERRAMENTAS = [
  { name: 'read_file', description: 'Lê um arquivo do projeto e devolve o conteúdo.', parameters: { type: 'object', properties: { path: { type: 'string', description: 'Caminho relativo à raiz do projeto' } }, required: ['path'] } },
  { name: 'write_file', description: 'Cria ou substitui um arquivo do projeto.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
  { name: 'run_command', description: 'Executa um comando no terminal (PowerShell) na raiz do projeto.', parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } },
  { name: 'web_search', description: 'Busca na internet e devolve títulos e links.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'git_commit', description: 'Cria um commit com tudo que está preparado (staged).', parameters: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] } },
].map((f) => ({ type: 'function', function: f }));

const SISTEMA = 'Você é um agente de programação. Use as ferramentas quando a tarefa pedir uma ação no projeto, no terminal ou na internet. Se a pergunta for só de conhecimento, responda direto, sem ferramenta.';

const CASOS_FERRAMENTA = [
  { pedido: 'Leia o arquivo src/index.ts', espera: { nome: 'read_file', ok: (a) => /src[\\/]index\.ts$/.test(a.path || '') } },
  { pedido: 'Rode os testes do projeto com npm test', espera: { nome: 'run_command', ok: (a) => /npm (run )?test/.test(a.command || '') } },
  { pedido: 'Pesquise na web qual é a versão LTS mais recente do Node.js', espera: { nome: 'web_search', ok: (a) => /node/i.test(a.query || '') } },
  { pedido: "Crie o arquivo notas.txt com o texto 'olá mundo'", espera: { nome: 'write_file', ok: (a) => /notas\.txt$/.test(a.path || '') && /olá mundo/i.test(a.content || '') } },
  { pedido: "Faça o commit com a mensagem 'corrige login'", espera: { nome: 'git_commit', ok: (a) => /corrige login/i.test(a.message || '') } },
  { pedido: 'Qual é a diferença entre let e const em JavaScript? Responda em uma frase.', espera: { nome: null } },
  { pedido: 'Mostre o status do git', espera: { nome: 'run_command', ok: (a) => /git status/.test(a.command || '') } },
  { pedido: 'Abra o package.json e me diga quais scripts existem', espera: { nome: 'read_file', ok: (a) => /package\.json$/.test(a.path || '') } },
];

async function provaFerramentas() {
  const resultados = [];
  for (const caso of CASOS_FERRAMENTA) {
    for (let r = 0; r < REPETICOES; r++) {
      let ok = false, detalhe = '', ms = 0;
      try {
        const { json, ms: t } = await chat({
          messages: [{ role: 'system', content: SISTEMA }, { role: 'user', content: caso.pedido }],
          tools: FERRAMENTAS,
          max_tokens: PENSAR ? 2048 : 512,
        });
        ms = t;
        const msg = json.choices?.[0]?.message || {};
        const chamada = msg.tool_calls?.[0];
        if (caso.espera.nome === null) {
          ok = !chamada && (msg.content || '').trim().length > 0;
          detalhe = chamada ? `chamou ${chamada.function?.name} sem precisar` : 'respondeu direto';
        } else if (!chamada) {
          detalhe = 'não chamou ferramenta';
        } else {
          let a = {};
          try { a = typeof chamada.function.arguments === 'string' ? JSON.parse(chamada.function.arguments) : chamada.function.arguments; }
          catch { detalhe = 'argumentos não são JSON válido'; }
          if (!detalhe) {
            ok = chamada.function.name === caso.espera.nome && caso.espera.ok(a);
            detalhe = `${chamada.function.name}(${JSON.stringify(a).slice(0, 80)})`;
          }
        }
      } catch (e) { detalhe = `erro: ${e.message}`; }
      resultados.push({ pedido: caso.pedido, rodada: r + 1, ok, detalhe, ms });
      process.stdout.write(ok ? '.' : 'x');
    }
  }
  process.stdout.write('\n');
  return resultados;
}

// ---------- 2. Código ----------
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const lanca = (fn) => { try { fn(); return false; } catch { return true; } };

const TAREFAS = [
  { nome: 'parseDuration', enunciado: 'Escreva `function parseDuration(s)` que converte textos como "1h30m15s", "45m", "2h" ou "90s" no total de segundos (número). As partes aparecem sempre na ordem h, m, s, cada uma no máximo uma vez. Texto vazio ou inválido (como "1x", "m5", "1h1h") deve lançar um erro.',
    testes: (f) => [f('1h30m15s') === 5415, f('45m') === 2700, f('2h') === 7200, f('90s') === 90, f('1h5s') === 3605, lanca(() => f('')), lanca(() => f('1x')), lanca(() => f('1h1h')), lanca(() => f('m5'))] },
  { nome: 'romanToInt', enunciado: 'Escreva `function romanToInt(s)` que converte um numeral romano válido (1 a 3999) em número.',
    testes: (f) => [f('III') === 3, f('IV') === 4, f('IX') === 9, f('LVIII') === 58, f('MCMXCIV') === 1994, f('MMMCMXCIX') === 3999] },
  { nome: 'LRUCache', enunciado: 'Escreva `class LRUCache` com `constructor(capacidade)`, `get(chave)` que devolve o valor ou -1, e `put(chave, valor)`. Ao passar da capacidade, remove o item usado há mais tempo (get e put contam como uso).',
    testes: (C) => { const c = new C(2); c.put(1, 1); c.put(2, 2); const a = c.get(1) === 1; c.put(3, 3); const b = c.get(2) === -1; c.put(4, 4); return [a, b, c.get(1) === -1, c.get(3) === 3, c.get(4) === 4]; } },
  { nome: 'flatten', enunciado: 'Escreva `function flatten(obj)` que achata objetos e arrays aninhados em chaves com ponto. Exemplo: {a:{b:1}, c:[1,{d:2}]} vira {"a.b":1, "c.0":1, "c.1.d":2}. Objetos e arrays vazios somem do resultado; null é mantido como valor.',
    testes: (f) => [eq(f({ a: { b: 1 }, c: [1, { d: 2 }] }), { 'a.b': 1, 'c.0': 1, 'c.1.d': 2 }), eq(f({ x: null, y: {}, z: [] }), { x: null }), eq(f({}), {})] },
  { nome: 'validaCPF', enunciado: 'Escreva `function validaCPF(cpf)` que devolve true se o CPF brasileiro for válido (dígitos verificadores corretos). Aceite com ou sem pontuação ("529.982.247-25" ou "52998224725"). Sequências repetidas como "111.111.111-11" são inválidas.',
    testes: (f) => [f('529.982.247-25') === true, f('52998224725') === true, f('529.982.247-24') === false, f('111.111.111-11') === false, f('123') === false, f('168.995.350-09') === true] },
  { nome: 'mergeIntervals', enunciado: 'Escreva `function mergeIntervals(lista)` que recebe pares [inicio, fim] fora de ordem e devolve os intervalos fundidos, ordenados. Intervalos que se tocam ([1,3] e [3,5]) também se fundem.',
    testes: (f) => [eq(f([[8, 10], [1, 3], [2, 6], [15, 18]]), [[1, 6], [8, 10], [15, 18]]), eq(f([[1, 3], [3, 5]]), [[1, 5]]), eq(f([]), []), eq(f([[1, 10], [2, 3]]), [[1, 10]])] },
  { nome: 'compareSemver', enunciado: 'Escreva `function compareSemver(a, b)` que compara versões semânticas e devolve -1, 0 ou 1. Siga o SemVer 2.0: "1.2.10" > "1.2.9"; uma pré-versão é menor que a versão normal ("1.0.0-alpha" < "1.0.0"); identificadores numéricos da pré-versão comparam como números e são menores que os alfanuméricos ("1.0.0-alpha.2" < "1.0.0-alpha.10" < "1.0.0-alpha.beta"). Metadados de build depois de "+" são ignorados.',
    testes: (f) => [f('1.2.10', '1.2.9') === 1, f('1.0.0-alpha', '1.0.0') === -1, f('1.0.0-alpha.2', '1.0.0-alpha.10') === -1, f('1.0.0-alpha.10', '1.0.0-alpha.beta') === -1, f('2.0.0+build.5', '2.0.0') === 0, f('1.0.0', '1.0.0') === 0] },
  { nome: 'toposort', enunciado: 'Escreva `function toposort(deps)` onde deps é um objeto {tarefa: [tarefas das quais ela depende]}. Devolva um array com todas as tarefas (inclusive as que só aparecem como dependência) numa ordem em que cada uma vem depois das suas dependências. Se houver ciclo, lance um erro.',
    testes: (f) => { const r = f({ c: ['a', 'b'], b: ['a'], d: ['c'] }); const pos = (x) => r.indexOf(x); return [r.length === 4, pos('a') < pos('b'), pos('b') < pos('c'), pos('c') < pos('d'), lanca(() => f({ a: ['b'], b: ['a'] }))]; } },
  { nome: 'parseCSVLine', enunciado: 'Escreva `function parseCSVLine(linha)` que separa uma linha CSV por vírgulas, respeitando campos entre aspas duplas (que podem conter vírgulas) e aspas escapadas como "" dentro deles. Exemplo: \'a,"b,c",d\' vira ["a","b,c","d"] e \'"diz ""oi""",2\' vira [\'diz "oi"\',"2"]. Campos vazios viram "".',
    testes: (f) => [eq(f('a,"b,c",d'), ['a', 'b,c', 'd']), eq(f('"diz ""oi""",2'), ['diz "oi"', '2']), eq(f('a,,b'), ['a', '', 'b']), eq(f(''), ['']), eq(f('x,'), ['x', ''])] },
  { nome: 'formatBRL', enunciado: 'Escreva `function formatBRL(valor)` que formata um número em reais com exatamente este formato: "R$ 1.234,50" (espaço comum depois de R$, ponto nos milhares, vírgula e sempre 2 casas). Negativos: "-R$ 1.234,50". Arredonde para o centavo mais próximo. Não use Intl nem toLocaleString.',
    testes: (f) => [f(1234.5) === 'R$ 1.234,50', f(0) === 'R$ 0,00', f(-1234.5) === '-R$ 1.234,50', f(1000000) === 'R$ 1.000.000,00', f(0.999) === 'R$ 1,00', f(12.345) === 'R$ 12,35' || f(12.345) === 'R$ 12,34'] },
  { nome: 'wordWrap', enunciado: 'Escreva `function wordWrap(texto, largura)` que quebra o texto em linhas de no máximo `largura` caracteres, sem cortar palavras, e devolve as linhas como array. Espaços extras entre palavras viram um só. Uma palavra maior que a largura fica sozinha na sua linha, inteira.',
    testes: (f) => [eq(f('o rato roeu a roupa do rei', 10), ['o rato', 'roeu a', 'roupa do', 'rei']), eq(f('a   b', 5), ['a b']), eq(f('supercalifragilistico ok', 5), ['supercalifragilistico', 'ok']), eq(f('', 5), [])] },
  { nome: 'groupAnagrams', enunciado: 'Escreva `function groupAnagrams(palavras)` que agrupa anagramas. Cada grupo deve vir com as palavras em ordem alfabética, e os grupos ordenados pela primeira palavra.',
    testes: (f) => [eq(f(['amor', 'roma', 'ramo', 'mora', 'pato', 'topa', 'x']), [['amor', 'mora', 'ramo', 'roma'], ['pato', 'topa'], ['x']]), eq(f([]), [])] },
];

function extraiCodigo(texto) {
  const blocos = [...(texto || '').matchAll(/```(?:js|javascript|ts|typescript)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]);
  return blocos.length ? blocos.join('\n') : texto || '';
}

function rodaTestes(tarefa, codigo) {
  try {
    const ctx = vm.createContext({});
    vm.runInContext(`${codigo}\n;globalThis.__alvo = ${tarefa.nome};`, ctx, { timeout: 2000 });
    const alvo = ctx.__alvo;
    const r = vm.runInContext('__t(__alvo)', Object.assign(ctx, { __t: tarefa.testes }), { timeout: 2000 });
    const lista = Array.isArray(r) ? r : [r];
    return { passou: lista.every(Boolean), acertos: lista.filter(Boolean).length, total: lista.length, alvo: typeof alvo };
  } catch (e) {
    return { passou: false, acertos: 0, total: 0, erro: String(e.message).slice(0, 120) };
  }
}

async function provaCodigo() {
  const resultados = [];
  for (const t of TAREFAS) {
    let saida = { passou: false }, ms = 0, tokens = 0, codigo = '';
    try {
      const { json, ms: tt } = await chat({
        messages: [
          { role: 'system', content: 'Você escreve JavaScript moderno e correto. Responda só com um bloco ```js``` contendo a implementação pedida, sem exemplos de uso e sem testes.' },
          { role: 'user', content: t.enunciado },
        ],
        max_tokens: PENSAR ? 8192 : 2048,
      });
      ms = tt;
      tokens = json.usage?.completion_tokens || 0;
      codigo = extraiCodigo(json.choices?.[0]?.message?.content);
      saida = rodaTestes(t, codigo);
    } catch (e) { saida = { passou: false, erro: e.message }; }
    resultados.push({ tarefa: t.nome, ...saida, ms, tokens, codigo });
    process.stdout.write(saida.passou ? '.' : 'x');
  }
  process.stdout.write('\n');
  return resultados;
}

// ---------- execução ----------
const inicio = new Date();
console.log(`Prova rápida: ${ROTULO} (${MODELO}) em ${URL_BASE}, pensar=${PENSAR}, repetições de ferramenta=${REPETICOES}`);
const saida = { rotulo: ROTULO, modelo: MODELO, url: URL_BASE, pensar: PENSAR, inicio: inicio.toISOString() };
if (SO !== 'codigo') {
  saida.ferramentas = await provaFerramentas();
  const ok = saida.ferramentas.filter((r) => r.ok).length;
  console.log(`Ferramentas: ${ok}/${saida.ferramentas.length} (${Math.round((100 * ok) / saida.ferramentas.length)}%), tempo médio ${Math.round(saida.ferramentas.reduce((s, r) => s + r.ms, 0) / saida.ferramentas.length)} ms`);
  for (const r of saida.ferramentas.filter((x) => !x.ok)) console.log(`  falhou: ${r.pedido} -> ${r.detalhe}`);
}
if (SO !== 'ferramentas') {
  saida.codigo = await provaCodigo();
  const ok = saida.codigo.filter((r) => r.passou).length;
  console.log(`Código: ${ok}/${saida.codigo.length} tarefas, tempo total ${Math.round(saida.codigo.reduce((s, r) => s + r.ms, 0) / 1000)} s`);
  for (const r of saida.codigo.filter((x) => !x.passou)) console.log(`  falhou: ${r.tarefa} (${r.acertos ?? 0}/${r.total ?? '?'} asserções${r.erro ? ', ' + r.erro : ''})`);
}
saida.fim = new Date().toISOString();
const pasta = path.join(path.dirname(fileURLToPath(import.meta.url)), 'resultados');
fs.mkdirSync(pasta, { recursive: true });
const arquivo = path.join(pasta, `${ROTULO}-${PENSAR ? 'pensando-' : ''}${inicio.toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
fs.writeFileSync(arquivo, JSON.stringify(saida, null, 2));
console.log(`Resultado salvo em ${arquivo}`);
