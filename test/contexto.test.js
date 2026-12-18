// contexto.test.js: item "Acompanhar no Robô DJEN" do menu de contexto (contrato-conversa.md, seção 8).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, fixtureJson } from "./simulacoes.js";
import * as ctx from "../extensao/lib/contexto.js";
import * as notificar from "../extensao/lib/notificar.js";
import * as rotinas from "../extensao/lib/rotinas.js";

const chromeFalso = instalarChromeFalso();
const P1 = "00043214020218260100"; // TJSP, o da fixture do DataJud
const CNJ1 = "0004321-40.2021.8.26.0100";
const P2 = "00123452920198190001"; // TJRJ

function gerarCnj(n7, ano, j, tr, origem) {
  const base = BigInt(n7 + ano + j + tr + origem) * 100n;
  const dv = String(98n - (base % 97n)).padStart(2, "0");
  return n7 + dv + ano + j + tr + origem;
}
const SEM_TRIBUNAL = gerarCnj("0000123", "2024", "4", "09", "0001");

let fetchFalso;
beforeEach(() => {
  chromeFalso.limpar();
  fixarAgora("2026-12-17T10:00:00-03:00");
  chromeFalso.dados.config = { configurado: true, notificacoesNavegador: false, datajudChave: "ChaveSinteticaDeTeste0123456789" };
  fetchFalso = instalarFetchFalso([
    { url: /^https:\/\/api-publica\.datajud\.cnj\.jus\.br\/api_publica_[a-z0-9-]+\/_search$/, resposta: { status: 200, json: fixtureJson("datajud_amostra.json") } }
  ]);
});
afterEach(() => { soltarFetchFalso(); soltarAgora(); });

const clique = (texto) => ctx.tratarCliqueContexto({ menuItemId: ctx.ID_MENU, selectionText: texto });
const ultimaNotificacao = () => chromeFalso.notificacoes.at(-1);
const chamadasDatajud = () => fetchFalso.chamadas.filter((c) => /datajud/.test(c.url)).length;

// ---------------------------------------------------------------------------
// Leitura da seleção (pura)
// ---------------------------------------------------------------------------

test("lerSelecao: um CNJ em vários formatos, vários números, dígito errado e teto de 10", () => {
  for (const t of [CNJ1, P1, "proc. nº 0004321-40.2021.8.26.0100.", "0004321 40 2021 8 26 0100", "0004321-40 2021.8.26 0100"]) {
    assert.deepEqual(ctx.lerSelecao(t), { tipo: "processos", digitos: [P1], invalidos: 0, ignorados: 0 }, t);
  }
  const v = ctx.lerSelecao(CNJ1 + "\n" + P2 + "\n0004321-40.2021.8.26.0101");
  assert.deepEqual(v.digitos, [P1, P2]);
  assert.equal(v.invalidos, 1);
  assert.equal(ctx.lerSelecao("0004321-40.2021.8.26.0101").tipo, "invalido");
  const doze = Array.from({ length: 12 }, (_, i) => gerarCnj(String(i + 1).padStart(7, "0"), "2024", "8", "26", "0001"));
  const s = ctx.lerSelecao(doze.join(", "));
  assert.equal(s.digitos.length, 10);
  assert.equal(s.ignorados, 2);
});

test("lerSelecao: OAB com UF nos quatro formatos, OAB sem UF e texto sem nada", () => {
  for (const t of ["OAB/SP 123.456", "123456/SP", "123.456 SP", "SP 123456", "oab/sp nº 123.456"]) {
    assert.deepEqual(ctx.lerSelecao(t), { tipo: "oab", oab: "123456", uf: "SP" }, t);
  }
  assert.deepEqual(ctx.lerSelecao("OAB 123.456"), { tipo: "oabSemUf", oab: "123456" });
  assert.deepEqual(ctx.lerSelecao("Excelentíssimo Senhor Doutor Juiz"), { tipo: "nada" });
  assert.deepEqual(ctx.lerSelecao(""), { tipo: "nada" });
});

