// historico.test.js: motor do histórico (desenho/contrato-historico.md, seções 1 e 4).
// OABs e números fictícios; o DJEN é simulado por um servidor que responde por OAB e período.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as H from "../extensao/lib/historico.js";
import * as armazem from "../extensao/lib/armazem.js";
import { somarDias } from "../extensao/lib/util.js";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, fixtureJson } from "./simulacoes.js";

const chromeFalso = instalarChromeFalso();
const A = "111111/SP";
const B = "222222/RJ";
const OAB_A = { oab: "111111", uf: "SP", ativa: true };
const OAB_B = { oab: "222222", uf: "RJ", ativa: true };
const semEspera = async () => {};

beforeEach(() => { chromeFalso.limpar(); fixarAgora("2026-12-17T12:00:00-03:00"); });
afterEach(() => { soltarFetchFalso(); soltarAgora(); });

// ---------------------------------------------------------------------------
// DJEN simulado
// ---------------------------------------------------------------------------

/** Publicação sintética: id, data e as OABs destinatárias. */
function pub(id, data, oabs, extra) {
  return Object.assign({
    id, data, oabs, tribunal: "TJSP", tipo: "Intimação",
    processo: "00043214020218260100", texto: "Texto fictício da publicação " + id + "."
  }, extra || {});
}

function cru(p) {
  return {
    id: p.id,
    data_disponibilizacao: p.data,
    siglaTribunal: p.tribunal,
    tipoComunicacao: p.tipo,
    nomeOrgao: "Vara Fictícia",
    nomeClasse: "PROCEDIMENTO COMUM CÍVEL",
    texto: p.texto,
    numero_processo: p.processo,
    hash: "hash" + p.id,
    destinatarioadvogados: p.oabs.map((o) => ({ advogado: { nome: "ADVOGADO FICTICIO", numero_oab: o.split("/")[0], uf_oab: o.split("/")[1] } }))
  };
}

/**
 * Servidor do DJEN: base é a lista de publicações sintéticas; cada consulta fica em pedidos
 * ({ oab, ini, fim, pagina }). Responde com a paginação do DJEN (itensPorPagina).
 */
function servidorDjen(base, pedidos) {
  return (url) => {
    const q = new URL(url).searchParams;
    const k = q.get("numeroOab") + "/" + q.get("ufOab");
    const ini = q.get("dataDisponibilizacaoInicio");
    const fim = q.get("dataDisponibilizacaoFim");
    const pagina = Number(q.get("pagina"));
    const n = Number(q.get("itensPorPagina"));
    pedidos.push({ oab: k, ini, fim, pagina });
    const todos = base.filter((p) => p.oabs.includes(k) && p.data >= ini && p.data <= fim)
      .sort((a, b) => (a.data < b.data ? 1 : (a.data > b.data ? -1 : b.id - a.id)));
    return { json: { status: "success", count: todos.length, items: todos.slice((pagina - 1) * n, pagina * n).map(cru) } };
  };
}

function ligarDjen(base) {
  const pedidos = [];
  const f = instalarFetchFalso([{ url: "comunicaapi.pje.jus.br", resposta: servidorDjen(base, pedidos) }]);
  return { pedidos, chamadas: f.chamadas };
}

/** Ordem esperada: data decrescente, id decrescente no mesmo dia, sem repetição. */
function esperado(base, oabs) {
  const vistos = new Set();
  return base.filter((p) => p.oabs.some((o) => oabs.includes(o)))
    .sort((a, b) => (a.data < b.data ? 1 : (a.data > b.data ? -1 : b.id - a.id)))
    .filter((p) => (vistos.has(p.id) ? false : vistos.add(p.id)))
    .map((p) => String(p.id));
}

/** Todas as páginas até temMaisAntigas ficar falso. */
async function todasAsPaginas(tamanho, filtro) {
  const ids = [];
  for (let pagina = 0; pagina < 100; pagina++) {
    const r = await H.paginaPublicacoes({ pagina, tamanho, filtro });
    assert.equal(r.ok, true, r.erro || "");
    assert.ok(r.itens.length <= tamanho);
    for (const it of r.itens) ids.push(it.id);
    if (!r.temMaisAntigas) return { ids, ultima: r };
  }
  throw new Error("paginação não terminou");
}

const dias = (ini, fim) => Math.round((Date.parse(fim) - Date.parse(ini)) / 86400000) + 1;

// ---------------------------------------------------------------------------
// Publicações
// ---------------------------------------------------------------------------

test("histórico: paginação mista de duas OABs, mais recente primeiro, sem duplicar", async () => {
  await armazem.gravar("oabs", [OAB_A, OAB_B]);
  const base = [];
  for (let i = 0; i < 12; i++) base.push(pub(100 + i, somarDias("2026-12-16", -i), [A]));
  for (let i = 0; i < 8; i++) base.push(pub(200 + i, somarDias("2026-10-20", -i * 3), [B], { tribunal: "TJRJ" }));
  base.push(pub(300, "2026-12-10", [A, B]));        // destinada às duas OABs
  base.push(pub(301, "2025-03-04", [A]));           // antiga, só aparece depois de várias janelas
  ligarDjen(base);

  const r0 = await H.paginaPublicacoes({ pagina: 0 });
  assert.equal(r0.ok, true);
  assert.equal(r0.itens.length, 10);
  assert.equal(r0.temMaisRecentes, false);
  assert.equal(r0.temMaisAntigas, true);
  assert.equal(r0.itens[0].id, "100");
  assert.equal(r0.itens[0].processoFormatado, "0004321-40.2021.8.26.0100");

  const { ids, ultima } = await todasAsPaginas(10);
  assert.deepEqual(ids, esperado(base, [A, B]));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ultima.fim, true);
  assert.equal(ultima.cobertoAte, H.PISO);

  const cache = chromeFalso.dados.historico;
  const comum = cache.itens.find((it) => it.id === "300");
  assert.deepEqual([...comum.oabs].sort(), [A, B]);
  assert.equal(cache.itens.filter((it) => it.id === "300").length, 1);
});

