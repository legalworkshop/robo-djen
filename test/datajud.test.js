import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as J from "../extensao/lib/datajud.js";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixtureJson, fixtureTexto, VIVO } from "./simulacoes.js";

afterEach(() => soltarFetchFalso());

// Números fictícios só para exercitar a leitura de J e TR (o dígito verificador não importa aqui).
const cnj = (j, tr) => "0000001" + "00" + "2020" + j + tr + "0001";
const mov = (dataHora, codigo, nome, comps) => ({
  codigo, dataHora, nome,
  complementosTabelados: (comps || []).map((c) => ({ codigo: 1, descricao: "x", valor: 1, nome: c }))
});

test("alias: Justiça Estadual, incluindo o DF", () => {
  assert.equal(J.alias(cnj("8", "26")), "api_publica_tjsp");
  assert.equal(J.alias(cnj("8", "19")), "api_publica_tjrj");
  assert.equal(J.alias(cnj("8", "07")), "api_publica_tjdft");
  assert.equal(J.alias(cnj("8", "27")), "api_publica_tjto");
  assert.equal(J.alias(cnj("8", "99")), null);
});

test("alias: Federal, Trabalho, Eleitoral, Militar, STJ", () => {
  assert.equal(J.alias(cnj("4", "03")), "api_publica_trf3");
  assert.equal(J.alias(cnj("4", "06")), "api_publica_trf6");
  assert.equal(J.alias(cnj("4", "07")), null);
  assert.equal(J.alias(cnj("5", "02")), "api_publica_trt2");
  assert.equal(J.alias(cnj("5", "15")), "api_publica_trt15");
  assert.equal(J.alias(cnj("5", "00")), "api_publica_tst");
  assert.equal(J.alias(cnj("6", "26")), "api_publica_tre-sp");
  assert.equal(J.alias(cnj("6", "07")), "api_publica_tre-dft");
  assert.equal(J.alias(cnj("6", "00")), "api_publica_tse");
  assert.equal(J.alias(cnj("7", "00")), "api_publica_stm");
  assert.equal(J.alias(cnj("9", "26")), "api_publica_tjmsp");
  assert.equal(J.alias(cnj("9", "13")), "api_publica_tjmmg");
  assert.equal(J.alias(cnj("9", "21")), "api_publica_tjmrs");
  assert.equal(J.alias(cnj("9", "05")), null);
  assert.equal(J.alias(cnj("3", "00")), "api_publica_stj");
});

test("alias: STF, Conselhos e entrada inválida dão null; aceita máscara; tribunalDoAlias", () => {
  assert.equal(J.alias(cnj("1", "00")), null);
  assert.equal(J.alias(cnj("2", "00")), null);
  assert.equal(J.alias("123"), null);
  assert.equal(J.alias(""), null);
  assert.equal(J.alias(null), null);
  assert.equal(J.alias("0004321-40.2021.8.26.0100"), "api_publica_tjsp");
  assert.equal(J.tribunalDoAlias("api_publica_tjsp"), "TJSP");
});

test("extrairChave lê a chave do HTML da wiki, com tags no meio", () => {
  const html = '<p>formato &quot;Authorization: APIKey <!-- -->[Chave Pública]<!-- -->&quot;</p>' +
    "<ul><li><strong>APIKey atual</strong>:<ul><li>Authorization: APIKey <strong>ABCdef0123456789ABCdef==</strong></li></ul></li></ul>";
  assert.equal(J.extrairChave(html), "ABCdef0123456789ABCdef==");
  assert.equal(J.extrairChave("<p>sem nada</p>"), null);
  assert.equal(J.extrairChave(null), null);
  assert.ok(J.extrairChave(fixtureTexto("datajud_chave_wiki.html")), "fixture da wiki");
});

test("movimentos: ordena, junta graus e remove duplicata exata", () => {
  const m = J.movimentos([
    { grau: "G1", orgaoJulgador: { nome: "Vara A" }, movimentos: [
      mov("2020-03-10T10:00:00.000Z", 51, "Conclusão", ["para decisão"]), mov("2020-01-05T09:00:00.000Z", 26, "Distribuição", ["dependência"])] },
    { grau: "G2", orgaoJulgador: { nome: "Câmara B" }, movimentos: [
      mov("2020-03-10T10:00:00.000Z", 51, "Conclusão", ["para decisão"]), mov("2020-05-01T12:00:00.000Z", 123, "Remessa", [])] }
  ]);
  assert.deepEqual(m.map((x) => x.nome), ["Distribuição", "Conclusão", "Remessa"]);
  assert.deepEqual(m[0].complementos, ["dependência"]);
  assert.equal(m[0].grau, "G1");
  assert.equal(m[2].grau, "G2");
  assert.equal(m[2].orgao, "Câmara B");
});

