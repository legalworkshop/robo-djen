import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso } from "./simulacoes.js";
import * as tg from "../extensao/lib/telegram.js";

const TOKEN = "123456789:AAAbbbCCCdddEEEfffGGGhhhIIIjjjKKK12";
let chrome;

beforeEach(() => {
  chrome = instalarChromeFalso();
  tg.ajustes.esperar = async () => {};
});
afterEach(() => { soltarFetchFalso(); });

test("dividirTexto: nenhum pedaço passa de 4.000 e nada se perde", () => {
  const linha = "Linha de texto de exemplo para teste de divisão.";
  const longo = Array.from({ length: 300 }, () => linha).join("\n");
  const partes = tg.dividirTexto(longo, 4000);
  assert.ok(partes.length > 1);
  partes.forEach((p) => assert.ok(p.length <= 4000, "pedaço com " + p.length));
  assert.equal(partes.join("\n").length, longo.length);
  assert.deepEqual(tg.dividirTexto("curto", 4000), ["curto"]);
  const cru = tg.dividirTexto("a".repeat(9000), 4000);
  assert.ok(cru.length >= 3);
  cru.forEach((p) => assert.ok(p.length <= 4000));
});

test("dividirTexto mantém o negrito balanceado", () => {
  const miolo = Array.from({ length: 200 }, () => "palavra de exemplo no meio").join("\n");
  const partes = tg.dividirTexto("<b>" + miolo + "</b>", 4000);
  assert.ok(partes.length > 1);
  for (const p of partes) {
    assert.equal((p.match(/<b>/g) || []).length, (p.match(/<\/b>/g) || []).length);
  }
});

test("limparToken tira o token do texto", () => {
  assert.ok(!tg.limparToken("falhou em https://api.telegram.org/bot" + TOKEN + "/getMe", TOKEN).includes("AAAbbb"));
  assert.ok(!tg.limparToken("bot" + TOKEN, "").includes("AAAbbb"));
});

test("enviar: usa a configuração, HTML sem pré-visualização, botões na última parte", async () => {
  chrome.dados.config = { token: TOKEN, chatId: 111 };
  const f = instalarFetchFalso([{ url: "api.telegram.org", resposta: { json: { ok: true, result: {} } } }]);
  const longo = Array.from({ length: 300 }, () => "Linha de texto de exemplo para teste de divisão.").join("\n");
  const r = await tg.enviar(longo, { botoes: [[{ text: "Abrir", url: "https://exemplo.org" }]] });
  assert.equal(r.ok, true);
  assert.ok(r.enviadas > 1);
  assert.equal(f.chamadas.length, r.enviadas);
  assert.ok(f.chamadas[0].url.endsWith("/bot" + TOKEN + "/sendMessage"));
  assert.equal(f.chamadas[0].json.chat_id, 111);
  assert.equal(f.chamadas[0].json.parse_mode, "HTML");
  assert.equal(f.chamadas[0].json.disable_web_page_preview, true);
  assert.equal(f.chamadas[0].json.reply_markup, undefined);
  assert.ok(f.chamadas[f.chamadas.length - 1].json.reply_markup.inline_keyboard);
});

test("enviar: sem chat conectado não chama a API; texto vazio é recusado", async () => {
  chrome.dados.config = { token: TOKEN };
  const f = instalarFetchFalso([]);
  const r = await tg.enviar("oi");
  assert.equal(r.ok, false);
  assert.equal(f.chamadas.length, 0);
  assert.equal((await tg.enviar("  ", { chatId: 1, token: TOKEN })).ok, false);
});

test("enviar: se o Telegram recusa a marcação, reenvia como texto simples", async () => {
  const corpos = [];
  instalarFetchFalso([{ url: "sendMessage", resposta: (url, op) => {
    const j = JSON.parse(op.body);
    corpos.push(j);
    return j.parse_mode ? { status: 400, json: { ok: false, description: "Bad Request: can't parse entities" } } : { json: { ok: true, result: {} } };
  } }]);
  const r = await tg.enviar("<b>oi</b> &amp; tchau", { chatId: 5, token: TOKEN });
  assert.equal(r.ok, true);
  assert.equal(corpos.length, 2);
  assert.equal(corpos[1].text, "oi & tchau");
  assert.equal(corpos[1].parse_mode, undefined);
});

test("api: 429 espera e repete uma vez; o erro não vaza o token", async () => {
  let n = 0;
  let esperou = 0;
  tg.ajustes.esperar = async (ms) => { esperou = ms; };
  instalarFetchFalso([{ url: "getMe", resposta: () => {
    n++;
    return n === 1 ? { status: 429, json: { ok: false, parameters: { retry_after: 2 } } } : { json: { ok: true, result: { username: "meu_bot" } } };
  } }]);
  const r = await tg.getMe(TOKEN);
  assert.equal(r.ok, true);
  assert.equal(r.result.username, "meu_bot");
  assert.equal(esperou, 2000);

  instalarFetchFalso([{ url: "getMe", resposta: { status: 401, json: { ok: false, description: "Unauthorized " + TOKEN } } }]);
  const e = await tg.getMe(TOKEN);
  assert.equal(e.ok, false);
  assert.ok(!e.erro.includes(TOKEN));
});

test("api: rede caída devolve erro sem lançar; sem token não chama", async () => {
  instalarFetchFalso([{ url: "getMe", resposta: { erro: "falha de rede " + TOKEN } }]);
  const r = await tg.getMe(TOKEN);
  assert.equal(r.ok, false);
  assert.ok(!r.erro.includes(TOKEN));
  chrome.dados.config = {};
  const f = instalarFetchFalso([]);
  assert.equal((await tg.getMe()).ok, false);
  assert.equal(f.chamadas.length, 0);
});

test("lerAtualizacoes: timeout 0, offset, mensagens e botões; deleteWebhook não descarta pendências", async () => {
  const f = instalarFetchFalso([
    { url: "getUpdates", resposta: { json: { ok: true, result: [{ update_id: 7 }] } } },
    { url: "deleteWebhook", resposta: { json: { ok: true, result: true } } }
  ]);
  const r = await tg.lerAtualizacoes(TOKEN, 7, 20);
  assert.equal(r.ok, true);
  assert.equal(r.updates.length, 1);
  assert.deepEqual(f.chamadas[0].json, { timeout: 0, limit: 20, allowed_updates: ["message", "callback_query"], offset: 7 });
  await tg.deleteWebhook(TOKEN);
  assert.equal(f.chamadas[1].json.drop_pending_updates, false);
});

test("enviarDocumentoPorUrl: manda a URL e cai para legenda simples se a marcação falhar", async () => {
  const corpos = [];
  instalarFetchFalso([{ url: "sendDocument", resposta: (url, op) => {
    const j = JSON.parse(op.body);
    corpos.push(j);
    return j.parse_mode ? { status: 400, json: { ok: false, description: "can't parse entities" } } : { json: { ok: true, result: {} } };
  } }]);
  const r = await tg.enviarDocumentoPorUrl("https://x.org/a.pdf", "<b>Certidão</b>", { chatId: 9, token: TOKEN });
  assert.equal(r.ok, true);
  assert.equal(corpos[0].document, "https://x.org/a.pdf");
  assert.equal(corpos[1].caption, "Certidão");
});