test("histórico: a janela começa em 30 dias e dobra enquanto vierem menos de 10 itens, até 365", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const { pedidos } = ligarDjen([pub(1, "2023-05-02", [A])]);
  const r = await H.paginaPublicacoes({ pagina: 0, tamanho: 10 });
  assert.equal(r.ok, true);
  const tamanhos = pedidos.map((p) => dias(p.ini, p.fim));
  assert.deepEqual(tamanhos.slice(0, 6), [30, 60, 120, 240, 365, 365]);
  assert.equal(pedidos[0].fim, "2026-12-17");
  // Janelas contíguas, para trás, sem buraco.
  for (let i = 1; i < pedidos.length; i++) assert.equal(pedidos[i].fim, somarDias(pedidos[i - 1].ini, -1));
  assert.equal(r.itens.length, 1);
});

test("histórico: para no piso de 2020, marca fim e não pede nada antes de 01/01/2020", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const { pedidos } = ligarDjen([pub(1, "2021-06-01", [A]), pub(2, "2020-01-01", [A])]);
  const r = await H.paginaPublicacoes({ pagina: 0 });
  assert.equal(r.fim, true);
  assert.equal(r.temMaisAntigas, false);
  assert.equal(r.cobertoAte, "2020-01-01");
  assert.deepEqual(r.itens.map((i) => i.id), ["1", "2"]);
  assert.ok(pedidos.every((p) => p.ini >= "2020-01-01"));
  assert.equal(pedidos[pedidos.length - 1].ini, "2020-01-01");
  assert.equal(chromeFalso.dados.historico.porOab[A].fim, true);

  // Com fim, nova página não consulta o DJEN de novo.
  const antes = pedidos.length;
  const r2 = await H.paginaPublicacoes({ pagina: 1 });
  assert.equal(r2.itens.length, 0);
  assert.equal(r2.temMaisAntigas, false);
  assert.equal(pedidos.length, antes);
});

test("histórico: na primeira abertura do dia estende para a frente, do último dia buscado até hoje", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  fixarAgora("2026-12-16T09:00:00-03:00");
  const base = [pub(1, "2026-12-10", [A]), pub(2, "2026-12-16", [A])];
  const { pedidos } = ligarDjen(base);
  await H.paginaPublicacoes({ pagina: 0 });

  base.push(pub(3, "2026-12-16", [A]), pub(4, "2026-12-17", [A]));
  fixarAgora("2026-12-17T08:00:00-03:00");
  const n0 = pedidos.length;
  const r = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(r.itens.map((i) => i.id), ["4", "3", "2", "1"]);
  const novos = pedidos.slice(n0);
  assert.deepEqual(novos, [{ oab: A, ini: "2026-12-16", fim: "2026-12-17", pagina: 1 }]);
  assert.equal(chromeFalso.dados.historico.porOab[A].ate, "2026-12-17");

  // Segunda abertura no mesmo dia: nada de consulta nova.
  const n1 = pedidos.length;
  await H.paginaPublicacoes({ pagina: 0 });
  assert.equal(pedidos.length, n1);
});

test("histórico: funde com publicacoes (as já avisadas) sem duplicar, e o DJEN confirma no dia seguinte", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const avisada1 = {
    id: "1", dataDisponibilizacao: "2026-12-15", tribunal: "TJSP", processo: "0004321-40.2021.8.26.0100",
    tipo: "Intimação", orgao: "Vara Fictícia", classe: "", resumo: "Resumo da um.",
    linkCertidao: "https://comunicaapi.pje.jus.br/api/v1/comunicacao/hash1/certidao", avisadoEm: "2026-12-15T10:00:00.000Z",
    oabs: ["111111/SP"]
  };
  await armazem.gravar("publicacoes", [avisada1]);
  await armazem.gravar("idsAvisados", ["1"]);
  const base = [pub(1, "2026-12-15", [A])];
  ligarDjen(base);

  let r = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(r.itens.map((i) => i.id), ["1"]);
  assert.equal(r.itens[0].avisadoEm, "2026-12-15T10:00:00.000Z");
  assert.match(r.itens[0].texto, /Texto fictício/);

  // Avisada mais tarde no mesmo dia, depois da busca para a frente: entra pela fusão.
  const avisada2 = Object.assign({}, avisada1, {
    id: "2", dataDisponibilizacao: "2026-12-17", resumo: "Resumo da dois.",
    linkCertidao: "https://comunicaapi.pje.jus.br/api/v1/comunicacao/hash2/certidao", avisadoEm: "2026-12-17T13:00:00.000Z"
  });
  await armazem.gravar("publicacoes", [avisada2, avisada1]);
  await armazem.gravar("idsAvisados", ["1", "2"]);
  base.push(pub(2, "2026-12-17", [A]));
  r = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(r.itens.map((i) => i.id), ["2", "1"]);
  assert.equal(r.itens[0].origem, "avisada");
  assert.equal(r.itens[0].trecho, "Resumo da dois.");
  assert.equal(r.itens[0].hash, "hash2");
  assert.deepEqual(r.itens[0].oabs, [A]);

  // Dia seguinte: o DJEN traz a mesma publicação, que vira um item só, completo.
  fixarAgora("2026-12-18T08:00:00-03:00");
  r = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(r.itens.map((i) => i.id), ["2", "1"]);
  assert.equal(r.itens[0].origem, undefined);
  assert.match(r.itens[0].texto, /publicação 2/);
  assert.equal(r.itens[0].avisadoEm, "2026-12-17T13:00:00.000Z");

  // O motor só lê as chaves de aviso.
  assert.deepEqual(chromeFalso.dados.idsAvisados, ["1", "2"]);
  assert.deepEqual(chromeFalso.dados.publicacoes, [avisada2, avisada1]);
});