test("lerSelecao: a palavra OAB junto do número vale no meio do texto; sem ela, só a seleção inteira", () => {
  for (const [t, oab, uf] of [
    ["Fulano de Tal (OAB/RJ 98.765), advogado", "98765", "RJ"],
    ["OAB 123.456/SP", "123456", "SP"],
    ["OAB nº 123456 SP", "123456", "SP"],
    ["OAB-SE 15", "15", "SE"],
    ["123456SP", "123456", "SP"],
    ["  123.456/SP. ", "123456", "SP"]
  ]) {
    assert.deepEqual(ctx.lerSelecao(t), { tipo: "oab", oab, uf }, t);
  }
  assert.deepEqual(ctx.lerSelecao("123456"), { tipo: "oabSemUf", oab: "123456" }, "só o número selecionado");
  assert.deepEqual(ctx.lerSelecao("OAB 123.456, se manifestar"), { tipo: "oabSemUf", oab: "123456" });
  // Sem a palavra OAB, sigla minúscula ou no meio de frase não é UF.
  assert.deepEqual(ctx.lerSelecao("123456/sp e outros"), { tipo: "nada" });
  assert.deepEqual(ctx.lerSelecao("inscrito na OAB se 15 dias"), { tipo: "nada" });
});

test("lerSelecao: trecho comum com número e palavra de duas letras não vira OAB de outra pessoa", async () => {
  const frases = [
    "Intime-se a parte para, no prazo de 15 dias, se manifestar",
    "0001234-56.2024.8.26 de SP",
    "Proc. 583.00.2009.123456-7 SP",
    "Rua das Flores, 123, Belém PA"
  ];
  for (const f of frases) assert.deepEqual(ctx.lerSelecao(f), { tipo: "nada" }, f);
  chromeFalso.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  for (const f of frases) {
    const r = await clique(f);
    assert.equal(r.tipo, "nada", f);
  }
  assert.deepEqual(chromeFalso.dados.oabs, [{ oab: "987654", uf: "SP", ativa: true }], "nenhuma OAB incluída");
  assert.match(ultimaNotificacao().opcoes.title, /nada a acompanhar/);
});

// ---------------------------------------------------------------------------
// Criação do item
// ---------------------------------------------------------------------------

test("item do menu de contexto: criado na instalação, só para seleção, e não se duplica", () => {
  assert.equal(ctx.garantirMenuContexto(true), true);
  assert.deepEqual(chromeFalso.menus, [{ id: ctx.ID_MENU, title: "Acompanhar no Robô DJEN", contexts: ["selection"] }]);
  ctx.garantirMenuContexto(false);
  ctx.garantirMenuContexto(false);
  assert.equal(chromeFalso.menus.length, 1);
  chromeFalso.menus.length = 0; // o navegador perdeu o item: volta na próxima garantia
  ctx.garantirMenuContexto(false);
  assert.equal(chromeFalso.menus.length, 1);
});

test("background.js registra o clique do menu e o botão da notificação, e cria o item na instalação", async () => {
  await import("../extensao/background.js");
  assert.equal(chromeFalso.ouvintes.menuClicado.length, 1);
  assert.equal(chromeFalso.ouvintes.botaoNotificacao.length, 1);
  chromeFalso.menus.length = 0;
  await chromeFalso.ouvintes.aoInstalar[0]({ reason: "update" });
  assert.equal(chromeFalso.menus.length, 1);
  await chromeFalso.ouvintes.menuClicado[0]({ menuItemId: ctx.ID_MENU, selectionText: "nada aqui" });
  assert.match(ultimaNotificacao().opcoes.title, /nada a acompanhar/);
});

// ---------------------------------------------------------------------------
// Processos
// ---------------------------------------------------------------------------

test("um CNJ: entra na hora, a notificação sai antes do DataJud, e a primeira consulta vem depois", async () => {
  const r = await clique("Processo " + CNJ1);
  assert.equal(r.resultado, "incluido");
  assert.equal(chamadasDatajud(), 0, "a notificação não espera o DataJud");
  const n = ultimaNotificacao();
  assert.equal(n.id, "ctx-proc-" + P1);
  assert.match(n.opcoes.title, /processo incluído/);
  assert.match(n.opcoes.message, /0004321-40\.2021\.8\.26\.0100/);
  assert.deepEqual(n.opcoes.buttons, [{ title: "Parar de acompanhar" }], "a inclusão também se desfaz na hora");
  let p = (await rotinas.estadoParaPainel()).processos[0];
  assert.equal(p.situacao, rotinas.SITUACAO_AGUARDANDO);
  await r.consulta;
  assert.ok(chamadasDatajud() >= 1);
  p = (await rotinas.estadoParaPainel()).processos[0];
  assert.equal(p.situacao, "OK", "a base do DataJud foi gravada sem avisar o passado");
  assert.ok(p.ultimaVista);
});

