import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso } from "./simulacoes.js";
import * as armazem from "../extensao/lib/armazem.js";

const chromeFalso = instalarChromeFalso();
beforeEach(() => chromeFalso.limpar());

const TOKEN = "123456789:AAH_tokenSinteticoDeTeste_0123456789abcd";

test("ler devolve o padrão da chave quando nada foi gravado", async () => {
  assert.deepEqual(await armazem.ler("config"), {});
  assert.deepEqual(await armazem.ler("oabs"), []);
  assert.deepEqual(await armazem.ler("estado"), {});
});

test("gravar e ler guardam em storage.local", async () => {
  await armazem.gravar("oabs", [{ oab: "987654", uf: "SP", ativa: true }]);
  assert.equal(chromeFalso.dados.oabs[0].oab, "987654");
  assert.deepEqual(await armazem.ler("oabs"), [{ oab: "987654", uf: "SP", ativa: true }]);
});

test("atualizar serializa alterações simultâneas sem perder nenhuma", async () => {
  await armazem.gravar("estado", { n: 0 });
  await Promise.all(Array.from({ length: 25 }, () => armazem.atualizar("estado", async (e) => {
    const v = e.n;
    await new Promise((r) => setTimeout(r, 1));
    e.n = v + 1;
  })));
  assert.equal((await armazem.ler("estado")).n, 25);
});

test("atualizar aceita devolver o valor novo", async () => {
  await armazem.atualizar("oabs", (l) => l.concat([{ oab: "1", uf: "SP", ativa: true }]));
  assert.equal((await armazem.ler("oabs")).length, 1);
});

test("registro guarda só as últimas 300 execuções e esconde o token", async () => {
  await armazem.gravar("config", { token: TOKEN });
  for (let i = 0; i < 305; i++) await armazem.registrar("djen", "ok", "rodada " + i);
  await armazem.registrar("djen", "falha", "erro em https://api.telegram.org/bot" + TOKEN + "/getUpdates e " + TOKEN);
  const r = await armazem.ler("registro");
  assert.equal(r.length, 300);
  assert.equal(r[0].detalhe, "rodada 6");
  const ultimo = r[r.length - 1];
  assert.ok(!JSON.stringify(r).includes(TOKEN));
  assert.ok(ultimo.detalhe.includes("***"));
});

const pub = (id, extra) => Object.assign({
  id, dataDisponibilizacao: "2026-12-15", tribunal: "TJSP", processo: "0004321-40.2021.8.26.0100",
  tipo: "Intimação", orgao: "1ª Vara", classe: "Procedimento Comum", linkCertidao: "https://x.exemplo/c/" + id,
  texto: "x".repeat(5000)
}, extra || {});

test("registrarPublicacao guarda resumo de até 300, sem o texto integral, mais recente primeiro", async () => {
  await armazem.registrarPublicacao(pub("1"), "2026-12-17T10:00:00.000Z");
  await armazem.registrarPublicacao(pub("2"), "2026-12-17T10:01:00.000Z");
  const lista = await armazem.ler("publicacoes");
  assert.deepEqual(lista.map((p) => p.id), ["2", "1"]);
  assert.ok(lista[0].resumo.length <= 300);
  assert.equal(lista[0].texto, undefined);
  assert.deepEqual([...(await armazem.idsAvisados())].sort(), ["1", "2"]);
});

test("registrarPublicacao guarda as OABs destinatárias (para o histórico não atribuir a outra OAB)", async () => {
  await armazem.registrarPublicacao(pub("1", { oabs: ["222222/RJ", "111111/SP"] }), "2026-12-17T10:00:00.000Z");
  await armazem.registrarPublicacao(pub("2"), "2026-12-17T10:01:00.000Z");
  const lista = await armazem.ler("publicacoes");
  assert.deepEqual(lista.find((p) => p.id === "1").oabs, ["222222/RJ", "111111/SP"]);
  assert.deepEqual(lista.find((p) => p.id === "2").oabs, []);
});

test("registrarPublicacao não repete a mesma publicação", async () => {
  await armazem.registrarPublicacao(pub("1"), "2026-12-17T10:00:00.000Z");
  await armazem.registrarPublicacao(pub("1"), "2026-12-17T10:05:00.000Z");
  assert.equal((await armazem.ler("publicacoes")).length, 1);
  assert.equal((await armazem.ler("idsAvisados")).length, 1);
});

test("tetos: 1.000 publicações no histórico e 5.000 IDs (FIFO)", async () => {
  await armazem.gravar("publicacoes", Array.from({ length: 1000 }, (_, i) => ({ id: "h" + i })));
  await armazem.gravar("idsAvisados", Array.from({ length: 5000 }, (_, i) => "i" + i));
  await armazem.registrarPublicacao(pub("novo"), "2026-12-17T10:00:00.000Z");
  const lista = await armazem.ler("publicacoes");
  assert.equal(lista.length, 1000);
  assert.equal(lista[0].id, "novo");
  const ids = await armazem.ler("idsAvisados");
  assert.equal(ids.length, 5000);
  assert.equal(ids[0], "i1");
  assert.equal(ids[ids.length - 1], "novo");
});

test("exportarCsvPublicacoes: cabeçalho, aspas, BOM, proteção contra fórmula e sem token", async () => {
  await armazem.gravar("config", { token: TOKEN });
  await armazem.registrarPublicacao(pub("1", { orgao: '=HYPERLINK("http://x")', texto: 'Disse "isso"; e aquilo' }), "2026-12-17T10:00:00.000Z");
  const csv = await armazem.exportarCsvPublicacoes();
  assert.ok(csv.startsWith("\uFEFF"));
  const linhas = csv.trim().split("\r\n");
  assert.equal(linhas.length, 2);
  assert.ok(linhas[0].includes('"Tribunal"'));
  assert.ok(linhas[1].includes(`"'=HYPERLINK(""http://x"")"`));
  assert.ok(linhas[1].includes('""isso""'));
  assert.ok(!csv.includes(TOKEN));
});

test("apagarTudo limpa o storage", async () => {
  await armazem.gravar("config", { token: TOKEN, configurado: true });
  await armazem.gravar("oabs", [{ oab: "1", uf: "SP" }]);
  await armazem.apagarTudo();
  assert.deepEqual(chromeFalso.dados, {});
});
