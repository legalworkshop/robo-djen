import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as U from "../extensao/lib/util.js";
import { instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, fixtureJson } from "./simulacoes.js";

afterEach(() => { soltarFetchFalso(); soltarAgora(); });

test("agora usa o relógio fixo e hoje segue o fuso de São Paulo", () => {
  fixarAgora("2026-12-16T02:30:00.000Z"); // 23h30 do dia 15 em São Paulo
  assert.equal(U.hoje(), "2026-12-15");
  assert.equal(U.agora().toISOString(), "2026-12-16T02:30:00.000Z");
  fixarAgora("2026-12-16T03:00:00.000Z"); // meia-noite em São Paulo
  assert.equal(U.hoje(), "2026-12-16");
  soltarAgora();
  assert.ok(Math.abs(U.agora().getTime() - Date.now()) < 1000);
});

test("somarDias soma, subtrai e atravessa mês e ano; data inválida dá null", () => {
  assert.equal(U.somarDias("2026-12-16", 7), "2026-12-23");
  assert.equal(U.somarDias("2026-12-30", 3), "2027-01-02");
  assert.equal(U.somarDias("2026-03-01", -1), "2026-02-28");
  assert.equal(U.somarDias("2028-02-28", 1), "2028-02-29");
  assert.equal(U.somarDias("2026-12-16", 0), "2026-12-16");
  assert.equal(U.somarDias("lixo", 1), null);
  assert.equal(U.somarDias("2026-02-30", 1), null);
  assert.equal(U.somarDias("", 1), null);
});

test("dataBr converte AAAA-MM-DD e aceita ISO com hora", () => {
  assert.equal(U.dataBr("2026-12-15"), "15/12/2026");
  assert.equal(U.dataBr("2026-12-15T10:00:00.000Z"), "15/12/2026");
  assert.equal(U.dataBr("xx"), "");
  assert.equal(U.dataBr(null), "");
});

test("horaBr, horaLocal e dataDoInstante convertem para São Paulo", () => {
  assert.equal(U.horaBr("2026-12-16T10:12:00.000Z"), "07h12");
  assert.equal(U.horaBr("2026-12-16T03:00:00.000Z"), "00h00");
  assert.equal(U.horaLocal("2026-12-16T22:00:00.000Z"), 19);
  assert.equal(U.horaLocal("nada"), null);
  assert.equal(U.dataDoInstante("2026-12-16T01:00:00.000Z"), "2026-12-15");
  assert.equal(U.horaBr("nada"), "");
  assert.equal(U.dataDoInstante(new Date("2026-12-16T12:00:00Z")), "2026-12-16");
});

test("escaparHtml escapa & < > e trata vazio", () => {
  assert.equal(U.escaparHtml("a & b < c > d"), "a &amp; b &lt; c &gt; d");
  assert.equal(U.escaparHtml("&lt;"), "&amp;lt;");
  assert.equal(U.escaparHtml(null), "");
  assert.equal(U.escaparHtml(undefined), "");
  assert.equal(U.escaparHtml(12), "12");
});

test("resumirTexto normaliza espaços, não corta quando cabe e respeita o máximo", () => {
  assert.equal(U.resumirTexto("  um   texto\n\tcom   espaços  ", 100), "um texto com espaços");
  assert.equal(U.resumirTexto("exato", 5), "exato");
  assert.equal(U.resumirTexto("", 10), "");
  assert.equal(U.resumirTexto(null, 10), "");
  const r = U.resumirTexto("Fica a parte autora intimada para manifestar-se sobre a contestação", 30);
  assert.equal(r, "Fica a parte autora intimada…");
  assert.ok(r.length <= 30);
  const longa = U.resumirTexto("palavra ".repeat(500), 700);
  assert.ok(longa.length <= 700);
  assert.match(longa, /palavra…$/);
});

test("resumirTexto corta no meio sem espaço e não parte par substituto", () => {
  assert.equal(U.resumirTexto("abcdefghijklmnop", 6), "abcde…");
  const r = U.resumirTexto("ab\u{1F600}\u{1F600}\u{1F600}", 4);
  assert.ok(r.length <= 4);
  assert.doesNotMatch(r, /[\uD800-\uDBFF]…$/);
  assert.equal(U.resumirTexto("texto", 0), "");
});

test("cnjSoDigitos e cnjFormatar", () => {
  assert.equal(U.cnjSoDigitos("0004321-40.2021.8.26.0100"), "00043214020218260100");
  assert.equal(U.cnjSoDigitos(""), "");
  assert.equal(U.cnjFormatar("00043214020218260100"), "0004321-40.2021.8.26.0100");
  assert.equal(U.cnjFormatar("0004321-40.2021.8.26.0100"), "0004321-40.2021.8.26.0100");
  assert.equal(U.cnjFormatar("123"), "123");
});

test("cnjValido aceita números válidos e rejeita dígito verificador errado, tamanho e lixo", () => {
  assert.ok(U.cnjValido("00043214020218260100"));
  assert.ok(U.cnjValido("0004321-40.2021.8.26.0100"));
  assert.ok(U.cnjValido("00123452920198190001"));
  assert.equal(U.cnjValido("00043214120218260100"), false);
  assert.equal(U.cnjValido("0004321-39.2021.8.26.0100"), false);
  assert.equal(U.cnjValido("00043214020218260101"), false);
  assert.equal(U.cnjValido("0004321402021826010"), false);
  assert.equal(U.cnjValido("000432140202182601002"), false);
  assert.equal(U.cnjValido(""), false);
  assert.equal(U.cnjValido(null), false);
  assert.equal(U.cnjValido("00000000000000000000"), false);
});