test("um CNJ já acompanhado: notificação com Parar de acompanhar; o clique remove e confirma", async () => {
  chromeFalso.dados.processos = [{ digitos: P1, apelido: "Caso", ativo: true }];
  const r = await clique(CNJ1);
  assert.equal(r.resultado, "ja");
  const n = ultimaNotificacao();
  assert.equal(n.id, "ctx-proc-" + P1);
  assert.match(n.opcoes.message, /já está na lista/);
  assert.match(n.opcoes.message, /use o botão Parar de acompanhar, se ele aparecer, ou a lista de processos do painel/, "o botão pode não aparecer (macOS)");
  assert.doesNotMatch(n.opcoes.message, /botão abaixo/);
  assert.deepEqual(n.opcoes.buttons, [{ title: "Parar de acompanhar" }]);
  const b = await ctx.tratarBotaoNotificacao(n.id, 0);
  assert.equal(b.feito, true);
  assert.deepEqual(chromeFalso.dados.processos, []);
  assert.match(ultimaNotificacao().opcoes.title, /acompanhamento encerrado/);
  assert.ok(chromeFalso.notificacoesLimpas.includes(n.id));
  // Segundo clique no mesmo botão (notificação antiga): nada a fazer.
  assert.equal((await ctx.tratarBotaoNotificacao(n.id, 0)).feito, false);
});

test("vários CNJ: um aviso só com a contagem; tribunal fora do DataJud entra, dígito errado contado", async () => {
  chromeFalso.dados.processos = [{ digitos: P2, ativo: true }];
  const r = await clique([CNJ1, P2, SEM_TRIBUNAL, "0004321-40.2021.8.26.0101"].join(" ; "));
  // 1.1.0: o DJEN é a fonte principal, então o tribunal sem índice no DataJud também entra.
  assert.deepEqual(r.contagem, { incluidos: 2, retomados: 0, ja: 1, limite: 0, invalidos: 1, ignorados: 0 });
  assert.equal(chromeFalso.notificacoes.length, 1);
  const n = ultimaNotificacao();
  assert.equal(n.id, "ctx-lote");
  assert.match(n.opcoes.title, /2 processos incluídos/);
  assert.match(n.opcoes.message, /1 já estava na lista/);
  assert.doesNotMatch(n.opcoes.message, /tribunal não está no DataJud/);
  assert.equal(chromeFalso.dados.processos.find((p) => p.digitos === SEM_TRIBUNAL).situacao, rotinas.SITUACAO_SEM_DATAJUD);
  assert.match(n.opcoes.message, /dígito verificador errado/);
  await r.consulta;
});

test("limite de processos e número inválido: as mesmas mensagens de erro das telas", async () => {
  chromeFalso.dados.processos = Array.from({ length: 50 }, (_, i) => ({ digitos: gerarCnj(String(i + 1).padStart(7, "0"), "2024", "8", "26", "0001"), ativo: true }));
  const r = await clique(CNJ1);
  assert.equal(r.resultado, "recusado");
  const tela = await rotinas.adicionarProcesso(P1, "");
  assert.equal(r.erro, tela.erro);
  assert.match(ultimaNotificacao().opcoes.message, /O limite é de 50 processos/);
  const inv = await clique("0004321-40.2021.8.26.0101");
  assert.equal(inv.tipo, "invalido");
  assert.match(ultimaNotificacao().opcoes.message, /Número de processo inválido/);
  // Tribunal sem índice no DataJud não é mais motivo de recusa: aqui só o limite recusa.
  const trib = await clique(SEM_TRIBUNAL);
  assert.equal(trib.resultado, "recusado");
  assert.match(ultimaNotificacao().opcoes.message, /O limite é de 50 processos/);
});

test("a resposta sai mesmo com a notificação do navegador desligada, e o clique nela não abre aba", async () => {
  assert.equal(chromeFalso.dados.config.notificacoesNavegador, false);
  await clique("nada");
  assert.equal(chromeFalso.notificacoes.length, 1);
  const url = await notificar.abrirDaNotificacao(ultimaNotificacao().id);
  assert.equal(url, "");
  assert.equal(chromeFalso.abas.length, 0);
});

// ---------------------------------------------------------------------------
// OAB
// ---------------------------------------------------------------------------