test("histórico: com duas OABs, a avisada sem OAB aparece sem filtro e some com filtro de OAB", async () => {
  await armazem.gravar("oabs", [OAB_A, OAB_B]);
  ligarDjen([pub(1, "2026-12-15", [A]), pub(5, "2026-12-14", [B])]);
  await H.paginaPublicacoes({ pagina: 0 });
  await armazem.gravar("publicacoes", [{ id: "9", dataDisponibilizacao: "2026-12-17", tribunal: "TJSP", processo: "", tipo: "Intimação", resumo: "Avisada.", linkCertidao: "", avisadoEm: "2026-12-17T13:00:00.000Z" }]);
  const todas = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(todas.itens.map((i) => i.id), ["9", "1", "5"]);
  const soA = await H.paginaPublicacoes({ pagina: 0, filtro: { oab: "111.111/sp" } });
  assert.deepEqual(soA.itens.map((i) => i.id), ["1"]);
});

test("histórico: teto de 600 itens e 3 MB descarta primeiro o texto dos mais antigos, depois os itens", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const longo = "x".repeat(9000);
  const base = [];
  for (let i = 0; i < 650; i++) base.push(pub(1000 + i, somarDias("2026-12-17", -(i % 26)), [A], { texto: "Publicação " + i + " " + longo }));
  const { pedidos } = ligarDjen(base);
  const r = await H.paginaPublicacoes({ pagina: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.itens.length, 10);
  // A última página que cabe no teto enche o cache.
  const cheia = await H.paginaPublicacoes({ pagina: 59, tamanho: 10 });
  assert.equal(cheia.ok, true, cheia.erro || "");
  assert.equal(cheia.itens.length, 10);
  // Nenhuma janela pagina mais que 5 vezes no DJEN (30 dias com 650 publicações passam disso).
  assert.ok(pedidos.every((p) => p.pagina <= 5), JSON.stringify(pedidos.filter((p) => p.pagina > 5)));

  const cache = chromeFalso.dados.historico;
  assert.ok(cache.itens.length <= armazem.LIMITES.historico.itens, "itens: " + cache.itens.length);
  const bytes = new TextEncoder().encode(JSON.stringify(cache)).length;
  assert.ok(bytes <= armazem.LIMITES.historico.bytes, "bytes: " + bytes);
  const primeiro = cache.itens[0];
  const ultimo = cache.itens[cache.itens.length - 1];
  assert.equal(primeiro.texto.length, armazem.LIMITES.historico.texto);
  assert.equal(primeiro.textoCortado, true);
  assert.ok(primeiro.trecho.length <= armazem.LIMITES.historico.trecho);
  assert.equal(ultimo.texto, "");
  assert.equal(ultimo.textoCortado, true);
  // A fronteira acompanha o descarte: tudo de cobertoAte em diante está no cache.
  const e = cache.porOab[A];
  const maisAntiga = base.map((p) => p.data).sort()[0];
  assert.ok(e.cobertoAte > maisAntiga, e.cobertoAte);
  assert.equal(e.fim, false);
  assert.ok(cache.itens.every((it) => it.data >= e.cobertoAte));
  const naBase = base.filter((p) => p.data >= e.cobertoAte).length;
  assert.equal(cache.itens.length, naBase);
  // Janela de 30 dias com 650 publicações passa do teto de páginas e encolhe pelo count do DJEN.
  assert.ok(e.janela <= 4, String(e.janela));

  // Página que passa do teto: vazia, sem mais antigas, com limiteAlcancado.
  const alem = await H.paginaPublicacoes({ pagina: 60, tamanho: 10 });
  assert.equal(alem.itens.length, 0);
  assert.equal(alem.limiteAlcancado, true);
  assert.equal(alem.temMaisAntigas, false);
  const ultimaPagina = await H.paginaPublicacoes({ pagina: 59, tamanho: 10 });
  assert.equal(ultimaPagina.itens.length, 10);
  assert.equal(ultimaPagina.temMaisAntigas, false);
});

