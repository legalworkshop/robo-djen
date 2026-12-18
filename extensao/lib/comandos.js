/**
 * comandos.js: atende o advogado no Telegram, por botões e por texto.
 *
 * Lê as mensagens e os toques em botão (getUpdates), confere que vêm do chat dono, e conduz a
 * conversa como o /newbot do BotFather: menu com botões, telas que se editam no lugar e passo a
 * passo com uma pergunta por vez (desenho/contrato-conversa.md). Os comandos com barra continuam
 * valendo, como atalho.
 *
 * Segurança:
 *  - Conexão por código de uso único: o link t.me/<bot>?start=<código> conecta o chat que o
 *    abrir. O código é apagado no ato (se a conexão falhar a meio caminho, gera-se outro).
 *    "/start" sem o código certo não conecta.
 *  - Trava do chat dono: depois de conectado, só o chat gravado em config.chatId é atendido, por
 *    texto ou por botão. Outro chat recebe uma única resposta curta (de novo só depois de 6 h) e é
 *    ignorado; o toque em botão de outro chat só recebe o answerCallbackQuery, sem texto.
 *  - O offset do getUpdates é gravado ANTES de agir em cada atualização, para um pedido nunca
 *    se repetir se o service worker cair no meio.
 *
 * Estado da conversa: chave `conversa` do armazém, { fluxo, passo, dados, expiraEm }, um fluxo
 * por vez, vencido em 10 minutos sem resposta. Toda mensagem ou botão do dono grava
 * estado.escutaAte (agora + 5 min), que faz a rotina `comandos` ficar em escuta ativa.
 *
 * Formato dos botões (callback_data, até 64 bytes): <tela>:<ação>[:<arg>], com o processo
 * identificado pelos 20 dígitos e a OAB por número e UF, nunca pela posição na lista.
 *   m:menu  m:proc:<página>  m:oab  m:agora  m:status  m:ajuda  m:pausar  m:pausarsim  m:retomar
 *   m:hist  h:p:<página>  h:v:<id>   (publicações anteriores: contrato-historico.md, seção 3)
 *   p:novo  p:ver:<d>  p:ren:<d>  p:semap:<d>  p:rem:<d>  p:remsim:<d>  p:lt:<d>  p:pub:<d>
 *   (p:pub: as publicações do DJEN do processo, pelo número; contrato-processo-djen.md, seção 2)
 *   c:um:<d>  c:todos:<k>  c:nao       (número colado fora de fluxo)
 *   o:novo  o:ver:<n>:<UF>  o:rem:<n>:<UF>  o:remsim:<n>:<UF>  o:uf:<UF>:<k>
 *   f:cancelar[:<k>]  f:pular:<k>
 * <k> é o identificador da conversa (4 caracteres, gravado em conversa.id): botão de um passo a
 * passo antigo que sobrou no chat não age sobre o passo a passo atual. Sufixo ":n" (botão posto
 * numa mensagem de resultado, como "Processo incluído" ou o resumo do Consultar agora): a tela
 * abre em mensagem nova, e o resultado continua no histórico do chat.
 *
 * Dependências que não são deste módulo (datajud, a consulta imediata do DJEN e a primeira
 * consulta dos processos colados) entram por `deps`, para os testes as substituírem. Sem
 * `deps.datajud`, vale o real. A consulta do /agora só existe por `deps.consultarAgora`
 * (rotinas.js a passa): import() dinâmico é proibido no service worker e rotinas.js já importa
 * este módulo.
 */

import { ler, atualizar, registrar, LIMITES } from "./armazem.js";
import * as datajudReal from "./datajud.js";
import * as historicoReal from "./historico.js";
import * as processoDjenReal from "./processoDjen.js";
import { enviar, editar, responderBotao, lerAtualizacoes, definirComandos, digitando } from "./telegram.js";
import { agora, hoje, somarDias, cnjFormatar, cnjValido, dataDoInstante } from "./util.js";
import * as m from "./mensagens.js";

export const MAX_ATUALIZACOES_POR_RODADA = 20;
export const MAX_APELIDO = 60;
export const JANELA_DJEN_DIAS = 7;
export const HORA_RESUMO_PADRAO = 8;
/** Escuta ativa depois de cada mensagem ou botão do dono. */
export const ESCUTA_MS = 5 * 60 * 1000;
/** Validade de um passo a passo sem resposta. */
export const CONVERSA_MS = 10 * 60 * 1000;
export const PROCESSOS_POR_PAGINA = 8;
/** Publicações por tela do histórico no Telegram (a página da extensão mostra 10). */
export const HISTORICO_POR_TELA = 5;
/** Movimentos mostrados na linha do tempo do Telegram (os mais recentes do guardado). */
export const LINHA_DO_TEMPO_MAX = 10;
/** Publicações do processo na tela "Publicações" do Telegram (as mais recentes do DJEN). */
export const PUBLICACOES_PROCESSO_MAX = 5;
/** Tempo máximo da consulta ao DJEN que atualiza a tela "Publicações" do processo (uma chamada). */
const PUBLICACOES_PROCESSO_PRAZO_MS = 30 * 1000;
const PUBLICACOES_PROCESSO_TIMEOUT_MS = 15 * 1000;
/**
 * Prazo de uma tela do histórico, contado do toque: nenhuma consulta nova ao DJEN começa depois
 * de PRAZO - 30 s (regra do historico.js), e cada consulta tem até 30 s. Com 55 s, as janelas
 * começam nos primeiros 25 s; o resto vem no Buscar de novo.
 */
export const HISTORICO_PRAZO_MS = 55 * 1000;
/** Intervalo mínimo entre duas edições do aviso "Buscando no DJEN..." (limite do Telegram). */
const HISTORICO_AVISO_MS = 3000;
/** Teto de números de processo numa mensagem colada (e numa seleção do navegador). */
export const MAX_COLADOS = 10;
/** Intervalo mínimo entre tentativas de gravar o menu fixo quando o Telegram recusa. */
const TENTATIVA_MENU_FIXO_MS = 60 * 60 * 1000;
/** Situação do processo adicionado sem que o DataJud tenha respondido. rotinas.js trata como "primeira consulta". */
export const SITUACAO_AGUARDANDO = "aguardando primeira consulta";
/** Situação do processo que o DataJud ainda não conhece. O ciclo diário volta a procurar. */
export const SITUACAO_NAO_LOCALIZADO = "Processo não localizado no DataJud (pode estar em segredo de justiça ou ainda não carregado).";
/**
 * Situação do processo de tribunal sem índice público no DataJud (STF, por exemplo). Desde a 1.1.0 o
 * DJEN é a fonte principal: o processo é aceito, sem linha do tempo, e o DataJud nunca é consultado.
 */
export const SITUACAO_SEM_DATAJUD = m.SITUACAO_SEM_DATAJUD;
const AVISO_ESTRANHO_MS = 6 * 60 * 60 * 1000;
export const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];
/** Nomes antigos e alternativos dos comandos. Os antigos (add, status) continuam valendo. */
const ALIAS = {
  help: "ajuda", comecar: "start", iniciar: "start", remove: "remover", parar: "pausar",
  add: "acompanhar", status: "situacao", situação: "situacao",
  histórico: "historico", publicacoes: "historico", publicações: "historico", anteriores: "historico"
};

// ---------------------------------------------------------------------------
// Interpretação (pura)
// ---------------------------------------------------------------------------

// Número CNJ com qualquer separador simples (traço, ponto, espaço) ou sem separador nenhum.
const PADRAO_CNJ = "(?<!\\d)(\\d{7})[-.\\s]?(\\d{2})[-.\\s]?(\\d{4})[-.\\s]?(\\d)[-.\\s]?(\\d{2})[-.\\s]?(\\d{4})(?!\\d)";

function textoDe(v) { return String(v === null || v === undefined ? "" : v); }

/**
 * Procura um número CNJ no texto, com ou sem pontuação.
 * @return {?{digitos: string, inicio: number, fim: number}}
 */
export function acharCnj(texto) {
  const r = new RegExp(PADRAO_CNJ).exec(textoDe(texto));
  if (!r) return null;
  return { digitos: r[1] + r[2] + r[3] + r[4] + r[5] + r[6], inicio: r.index, fim: r.index + r[0].length };
}

/**
 * Todos os números CNJ do texto, sem repetição e na ordem em que aparecem (válidos ou não: quem
 * chama confere o dígito verificador). Pura.
 * @return {string[]} os 20 dígitos de cada número
 */
export function acharCnjs(texto) {
  const re = new RegExp(PADRAO_CNJ, "g");
  const saida = [];
  let r;
  while ((r = re.exec(textoDe(texto))) !== null) {
    const d = r[1] + r[2] + r[3] + r[4] + r[5] + r[6];
    if (!saida.includes(d)) saida.push(d);
  }
  return saida;
}

/**
 * Diz se o texto traz um número de processo aceitável e, se não, o que faltou. Pura.
 * @return {{ok: true, digitos: string} | {ok: false, motivo: "vazio"|"quantidade"|"verificador", quantidade: number}}
 */
export function diagnosticarNumero(texto) {
  const t = textoDe(texto);
  const achado = acharCnj(t);
  const digitos = achado ? achado.digitos : t.replace(/\D/g, "");
  if (!digitos) return { ok: false, motivo: "vazio", quantidade: 0 };
  if (digitos.length !== 20) return { ok: false, motivo: "quantidade", quantidade: digitos.length };
  if (!cnjValido(digitos)) return { ok: false, motivo: "verificador", quantidade: 20 };
  return { ok: true, digitos };
}