test("cnjValido confere os números sintéticos das fixtures", () => {
  const c = fixtureJson("cnj_sinteticos.json");
  for (const k of ["A", "B", "C"]) {
    assert.ok(U.cnjValido(c[k].dig), "sintético " + k);
    assert.equal(U.cnjFormatar(c[k].dig), c[k].fmt);
  }
});

test("grauTexto e descreverMovimento nomeiam o item", () => {
  assert.equal(U.grauTexto("G2"), "2º grau");
  assert.equal(U.grauTexto("je"), "Juizado Especial");
  assert.equal(U.grauTexto("XYZ"), "XYZ");
  assert.equal(U.grauTexto(null), "");
  assert.equal(U.descreverMovimento({ nome: "Conclusão", codigo: 51 }), "Conclusão (código 51)");
  assert.equal(U.descreverMovimento({ nome: "Conclusão" }), "Conclusão");
  assert.equal(U.descreverMovimento({ codigo: 51 }), "movimento sem nome informado pelo tribunal (código 51)");
  assert.equal(U.descreverMovimento(null), "");
});

test("fetchJson devolve json, status, cabeçalhos em minúsculas e tempo", async () => {
  const { chamadas } = instalarFetchFalso([{ url: "exemplo.test/ok", resposta: { json: { a: 1, b: [1, 2] }, cabecalhos: { "X-RateLimit-Limit": "20" } } }]);
  const r = await U.fetchJson("https://exemplo.test/ok");
  assert.ok(r.ok);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { a: 1, b: [1, 2] });
  assert.equal(r.erro, "");
  assert.equal(r.cabecalhos["x-ratelimit-limit"], "20");
  assert.ok(typeof r.ms === "number" && r.ms >= 0);
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].metodo, "GET");
});

test("fetchJson não lança em 429, 503 e corpo que não é JSON", async () => {
  instalarFetchFalso([
    { url: "exemplo.test/limite", resposta: { status: 429, texto: "muitas chamadas", cabecalhos: { "Retry-After": "5" } } },
    { url: "exemplo.test/quebrado", resposta: { status: 200, texto: "{ não é json" } },
    { url: "exemplo.test/html", resposta: { status: 503, texto: "<html>fora do ar</html>" } }
  ]);
  const a = await U.fetchJson("https://exemplo.test/limite");
  assert.equal(a.ok, false);
  assert.equal(a.status, 429);
  assert.equal(a.erro, "HTTP 429");
  assert.equal(a.cabecalhos["retry-after"], "5");
  assert.equal(a.texto, "muitas chamadas");
  assert.equal(a.json, null);
  const b = await U.fetchJson("https://exemplo.test/quebrado");
  assert.ok(b.ok);
  assert.equal(b.json, null);
  const c = await U.fetchJson("https://exemplo.test/html");
  assert.equal(c.status, 503);
  assert.match(c.texto, /fora do ar/);
});

test("fetchJson não lança quando a rede cai nem sem regra", async () => {
  instalarFetchFalso([{ url: "exemplo.test/cai", resposta: { erro: "Failed to fetch" } }]);
  const r = await U.fetchJson("https://exemplo.test/cai");
  assert.equal(r.ok, false);
  assert.equal(r.status, 0);
  assert.match(r.erro, /Failed to fetch/);
  assert.equal(r.timeout, false);
  const s = await U.fetchJson("https://sem-regra.test/x");
  assert.equal(s.ok, false);
  assert.match(s.erro, /sem regra/);
});

test("fetchJson envia corpo objeto como JSON em POST e aplica o tempo limite", async () => {
  const { chamadas } = instalarFetchFalso([
    { url: "exemplo.test/post", resposta: { json: { ok: true } } },
    { url: "exemplo.test/lento", resposta: { pendente: true } }
  ]);
  await U.fetchJson("https://exemplo.test/post", { corpo: { query: { match: { x: 1 } } }, cabecalhos: { Authorization: "APIKey abc" } });
  assert.equal(chamadas[0].metodo, "POST");
  assert.deepEqual(chamadas[0].json, { query: { match: { x: 1 } } });
  assert.equal(chamadas[0].cabecalhos["Content-Type"], "application/json");
  assert.equal(chamadas[0].cabecalhos.Authorization, "APIKey abc");
  const l = await U.fetchJson("https://exemplo.test/lento", { timeoutMs: 30 });
  assert.equal(l.ok, false);
  assert.equal(l.timeout, true);
  assert.match(l.erro, /Tempo esgotado/);
});

test("fetchJson aceita sequência de respostas (429 e depois 200)", async () => {
  instalarFetchFalso([{ url: "exemplo.test/seq", resposta: [{ status: 429 }, { json: { n: 2 } }] }]);
  assert.equal((await U.fetchJson("https://exemplo.test/seq")).status, 429);
  assert.deepEqual((await U.fetchJson("https://exemplo.test/seq")).json, { n: 2 });
  assert.deepEqual((await U.fetchJson("https://exemplo.test/seq")).json, { n: 2 });
});