test("histórico: página além do fim devolve lista vazia, sem limiteAlcancado", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  ligarDjen([pub(1, "2026-12-15", [A])]);
  const r = await H.paginaPublicacoes({ pagina: 60, tamanho: 10 });
  assert.equal(r.itens.length, 0);
  assert.equal(r.temMaisAntigas, false);
  // Com uma publicação só, a busca chega ao piso antes do teto.
  assert.equal(r.fim, true);
  assert.equal(r.limiteAlcancado, false);
});

test("histórico: OAB removida tira os itens só dela; OAB adicionada de novo começa do zero", async () => {
  await armazem.gravar("oabs", [OAB_A, OAB_B]);
  const { pedidos } = ligarDjen([pub(1, "2026-12-15", [A]), pub(2, "2026-12-14", [B]), pub(3, "2026-12-13", [A, B])]);
  let r = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(r.itens.map((i) => i.id), ["1", "2", "3"]);

  await armazem.gravar("oabs", [OAB_A]);
  r = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(r.itens.map((i) => i.id), ["1", "3"]);
  const cache = chromeFalso.dados.historico;
  assert.equal(cache.porOab[B], undefined);
  assert.deepEqual(cache.itens.find((i) => i.id === "3").oabs, [A]);
  assert.equal(cache.itens.some((i) => i.id === "2"), false);

  await armazem.gravar("oabs", [OAB_A, OAB_B]);
  const n0 = pedidos.length;
  r = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(pedidos[n0], { oab: B, ini: "2026-11-18", fim: "2026-12-17", pagina: 1 });
  assert.deepEqual(r.itens.map((i) => i.id), ["1", "2", "3"]);
});

test("histórico: OAB desativada fica fora da mistura; sem OAB ativa, erro claro", async () => {
  await armazem.gravar("oabs", [OAB_A, Object.assign({}, OAB_B, { ativa: false })]);
  const { pedidos } = ligarDjen([pub(1, "2026-12-15", [A]), pub(2, "2026-12-14", [B])]);
  const r = await H.paginaPublicacoes({ pagina: 0 });
  assert.deepEqual(r.itens.map((i) => i.id), ["1"]);
  assert.ok(pedidos.every((p) => p.oab === A));

  await armazem.gravar("oabs", []);
  const vazio = await H.paginaPublicacoes({ pagina: 0 });
  assert.equal(vazio.ok, false);
  assert.match(vazio.erro, /Nenhuma OAB ativa/);
  assert.deepEqual(chromeFalso.dados.historico.itens, []);
});

test("histórico: nenhuma publicação do histórico gera aviso nem entra em idsAvisados", async () => {
  await armazem.gravar("config", { token: "123456789:AAH_tokenSinteticoDeTeste_0123456789abcd", chatId: 1, telegramAtivo: true, notificacoesNavegador: true, configurado: true });
  await armazem.gravar("oabs", [OAB_A]);
  const { chamadas } = ligarDjen([pub(1, "2026-12-15", [A]), pub(2, "2024-02-01", [A])]);
  await todasAsPaginas(10);
  assert.equal(chromeFalso.notificacoes.length, 0);
  assert.ok(chamadas.every((c) => !c.url.includes("api.telegram.org")));
  assert.equal(chromeFalso.dados.idsAvisados, undefined);
  assert.equal(chromeFalso.dados.publicacoes, undefined);
});

test("histórico: 429 do DJEN repete depois da espera; 429 persistente vira erro e nada é dado como coberto", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const pedidos = [];
  const servidor = servidorDjen([pub(1, "2026-12-15", [A])], pedidos);
  instalarFetchFalso([{ url: "comunicaapi.pje.jus.br", resposta: [{ status: 429, cabecalhos: { "Retry-After": "2" } }, servidor] }]);
  const esperas = [];
  let r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: async (ms) => { esperas.push(ms); } });
  assert.equal(r.ok, true);
  assert.deepEqual(r.itens.map((i) => i.id), ["1"]);
  assert.deepEqual(esperas.slice(0, 1), [2000]);

  chromeFalso.limpar();
  await armazem.gravar("oabs", [OAB_A]);
  instalarFetchFalso([{ url: "comunicaapi.pje.jus.br", resposta: { status: 429 } }]);
  r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.equal(r.ok, false);
  assert.match(r.erro, /OAB 111111\/SP: .*limitou/);
  assert.equal(r.itens.length, 0);
  assert.equal(r.temMaisAntigas, true);
  assert.equal(chromeFalso.dados.historico.porOab[A], undefined);

  ligarDjen([pub(1, "2026-12-15", [A])]);
  r = await H.paginaPublicacoes({ pagina: 0 });
  assert.equal(r.ok, true);
  assert.deepEqual(r.itens.map((i) => i.id), ["1"]);
});

test("histórico: maxConsultas e prazoMs param a busca com incompleto, sem erro", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const { pedidos } = ligarDjen([pub(1, "2022-01-10", [A])]);
  let r = await H.paginaPublicacoes({ pagina: 0 }, { maxConsultas: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.incompleto, true);
  assert.equal(r.temMaisAntigas, true);
  assert.equal(pedidos.length, 2);

  r = await H.paginaPublicacoes({ pagina: 0 }, { prazoMs: Date.now() + 1000 });
  assert.equal(r.incompleto, true);
  assert.equal(pedidos.length, 2);

  const progresso = [];
  r = await H.paginaPublicacoes({ pagina: 0 }, { aoBuscar: (x) => { progresso.push(x); } });
  assert.equal(r.fim, true);
  assert.deepEqual(r.itens.map((i) => i.id), ["1"]);
  assert.ok(progresso.length > 0);
  assert.deepEqual(Object.keys(progresso[0]).sort(), ["fim", "ini", "oab", "sentido"]);
  assert.equal(progresso[0].sentido, "antigas");
});

