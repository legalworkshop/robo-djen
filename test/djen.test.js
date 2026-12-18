import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as D from "../extensao/lib/djen.js";
import { hoje, somarDias } from "../extensao/lib/util.js";
import { instalarFetchFalso, soltarFetchFalso, fixtureJson, VIVO, VIVO_OAB, VIVO_UF } from "./simulacoes.js";

afterEach(() => soltarFetchFalso());
const semEspera = async () => {};

function itemSintetico(extra) {
  return Object.assign({
    id: 900000001,
    data_disponibilizacao: "2026-12-15",
    datadisponibilizacao: "15/12/2026",
    siglaTribunal: "TJSP",
    tipoComunicacao: "Intimação",
    nomeOrgao: "Foro de Exemplo - 1ª Vara",
    nomeClasse: "PROCEDIMENTO COMUM CÍVEL",
    texto: "Processo 1000000-00.2020.8.26.0100 - Texto fictício da publicação.",
    numero_processo: "10000000020208260100",
    numeroprocessocommascara: "1000000-00.2020.8.26.0100",
    link: "https://www.dje.tjsp.jus.br",
    hash: "HASHFICTICIO0123456789abcdefghij",
    destinatarioadvogados: [
      { advogado: { nome: "ADVOGADO FICTICIO UM", numero_oab: "111111", uf_oab: "SP" } },
      { advogado: { nome: "ADVOGADO FICTICIO DOIS", numero_oab: "222222", uf_oab: "RJ" } }
    ]
  }, extra || {});
}

test("normalizar mapeia os campos do contrato", () => {
  const p = D.normalizar(itemSintetico());
  assert.equal(p.id, "900000001");
  assert.equal(p.dataDisponibilizacao, "2026-12-15");
  assert.equal(p.tribunal, "TJSP");
  assert.equal(p.processo, "1000000-00.2020.8.26.0100");
  assert.equal(p.processoDigitos, "10000000020208260100");
  assert.equal(p.tipo, "Intimação");
  assert.equal(p.orgao, "Foro de Exemplo - 1ª Vara");
  assert.equal(p.classe, "PROCEDIMENTO COMUM CÍVEL");
  assert.equal(p.linkCertidao, "https://comunicaapi.pje.jus.br/api/v1/comunicacao/HASHFICTICIO0123456789abcdefghij/certidao");
  assert.equal(p.linkTribunal, "https://www.dje.tjsp.jus.br");
  assert.deepEqual(p.oabs, ["111111/SP", "222222/RJ"]);
  assert.match(p.texto, /Texto fictício/);
});

test("normalizar tolera campos ausentes e monta a máscara do CNJ", () => {
  const p = D.normalizar({ id: 5, datadisponibilizacao: "03/02/2026", numero_processo: "10000000020208260100" });
  assert.equal(p.id, "5");
  assert.equal(p.dataDisponibilizacao, "2026-02-03");
  assert.equal(p.processo, "1000000-00.2020.8.26.0100");
  assert.deepEqual(p.oabs, []);
  assert.equal(p.linkCertidao, "");
  assert.equal(p.texto, "");
  assert.equal(D.normalizar(null).id, "");
});

test("normalizar não repete OAB e usa a UF em maiúsculas", () => {
  const it = itemSintetico({ destinatarioadvogados: [
    { advogado: { numero_oab: "1", uf_oab: "sp" } }, { advogado: { numero_oab: "1", uf_oab: "SP" } }, { advogado: null }] });
  assert.deepEqual(D.normalizar(it).oabs, ["1/SP"]);
});

test("normalizar lê a fixture sintética inteira", () => {
  const f = fixtureJson("djen_amostra.json");
  const ps = f.items.map(D.normalizar);
  assert.equal(ps.length, f.items.length);
  assert.ok(ps.every((p) => p.id && /^\d{4}-\d{2}-\d{2}$/.test(p.dataDisponibilizacao)));
});

test("filtrarNovas aceita Set, lista e objeto, e descarta repetição no lote", () => {
  const [a, b, c] = [1, 2, 3].map((id) => D.normalizar(itemSintetico({ id })));
  const ids = (l) => l.map((x) => x.id);
  assert.deepEqual(ids(D.filtrarNovas([a, b, c], new Set(["2"]))), ["1", "3"]);
  assert.deepEqual(ids(D.filtrarNovas([a, b, c], new Set([2]))), ["1", "3"]);
  assert.deepEqual(ids(D.filtrarNovas([a, b, c], ["1", "3"])), ["2"]);
  assert.deepEqual(ids(D.filtrarNovas([a, b], { 1: true })), ["2"]);
  assert.deepEqual(ids(D.filtrarNovas([a, a, b], new Set())), ["1", "2"]);
  assert.equal(D.filtrarNovas([a], null).length, 1);
  assert.equal(D.filtrarNovas(null, new Set()).length, 0);
});