test("movimentos: mesmo movimento com 3 h de diferença conta uma vez", () => {
  const m = J.movimentos([
    { grau: "G1", movimentos: [mov("2020-03-10T16:23:13.000Z", 51, "Conclusão", ["para decisão"])] },
    { grau: "G1", movimentos: [mov("2020-03-10T19:23:13.000Z", 51, "Conclusão", ["para decisão"])] }
  ]);
  assert.equal(m.length, 1);
  assert.equal(m[0].dataHora, "2020-03-10T16:23:13.000Z");
});

test("movimentos: 3 h com código, complemento ou segundos diferentes não funde", () => {
  const a = J.movimentos([{ grau: "G1", movimentos: [
    mov("2020-03-10T16:00:00.000Z", 51, "Conclusão", ["para decisão"]), mov("2020-03-10T19:00:00.000Z", 51, "Conclusão", ["para despacho"])] }]);
  assert.equal(a.length, 2);
  const b = J.movimentos([{ grau: "G1", movimentos: [
    mov("2020-03-10T16:00:00.000Z", 51, "Conclusão", []), mov("2020-03-10T19:00:00.000Z", 52, "Outro", [])] }]);
  assert.equal(b.length, 2);
  const c = J.movimentos([{ grau: "G1", movimentos: [
    mov("2020-03-10T16:00:00.000Z", 51, "Conclusão", []), mov("2020-03-10T19:00:01.000Z", 51, "Conclusão", [])] }]);
  assert.equal(c.length, 2);
});

test("movimentos: entradas vazias, datas inválidas e formato compacto", () => {
  assert.deepEqual(J.movimentos(null), []);
  assert.deepEqual(J.movimentos([{ grau: "G1" }]), []);
  const m = J.movimentos([{ grau: "G1", movimentos: [{ codigo: 1, nome: "Sem data" }, { codigo: 2, nome: "Compacto", dataHora: "20200310101500" }] }]);
  assert.equal(m.length, 1);
  assert.equal(m[0].dataHora, "2020-03-10T10:15:00.000Z");
});

test("resumo: classe e órgão do registro mais recente, graus, carga e último movimento", () => {
  const r = J.resumo([
    { grau: "G2", classe: { nome: "Apelação" }, orgaoJulgador: { nome: "Câmara B" }, dataHoraUltimaAtualizacao: "2026-10-09T21:37:22.928000Z",
      movimentos: [mov("2020-05-01T12:00:00.000Z", 123, "Remessa", [])] },
    { grau: "G1", classe: { nome: "Procedimento Comum" }, orgaoJulgador: { nome: "Vara A" }, dataHoraUltimaAtualizacao: "2026-09-01T10:00:00.000Z",
      movimentos: [mov("2020-01-05T09:00:00.000Z", 26, "Distribuição", [])] }
  ]);
  assert.equal(r.classe, "Apelação");
  assert.equal(r.orgao, "Câmara B");
  assert.deepEqual(r.graus, ["G1", "G2"]);
  assert.equal(r.ultimaCarga, "2026-10-09T21:37:22.928Z");
  assert.equal(r.ultimoMovimento.nome, "Remessa");
  const v = J.resumo([]);
  assert.equal(v.ultimoMovimento, null);
  assert.deepEqual(v.graus, []);
  assert.equal(v.ultimaCarga, "");
});

test("novosMovimentos: só os posteriores à última data vista; sem referência, nada", () => {
  const movs = J.movimentos([{ grau: "G1", movimentos: [
    mov("2020-01-05T09:00:00.000Z", 26, "Distribuição", []), mov("2020-03-10T10:00:00.000Z", 51, "Conclusão", []), mov("2020-05-01T12:00:00.000Z", 123, "Remessa", [])] }]);
  assert.deepEqual(J.novosMovimentos(movs, "2020-03-10T10:00:00.000Z").map((x) => x.nome), ["Remessa"]);
  assert.deepEqual(J.novosMovimentos(movs, "2020-03-10T10:00:00Z").map((x) => x.nome), ["Remessa"]);
  assert.equal(J.novosMovimentos(movs, "2019-01-01T00:00:00.000Z").length, 3);
  assert.equal(J.novosMovimentos(movs, "").length, 0);
  assert.equal(J.novosMovimentos(null, "2020-01-01T00:00:00Z").length, 0);
});

const CNJ_TJSP = "00043214020218260100";
const hits = (fx) => ({ json: fx });

test("consultar: sucesso envia a chave, o índice do tribunal e os campos pedidos", async () => {
  const fx = fixtureJson("datajud_amostra.json");
  const { chamadas } = instalarFetchFalso([{ url: "api_publica_tjsp/_search", metodo: "POST", resposta: hits(fx) }]);
  const r = await J.consultar(CNJ_TJSP, { chave: "CHAVE-TESTE-0123456789" });
  assert.ok(r.ok, r.erro);
  assert.ok(r.registros.length >= 1);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].cabecalhos.Authorization, "APIKey CHAVE-TESTE-0123456789");
  assert.equal(chamadas[0].json.query.match.numeroProcesso, CNJ_TJSP);
  assert.ok(chamadas[0].json._source.includes("movimentos"));
});

