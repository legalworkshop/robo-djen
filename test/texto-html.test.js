// Texto do DJEN em HTML (STJ): vira texto plano na origem e na exibição de itens antigos.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { textoPlano, resumirTexto, decodificarEntidades } from "../extensao/lib/util.js";
import * as djen from "../extensao/lib/djen.js";
import * as m from "../extensao/lib/mensagens.js";
import * as armazem from "../extensao/lib/armazem.js";
import * as H from "../extensao/lib/historico.js";
import { instalarChromeFalso, instalarFetchFalso, soltarFetchFalso, fixarAgora, soltarAgora, fixtureJson } from "./simulacoes.js";

const chromeFalso = instalarChromeFalso();
const STJ = fixtureJson("djen_stj_html.json").item;

beforeEach(() => { chromeFalso.limpar(); fixarAgora("2026-12-17T12:00:00-03:00"); });
afterEach(() => { soltarFetchFalso(); soltarAgora(); });

const semTag = (s) => assert.doesNotMatch(s, /<\/?[a-z]+[\s>\/]|&[a-z]+;|&#/i, s);

test("textoPlano: tabela do STJ vira linhas legíveis, com entidades decodificadas", () => {
  const t = textoPlano(STJ.texto);
  semTag(t);
  const linhas = t.split("\n");
  assert.equal(linhas[0], "AREsp 1234567/RJ (2026/0000000-0)");
  assert.ok(linhas.includes("RELATOR : MINISTRO FULÁNO DE TAL"), t);
  assert.ok(linhas.includes("RECORRENTE : EMPRESA FICTÍCIA S.A."), t);
  assert.ok(linhas.includes("RECORRIDO : JOÃO & MARIA LTDA"), t);
  assert.ok(linhas.includes("DECISÃO"), t);
  assert.ok(linhas.includes("Trata-se de agravo interposto contra decisão que não admitiu o recurso especial."), t);
  assert.equal(linhas[linhas.length - 1], "Intimem-se.");
  assert.doesNotMatch(t, /\n{3,}/);
  // Linhas da tabela seguidas, sem linha em branco entre elas.
  assert.match(t, /^AREsp[^\n]*\nRELATOR[^\n]*\nRECORRENTE/);
  assert.doesNotMatch(t, / {2,}/);
});

test("textoPlano: texto sem HTML volta igual; vazio e nulo viram texto vazio", () => {
  const simples = "Processo 0004321-40.2021.8.26.0100.\n\nIntime-se a parte  autora.";
  assert.equal(textoPlano(simples), simples);
  assert.equal(textoPlano(""), "");
  assert.equal(textoPlano(null), "");
  assert.equal(textoPlano(undefined), "");
  // "<" solto, sem tag, não é HTML.
  assert.equal(textoPlano("valor < 10 e > 2"), "valor < 10 e > 2");
});

test("textoPlano: tag cortada no fim (resumo antigo de 300 caracteres) some; script e comentário também", () => {
  assert.equal(textoPlano("<b>RELATOR</b> : MINISTRO<td style=\"wid"), "RELATOR : MINISTRO");
  assert.equal(textoPlano("<p>A</p><!-- nota --><script>x()</script><p>B</p>"), "A\n\nB");
});

test("decodificarEntidades: nomeadas, decimais e hexadecimais; desconhecida fica", () => {
  assert.equal(decodificarEntidades("a&nbsp;b &amp; c &#231; &#xE3; &ordm; &xyz;"), "a b & c ç ã º &xyz;");
});

test("resumirTexto(textoPlano(...)) dá o trecho limpo; resumirTexto sozinho não mexe em \"<\" de erro e apelido", () => {
  const r = resumirTexto(textoPlano(STJ.texto), 80);
  semTag(r);
  assert.ok(r.startsWith("AREsp 1234567/RJ (2026/0000000-0) RELATOR : MINISTRO"), r);
  assert.ok(r.length <= 80);
  assert.equal(resumirTexto("HTTP 429 <rate>", 50), "HTTP 429 <rate>");
});

test("djen.normalizar entrega o texto do STJ já em texto plano", () => {
  const p = djen.normalizar(STJ);
  semTag(p.texto);
  assert.match(p.texto, /^AREsp 1234567\/RJ/);
});

test("mensagem do Telegram da publicação do STJ: sem HTML cru escapado", () => {
  // Mesmo com o texto cru (item antigo), a mensagem limpa antes de escapar.
  const msg = m.msgPublicacao(Object.assign(djen.normalizar(STJ), { texto: STJ.texto }));
  assert.doesNotMatch(msg, /&lt;|&gt;|&amp;nbsp;/, msg);
  assert.match(msg, /AREsp 1234567\/RJ/);
  assert.match(msg, /JOÃO &amp; MARIA LTDA/); // o & do texto é escapado para o parse_mode HTML
});

test("publicação avisada guarda resumo limpo", async () => {
  await armazem.registrarPublicacao(Object.assign(djen.normalizar(STJ), { texto: STJ.texto }), "2026-12-15T10:00:00.000Z");
  const [p] = await armazem.ler("publicacoes");
  semTag(p.resumo);
  assert.match(p.resumo, /^AREsp 1234567\/RJ/);
});

test("histórico: item novo do STJ guardado limpo; item antigo com HTML cru aparece limpo na leitura", async () => {
  await armazem.gravar("oabs", [{ oab: "111111", uf: "SP", ativa: true }]);
  instalarFetchFalso([{ url: "comunicaapi.pje.jus.br", resposta: { json: { status: "success", count: 1, items: [STJ] } } }]);
  const r = await H.paginaPublicacoes({ pagina: 0 });
  assert.equal(r.ok, true, r.erro || "");
  const [it] = r.itens;
  semTag(it.texto);
  semTag(it.trecho);

  // Simula o cache gravado por versão anterior, com o HTML cru no texto e no trecho.
  const cache = await armazem.ler("historico");
  for (const x of cache.itens) { x.texto = STJ.texto; x.trecho = STJ.texto.slice(0, 299) + "…"; }
  await armazem.gravar("historico", cache);
  const pagina = await H.paginaPublicacoes({ pagina: 0 });
  semTag(pagina.itens[0].texto);
  semTag(pagina.itens[0].trecho);
  const porId = await H.itemPorId(String(STJ.id));
  semTag(porId.texto);
  const pub = H.paraPublicacao(porId);
  semTag(pub.texto);
  assert.match(pub.texto, /^AREsp 1234567\/RJ/);
});