/**
 * Interpreta o texto recebido. Pura. Devolve { comando, args, resto, bot }:
 *  - comando: nome em minúsculas, sem a barra e sem o @nomedobot;
 *  - args: argumentos separados por espaço (apelido com espaços vira vários itens);
 *  - resto: tudo o que vem depois do comando, com espaços normalizados;
 *  - bot: o nome citado em /comando@nomedobot (minúsculas), ou "".
 * Texto sem barra com um número CNJ: comando "cnj", args = [20 dígitos]. Outro texto: "texto".
 * Texto vazio: comando "".
 */
export function interpretar(texto) {
  const t = textoDe(texto).trim();
  if (!t) return { comando: "", args: [], resto: "", bot: "" };

  if (t.charAt(0) === "/") {
    // Letras acentuadas valem no nome ("/situação" chega ao alias), como as do teclado do celular.
    const r = /^\/([\p{L}\p{N}_]*)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/u.exec(t.normalize("NFC"));
    if (!r) return { comando: "", args: [], resto: "", bot: "" };
    const resto = (r[3] || "").trim().replace(/\s+/g, " ");
    return { comando: r[1].toLowerCase(), args: resto ? resto.split(" ") : [], resto, bot: (r[2] || "").toLowerCase() };
  }

  const cnj = acharCnj(t);
  if (cnj) return { comando: "cnj", args: [cnj.digitos], resto: t.replace(/\s+/g, " "), bot: "" };
  return { comando: "texto", args: [], resto: t.replace(/\s+/g, " "), bot: "" };
}

/** Comando com barra (o que não é texto solto nem número colado). */
function ehComandoComBarra(cmd) {
  return !!cmd && cmd.comando !== "" && cmd.comando !== "texto" && cmd.comando !== "cnj";
}

/** Remove da frase o que não deve virar apelido (marcas de fórmula, pontuação solta). */
export function limparApelido(texto) {
  let a = textoDe(texto).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  a = a.replace(/^[=+\-@:;,.\s]+/, "").replace(/[:;,\s]+$/, "");
  if (a.length > MAX_APELIDO) a = a.slice(0, MAX_APELIDO).trim();
  return a;
}

/** Separa número CNJ e apelido de "/add": o apelido é o que sobra do texto. */
export function separarCnjEApelido(resto) {
  const cnj = acharCnj(resto);
  if (!cnj) return null;
  const sobra = resto.slice(0, cnj.inicio) + " " + resto.slice(cnj.fim);
  return { digitos: cnj.digitos, apelido: limparApelido(sobra) };
}

/**
 * Tira do texto o que atrapalha a leitura da OAB: a palavra "OAB", o "nº" e o ponto de milhar
 * ("123.456" vira "123456"). Pura.
 */
export function normalizarTextoOab(texto) {
  return textoDe(texto)
    .replace(/\bOAB\b/gi, " ")
    .replace(/\bn\s*[º°]\s*/gi, " ")
    .replace(/(\d)\.(?=\d{3}(?!\d))/g, "$1");
}

/** Extrai número e UF de "123456 SP", "123456/SP", "SP 123456", "123456SP" e "OAB/SP 123.456". */
export function lerOabEUf(resto) {
  const tokens = normalizarTextoOab(resto).replace(/[\/\-.,;:]+/g, " ").trim().split(/\s+/).filter(Boolean);
  let numero = "";
  let uf = "";
  tokens.forEach((tk) => {
    if (/^\d{1,7}$/.test(tk) && !numero) {
      numero = tk;
    } else if (/^[A-Za-z]{2}$/.test(tk) && UFS.indexOf(tk.toUpperCase()) >= 0 && !uf) {
      uf = tk.toUpperCase();
    } else {
      const r = /^(\d{1,7})([A-Za-z]{2})$/.exec(tk);
      if (r && !numero && !uf && UFS.indexOf(r[2].toUpperCase()) >= 0) {
        numero = r[1];
        uf = r[2].toUpperCase();
      }
    }
  });
  if (!numero || !uf) return null;
  return { oab: numero.replace(/^0+(?=\d)/, ""), uf };
}