test("consultar: número sem índice público não chama a rede", async () => {
  const { chamadas } = instalarFetchFalso([]);
  const r = await J.consultar(cnj("1", "00"), { chave: "x".repeat(20) });
  assert.equal(r.ok, false);
  assert.equal(chamadas.length, 0);
});

test("consultar: processo sem registro volta ok com lista vazia", async () => {
  instalarFetchFalso([{ url: "datajud", resposta: hits(fixtureJson("datajud_vazio.json")) }]);
  const r = await J.consultar(CNJ_TJSP, { chave: "x".repeat(20) });
  assert.ok(r.ok);
  assert.deepEqual(r.registros, []);
});

test("consultar: 401 atualiza a chave pela wiki uma vez e repete", async () => {
  const fx = fixtureJson("datajud_amostra.json");
  const novas = [];
  const { chamadas } = instalarFetchFalso([
    { url: "datajud-wiki.cnj.jus.br", resposta: { texto: fixtureTexto("datajud_chave_wiki.html") } },
    { url: "_search", resposta: (url, op) => (op.headers.Authorization === "APIKey CHAVE-VELHA-0123456789" ? { status: 401 } : hits(fx)) }
  ]);
  const r = await J.consultar(CNJ_TJSP, { chave: "CHAVE-VELHA-0123456789", aoAtualizarChave: (c) => novas.push(c) });
  assert.ok(r.ok, r.erro);
  assert.equal(chamadas.length, 3);
  assert.equal(novas.length, 1);
  assert.equal(chamadas[2].cabecalhos.Authorization, "APIKey " + novas[0]);
});

test("consultar: 403 com a mesma chave da wiki não entra em laço", async () => {
  const chaveWiki = J.extrairChave(fixtureTexto("datajud_chave_wiki.html"));
  const { chamadas } = instalarFetchFalso([
    { url: "datajud-wiki", resposta: { texto: fixtureTexto("datajud_chave_wiki.html") } },
    { url: "_search", resposta: { status: 403 } }
  ]);
  const r = await J.consultar(CNJ_TJSP, { chave: chaveWiki, aoAtualizarChave() {} });
  assert.equal(r.ok, false);
  assert.match(r.erro, /recusou a chave/);
  assert.equal(chamadas.length, 2);
});

test("consultar: 429, 504, resposta estranha e queda de rede viram erro legível sem repetir", async () => {
  for (const [status, esperado] of [[429, /sobrecarregado/], [504, /não respondeu \(resposta 504\)/], [418, /inesperada \(418\)/]]) {
    const { chamadas } = instalarFetchFalso([{ url: "_search", resposta: { status } }]);
    const r = await J.consultar(CNJ_TJSP, { chave: "x".repeat(20) });
    assert.equal(r.ok, false);
    assert.match(r.erro, esperado);
    assert.equal(chamadas.length, 1);
  }
  instalarFetchFalso([{ url: "_search", resposta: { erro: "Failed to fetch" } }]);
  const q = await J.consultar(CNJ_TJSP, { chave: "x".repeat(20) });
  assert.equal(q.ok, false);
  assert.equal(q.timeout, false);
});

test("consultar: AbortController encerra a consulta que não responde", async () => {
  instalarFetchFalso([{ url: "_search", resposta: { pendente: true } }]);
  const r = await J.consultar(CNJ_TJSP, { chave: "x".repeat(20), timeoutMs: 30 });
  assert.equal(r.ok, false);
  assert.equal(r.timeout, true);
  assert.match(r.erro, /a tempo/);
  assert.equal(J.TIMEOUT_CONSULTA_MS, 120000);
});

test("consultar: sem chave e sem wiki devolve erro", async () => {
  instalarChromeFalso();
  instalarFetchFalso([{ url: "datajud-wiki", resposta: { status: 500, texto: "" } }]);
  const r = await J.consultar(CNJ_TJSP, {});
  assert.equal(r.ok, false);
  assert.match(r.erro, /chave de acesso/);
});

const temArmazem = existsSync(fileURLToPath(new URL("../extensao/lib/armazem.js", import.meta.url)));
test("chave: busca na wiki, guarda em config.datajudChave e reaproveita", { skip: !temArmazem && "armazem.js ainda não existe" }, async () => {
  const c = instalarChromeFalso();
  const { chamadas } = instalarFetchFalso([{ url: "datajud-wiki", resposta: { texto: fixtureTexto("datajud_chave_wiki.html") } }]);
  const k = await J.chave();
  assert.ok(k && k.length >= 16);
  assert.equal(chamadas.length, 1);
  assert.equal(await J.chave(), k);
  assert.equal(chamadas.length, 1, "segunda vez vem do armazém");
  assert.ok(JSON.stringify(c.dados).includes(k));
});

test("VIVO: chave da wiki do CNJ não vazia", { skip: !VIVO && "defina VIVO=1" }, async () => {
  const k = await J.atualizarChave({ aoAtualizarChave() {} });
  assert.ok(typeof k === "string" && k.length >= 16, "chave obtida: " + k);
});