test("buscarPorOab recusa OAB ou UF inválida sem chamar a rede", async () => {
  const { chamadas } = instalarFetchFalso([]);
  assert.equal((await D.buscarPorOab("", "SP", "2026-01-01", "2026-01-02")).ok, false);
  const r = await D.buscarPorOab("123456", "SAO PAULO", "2026-01-01", "2026-01-02");
  assert.equal(r.ok, false);
  assert.ok(r.erro.length > 0);
  assert.equal(chamadas.length, 0);
});

test("buscarPorOab monta a URL, normaliza e termina na página curta", async () => {
  const f = fixtureJson("djen_amostra.json");
  const { chamadas } = instalarFetchFalso([{ url: "comunicaapi.pje.jus.br", resposta: { json: f } }]);
  const r = await D.buscarPorOab("123.456", "sp", "2026-12-01", "2026-12-16");
  assert.ok(r.ok);
  assert.equal(r.itens.length, f.items.length);
  assert.equal(chamadas.length, 1);
  assert.match(chamadas[0].url, /numeroOab=123456&ufOab=SP&dataDisponibilizacaoInicio=2026-12-01&dataDisponibilizacaoFim=2026-12-16&pagina=1&itensPorPagina=100/);
});

test("buscarPorOab pagina enquanto a página vier cheia", async () => {
  const pagina = (de, n) => ({ json: { items: Array.from({ length: n }, (_, i) => itemSintetico({ id: de + i })) } });
  const { chamadas } = instalarFetchFalso([{ url: "comunicaapi", resposta: [pagina(1, 100), pagina(101, 7)] }]);
  const r = await D.buscarPorOab("1", "SP", "2026-12-01", "2026-12-16");
  assert.ok(r.ok);
  assert.equal(r.itens.length, 107);
  assert.equal(chamadas.length, 2);
  assert.match(chamadas[1].url, /pagina=2/);
});

test("buscarPorOab repete em 429 respeitando Retry-After e em 503", async () => {
  const esperas = [];
  instalarFetchFalso([{ url: "comunicaapi", resposta: [
    { status: 429, cabecalhos: { "Retry-After": "3" } }, { status: 503 }, { json: { items: [itemSintetico()] } }] }]);
  const r = await D.buscarPorOab("1", "SP", "2026-12-01", "2026-12-16", { dormir: async (ms) => { esperas.push(ms); } });
  assert.ok(r.ok);
  assert.equal(r.itens.length, 1);
  assert.deepEqual(esperas, [3000, 8000]); // 3 s do Retry-After; 2000*2*2 = 8 s na segunda tentativa
});

test("buscarPorOab: 429 persistente, erro 400 e resposta sem JSON", async () => {
  instalarFetchFalso([{ url: "comunicaapi", resposta: { status: 429 } }]);
  const b = await D.buscarPorOab("1", "SP", "a", "b", { dormir: semEspera });
  assert.equal(b.ok, false);
  assert.match(b.erro, /limitou/);
  assert.equal(b.timeout, false);
  instalarFetchFalso([{ url: "comunicaapi", resposta: { status: 400 } }]);
  const c = await D.buscarPorOab("1", "SP", "a", "b", { dormir: semEspera });
  assert.match(c.erro, /recusou a consulta \(resposta 400\)/);
  const { chamadas } = instalarFetchFalso([{ url: "comunicaapi", resposta: { status: 400 } }]);
  await D.buscarPorOab("1", "SP", "a", "b", { dormir: semEspera });
  assert.equal(chamadas.length, 1, "erro do pedido não se repete");
  instalarFetchFalso([{ url: "comunicaapi", resposta: { texto: "<html>" } }]);
  const e = await D.buscarPorOab("1", "SP", "a", "b", { dormir: semEspera });
  assert.match(e.erro, /formato inesperado/);
});

test("buscarPorOab: 503 em todas as tentativas e queda de rede", async () => {
  instalarFetchFalso([{ url: "comunicaapi", resposta: { status: 503 } }]);
  const a = await D.buscarPorOab("1", "SP", "a", "b", { dormir: semEspera });
  assert.equal(a.ok, false);
  assert.match(a.erro, /instável/);
  instalarFetchFalso([{ url: "comunicaapi", resposta: { pendente: true } }]);
  const t = await D.buscarPorOab("1", "SP", "a", "b", { dormir: semEspera, timeoutMs: 30 });
  assert.equal(t.ok, false);
  assert.equal(t.timeout, true);
  assert.match(t.erro, /não respondeu a tempo/);
});