test("histórico: filtros por tribunal, tipo e OAB; filtrosDisponiveis lista o que há", async () => {
  await armazem.gravar("oabs", [OAB_A, OAB_B]);
  ligarDjen([
    pub(1, "2026-12-15", [A]),
    pub(2, "2026-12-14", [B], { tribunal: "TJRJ" }),
    pub(3, "2026-12-13", [A], { tipo: "Lista de distribuição" })
  ]);
  const trib = await H.paginaPublicacoes({ pagina: 0, filtro: { tribunal: "tjrj" } });
  assert.deepEqual(trib.itens.map((i) => i.id), ["2"]);
  const tipo = await H.paginaPublicacoes({ pagina: 0, filtro: { tipo: "Lista de distribuição" } });
  assert.deepEqual(tipo.itens.map((i) => i.id), ["3"]);
  const oab = await H.paginaPublicacoes({ pagina: 0, filtro: { oab: "222222/RJ" } });
  assert.deepEqual(oab.itens.map((i) => i.id), ["2"]);
  const fora = await H.paginaPublicacoes({ pagina: 0, filtro: { oab: "999999/SP" } });
  assert.equal(fora.ok, false);

  const f = await H.filtrosDisponiveis();
  assert.deepEqual(f.oabs, [A, B]);
  assert.deepEqual(f.tribunais, ["TJRJ", "TJSP"]);
  assert.deepEqual(f.tipos, ["Intimação", "Lista de distribuição"]);
});

test("histórico: itemPorId traz o apelido do processo acompanhado; paraPublicacao serve a msgPublicacao", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  await armazem.gravar("processos", [{ digitos: "00043214020218260100", apelido: "Caso Exemplo", ativo: true }]);
  ligarDjen([pub(1, "2026-12-15", [A])]);
  await H.paginaPublicacoes({ pagina: 0 });
  const it = await H.itemPorId("1");
  assert.equal(it.apelido, "Caso Exemplo");
  assert.equal(await H.itemPorId("inexistente"), null);
  assert.equal((await H.itemPorId("hash1")).id, "1");

  const p = H.paraPublicacao(it);
  assert.equal(p.processo, "0004321-40.2021.8.26.0100");
  assert.equal(p.processoDigitos, "00043214020218260100");
  assert.equal(p.dataDisponibilizacao, "2026-12-15");
  assert.equal(p.linkCertidao, "https://comunicaapi.pje.jus.br/api/v1/comunicacao/hash1/certidao");
  assert.match(p.texto, /Texto fictício/);
  assert.equal(H.paraPublicacao({ trecho: "Só o trecho." }).texto, "Só o trecho.");
});

// ---------------------------------------------------------------------------
// Linha do tempo (DataJud)
// ---------------------------------------------------------------------------

const CNJ = "00043214020218260100";
const opDatajud = { chave: "CHAVE-SINTETICA-DE-TESTE" };

function ligarDatajud(resposta) {
  return instalarFetchFalso([{ url: "api-publica.datajud.cnj.jus.br", metodo: "POST", resposta }]);
}

test("linha do tempo: sem atualizar devolve o guardado e não consulta", async () => {
  const f = ligarDatajud({ json: fixtureJson("datajud_amostra.json") });
  const r = await H.linhaDoTempo("0004321-40.2021.8.26.0100");
  assert.equal(r.ok, true);
  assert.equal(r.guardado, false);
  assert.deepEqual(r.movimentos, []);
  assert.equal(r.tribunal, "TJSP");
  assert.equal(f.chamadas.length, 0);
});