test("OAB com UF entra pela mesma operação das telas; repetida oferece Parar; a última não sai", async () => {
  chromeFalso.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  let r = await clique("OAB/RJ 123.456");
  assert.equal(r.resultado, "incluida");
  assert.match(ultimaNotificacao().opcoes.title, /OAB incluída/);
  assert.deepEqual(chromeFalso.dados.oabs.map((o) => o.oab + "/" + o.uf), ["987654/SP", "123456/RJ"]);

  r = await clique("123456/RJ");
  assert.equal(r.resultado, "ja");
  const n = ultimaNotificacao();
  assert.equal(n.id, "ctx-oab-123456-RJ");
  assert.match(n.opcoes.message, /use o botão Parar de acompanhar, se ele aparecer, ou as configurações do robô/);
  assert.deepEqual(n.opcoes.buttons, [{ title: "Parar de acompanhar" }]);
  assert.equal((await ctx.tratarBotaoNotificacao(n.id, 0)).feito, true);
  assert.match(ultimaNotificacao().opcoes.title, /OAB removida/);
  assert.deepEqual(chromeFalso.dados.oabs.map((o) => o.oab), ["987654"]);

  await clique("SP 987.654");
  const b = await ctx.tratarBotaoNotificacao("ctx-oab-987654-SP", 0);
  assert.equal(b.feito, false);
  assert.equal(b.motivo, "última OAB");
  assert.match(ultimaNotificacao().opcoes.message, /única ativa/);
  assert.equal(chromeFalso.dados.oabs.length, 1);
});

test("OAB desativada volta a valer; teto de 3 recusa com a mensagem das telas", async () => {
  chromeFalso.dados.oabs = [{ oab: "1", uf: "SP", ativa: true }, { oab: "2", uf: "RJ", ativa: false }, { oab: "3", uf: "MG", ativa: true }];
  const r = await clique("2/RJ");
  assert.equal(r.resultado, "reativada");
  assert.equal(chromeFalso.dados.oabs[1].ativa, true);
  const lim = await clique("4 BA");
  assert.equal(lim.resultado, "recusado");
  assert.match(ultimaNotificacao().opcoes.message, /O limite é de 3 inscrições/);
});

test("OAB incluída pela seleção traz Parar de acompanhar, que desfaz na hora", async () => {
  chromeFalso.dados.oabs = [{ oab: "987654", uf: "SP", ativa: true }];
  const r = await clique("OAB/PE 55.555");
  assert.equal(r.resultado, "incluida");
  const n = ultimaNotificacao();
  assert.equal(n.id, "ctx-oab-55555-PE");
  assert.deepEqual(n.opcoes.buttons, [{ title: "Parar de acompanhar" }]);
  assert.equal((await ctx.tratarBotaoNotificacao(n.id, 0)).feito, true);
  assert.deepEqual(chromeFalso.dados.oabs.map((o) => o.oab), ["987654"]);
  // Processo incluído pela seleção: o mesmo botão desfaz.
  const p = await clique(CNJ1);
  await p.consulta;
  assert.deepEqual(chromeFalso.notificacoes.find((x) => x.id === "ctx-proc-" + P1).opcoes.buttons, [{ title: "Parar de acompanhar" }]);
  assert.equal((await ctx.tratarBotaoNotificacao("ctx-proc-" + P1, 0)).feito, true);
  assert.deepEqual(chromeFalso.dados.processos, []);
});

test("teto de OABs igual ao do Telegram: a desativada não conta", async () => {
  chromeFalso.dados.oabs = [{ oab: "1", uf: "SP", ativa: true }, { oab: "2", uf: "RJ", ativa: false }, { oab: "3", uf: "MG", ativa: true }];
  const r = await clique("OAB/BA 4");
  assert.equal(r.resultado, "incluida", "duas ativas: a terceira entra, como no Telegram");
  const lim = await clique("OAB/PE 5");
  assert.equal(lim.resultado, "recusado");
  assert.match(ultimaNotificacao().opcoes.message, /limite é de 3 inscrições ativas/);
});

test("OAB sem UF e texto sem nada não mudam nada e dizem o que faltou", async () => {
  await clique("OAB 123.456");
  assert.match(ultimaNotificacao().opcoes.title, /falta a UF/);
  assert.match(ultimaNotificacao().opcoes.message, /123456/);
  await clique("bom dia");
  assert.match(ultimaNotificacao().opcoes.title, /nada a acompanhar/);
  assert.equal(chromeFalso.dados.oabs, undefined);
  assert.equal(chromeFalso.dados.processos, undefined);
});

test("clique de outro item e botão de outra notificação são ignorados", async () => {
  assert.equal((await ctx.tratarCliqueContexto({ menuItemId: "outro", selectionText: CNJ1 })).tipo, "outro");
  assert.equal((await ctx.tratarBotaoNotificacao("pub-1", 0)).feito, false);
  assert.equal(chromeFalso.notificacoes.length, 0);
});