/** Só o número da OAB (1 a 7 algarismos), quando a UF não veio. "" se não houver. Pura. */
export function lerNumeroOab(texto) {
  const tokens = normalizarTextoOab(texto).replace(/[\/\-.,;:]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const achado = tokens.find((tk) => /^\d{1,7}$/.test(tk));
  return achado ? achado.replace(/^0+(?=\d)/, "") : "";
}

/** UF reconhecida no texto ("sp", "SP", "Estado: SP"). "" se não houver. Pura. */
export function lerUf(texto) {
  const tokens = textoDe(texto).replace(/[\/\-.,;:]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const achado = tokens.find((tk) => /^[A-Za-z]{2}$/.test(tk) && UFS.indexOf(tk.toUpperCase()) >= 0);
  return achado ? achado.toUpperCase() : "";
}

// ---------------------------------------------------------------------------
// Código de conexão (uso único)
// ---------------------------------------------------------------------------

const ALFABETO = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

/** Código aleatório de 20 caracteres, só com letras e números sem ambiguidade (aceito no ?start=). */
export function gerarCodigoConexao() {
  const bytes = new Uint8Array(20);
  globalThis.crypto.getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += ALFABETO[bytes[i] % ALFABETO.length];
  return s;
}

/** Link que o advogado abre para conectar o bot ao chat dele. */
export function linkConexao(usuarioBot, codigo) {
  return "https://t.me/" + String(usuarioBot || "").replace(/^@/, "") + "?start=" + encodeURIComponent(codigo);
}

/**
 * Gera um código novo, grava em config.codigoConexao (substitui o anterior) e devolve
 * { codigo, link }. Exige config.usuarioBot (gravado pelo passo "Verificar" do wizard).
 */
export async function prepararConexao() {
  const codigo = gerarCodigoConexao();
  let usuarioBot = "";
  await atualizar("config", (c) => {
    c.codigoConexao = codigo;
    usuarioBot = c.usuarioBot || "";
  });
  return { codigo, link: usuarioBot ? linkConexao(usuarioBot, codigo) : "" };
}

function codigosIguais(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  if (!x || x.length !== y.length) return false;
  let dif = 0;
  for (let i = 0; i < x.length; i++) dif |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return dif === 0;
}

// ---------------------------------------------------------------------------
// Menu fixo do Telegram (setMyCommands), uma vez por versão e por bot
// ---------------------------------------------------------------------------

/** Marca gravada em config.comandosVersao: a versão do robô e o bot que recebeu a lista. */
export function marcaMenuFixo(config) {
  return m.VERSAO + ":" + String((config && config.usuarioBot) || "").replace(/^@/, "").toLowerCase();
}

/**
 * Grava a lista de comandos do botão Menu do Telegram quando ainda não foi gravada para esta
 * versão e este bot. Se o Telegram recusar, tenta de novo no máximo uma vez por hora.
 * @param {{forcar?: boolean}=} opcoes forcar: grava mesmo com a marca em dia (conexão nova)
 * @return {Promise<{ok: boolean, pulou?: boolean, erro?: string}>}
 */
export async function garantirMenuFixo(opcoes) {
  const op = opcoes || {};
  const config = await ler("config");
  if (!config.token || config.chatId === undefined || config.chatId === null || config.chatId === "") {
    return { ok: true, pulou: true };
  }
  const marca = marcaMenuFixo(config);
  if (op.forcar !== true) {
    if (config.comandosVersao === marca) return { ok: true, pulou: true };
    const estado = await ler("estado");
    const ultima = Date.parse(estado.menuFixoTentativaEm || "");
    if (Number.isFinite(ultima) && agora().getTime() - ultima < TENTATIVA_MENU_FIXO_MS) return { ok: true, pulou: true };
  }
  const r = await definirComandos(m.COMANDOS_MENU, config.token);
  if (!r.ok) {
    await atualizar("estado", (e) => { e.menuFixoTentativaEm = agora().toISOString(); });
    await anotar("aviso", "O Telegram não gravou o menu de comandos: " + String(r.erro || "sem detalhe").slice(0, 200));
    return { ok: false, erro: r.erro };
  }
  await atualizar("config", (c) => { c.comandosVersao = marca; });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Apoio
// ---------------------------------------------------------------------------

async function anotar(resultado, detalhe) {
  try { await registrar("comandos", resultado, detalhe); } catch (e) { /* o registro nunca derruba o atendimento */ }
}

function ativo(p) { return p.ativo !== false; }

/** Aviso a chat que não é o dono: uma vez a cada 6 h por chat, guardado em estado.estranhos. */
async function avisarEstranho(chatId, texto, ctx) {
  const chave = String(chatId);
  let devemos = false;
  const agoraMs = agora().getTime();
  await atualizar("estado", (e) => {
    const mapa = (e.estranhos && typeof e.estranhos === "object") ? e.estranhos : {};
    const ultimo = Date.parse(mapa[chave] || "");
    if (Number.isFinite(ultimo) && agoraMs - ultimo < AVISO_ESTRANHO_MS) {
      e.estranhos = mapa;
      return;
    }
    mapa[chave] = agora().toISOString();
    // guarda no máximo 20 chats, descartando os mais antigos
    const chaves = Object.keys(mapa).sort((a, b) => Date.parse(mapa[a]) - Date.parse(mapa[b]));
    while (chaves.length > 20) delete mapa[chaves.shift()];
    e.estranhos = mapa;
    devemos = true;
  });
  if (devemos) await enviar(texto, { chatId, token: ctx.token });
  return devemos;
}

/** Intervalo de renovação do "digitando..." (o Telegram o apaga sozinho depois de 5 s). */
export const DIGITANDO_MS = 4500;

/**
 * Roda fn() com "digitando..." no chat enquanto ela trabalha. O primeiro aviso espera no máximo
 * 300 ms, para sair antes da resposta sem atrasá-la.
 */
async function comDigitando(chatId, token, fn) {
  const avisar = () => Promise.resolve(digitando(chatId, token)).catch(() => {});
  await Promise.race([avisar(), new Promise((ok) => setTimeout(ok, 300))]);
  const relogio = setInterval(avisar, DIGITANDO_MS);
  try {
    return await fn();
  } finally {
    clearInterval(relogio);
  }
}

/** Escuta ativa: a rotina de comandos passa a responder na hora pelos próximos 5 minutos. */
async function marcarEscuta() {
  const ate = new Date(agora().getTime() + ESCUTA_MS).toISOString();
  await atualizar("estado", (e) => { e.escutaAte = ate; });
}

/** Estado completo para /situacao: o que as rotinas gravaram mais o retrato atual. */
async function montarEstado() {
  const [estado, config, oabs, processos, publicacoes] = await Promise.all([
    ler("estado"), ler("config"), ler("oabs"), ler("processos"), ler("publicacoes")
  ]);
  const h = hoje();
  const publicacoesHoje = publicacoes.filter((p) => dataDoInstante(p.avisadoEm) === h).length;
  return Object.assign({}, estado, {
    publicacoesHoje,
    versao: m.VERSAO,
    pausado: !!config.pausado,
    horaResumo: config.horaResumo || HORA_RESUMO_PADRAO,
    oabs: oabs.filter((o) => o.ativa !== false).map((o) => o.oab + "/" + o.uf),
    processos: processos.filter(ativo).length,
    datajudSemResposta: datajudReal.semRespostaProlongada(processos)
  });
}

/** O que a próxima consulta cobre depois de uma pausa: { desde, foraDe, foraAte } (datas ISO ou ""). */
async function infoRetomada() {
  try {
    const estado = await ler("estado");
    const desde = somarDias(hoje(), -JANELA_DJEN_DIAS);
    const ultima = estado.ultimaDjenOk ? dataDoInstante(estado.ultimaDjenOk) : "";
    const info = { desde, foraDe: "", foraAte: "" };
    if (ultima && ultima < desde) {
      info.foraDe = ultima;
      info.foraAte = somarDias(desde, -1);
    }
    return info;
  } catch (e) {
    return {};
  }
}

// ---------------------------------------------------------------------------
// Estado da conversa (um fluxo por vez, vence em 10 minutos)
// ---------------------------------------------------------------------------

/** Conversa vigente, ou null. A vencida é apagada em silêncio. */
export async function lerConversa() {
  const c = await ler("conversa");
  if (!c || typeof c !== "object" || !c.fluxo) return null;
  const vence = Date.parse(c.expiraEm || "");
  if (!Number.isFinite(vence) || vence <= agora().getTime()) {
    await encerrarConversa();
    return null;
  }
  return c;
}

/** Identificador curto de uma conversa (4 caracteres), posto nos botões dos passos dela. */
export function gerarIdConversa() {
  const bytes = new Uint8Array(4);
  globalThis.crypto.getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += ALFABETO[bytes[i] % ALFABETO.length];
  return s;
}

/**
 * Grava o passo corrente. id: o da conversa em curso, quando o passo continua a mesma conversa
 * (pergunta repetida, número que leva à UF); sem id, a conversa é nova e ganha outro.
 * → o id da conversa, para os botões do passo
 */
async function iniciarConversa(fluxo, passo, dados, id) {
  const expiraEm = new Date(agora().getTime() + CONVERSA_MS).toISOString();
  const k = id || gerarIdConversa();
  await atualizar("conversa", () => ({ fluxo, passo, dados: dados || {}, expiraEm, id: k }));
  return k;
}

async function encerrarConversa() {
  await atualizar("conversa", () => ({}));
}

// ---------------------------------------------------------------------------
// Teclados
// ---------------------------------------------------------------------------

const R = m.ROTULOS;
const botao = (text, dados) => ({ text, callback_data: dados });
const TECLADO_MENU_CURTO = () => [[botao(R.menu, "m:menu")]];
/** Cancelar de um passo a passo: leva o id da conversa. */
const TECLADO_CANCELAR = (k) => [[botao(R.cancelar, comConversa("f:cancelar", k))]];
const comConversa = (dados, k) => (k ? dados + ":" + k : dados);

/**
 * Teclado de mensagem de resultado (processo incluído ou removido, OAB incluída ou removida,
 * pausa, resumo do Consultar agora): cada botão leva o sufixo ":n" e abre a tela em mensagem
 * nova, sem apagar o resultado (contrato-conversa.md, seção 1).
 */
export function deResultado(teclado) {
  return teclado.map((linha) => linha.map((b) => (b.callback_data ? Object.assign({}, b, { callback_data: b.callback_data + SUFIXO_NOVA }) : b)));
}
const SUFIXO_NOVA = ":n";

function tecladoMenu(pausado) {
  return [
    [botao(R.processos, "m:proc:0"), botao(R.oabs, "m:oab")],
    [botao(R.historico, "m:hist")],
    [botao(R.agora, "m:agora"), botao(R.situacao, "m:status")],
    [pausado ? botao(R.retomar, "m:retomar") : botao(R.pausar, "m:pausar"), botao(R.ajuda, "m:ajuda")]
  ];
}

/** Teclado das 27 UFs, em linhas de 6, mais Cancelar. k: id da conversa que pergunta a UF. */
export function tecladoUfs(k) {
  const linhas = [];
  for (let i = 0; i < UFS.length; i += 6) linhas.push(UFS.slice(i, i + 6).map((uf) => botao(uf, comConversa("o:uf:" + uf, k))));
  linhas.push([botao(R.cancelar, comConversa("f:cancelar", k))]);
  return linhas;
}

const tecladoDepoisDeProcesso = () => deResultado([[botao(R.verProcessos, "m:proc:0"), botao(R.menu, "m:menu")]]);
const tecladoDepoisDeOab = () => deResultado([[botao(R.oabs, "m:oab"), botao(R.menu, "m:menu")]]);
/** Respostas que não mudam nada (limite, OAB inválida): o botão navega na própria mensagem. */
const tecladoOabs = () => [[botao(R.oabs, "m:oab"), botao(R.menu, "m:menu")]];

// ---------------------------------------------------------------------------
// Entrada: leitura das atualizações
// ---------------------------------------------------------------------------

/**
 * Lê as mensagens e os botões novos e despacha cada um, gravando o offset logo antes de agir.
 * Chamada pela rotina `comandos` (a cada minuto e, em escuta ativa, em laço com espera longa) e
 * pelo passo 3 do wizard (a cada 3 s, até conectar). Sem token, não faz nada.
 * @param {Object=} deps { datajud, consultarAgora, consultarDepois, esperaS, limiteMs } substituíveis
 *   nos testes; esperaS é a espera longa do getUpdates, em segundos (padrão 0); limiteMs é o
 *   instante (Date.now()) em que a execução da escuta termina: a tela do histórico não busca no
 *   DJEN além dele
 * @return {Promise<{ok: boolean, processadas: number, conectou: boolean, erro: ?string, conflito?: boolean}>}
 */
export async function processarAtualizacoes(deps) {
  const d = deps || {};
  const config0 = await ler("config");
  if (!config0.token) return { ok: true, processadas: 0, conectou: false, erro: null };

  const token = config0.token;
  const offset = Number(config0.updateOffset) || 0;
  const r = await lerAtualizacoes(token, offset, MAX_ATUALIZACOES_POR_RODADA, d.esperaS);
  if (!r.ok) {
    // 409: outra leitura no mesmo bot (a página de configurações esperando o /start). Não é falha.
    if (r.status === 409) return { ok: false, conflito: true, processadas: 0, conectou: false, erro: r.erro };
    await anotar("falha", "Leitura das mensagens do Telegram: " + r.erro);
    return { ok: false, processadas: 0, conectou: false, erro: r.erro };
  }
  const updates = (r.updates || []).slice().sort((a, b) => (Number(a && a.update_id) || 0) - (Number(b && b.update_id) || 0));

  // A página de configurações passou a esperar o /start de uma reconexão do mesmo bot enquanto
  // esta leitura (que pode durar 20 s) estava em curso. Nada é confirmado nem atendido: o offset
  // fica onde estava, e a página, que lê a partir dele, recebe o /start <código>. O que mais tiver
  // chegado é atendido quando a página terminar. Não depende de o Telegram encerrar com 409 a
  // leitura mais antiga.
  if (updates.length && conexaoEmCursoNaPagina(await ler("config"))) {
    return { ok: true, processadas: 0, conectou: false, erro: null, adiado: true };
  }

  // Toques repetidos na mesma tela do histórico dentro do lote (o advogado toca de novo porque a
  // tela demora): só o último é atendido, para o lote não somar várias buscas de até 55 s.
  const ultimoDaTela = new Map();
  for (const u of updates) {
    const k = chaveTelaHistorico(u && u.callback_query);
    if (k) ultimoDaTela.set(k, u.update_id);
  }

  let atual = offset;
  let processadas = 0;
  let conectou = false;
  for (const u of updates) {
    // Confirma ESTA atualização antes de agir: se o service worker cair no meio, ela não se repete.
    if (u && typeof u.update_id === "number" && u.update_id + 1 > atual) {
      atual = u.update_id + 1;
      await atualizar("config", (c) => { c.updateOffset = atual; });
    }
    if (u && u.callback_query) {
      const kTela = chaveTelaHistorico(u.callback_query);
      if (kTela && ultimoDaTela.get(kTela) !== u.update_id) {
        try { await responderBotao(u.callback_query.id, undefined, token); } catch (e) { /* o botão para de girar sozinho */ }
        continue;
      }
      try {
        const cq = u.callback_query;
        const cfgBotao = await ler("config");
        const doDono = cq.message && cq.message.chat && cfgBotao.chatId !== undefined && cfgBotao.chatId !== null &&
          cfgBotao.chatId !== "" && String(cq.message.chat.id) === String(cfgBotao.chatId);
        const atendeu = doDono
          ? await comDigitando(cq.message.chat.id, token, () => atenderBotao(cq, token, d))
          : await atenderBotao(cq, token, d);
        if (atendeu) processadas++;
      } catch (e) {
        // atenderBotao já respondeu ao toque; a falha não interrompe o resto do lote.
        await anotar("erro", String(e && e.message ? e.message : e).slice(0, 300));
      }
      continue;
    }
    const msg = u && u.message;
    if (!msg || !msg.chat) continue;

    const config = await ler("config");
    const ctx = criarContexto(token, msg.chat.id, null, msg.from, d);
    const dono = config.chatId !== undefined && config.chatId !== null && config.chatId !== "";
    const texto = typeof msg.text === "string" ? msg.text : null;
    const cmd = texto !== null ? interpretar(texto) : null;

    try {
      if (!dono) {
        // Ainda sem chat conectado: só o /start com o código de uso único é atendido.
        if (await tentarConectar(cmd, msg, ctx)) {
          conectou = true;
          processadas++;
        } else {
          await anotar("ignorado", "Mensagem de chat sem conexão, sem código válido.");
          await avisarEstranho(msg.chat.id, m.msgNaoConectado(), ctx);
        }
        continue;
      }
      if (String(msg.chat.id) !== String(config.chatId)) {
        await anotar("ignorado", "Mensagem de um chat que não é o dono do robô.");
        await avisarEstranho(msg.chat.id, m.msgEstranho(), ctx);
        continue;
      }
      await marcarEscuta();
      if (!cmd) continue;
      processadas++;
      await comDigitando(ctx.chatId, token, () => atenderTexto(cmd, ctx, config));
    } catch (e) {
      await anotar("erro", String(e && e.message ? e.message : e).slice(0, 300));
      try { await enviar(m.msgCmdErroInterno(), { chatId: dono ? config.chatId : msg.chat.id, token }); } catch (e2) { /* sem segunda chance */ }
    }
  }
  return { ok: true, processadas, conectou, erro: null };
}

/**
 * "<chat>:<mensagem>" do toque que abre uma tela do histórico (m:hist ou h:p:<n>), ou "" para os
 * demais toques.
 */
function chaveTelaHistorico(cq) {
  if (!cq || !cq.message || !cq.message.chat) return "";
  if (!/^(m:hist|h:p:\d+)(:n)?$/.test(String(cq.data || ""))) return "";
  return String(cq.message.chat.id) + ":" + String(cq.message.message_id);
}

/** A página de configurações espera o /start de uma conexão nova (config.conexaoEmCursoAte vigente). */
function conexaoEmCursoNaPagina(config) {
  const ate = Date.parse((config && config.conexaoEmCursoAte) || "");
  return Number.isFinite(ate) && ate > agora().getTime();
}

/**
 * Contexto de um atendimento: para onde responder e como. responder() manda mensagem nova;
 * tela() edita a mensagem do botão tocado (navegação) e, se a edição falhar, manda mensagem nova.
 */
function criarContexto(token, chatId, mensagemId, de, deps) {
  const ctx = {
    token,
    chatId,
    mensagemId,
    nome: de && de.first_name ? String(de.first_name) : "",
    deps: deps || {},
    responderBotao: async () => {}
  };
  ctx.responder = (texto, botoes) => enviar(texto, { chatId, token, botoes });
  ctx.tela = async (texto, botoes) => {
    if (ctx.mensagemId) {
      const r = await editar(texto, { chatId, token, mensagemId: ctx.mensagemId, botoes });
      if (r.ok) return r;
    }
    return ctx.responder(texto, botoes);
  };
  return ctx;
}

/**
 * Conecta o chat se a mensagem for "/start <código>" com o código vigente. O código é consumido
 * (apagado) na mesma gravação que fixa o chat dono. Só em conversa privada.
 */
async function tentarConectar(cmd, msg, ctx) {
  if (!cmd || cmd.comando !== "start" || !cmd.args[0]) return false;
  if (msg.chat.type && msg.chat.type !== "private") return false;
  let conectado = false;
  await atualizar("config", (c) => {
    if (c.chatId !== undefined && c.chatId !== null && c.chatId !== "") return;
    if (!codigosIguais(c.codigoConexao, cmd.args[0])) return;
    c.chatId = msg.chat.id;
    c.codigoConexao = "";
    c.conectadoEm = agora().toISOString();
    conectado = true;
  });
  if (!conectado) return false;
  await anotar("ok", "Telegram conectado.");
  await enviar(m.msgBoasVindas(ctx.nome || undefined), { chatId: msg.chat.id, token: ctx.token });
  try { await garantirMenuFixo({ forcar: true }); } catch (e) { /* tenta de novo na rotina */ }
  try { await marcarEscuta(); await mostrarMenu(ctx); } catch (e) { /* o menu sai no próximo pedido */ }
  return true;
}

// ---------------------------------------------------------------------------
// Botões (callback_query)
// ---------------------------------------------------------------------------

/**
 * Atende um toque em botão. Todo toque recebe answerCallbackQuery, inclusive o de chat estranho
 * (sem texto) e o de botão vencido (com texto curto). → true se era do chat dono.
 */
async function atenderBotao(cq, token, deps) {
  let respondido = false;
  const responderUmaVez = async (texto) => {
    if (respondido) return;
    respondido = true;
    try { await responderBotao(cq.id, texto, token); } catch (e) { /* o botão para de girar sozinho */ }
  };
  // Tudo dentro do try: uma falha do armazenamento antes do despacho (cota, contexto invalidado)
  // não deixa o botão girando nem interrompe o lote.
  let config = null;
  try {
    config = await ler("config");
    const chat = cq.message && cq.message.chat;
    const temDono = config.chatId !== undefined && config.chatId !== null && config.chatId !== "";
    if (!temDono || !chat || String(chat.id) !== String(config.chatId)) {
      await responderUmaVez();
      await anotar("ignorado", "Botão tocado num chat que não é o dono do robô.");
      return false;
    }
    await marcarEscuta();
    const ctx = criarContexto(token, config.chatId, cq.message.message_id, cq.from, deps);
    ctx.responderBotao = responderUmaVez;
    await tratarBotao(String(cq.data || ""), ctx, config);
  } catch (e) {
    await anotar("erro", String(e && e.message ? e.message : e).slice(0, 300));
    if (config && config.chatId !== undefined && config.chatId !== null && config.chatId !== "") {
      try { await enviar(m.msgCmdErroInterno(), { chatId: config.chatId, token }); } catch (e2) { /* sem segunda chance */ }
    }
  } finally {
    await responderUmaVez();
  }
  return true;
}

/** Botão de tela vencida: aviso curto no próprio botão e o menu em mensagem nova. */
async function botaoVencido(ctx) {
  await ctx.responderBotao(m.msgBotaoVencido());
  await encerrarConversa();
  ctx.mensagemId = null;
  await mostrarMenu(ctx);
}

/**
 * Confere o id de conversa que veio no botão. → "ok" (bate, ou o botão é de versão sem id),
 * "outra" (há uma conversa em curso e o botão é de outra) ou "nenhuma" (não há conversa).
 */
function conferirConversa(c, k) {
  if (!c) return "nenhuma";
  if (k && c.id && k !== c.id) return "outra";
  return "ok";
}

/**
 * Botão de um passo a passo antigo tocado no meio de outro: só o aviso curto no próprio botão. A
 * pergunta atual continua valendo e continua visível no chat.
 */
async function botaoDeOutraConversa(ctx) {
  await ctx.responderBotao(m.msgBotaoVencido());
}

async function tratarBotao(dados, ctx, config) {
  const partes = dados.split(":");
  if (partes.length > 2 && partes[partes.length - 1] === SUFIXO_NOVA.slice(1)) {
    // Botão de mensagem de resultado: a tela vem em mensagem nova, e o resultado fica no chat.
    partes.pop();
    ctx.mensagemId = null;
  }
  const chave = partes[0] + ":" + (partes[1] || "");
  const arg = partes.slice(2).join(":");
  switch (chave) {
    case "m:menu": return mostrarMenu(ctx);
    case "m:proc": return telaProcessos(ctx, Number(arg) || 0);
    case "m:oab": return telaOabs(ctx);
    case "m:hist": return telaHistorico(ctx, 0);
    case "h:p": {
      if (!/^\d{1,3}$/.test(arg)) return botaoVencido(ctx);
      return telaHistorico(ctx, Number(arg));
    }
    case "h:v": return abrirDoHistorico(ctx, arg);
    case "m:agora":
      await ctx.responderBotao();
      return cmdAgora(ctx);
    case "m:status": return ctx.tela(m.msgStatus(await montarEstado()), TECLADO_MENU_CURTO());
    case "m:ajuda": return ctx.tela(m.msgAjuda(), TECLADO_MENU_CURTO());
    case "m:pausar":
      return ctx.tela(m.msgConfirmarPausa(), [[botao(R.confirmarPausa, "m:pausarsim"), botao(R.cancelar, "f:cancelar")]]);
    case "m:pausarsim": return pausar(ctx);
    case "m:retomar": return retomar(ctx);
    case "f:cancelar": {
      if (arg && conferirConversa(await lerConversa(), arg) === "outra") return botaoDeOutraConversa(ctx);
      return cancelar(ctx);
    }
    case "f:pular": {
      const c = await lerConversa();
      if (conferirConversa(c, arg) === "outra") return botaoDeOutraConversa(ctx);
      if (!c || c.fluxo !== "acompanhar" || c.passo !== "apelido" || !c.dados || !c.dados.digitos) return botaoVencido(ctx);
      return concluirAcompanhar(ctx, c.dados.digitos, "");
    }
    case "p:novo": return iniciarAcompanhar(ctx);
    case "p:ver": {
      const p = await processoAtivo(arg);
      if (!p) return botaoVencido(ctx);
      return telaProcesso(ctx, p);
    }
    case "p:lt": {
      const p = await processoAtivo(arg);
      if (!p) return botaoVencido(ctx);
      return telaLinhaDoTempo(ctx, p);
    }
    case "p:pub": {
      const p = await processoAtivo(arg);
      if (!p) return botaoVencido(ctx);
      return telaPublicacoesProcesso(ctx, p);
    }
    case "p:ren": {
      const p = await processoAtivo(arg);
      if (!p) return botaoVencido(ctx);
      const k = await iniciarConversa("renomear", "apelido", { digitos: p.digitos });
      return ctx.tela(m.msgPerguntaRenomear(cnjFormatar(p.digitos), p.apelido),
        [[botao(R.tirarApelido, "p:semap:" + p.digitos)], [botao(R.cancelar, "f:cancelar:" + k)]]);
    }
    case "p:semap": {
      const p = await processoAtivo(arg);
      if (!p) return botaoVencido(ctx);
      await encerrarConversa();
      await mudarApelido(p.digitos, "");
      return ctx.responder(m.msgApelidoTirado(cnjFormatar(p.digitos)),
        deResultado([[botao(R.verProcesso, "p:ver:" + p.digitos), botao(R.menu, "m:menu")]]));
    }
    case "p:rem": {
      const p = await processoAtivo(arg);
      if (!p) return botaoVencido(ctx);
      return ctx.tela(m.msgConfirmarRemover(cnjFormatar(p.digitos), p.apelido),
        [[botao(R.simParar, "p:remsim:" + p.digitos), botao(R.nao, "p:ver:" + p.digitos)]]);
    }
    case "p:remsim": {
      const p = await processoAtivo(arg);
      if (!p) return botaoVencido(ctx);
      await atualizar("processos", (procs) => procs.filter((x) => x.digitos !== p.digitos));
      return ctx.responder(m.msgCmdProcessoRemovido(cnjFormatar(p.digitos), p.apelido), tecladoDepoisDeProcesso());
    }
    case "c:um": {
      if (!/^\d{20}$/.test(arg) || !cnjValido(arg)) return botaoVencido(ctx);
      return perguntarApelido(ctx, arg);
    }
    case "c:todos": {
      const c = await lerConversa();
      if (conferirConversa(c, arg) === "outra") return botaoDeOutraConversa(ctx);
      if (!c || c.fluxo !== "colados" || !c.dados || !Array.isArray(c.dados.lista)) return botaoVencido(ctx);
      await ctx.responderBotao();
      return acompanharVarios(ctx, c.dados.lista);
    }
    case "c:nao": return cancelar(ctx);
    case "o:novo": return iniciarOab(ctx);
    case "o:ver": {
      const o = await oabCadastrada(arg);
      if (!o) return botaoVencido(ctx);
      return ctx.tela(m.msgTelaOab(o), [[botao(R.removerOab, "o:rem:" + o.oab + ":" + o.uf)], [botao(R.voltar, "m:oab")]]);
    }
    case "o:rem": {
      const o = await oabCadastrada(arg);
      if (!o) return botaoVencido(ctx);
      if (await ehUltimaOab(o)) {
        return ctx.tela(m.msgUltimaOab(o), [[botao(R.pausar, "m:pausar"), botao(R.voltar, "m:oab")]]);
      }
      const id = o.oab + ":" + o.uf;
      return ctx.tela(m.msgConfirmarRemoverOab(o), [[botao(R.simRemover, "o:remsim:" + id), botao(R.nao, "o:ver:" + id)]]);
    }
    case "o:remsim": {
      const o = await oabCadastrada(arg);
      if (!o) return botaoVencido(ctx);
      if (await ehUltimaOab(o)) return ctx.responder(m.msgUltimaOab(o), [[botao(R.pausar, "m:pausar"), botao(R.menu, "m:menu")]]);
      await atualizar("oabs", (oabs) => oabs.filter((x) => !mesmaOab(x, o)));
      return ctx.responder(m.msgCmdOabRemovida(o.oab, o.uf), tecladoDepoisDeOab());
    }
    case "o:uf": {
      const c = await lerConversa();
      const [ufArg, k] = String(arg || "").split(":");
      if (conferirConversa(c, k) === "outra") return botaoDeOutraConversa(ctx);
      const uf = String(ufArg || "").toUpperCase();
      if (!c || c.fluxo !== "oab" || c.passo !== "uf" || !c.dados || !c.dados.oab || UFS.indexOf(uf) < 0) return botaoVencido(ctx);
      return concluirOab(ctx, { oab: c.dados.oab, uf });
    }
    default:
      return botaoVencido(ctx);
  }
}

// ---------------------------------------------------------------------------
// Texto (mensagem do dono)
// ---------------------------------------------------------------------------

async function atenderTexto(cmd, ctx, config) {
  // Comando dirigido a outro bot (em grupo): não é conosco.
  const usuario = String(config.usuarioBot || "").replace(/^@/, "").toLowerCase();
  if (cmd.bot && usuario && cmd.bot !== usuario) return;

  const conversa = await lerConversa();
  if (ehComandoComBarra(cmd)) {
    // Comando com barra no meio de um fluxo cancela o fluxo e roda o comando.
    if (conversa) await encerrarConversa();
    return executarComando(cmd, ctx, config);
  }
  if (/^cancelar[.!]?$/i.test(cmd.resto.trim())) return cancelar(ctx);
  if (conversa) return passoDoFluxo(conversa, cmd, ctx);
  return textoForaDeFluxo(cmd, ctx);
}

async function textoForaDeFluxo(cmd, ctx) {
  const numeros = acharCnjs(cmd.resto);
  if (numeros.length) return sugerirColados(ctx, numeros);
  // Texto solto que não é número de processo: o menu.
  return mostrarMenu(ctx);
}

async function executarComando(cmd, ctx, config) {
  const nome = ALIAS[cmd.comando] || cmd.comando;
  switch (nome) {
    case "start":
    case "menu":
      return mostrarMenu(ctx);
    case "ajuda":
      return ctx.responder(m.msgAjuda(), TECLADO_MENU_CURTO());
    case "situacao":
      return ctx.responder(m.msgStatus(await montarEstado()), TECLADO_MENU_CURTO());
    case "agora":
      return cmdAgora(ctx);
    case "processos":
      return telaProcessos(ctx, 0);
    case "historico":
      return telaHistorico(ctx, 0);
    case "acompanhar":
      if (!cmd.resto) return iniciarAcompanhar(ctx);
      return cmdAcompanharDireto(cmd, ctx);
    case "remover":
      if (!cmd.resto) return telaProcessos(ctx, 0);
      return cmdRemoverProcesso(cmd, ctx);
    case "oabs":
      return telaOabs(ctx);
    case "addoab":
      if (!cmd.resto) return iniciarOab(ctx);
      return cmdAdicionarOab(cmd, ctx);
    case "removeroab":
      if (!cmd.resto) return telaOabs(ctx);
      return cmdRemoverOab(cmd, ctx);
    case "pausar":
      // O atalho digitado age direto; o botão Pausar avisos pede confirmação.
      return pausar(ctx);
    case "retomar":
      return retomar(ctx);
    case "cancelar":
      return cancelar(ctx);
    default:
      return ctx.responder(m.msgCmdDesconhecido(cmd.comando), TECLADO_MENU_CURTO());
  }
}

async function passoDoFluxo(conversa, cmd, ctx) {
  const dados = conversa.dados || {};
  const texto = cmd.resto;
  switch (conversa.fluxo + ":" + conversa.passo) {
    case "acompanhar:numero": {
      const diag = diagnosticarNumero(texto);
      if (!diag.ok) {
        const k = await iniciarConversa("acompanhar", "numero", {}, conversa.id);
        return ctx.responder(m.msgNumeroRecusado(diag), TECLADO_CANCELAR(k));
      }
      return perguntarApelido(ctx, diag.digitos, conversa.id);
    }
    case "acompanhar:apelido":
      return concluirAcompanhar(ctx, dados.digitos, limparApelido(texto));
    case "renomear:apelido": {
      const p = await processoAtivo(dados.digitos);
      if (!p) {
        await encerrarConversa();
        return mostrarMenu(ctx);
      }
      const apelido = limparApelido(texto);
      if (!apelido) {
        const k = await iniciarConversa("renomear", "apelido", dados, conversa.id);
        return ctx.responder(m.msgApelidoVazio(), [[botao(R.tirarApelido, "p:semap:" + p.digitos)], [botao(R.cancelar, "f:cancelar:" + k)]]);
      }
      await encerrarConversa();
      await mudarApelido(p.digitos, apelido);
      return ctx.responder(m.msgApelidoMudado(cnjFormatar(p.digitos), apelido),
        deResultado([[botao(R.verProcesso, "p:ver:" + p.digitos), botao(R.menu, "m:menu")]]));
    }
    case "oab:numero": {
      const o = lerOabEUf(texto);
      if (o) return concluirOab(ctx, o);
      const numero = lerNumeroOab(texto);
      if (!numero) {
        const k = await iniciarConversa("oab", "numero", {}, conversa.id);
        return ctx.responder(m.msgOabNumeroRecusado(), TECLADO_CANCELAR(k));
      }
      const k = await iniciarConversa("oab", "uf", { oab: numero }, conversa.id);
      return ctx.responder(m.msgPerguntaUf(numero), tecladoUfs(k));
    }
    case "oab:uf": {
      const uf = lerUf(texto);
      if (!uf) {
        const k = await iniciarConversa("oab", "uf", dados, conversa.id);
        return ctx.responder(m.msgUfRecusada(), tecladoUfs(k));
      }
      return concluirOab(ctx, { oab: dados.oab, uf });
    }
    default:
      // Passo que não espera texto (por exemplo, a pergunta "Acompanhar todos?"): a mensagem
      // nova encerra o passo e é tratada como mensagem fora de fluxo.
      await encerrarConversa();
      return textoForaDeFluxo(cmd, ctx);
  }
}

// ---------------------------------------------------------------------------
// Telas
// ---------------------------------------------------------------------------

async function mostrarMenu(ctx, prefixo) {
  const [config, oabs, processos] = await Promise.all([ler("config"), ler("oabs"), ler("processos")]);
  const texto = m.msgMenu({
    oabs: oabs.filter((o) => o.ativa !== false).length,
    processos: processos.filter(ativo).length,
    pausado: config.pausado === true,
    prefixo
  });
  return ctx.tela(texto, tecladoMenu(config.pausado === true));
}

async function cancelar(ctx) {
  await encerrarConversa();
  return mostrarMenu(ctx, m.msgFluxoCancelado());
}

async function telaProcessos(ctx, pagina) {
  const lista = (await ler("processos")).filter(ativo);
  if (!lista.length) {
    return ctx.tela(m.msgTelaProcessosVazia(), [[botao(R.acompanharUm, "p:novo")], [botao(R.voltar, "m:menu")]]);
  }
  const paginas = Math.ceil(lista.length / PROCESSOS_POR_PAGINA);
  const p = Math.min(Math.max(Math.floor(pagina) || 0, 0), paginas - 1);
  const pedaco = lista.slice(p * PROCESSOS_POR_PAGINA, (p + 1) * PROCESSOS_POR_PAGINA);
  const teclado = pedaco.map((x) => [botao(m.rotuloProcesso(x), "p:ver:" + x.digitos)]);
  const nav = [];
  if (p > 0) nav.push(botao(R.anterior, "m:proc:" + (p - 1)));
  if (p < paginas - 1) nav.push(botao(R.proxima, "m:proc:" + (p + 1)));
  if (nav.length) teclado.push(nav);
  teclado.push([botao(R.acompanharNovo, "p:novo")]);
  teclado.push([botao(R.voltar, "m:menu")]);
  return ctx.tela(m.msgTelaProcessos({ total: lista.length, max: LIMITES.processos, pagina: p, paginas }), teclado);
}

async function telaProcesso(ctx, p) {
  return ctx.tela(m.msgTelaProcesso(p), [
    [botao(R.publicacoesProcesso, "p:pub:" + p.digitos), botao(R.linhaDoTempo, "p:lt:" + p.digitos)],
    [botao(R.renomear, "p:ren:" + p.digitos), botao(R.pararAcompanhar, "p:rem:" + p.digitos)],
    [botao(R.voltar, "m:proc:0")]
  ]);
}

async function telaOabs(ctx) {
  const oabs = await ler("oabs");
  const teclado = oabs.map((o) => [botao(m.rotuloOab(o), "o:ver:" + o.oab + ":" + o.uf)]);
  teclado.push([botao(R.adicionarOab, "o:novo")]);
  teclado.push([botao(R.voltar, "m:menu")]);
  return ctx.tela(m.msgTelaOabs(oabs, LIMITES.oabs), teclado);
}

async function processoAtivo(digitos) {
  const d = String(digitos || "");
  if (!/^\d{20}$/.test(d)) return null;
  return (await ler("processos")).find((p) => p.digitos === d && ativo(p)) || null;
}

async function mudarApelido(digitos, apelido) {
  await atualizar("processos", (procs) => {
    const p = procs.find((x) => x.digitos === digitos);
    if (p) p.apelido = apelido;
    return procs;
  });
}

// ---------------------------------------------------------------------------
// Publicações anteriores e linha do tempo (contrato-historico.md, seção 3)
// ---------------------------------------------------------------------------

/** Última página do histórico que um botão pode pedir (o cache guarda até 600 publicações). */
const HISTORICO_MAX_PAGINA = 200;

function motorHistorico(ctx) {
  return (ctx.deps && ctx.deps.historico) || historicoReal;
}

/**
 * Identificador da publicação no botão h:v: o id do DJEN ou, sem ele, o hash, desde que caiba nos
 * 64 bytes do callback_data e não tenha ":". "" quando não cabe (o item fica sem botão).
 */
export function idDoBotaoHistorico(it) {
  for (const v of [it && it.id, it && it.hash]) {
    const s = String(v === null || v === undefined ? "" : v).trim();
    if (s && !s.includes(":") && new TextEncoder().encode("h:v:" + s).length <= 64) return s;
  }
  return "";
}

/**
 * Tela h:p:<página>: 5 publicações por tela, da mais recente para a mais antiga, botões [1] a [5]
 * que abrem cada uma, e [Mais antigas] [Mais recentes] [Menu]. O motor estende o cache para trás
 * no DJEN quando falta; enquanto isso, "digitando..." (quem chama) e, a cada janela consultada, o
 * aviso "Buscando no DJEN publicações de <mês/ano>..." na própria tela.
 */
async function telaHistorico(ctx, pagina) {
  await ctx.responderBotao();
  const ativas = (await ler("oabs")).filter((o) => o.ativa !== false);
  if (!ativas.length) {
    return ctx.tela(m.msgHistoricoSemOab(), [[botao(R.oabs, "m:oab"), botao(R.menu, "m:menu")]]);
  }
  const p = Math.min(Math.max(Math.floor(pagina) || 0, 0), HISTORICO_MAX_PAGINA);
  let ultimoAviso = 0;
  const aoBuscar = async (janela) => {
    const t = Date.now();
    if (t - ultimoAviso < HISTORICO_AVISO_MS) return;
    ultimoAviso = t;
    const r = await ctx.tela(m.msgHistoricoBuscando(janela && janela.fim));
    // /historico digitado: o aviso sai em mensagem nova, e a lista vem no lugar dele.
    if (r && r.ok && r.mensagemId) ctx.mensagemId = r.mensagemId;
  };
  // Prazo da tela, limitado ao fim da execução da escuta (deps.limiteMs): o que faltar vem no
  // Buscar de novo.
  let prazoMs = Date.now() + HISTORICO_PRAZO_MS;
  const limite = ctx.deps && ctx.deps.limiteMs;
  if (typeof limite === "number" && Number.isFinite(limite) && limite < prazoMs) prazoMs = Math.max(limite, 1);
  let r;
  try {
    r = await motorHistorico(ctx).paginaPublicacoes(
      { pagina: p, tamanho: HISTORICO_POR_TELA },
      { prazoMs, aoBuscar }
    );
  } catch (e) {
    await anotar("erro", "Histórico: " + String(e && e.message ? e.message : e).slice(0, 300));
    r = { ok: false, itens: [], pagina: p, erro: "Não consegui montar o histórico agora. Tente de novo em alguns minutos." };
  }
  const itens = r.itens || [];
  const teclado = [];
  const numeros = [];
  itens.forEach((it, n) => {
    const id = idDoBotaoHistorico(it);
    if (id) numeros.push(botao(String(n + 1), "h:v:" + id));
  });
  if (numeros.length) teclado.push(numeros);
  const nav = [];
  if (r.temMaisAntigas && p < HISTORICO_MAX_PAGINA) nav.push(botao(R.maisAntigas, "h:p:" + (p + 1)));
  if (p > 0) nav.push(botao(R.maisRecentes, "h:p:" + (p - 1)));
  if (nav.length) teclado.push(nav);
  const ultima = [];
  if (r.incompleto || r.ok === false) ultima.push(botao(R.buscarDeNovo, "h:p:" + p));
  ultima.push(botao(R.menu, "m:menu"));
  teclado.push(ultima);
  return ctx.tela(m.msgTelaHistorico(Object.assign({}, r, { pagina: p, tamanho: HISTORICO_POR_TELA })), teclado);
}

/**
 * h:v:<id>: manda a publicação guardada em mensagem nova, no formato do aviso, com os botões de
 * certidão e DJEN. Não marca como avisada (publicacoes e idsAvisados ficam como estão).
 */
async function abrirDoHistorico(ctx, id) {
  const motor = motorHistorico(ctx);
  const item = id ? await motor.itemPorId(id) : null;
  if (!item) return ctx.responderBotao(m.msgHistoricoItemSumiu());
  await ctx.responderBotao();
  const pub = motor.paraPublicacao(item);
  return ctx.responder(m.msgPublicacaoHistorico(pub, item), m.msgPublicacaoBotoes(pub));
}

/**
 * p:pub:<d>: as 5 publicações mais recentes do processo no DJEN, pelo número. Consulta o DJEN na hora
 * (fração de segundo) e guarda no cache, sem marcar como vista nem avisar; se o DJEN não responder,
 * mostra o guardado com a ressalva. Os botões [1] a [5] abrem cada uma (h:v:<id>).
 */
async function telaPublicacoesProcesso(ctx, p) {
  await ctx.responderBotao();
  const pd = (ctx.deps && ctx.deps.processoDjen) || processoDjenReal;
  let erro = null;
  try {
    const r = await pd.atualizarCache(p.digitos, { prazoMs: Date.now() + PUBLICACOES_PROCESSO_PRAZO_MS, timeoutMs: PUBLICACOES_PROCESSO_TIMEOUT_MS });
    if (!r.ok) erro = r.erro || "O DJEN não respondeu agora.";
  } catch (e) {
    erro = "O DJEN não respondeu agora.";
  }
  let dados = { itens: [], total: null };
  try { dados = await pd.doProcesso(p.digitos); } catch (e) { /* lista vazia */ }
  const itens = (dados.itens || []).slice(0, PUBLICACOES_PROCESSO_MAX);
  const teclado = [];
  const numeros = [];
  itens.forEach((it, n) => {
    const id = idDoBotaoHistorico(it);
    if (id) numeros.push(botao(String(n + 1), "h:v:" + id));
  });
  if (numeros.length) teclado.push(numeros);
  teclado.push([botao(R.linhaDoTempo, "p:lt:" + p.digitos), botao(R.voltar, "p:ver:" + p.digitos)]);
  teclado.push([botao(R.menu, "m:menu")]);
  return ctx.tela(m.msgTelaPublicacoesProcesso({
    cnj: cnjFormatar(p.digitos), apelido: p.apelido, itens: dados.itens || [], total: dados.total, erro,
    maximo: PUBLICACOES_PROCESSO_MAX
  }), teclado);
}

/**
 * p:lt:<d>: os movimentos mais recentes da linha do tempo guardada. Sem guardado, explica que a
 * consulta ao DataJud (cerca de um minuto) é feita na página Histórico da extensão.
 */
async function telaLinhaDoTempo(ctx, p) {
  let lt = null;
  try {
    lt = await motorHistorico(ctx).linhaDoTempo(p.digitos);
  } catch (e) {
    await anotar("erro", "Linha do tempo: " + String(e && e.message ? e.message : e).slice(0, 300));
  }
  const teclado = [[botao(R.voltar, "p:ver:" + p.digitos), botao(R.menu, "m:menu")]];
  if (!lt || !lt.guardado) return ctx.tela(m.msgLinhaDoTempoVazia(cnjFormatar(p.digitos), p.apelido, m.semDatajud(p)), teclado);
  return ctx.tela(m.msgLinhaDoTempo(Object.assign({}, lt, { apelido: lt.apelido || p.apelido || "" }), LINHA_DO_TEMPO_MAX), teclado);
}

// ---------------------------------------------------------------------------
// Pausa
// ---------------------------------------------------------------------------

async function pausar(ctx) {
  await atualizar("config", (c) => { c.pausado = true; });
  return ctx.responder(m.msgCmdPausado(), deResultado([[botao(R.retomar, "m:retomar"), botao(R.menu, "m:menu")]]));
}

async function retomar(ctx) {
  await atualizar("config", (c) => { c.pausado = false; });
  return ctx.responder(m.msgCmdRetomado(await infoRetomada()), deResultado([[botao(R.agora, "m:agora"), botao(R.menu, "m:menu")]]));
}

// ---------------------------------------------------------------------------
// Acompanhar processo
// ---------------------------------------------------------------------------

async function iniciarAcompanhar(ctx) {
  const lista = await ler("processos");
  if (lista.filter(ativo).length >= LIMITES.processos) {
    await encerrarConversa();
    return ctx.responder(m.msgCmdLimite("processos", LIMITES.processos), TECLADO_MENU_CURTO());
  }
  const k = await iniciarConversa("acompanhar", "numero", {});
  return ctx.tela(m.msgPerguntaNumero(), TECLADO_CANCELAR(k));
}

/**
 * Número aceito: confere repetição e teto e pergunta o apelido. Já acompanhado: diz e volta ao menu.
 * Tribunal sem índice no DataJud também entra (o DJEN é a fonte principal).
 */
async function perguntarApelido(ctx, digitos, idConversa) {
  const cnj = cnjFormatar(digitos);
  const lista = await ler("processos");
  const existente = lista.find((p) => p.digitos === digitos);
  if (existente && ativo(existente)) {
    await encerrarConversa();
    await ctx.responder(m.msgCmdJaAcompanhado(cnj, existente.apelido), [[botao(R.verProcesso, "p:ver:" + digitos)]]);
    ctx.mensagemId = null;
    return mostrarMenu(ctx);
  }
  if (lista.filter(ativo).length >= LIMITES.processos) {
    await encerrarConversa();
    return ctx.responder(m.msgCmdLimite("processos", LIMITES.processos), TECLADO_MENU_CURTO());
  }
  const k = await iniciarConversa("acompanhar", "apelido", { digitos }, idConversa);
  return ctx.tela(m.msgPerguntaApelido(cnj), [[botao(R.pular, "f:pular:" + k), botao(R.cancelar, "f:cancelar:" + k)]]);
}

async function concluirAcompanhar(ctx, digitos, apelido) {
  await encerrarConversa();
  await ctx.responderBotao();
  return adicionarComConsulta(digitos, apelido, ctx, tecladoDepoisDeProcesso());
}

/** /acompanhar NÚMERO APELIDO (e o antigo /add): age direto, sem perguntas. */
async function cmdAcompanharDireto(cmd, ctx) {
  const sep = separarCnjEApelido(cmd.resto);
  if (!sep || !cnjValido(sep.digitos)) {
    return ctx.responder(m.msgCmdCnjInvalido(), TECLADO_MENU_CURTO());
  }
  return adicionarComConsulta(sep.digitos, sep.apelido, ctx, tecladoDepoisDeProcesso());
}

/**
 * Inclui um processo e consulta o DJEN pelo número (fração de segundo): as publicações que já
 * existem ficam marcadas como vistas, sem aviso, e a confirmação mostra a última e quantas há. O
 * DataJud (classe, órgão e linha do tempo) vem depois, por deps.consultarDepois, sem segurar a
 * resposta e sem aviso separado, salvo "não encontrado no DataJud e sem publicação no DJEN", que
 * manda o aviso de número possivelmente errado com o botão Parar de acompanhar.
 */
async function adicionarComConsulta(digitos, apelidoInformado, ctx, botoesFinais) {
  const dj = (ctx.deps && ctx.deps.datajud) || datajudReal;
  const pd = (ctx.deps && ctx.deps.processoDjen) || processoDjenReal;
  const d = digitos;
  const cnj = cnjFormatar(d);
  const lista = await ler("processos");
  const existente = lista.find((p) => p.digitos === d);
  if (existente && ativo(existente)) {
    return ctx.responder(m.msgCmdJaAcompanhado(cnj, existente.apelido), [[botao(R.verProcesso, "p:ver:" + d), botao(R.menu, "m:menu")]]);
  }
  const max = LIMITES.processos;
  const ativos = lista.filter(ativo).length;
  if (ativos >= max) {
    return ctx.responder(m.msgCmdLimite("processos", max), TECLADO_MENU_CURTO());
  }
  // Tribunal sem índice no DataJud entra do mesmo jeito: o DJEN é a fonte principal.
  const alias = dj.alias(d) || "";
  const apelido = apelidoInformado || (existente && existente.apelido) || "";

  // Grava em fila, conferindo de novo o teto (duas rotinas podem ter mexido na lista). O processo
  // entra aguardando a primeira consulta ao DataJud; quem volta mantém a base que tinha.
  let estourou = false;
  let totalAtivos = 0;
  await atualizar("processos", (procs) => {
    const i = procs.findIndex((p) => p.digitos === d);
    if (i >= 0) {
      const novo = Object.assign({}, procs[i], { ativo: true, djenSemeadoEm: "", djenIncluidoEm: agora().toISOString() });
      if (apelidoInformado) novo.apelido = apelidoInformado;
      procs[i] = novo;
    } else {
      if (procs.filter(ativo).length >= max) {
        estourou = true;
        return;
      }
      procs.push({
        digitos: d, apelido, ativo: true, tribunal: alias ? datajudReal.tribunalDoAlias(alias) : "",
        ultimaVista: "", ultimaDescricao: "", ultimaCarga: "", ultimaConsulta: "",
        situacao: alias ? SITUACAO_AGUARDANDO : SITUACAO_SEM_DATAJUD, djenSemeadoEm: "",
        djenIncluidoEm: agora().toISOString()
      });
    }
    totalAtivos = procs.filter(ativo).length;
  });
  if (estourou) {
    return ctx.responder(m.msgCmdLimite("processos", max), TECLADO_MENU_CURTO());
  }

  // DJEN pelo número: semeia (sem aviso). Falhou, a rotina do DJEN semeia na próxima rodada.
  let s;
  try {
    s = await pd.semear(d);
  } catch (e) {
    s = { ok: false, erro: String(e && e.message ? e.message : e) };
  }
  if (!s.ok) await anotar("aviso", "Acompanhar " + cnj + ": DJEN sem resposta (" + String(s.erro || "sem detalhe").slice(0, 200) + "); a rotina semeia na próxima rodada.");
  const info = { cnj, apelido, reativado: !!existente, max, ativos: totalAtivos, djen: s, semDatajud: !alias };
  const r = await ctx.responder(m.msgCmdProcessoAdicionado(info), botoesFinais);

  // DataJud depois, sem esperar: só o número possivelmente errado gera mensagem.
  if (ctx.deps && typeof ctx.deps.consultarDepois === "function") {
    let promessa = null;
    try { promessa = ctx.deps.consultarDepois([d]); } catch (e) { /* o ciclo diário consulta */ }
    if (promessa && typeof promessa.then === "function") {
      promessa.then(async (res) => {
        const nao = (res && Array.isArray(res.naoLocalizados)) ? res.naoLocalizados : [];
        if (nao.includes(d)) {
          await ctx.responder(m.msgCmdProcessoNaoLocalizado({ cnj, apelido }),
            deResultado([[botao(R.pararAcompanhar, "p:remsim:" + d)], [botao(R.verProcessos, "m:proc:0"), botao(R.menu, "m:menu")]]));
        }
      }).catch(() => {});
      if (ctx.deps.esperarConsultaDepois === true) await promessa.catch(() => {});
    }
  }
  return r;
}

// ---------------------------------------------------------------------------
// Número colado fora de fluxo
// ---------------------------------------------------------------------------

async function sugerirColados(ctx, numeros) {
  const validos = numeros.filter((d) => cnjValido(d));
  const invalidos = numeros.length - validos.length;
  if (!validos.length) return ctx.responder(m.msgCmdCnjInvalido(), TECLADO_MENU_CURTO());
  if (validos.length === 1) {
    const d = validos[0];
    const existente = (await ler("processos")).find((p) => p.digitos === d && ativo(p));
    if (existente) {
      return ctx.responder(m.msgCmdJaAcompanhado(cnjFormatar(d), existente.apelido),
        [[botao(R.verProcesso, "p:ver:" + d), botao(R.menu, "m:menu")]]);
    }
    return ctx.responder(m.msgConfirmarColado(cnjFormatar(d)), [[botao(R.acompanhar, "c:um:" + d), botao(R.nao, "c:nao")]]);
  }
  const lista = validos.slice(0, MAX_COLADOS);
  const k = await iniciarConversa("colados", "confirmar", { lista });
  return ctx.responder(m.msgConfirmarColados(lista.length, validos.length - lista.length, invalidos),
    [[botao(R.acompanharTodos, "c:todos:" + k), botao(R.nao, "c:nao")]]);
}

/**
 * Inclui vários processos de uma vez, sem esperar as consultas: cada um entra como aguardando a
 * primeira consulta, e deps.consultarDepois semeia o DJEN (sem aviso) e consulta o DataJud em seguida.
 * O resultado vem numa mensagem só.
 */
async function acompanharVarios(ctx, lista) {
  await encerrarConversa();
  const dj = (ctx.deps && ctx.deps.datajud) || datajudReal;
  const max = LIMITES.processos;
  const itens = [];
  const novos = [];
  let totalAtivos = 0;
  await atualizar("processos", (procs) => {
    for (const d of lista) {
      const cnj = cnjFormatar(d);
      const i = procs.findIndex((p) => p.digitos === d);
      if (i >= 0 && ativo(procs[i])) { itens.push({ cnj, resultado: "ja" }); continue; }
      // Tribunal sem índice no DataJud entra do mesmo jeito (o DJEN é a fonte principal), sem linha do tempo.
      let alias = "";
      try { alias = dj.alias(d) || ""; } catch (e) { alias = ""; }
      if (procs.filter(ativo).length >= max) { itens.push({ cnj, resultado: "limite" }); continue; }
      if (i >= 0) {
        // Volta a ser acompanhado: semeado de novo, para as publicações da pausa não virem como novas.
        procs[i].ativo = true;
        procs[i].djenSemeadoEm = "";
        procs[i].djenIncluidoEm = agora().toISOString();
        itens.push({ cnj, resultado: "retomado", semDatajud: !alias });
        novos.push(d);
        continue;
      }
      procs.push({
        digitos: d, apelido: "", ativo: true, tribunal: alias ? datajudReal.tribunalDoAlias(alias) : "",
        ultimaVista: "", ultimaDescricao: "", ultimaCarga: "", ultimaConsulta: "",
        situacao: alias ? SITUACAO_AGUARDANDO : SITUACAO_SEM_DATAJUD, djenSemeadoEm: "",
        djenIncluidoEm: agora().toISOString()
      });
      itens.push({ cnj, resultado: "incluido", semDatajud: !alias });
      novos.push(d);
    }
    totalAtivos = procs.filter(ativo).length;
    return procs;
  });
  await ctx.responder(m.msgResultadoColados(itens, totalAtivos, max), tecladoDepoisDeProcesso());
  if (novos.length && ctx.deps && typeof ctx.deps.consultarDepois === "function") {
    let p = null;
    try { p = ctx.deps.consultarDepois(novos); } catch (e) { /* o ciclo diário consulta */ }
    // Ao fim da primeira consulta, avisa os que o DataJud respondeu não ter (número errado, segredo).
    if (p && typeof p.then === "function") {
      // Não é esperada: a consulta leva minutos e a conversa segue.
      p.then(async (r) => {
        const nao = (r && Array.isArray(r.naoLocalizados)) ? r.naoLocalizados : [];
        if (nao.length) await ctx.responder(m.msgColadosNaoLocalizados(nao.map(cnjFormatar)), tecladoDepoisDeProcesso());
      }).catch(() => {});
    }
  }
}

// ---------------------------------------------------------------------------
// Remover processo (atalho com argumento)
// ---------------------------------------------------------------------------

async function cmdRemoverProcesso(cmd, ctx) {
  const lista = await ler("processos");
  const achado = acharCnj(cmd.resto);
  let alvo;
  if (achado) {
    alvo = lista.find((p) => p.digitos === achado.digitos);
  } else {
    // Sem número: tenta pelo apelido, ignorando maiúsculas.
    const busca = cmd.resto.toLowerCase();
    alvo = lista.find((p) => String(p.apelido || "").trim().toLowerCase() === busca);
  }
  if (!alvo) {
    return ctx.responder(m.msgCmdProcessoNaoEncontrado(achado ? cnjFormatar(achado.digitos) : cmd.resto),
      [[botao(R.verProcessos, "m:proc:0"), botao(R.menu, "m:menu")]]);
  }
  await atualizar("processos", (procs) => procs.filter((p) => p.digitos !== alvo.digitos));
  return ctx.responder(m.msgCmdProcessoRemovido(cnjFormatar(alvo.digitos), alvo.apelido), tecladoDepoisDeProcesso());
}

// ---------------------------------------------------------------------------
// OABs
// ---------------------------------------------------------------------------

function mesmaOab(x, o) {
  return String(x.oab).replace(/\D/g, "").replace(/^0+/, "") === String(o.oab).replace(/^0+/, "") && String(x.uf).toUpperCase() === String(o.uf).toUpperCase();
}

/** OAB cadastrada a partir do argumento "número:UF" de um botão, ou null. */
async function oabCadastrada(arg) {
  const r = /^(\d{1,7}):([A-Z]{2})$/.exec(String(arg || ""));
  if (!r) return null;
  return (await ler("oabs")).find((x) => mesmaOab(x, { oab: r[1], uf: r[2] })) || null;
}

/** A OAB é a única ativa: sem ela não há publicação a buscar. */
async function ehUltimaOab(o) {
  const lista = await ler("oabs");
  const alvo = lista.find((x) => mesmaOab(x, o));
  if (!alvo || alvo.ativa === false) return false;
  return lista.filter((x) => x.ativa !== false).length <= 1;
}

async function iniciarOab(ctx) {
  const lista = await ler("oabs");
  if (lista.filter((x) => x.ativa !== false).length >= LIMITES.oabs) {
    await encerrarConversa();
    return ctx.responder(m.msgCmdLimite("oabs", LIMITES.oabs), tecladoOabs());
  }
  const k = await iniciarConversa("oab", "numero", {});
  return ctx.tela(m.msgPerguntaOab(), TECLADO_CANCELAR(k));
}

/** Inclui (ou reativa) a OAB. Mesma regra do /addoab: repetida e teto de 3 ativas. */
async function concluirOab(ctx, o) {
  await encerrarConversa();
  await ctx.responderBotao();
  const lista = await ler("oabs");
  const existente = lista.find((x) => mesmaOab(x, o));
  if (existente && existente.ativa !== false) {
    return ctx.responder(m.msgCmdOabJaCadastrada(o.oab, o.uf), tecladoOabs());
  }
  const max = LIMITES.oabs;
  if (lista.filter((x) => x.ativa !== false).length >= max) {
    return ctx.responder(m.msgCmdLimite("oabs", max), tecladoOabs());
  }
  await atualizar("oabs", (oabs) => {
    const i = oabs.findIndex((x) => mesmaOab(x, o));
    if (i >= 0) oabs[i].ativa = true;
    else oabs.push({ oab: o.oab, uf: o.uf, ativa: true });
  });
  return ctx.responder(m.msgCmdOabAdicionada(o.oab, o.uf), tecladoDepoisDeOab());
}

async function cmdAdicionarOab(cmd, ctx) {
  const o = lerOabEUf(cmd.resto);
  if (!o) return ctx.responder(m.msgCmdOabInvalida(), tecladoOabs());
  return concluirOab(ctx, o);
}

async function cmdRemoverOab(cmd, ctx) {
  const o = lerOabEUf(cmd.resto);
  if (!o) return ctx.responder(m.msgCmdOabInvalida(), tecladoOabs());
  const existe = (await ler("oabs")).some((x) => mesmaOab(x, o));
  if (!existe) return ctx.responder(m.msgCmdOabNaoCadastrada(o.oab, o.uf), tecladoOabs());
  if (await ehUltimaOab(o)) return ctx.responder(m.msgUltimaOab(o), [[botao(R.pausar, "m:pausar"), botao(R.menu, "m:menu")]]);
  await atualizar("oabs", (oabs) => oabs.filter((x) => !mesmaOab(x, o)));
  return ctx.responder(m.msgCmdOabRemovida(o.oab, o.uf), tecladoDepoisDeOab());
}

// ---------------------------------------------------------------------------
// Consultar agora
// ---------------------------------------------------------------------------

async function cmdAgora(ctx) {
  const config = await ler("config");
  if (config.pausado) {
    return ctx.responder(m.msgCmdPausadoNaoAgora(), [[botao(R.retomar, "m:retomar"), botao(R.menu, "m:menu")]]);
  }
  const oabs = (await ler("oabs")).filter((o) => o.ativa !== false);
  if (!oabs.length) {
    return ctx.responder(m.msgCmdSemOabs(), [[botao(R.oabs, "m:oab"), botao(R.menu, "m:menu")]]);
  }
  await ctx.responder(m.msgCmdAgoraIniciando());
  const consultar = ctx.deps && ctx.deps.consultarAgora;
  let r;
  try {
    r = typeof consultar === "function"
      ? ((await consultar()) || {})
      : { ok: false, erro: "A consulta imediata não está disponível agora. Tente pelo botão Consultar agora, no ícone do robô." };
  } catch (e) {
    r = { ok: false, erro: String(e && e.message ? e.message : e) };
  }
  return ctx.responder(m.msgCmdAgoraResumo({
    dias: JANELA_DJEN_DIAS,
    ok: r.ok !== false && !r.pulou,
    pulou: !!r.pulou,
    novas: Number(r.novas || 0),
    pendentes: Number(r.pendentes || 0),
    erro: r.erro || ""
  }), deResultado(TECLADO_MENU_CURTO()));
}