test("linha do tempo: atualizar consulta o DataJud, guarda e devolve do mais recente para o mais antigo", async () => {
  await armazem.gravar("processos", [{ digitos: CNJ, apelido: "Caso Exemplo", ativo: true, ultimaVista: "2026-09-01T00:00:00.000Z" }]);
  const f = ligarDatajud({ json: fixtureJson("datajud_amostra.json") });
  const r = await H.linhaDoTempo(CNJ, Object.assign({ atualizar: true }, opDatajud));
  assert.equal(r.ok, true);
  assert.equal(r.acompanhado, true);
  assert.equal(r.apelido, "Caso Exemplo");
  assert.equal(r.guardado, true);
  assert.equal(r.encontrado, true);
  assert.equal(f.chamadas.length, 1);
  assert.ok(r.movimentos.length >= 3);
  for (let i = 1; i < r.movimentos.length; i++) assert.ok(r.movimentos[i - 1].dataHora >= r.movimentos[i].dataHora);
  assert.match(r.movimentos[r.movimentos.length - 1].descricao, /Distribuição \(código/);
  assert.ok(r.ultimaCarga);
  assert.equal(r.consultadoEm, "2026-12-17T15:00:00.000Z");
  // Sem duplicata das 3 h (Remessa aparece uma vez).
  assert.equal(r.movimentos.filter((m) => /^Remessa/.test(m.descricao)).length, 1);

  // O aviso de andamento continua com a rotina: processos não muda.
  assert.equal(chromeFalso.dados.processos[0].ultimaVista, "2026-09-01T00:00:00.000Z");

  const g = await H.linhaDoTempo(CNJ);
  assert.equal(g.guardado, true);
  assert.deepEqual(g.movimentos, r.movimentos);
  assert.equal(f.chamadas.length, 1);
});

test("linha do tempo: número avulso consulta sem passar a acompanhar; falha do DataJud mantém o guardado", async () => {
  ligarDatajud({ json: fixtureJson("datajud_amostra.json") });
  const r = await H.linhaDoTempo(CNJ, Object.assign({ atualizar: true }, opDatajud));
  assert.equal(r.ok, true);
  assert.equal(r.acompanhado, false);
  assert.equal(chromeFalso.dados.processos, undefined);
  assert.ok(chromeFalso.dados.andamentos[CNJ]);

  ligarDatajud({ status: 429 });
  const falha = await H.linhaDoTempo(CNJ, Object.assign({ atualizar: true }, opDatajud));
  assert.equal(falha.ok, false);
  assert.match(falha.erro, /sobrecarregado/);
  assert.equal(falha.guardado, true);
  assert.deepEqual(falha.movimentos, r.movimentos);
});

test("linha do tempo: número inválido não consulta", async () => {
  const f = ligarDatajud({ json: fixtureJson("datajud_amostra.json") });
  for (const n of ["123", "0004321-41.2021.8.26.0100"]) {
    const r = await H.linhaDoTempo(n, Object.assign({ atualizar: true }, opDatajud));
    assert.equal(r.ok, false);
    assert.match(r.erro, /inválido/);
  }
  assert.equal(f.chamadas.length, 0);
});

test("linha do tempo: guarda até 50 processos, descartando primeiro os avulsos mais antigos", async () => {
  const mapa = {};
  for (let i = 0; i < 50; i++) {
    mapa["avulso" + i] = { processo: "avulso" + i, movimentos: [], consultadoEm: "2026-11-" + String(10 + (i % 18)).padStart(2, "0") + "T00:00:00.000Z" };
  }
  mapa.avulso0.consultadoEm = "2026-01-01T00:00:00.000Z";
  await armazem.gravar("andamentos", mapa);
  ligarDatajud({ json: fixtureJson("datajud_amostra.json") });
  await H.linhaDoTempo(CNJ, Object.assign({ atualizar: true }, opDatajud));
  const guardados = chromeFalso.dados.andamentos;
  assert.equal(Object.keys(guardados).length, armazem.LIMITES.andamentos.processos);
  assert.ok(guardados[CNJ]);
  assert.equal(guardados.avulso0, undefined);
});

// ---------------------------------------------------------------------------
// Correções da revisão de 17/12/2026 (desenho/relatos/historico-revisao.md)
// ---------------------------------------------------------------------------

test("histórico (revisão 1): para a frente, período com mais de 3.000 publicações se quebra e avança a cada abertura", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  fixarAgora("2026-08-01T12:00:00-03:00");
  const base = [];
  let id = 1;
  for (let d = 0; d < 40; d++) base.push(pub(id++, somarDias("2026-07-30", -d * 3), [A]));
  const { pedidos } = ligarDjen(base);
  await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  for (let d = 1; d <= 130; d++) for (let j = 0; j < 30; j++) base.push(pub(100000 + id++, somarDias("2026-08-01", d), [A]));

  fixarAgora("2026-12-17T12:00:00-03:00");
  let ate = chromeFalso.dados.historico.porOab[A].ate;
  let r = null;
  for (let abertura = 0; abertura < 6 && ate !== "2026-12-17"; abertura++) {
    const n0 = pedidos.length;
    r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
    assert.equal(r.ok, true, r.erro || "");
    assert.equal(r.erro, null);
    const novo = chromeFalso.dados.historico.porOab[A].ate;
    assert.ok(novo > ate, "cada abertura avança a busca para a frente: " + ate + " -> " + novo);
    ate = novo;
    assert.ok(pedidos.length - n0 <= 22, "pedidos ao DJEN por abertura (teto de 18, mais a última janela): " + (pedidos.length - n0));
  }
  assert.equal(ate, "2026-12-17");
  assert.ok(pedidos.every((p) => p.pagina <= 5), "nenhuma janela pagina além de 5 vezes");
  assert.equal(r.itens[0].data, "2026-12-09");
  // Concluída a busca do dia, a abertura seguinte não consulta o DJEN para a frente.
  const n1 = pedidos.length;
  await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.equal(pedidos.length, n1);
});