test("buscarPorOab respeita o prazo e devolve o que já tinha como parcial", async () => {
  const { chamadas } = instalarFetchFalso([{ url: "comunicaapi", resposta: { json: { items: [] } } }]);
  const r = await D.buscarPorOab("1", "SP", "a", "b", { prazoMs: Date.now() + 1000 });
  assert.equal(r.ok, false);
  assert.equal(r.timeout, true);
  assert.equal(chamadas.length, 0);
  const pagina = { json: { items: Array.from({ length: 100 }, (_, i) => itemSintetico({ id: i + 1 })) } };
  instalarFetchFalso([{ url: "comunicaapi", resposta: [pagina, { status: 503 }] }]);
  const prazo = Date.now() + 30000 + 2500; // cabe a primeira página e a espera da segunda não
  const p = await D.buscarPorOab("1", "SP", "a", "b", { prazoMs: prazo, dormir: semEspera });
  assert.equal(p.ok, false);
  assert.equal(p.parcial, true);
  assert.equal(p.itens.length, 100);
});

test("buscarPorOab para no teto de 30 páginas e avisa que ficou incompleto", async () => {
  const cheia = { json: { items: Array.from({ length: 100 }, (_, i) => itemSintetico({ id: i + 1 })) } };
  const { chamadas } = instalarFetchFalso([{ url: "comunicaapi", resposta: cheia }]);
  const r = await D.buscarPorOab("1", "SP", "a", "b");
  assert.equal(r.ok, false);
  assert.equal(r.parcial, true);
  assert.equal(r.teto, true);
  assert.equal(chamadas.length, 30);
});

test("buscarPorOab com maxPaginas: o count acima do que cabe para na primeira página, com teto e total", async () => {
  const cheia = { json: { count: 3900, items: Array.from({ length: 100 }, (_, i) => itemSintetico({ id: i + 1 })) } };
  const { chamadas } = instalarFetchFalso([{ url: "comunicaapi", resposta: cheia }]);
  const r = await D.buscarPorOab("1", "SP", "a", "b", { maxPaginas: 5 });
  assert.equal(r.ok, false);
  assert.equal(r.teto, true);
  assert.equal(r.total, 3900);
  assert.equal(r.timeout, false);
  assert.equal(chamadas.length, 1, "uma consulta só: o período não cabe e não adianta paginar");
  // Sem count, para no teto de páginas pedido.
  const semCount = { json: { items: cheia.json.items } };
  const f2 = instalarFetchFalso([{ url: "comunicaapi", resposta: semCount }]);
  const s = await D.buscarPorOab("1", "SP", "a", "b", { maxPaginas: 5 });
  assert.equal(s.teto, true);
  assert.equal(s.total, null);
  assert.equal(f2.chamadas.length, 5);
  // Período que cabe: ok, com o total, sem teto.
  const pouca = { json: { count: 2, items: [itemSintetico({ id: 1 }), itemSintetico({ id: 2 })] } };
  instalarFetchFalso([{ url: "comunicaapi", resposta: pouca }]);
  const ok = await D.buscarPorOab("1", "SP", "a", "b", { maxPaginas: 5 });
  assert.equal(ok.ok, true);
  assert.equal(ok.teto, false);
  assert.equal(ok.total, 2);
});

test("esperaRetryAfter limita entre 1 s e 20 s", () => {
  assert.equal(D.esperaRetryAfter({}), 5000);
  assert.equal(D.esperaRetryAfter({ "retry-after": "0.1" }), 1000);
  assert.equal(D.esperaRetryAfter({ "Retry-After": "600" }), 20000);
});

test("VIVO: DJEN real, OAB de VIVO_OAB nos últimos 60 dias", { skip: !(VIVO && VIVO_OAB) && "defina VIVO=1 e VIVO_OAB" }, async () => {
  const fim = hoje();
  const r = await D.buscarPorOab(VIVO_OAB, VIVO_UF, somarDias(fim, -60), fim);
  assert.ok(r.ok, "consulta deveria dar certo: " + r.erro);
  assert.ok(r.itens.length >= 1, "ao menos 1 publicação em 60 dias");
  const p = r.itens[0];
  assert.ok(p.id && p.hash && /^\d{4}-\d{2}-\d{2}$/.test(p.dataDisponibilizacao));
  assert.ok(p.linkCertidao.includes("/certidao"));
});

test("VIVO: DJEN real, todas as publicações do processo de VIVO_PROCESSO pelo número", { skip: !(VIVO && process.env.VIVO_PROCESSO) && "defina VIVO=1 e VIVO_PROCESSO" }, async () => {
  const r = await D.buscarPorProcesso(process.env.VIVO_PROCESSO);
  assert.ok(r.ok, "consulta deveria dar certo: " + r.erro);
  assert.ok(Number.isFinite(r.total), "a API devolve o count");
  assert.equal(r.itens.length, Math.min(r.total, 100));
  for (let i = 1; i < r.itens.length; i++) assert.ok(r.itens[i - 1].dataDisponibilizacao >= r.itens[i].dataDisponibilizacao, "mais recente primeiro");
  assert.ok(r.restante === null || Number.isFinite(r.restante));
});