test("histórico (revisão 1): para trás, a janela de 365 dias que alcança período denso encolhe, sem erro", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const base = [pub(1, "2026-12-01", [A])];
  let id = 100000;
  for (let d = 0; d < 730; d++) for (let j = 0; j < 20; j++) base.push(pub(id++, somarDias("2024-09-24", -d), [A]));
  const { pedidos } = ligarDjen(base);
  const r = await H.paginaPublicacoes({ pagina: 5 }, { dormir: semEspera });
  assert.equal(r.ok, true, r.erro || "");
  assert.equal(r.erro, null);
  assert.equal(r.itens.length, 10);
  assert.equal(r.incompleto, false);
  assert.ok(pedidos.length <= 15, "consultas: " + pedidos.length);
  assert.ok(pedidos.every((p) => p.pagina <= 5));
  const e = chromeFalso.dados.historico.porOab[A];
  assert.ok(e.janela < 365, "janela: " + e.janela);
  // Ordem e completude: as 60 primeiras da base.
  const todas = [];
  for (let p = 0; p <= 5; p++) todas.push(...(await H.paginaPublicacoes({ pagina: p }, { dormir: semEspera })).itens.map((i) => i.id));
  assert.deepEqual(todas, esperado(base, [A]).slice(0, 60));
});

test("histórico (revisão 1): um dia só com mais publicações que o teto guarda parte e avisa, sem travar", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const base = [];
  for (let j = 0; j < 650; j++) base.push(pub(1000 + j, "2026-12-16", [A]));
  base.push(pub(1, "2026-12-10", [A]));
  const { pedidos } = ligarDjen(base);
  const r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.equal(r.ok, true);
  assert.match(r.erro, /mais de 500 publicações em 16\/12\/2026/);
  assert.ok(!/Reduza o período/.test(r.erro));
  assert.equal(r.itens.length, 10);
  const n0 = pedidos.length;
  const r2 = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.equal(pedidos.length, n0, "o dia cheio não é consultado de novo");
  assert.equal(r2.erro, null);
});

test("histórico (revisão 2): OAB densa e OAB esparsa; com filtro, a esparsa chega ao fim e a mistura para no limite", async () => {
  await armazem.gravar("oabs", [OAB_A, OAB_B]);
  const base = [];
  let id = 10000;
  for (let d = 0; d < 40; d++) for (let j = 0; j < 30; j++) base.push(pub(id++, somarDias("2026-12-17", -d), [A]));
  base.push(pub(1, "2025-05-05", [B]), pub(2, "2024-05-05", [B]), pub(3, "2023-05-05", [B]));
  const { pedidos } = ligarDjen(base);

  const mistura = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.equal(mistura.ok, true, mistura.erro || "");
  assert.equal(mistura.itens.length, 10);

  // Filtro pela OAB esparsa: as três publicações, até o piso, sem incompleto.
  const soB = await H.paginaPublicacoes({ pagina: 0, filtro: { oab: B } }, { dormir: semEspera });
  assert.deepEqual(soB.itens.map((i) => i.id), ["1", "2", "3"]);
  assert.equal(soB.fim, true);
  assert.equal(soB.incompleto, false);
  assert.equal(soB.limiteAlcancado, false);
  assert.equal(soB.temMaisAntigas, false);

  // A mistura vai até a cota da OAB densa (300 com duas OABs) e para com limiteAlcancado.
  const cota = H.cotaPorOab(2);
  assert.equal(cota, 300);
  const ultima = await H.paginaPublicacoes({ pagina: cota / 10 - 1 }, { dormir: semEspera });
  assert.equal(ultima.itens.length, 10);
  assert.equal(ultima.temMaisAntigas, false);
  assert.equal(ultima.limiteAlcancado, true);
  const alem = await H.paginaPublicacoes({ pagina: cota / 10 }, { dormir: semEspera });
  assert.equal(alem.itens.length, 0);
  assert.equal(alem.limiteAlcancado, true);
  assert.equal(alem.incompleto, false);
  assert.equal(alem.temMaisAntigas, false);
  // Com a cota cheia, pedir de novo não consulta o DJEN.
  const n0 = pedidos.length;
  await H.paginaPublicacoes({ pagina: cota / 10 }, { dormir: semEspera });
  assert.equal(pedidos.length, n0);

  // A OAB esparsa continua inteira no cache, mesmo com a densa no limite.
  const soB2 = await H.paginaPublicacoes({ pagina: 0, filtro: { oab: B } }, { dormir: semEspera });
  assert.deepEqual(soB2.itens.map((i) => i.id), ["1", "2", "3"]);
  const cache = chromeFalso.dados.historico;
  assert.ok(cache.itens.length <= armazem.LIMITES.historico.itens);
  assert.ok(cache.itens.filter((i) => i.oabs.includes(A)).length <= cota);
});

test("histórico (revisão 2): filtro de tribunal raro com o cache cheio responde limiteAlcancado, sem consulta inútil", async () => {
  await armazem.gravar("oabs", [OAB_A]);
  const base = [];
  let id = 10000;
  for (let d = 0; d < 60; d++) for (let j = 0; j < 15; j++) base.push(pub(id++, somarDias("2026-12-17", -d), [A]));
  base.push(pub(5, "2025-01-10", [A], { tribunal: "STJ" }));
  base.push(pub(6, "2026-12-01", [A], { tribunal: "STJ" }));
  const { pedidos } = ligarDjen(base);
  const r = await H.paginaPublicacoes({ pagina: 0, filtro: { tribunal: "STJ" } }, { dormir: semEspera });
  assert.deepEqual(r.itens.map((i) => i.id), ["6"]);
  assert.equal(r.incompleto, false);
  assert.equal(r.limiteAlcancado, true);
  assert.equal(r.temMaisAntigas, false);
  const n0 = pedidos.length;
  const r2 = await H.paginaPublicacoes({ pagina: 0, filtro: { tribunal: "STJ" } }, { dormir: semEspera });
  assert.equal(pedidos.length, n0);
  assert.equal(r2.limiteAlcancado, true);
});

test("histórico (revisão 3): avisada de OAB removida não passa para a OAB que ficou", async () => {
  await armazem.gravar("oabs", [OAB_A, OAB_B]);
  ligarDjen([pub(1, "2026-12-10", [A]), pub(5, "2026-12-09", [B])]);
  await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  // A rotina avisa hoje uma publicação só da B (formato de registrarPublicacao, com as OABs).
  await armazem.gravar("publicacoes", [
    { id: "2", dataDisponibilizacao: "2026-12-17", tribunal: "TJRJ", processo: "", tipo: "Intimação", resumo: "Da B.", linkCertidao: "", avisadoEm: "2026-12-17T10:00:00Z", oabs: ["222.222/RJ"] },
    { id: "3", dataDisponibilizacao: "2026-12-17", tribunal: "TJSP", processo: "", tipo: "Intimação", resumo: "Da A.", linkCertidao: "", avisadoEm: "2026-12-17T10:00:00Z", oabs: ["111111/SP", "999999/MG"] }
  ]);
  let r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.deepEqual(r.itens.map((i) => [i.id, i.oabs]), [["3", [A]], ["2", [B]], ["1", [A]], ["5", [B]]]);

  await armazem.gravar("oabs", [OAB_A]);
  r = await H.paginaPublicacoes({ pagina: 0, filtro: { oab: A } }, { dormir: semEspera });
  assert.deepEqual(r.itens.map((i) => i.id), ["3", "1"]);
  r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.deepEqual(r.itens.map((i) => i.id), ["3", "1"]);
  assert.equal(chromeFalso.dados.historico.itens.some((i) => i.id === "2"), false);
});

test("histórico (revisão 3): avisada antiga, sem OABs gravadas, entra sem OAB e sai quando alguma OAB é removida", async () => {
  await armazem.gravar("oabs", [OAB_A, OAB_B]);
  ligarDjen([pub(1, "2026-12-10", [A])]);
  await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  await armazem.gravar("publicacoes", [{ id: "2", dataDisponibilizacao: "2026-12-17", tribunal: "TJRJ", processo: "", tipo: "Intimação", resumo: "Antiga.", linkCertidao: "", avisadoEm: "2026-12-17T10:00:00Z" }]);
  let r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.deepEqual(r.itens.map((i) => [i.id, i.oabs]), [["2", []], ["1", [A]]]);

  await armazem.gravar("oabs", [OAB_A]);
  r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.deepEqual(r.itens.map((i) => i.id), ["1"], "não é atribuída à OAB que ficou");
  r = await H.paginaPublicacoes({ pagina: 0 }, { dormir: semEspera });
  assert.deepEqual(r.itens.map((i) => i.id), ["1"], "nem volta pela fusão na abertura seguinte");
});

test("linha do tempo (revisão 8): andamentos acima do teto em bytes perdem primeiro os complementos, depois os processos mais antigos", async () => {
  const original = armazem.LIMITES.andamentos.bytes;
  try {
    const mov = (i) => ({ dataHora: "2026-01-01T00:00:00Z", descricao: "Juntada (código 85)", complementos: "c".repeat(300), grau: "G1", orgao: "Vara", codigo: 85 + i });
    const mapa = {};
    for (let i = 0; i < 5; i++) {
      mapa["avulso" + i] = { processo: "avulso" + i, movimentos: Array.from({ length: 20 }, (_, j) => mov(j)), consultadoEm: "2026-11-1" + i + "T00:00:00.000Z" };
    }
    await armazem.gravar("andamentos", mapa);
    const bytes = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
    // Teto que pede tirar os complementos de dois processos (cerca de 6 KB cada) para caber o novo.
    armazem.LIMITES.andamentos.bytes = bytes(mapa) - 9000;
    ligarDatajud({ json: fixtureJson("datajud_amostra.json") });
    const r = await H.linhaDoTempo(CNJ, Object.assign({ atualizar: true }, opDatajud));
    assert.equal(r.ok, true);
    let g = chromeFalso.dados.andamentos;
    assert.ok(bytes(g) <= armazem.LIMITES.andamentos.bytes, bytes(g) + " > " + armazem.LIMITES.andamentos.bytes);
    assert.equal(Object.keys(g).length, 6);
    assert.ok(g[CNJ].movimentos.length >= 3);
    assert.ok(g.avulso0.movimentos.every((m) => m.complementos === ""), "o mais antigo perde os complementos primeiro");
    assert.ok(g.avulso4.movimentos.every((m) => m.complementos.length === 300), "o mais recente fica intacto");

    // Teto menor: saem processos inteiros, os mais antigos primeiro; o consultado agora fica.
    armazem.LIMITES.andamentos.bytes = 8000;
    await H.linhaDoTempo(CNJ, Object.assign({ atualizar: true }, opDatajud));
    g = chromeFalso.dados.andamentos;
    assert.ok(bytes(g) <= 8000, String(bytes(g)));
    assert.ok(g[CNJ]);
    assert.equal(g.avulso0, undefined);
  } finally {
    armazem.LIMITES.andamentos.bytes = original;
  }
});
