/**
 * notificar.js: entrega dos avisos ao advogado.
 *
 * Dois canais independentes: Telegram (quando telegramAtivo, com token e chat) e notificação
 * do navegador (quando notificacoesNavegador). O Telegram vai primeiro. Se ele recusar a
 * publicação, quem decide o que mostrar no navegador é rotinas.js (publicacoesSoNoNavegador),
 * que marca o que já mostrou para a nova tentativa não repetir.
 *
 * Um aviso só conta como dado quando algum canal o entregou: com os dois canais desligados, ou
 * só com a notificação do navegador e ela bloqueada, o retorno é ok:false e a publicação segue
 * pendente (aparece no painel).
 *
 * Nenhuma função daqui lança exceção; o retorno traz { ok, erro }.
 */
import * as telegram from "./telegram.js";
import * as mensagens from "./mensagens.js";
import { ler } from "./armazem.js";

export const URL_DJEN = "https://comunica.pje.jus.br/";
export const ICONE_NOTIFICACAO = "icones/icone-128.png";

export const ERRO_SEM_CANAL = "O Telegram e a notificação do navegador estão desligados, então o robô não tem como avisar. " +
  "Ligue a notificação do navegador ou conecte o Telegram nas configurações do Robô DJEN.";
export const ERRO_NOTIFICACAO_BLOQUEADA = "As notificações do navegador estão bloqueadas para o Robô DJEN. Libere-as nas " +
  "configurações do navegador (Notificações) e do sistema, ou conecte o Telegram nas configurações do robô.";

/** Telegram ligado e pronto para enviar (token e chat conectados). */
export function telegramPronto(config) {
  const c = config || {};
  return c.telegramAtivo === true && !!c.token && !!c.chatId;
}

/** Notificação do navegador ligada (padrão: ligada quando a chave nunca foi gravada). */
export function navegadorLigado(config) {
  const c = config || {};
  return c.notificacoesNavegador !== false;
}

function mensagemDeErro(e) {
  return (e && e.message) ? e.message : String(e);
}

/**
 * Envia um texto HTML ao chat dono. Sem Telegram ativo, não faz nada e devolve ok.
 * @param {string|{texto: string, botoes: Array}} msg texto, ou o objeto { texto, botoes } das mensagens
 * @param {Object} config
 * @param {Array=} botoesPadrao botões usados quando msg é texto puro
 * @return {Promise<{ok: boolean, erro: string, pulou: boolean}>}
 */
export async function enviarTelegram(msg, config, botoesPadrao) {
  if (!telegramPronto(config)) return { ok: true, erro: "", pulou: true };
  let texto = msg;
  let botoes = botoesPadrao;
  if (msg && typeof msg === "object") {
    texto = msg.texto;
    if (msg.botoes) botoes = msg.botoes;
  }
  try {
    const r = await telegram.enviar(texto, { token: config.token, chatId: config.chatId, botoes });
    if (r === false || (r && r.ok === false)) {
      const bruto = (r && r.erro) || "envio recusado";
      return { ok: false, erro: mensagens.explicarErroTelegram(bruto), erroOriginal: bruto, pulou: false };
    }
    return { ok: true, erro: "", pulou: false };
  } catch (e) {
    return { ok: false, erro: mensagens.explicarErroTelegram(mensagemDeErro(e)), erroOriginal: mensagemDeErro(e), pulou: false };
  }
}

/**
 * Notificação bloqueada para a extensão (chrome.notifications.getPermissionLevel "denied").
 * O bloqueio do próprio sistema (modo Não Perturbe) o navegador não informa.
 */
export async function notificacoesBloqueadas() {
  try {
    if (typeof chrome === "undefined" || !chrome.notifications || typeof chrome.notifications.getPermissionLevel !== "function") return false;
    return (await chrome.notifications.getPermissionLevel()) === "denied";
  } catch (e) {
    return false;
  }
}

/**
 * Mostra uma notificação do navegador. Sem a opção ligada, não faz nada e devolve ok.
 * @param {string} id identificador (pub-<id>, proc-<dígitos>, falha, resumo)
 * @param {string} titulo
 * @param {string} mensagem
 */
export async function avisarNavegador(id, titulo, mensagem, config) {
  if (!navegadorLigado(config)) return { ok: true, erro: "", pulou: true };
  if (await notificacoesBloqueadas()) return { ok: false, erro: ERRO_NOTIFICACAO_BLOQUEADA, pulou: false, bloqueada: true };
  try {
    await chrome.notifications.create(String(id), {
      type: "basic",
      iconUrl: chrome.runtime.getURL(ICONE_NOTIFICACAO),
      title: String(titulo).slice(0, 80),
      message: String(mensagem).slice(0, 300),
      priority: 1
    });
    return { ok: true, erro: "", pulou: false };
  } catch (e) {
    return { ok: false, erro: mensagemDeErro(e), pulou: false };
  }
}

/**
 * Resposta ao menu de contexto ("Acompanhar no Robô DJEN"). Sai mesmo com a notificação do
 * navegador desligada nas preferências, porque responde a um clique do próprio advogado, e o robô
 * não abre aba. botoes: [{ title }] (o Chrome mostra até 2). Reusar o id substitui a notificação.
 */
export async function avisoDaSelecao(id, titulo, mensagem, botoes) {
  try {
    const opcoes = {
      type: "basic",
      iconUrl: chrome.runtime.getURL(ICONE_NOTIFICACAO),
      title: String(titulo).slice(0, 80),
      message: String(mensagem).slice(0, 300),
      priority: 1
    };
    if (Array.isArray(botoes) && botoes.length) opcoes.buttons = botoes.slice(0, 2).map((b) => ({ title: String(b.title).slice(0, 40) }));
    try { await chrome.notifications.clear(String(id)); } catch (e) { /* não havia */ }
    await chrome.notifications.create(String(id), opcoes);
    return { ok: true, erro: "" };
  } catch (e) {
    return { ok: false, erro: mensagemDeErro(e) };
  }
}

// ---------------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------------

/**
 * Avisa uma publicação nova. ok:false quando o aviso não saiu por canal nenhum (Telegram ativo
 * recusou; só navegador e a notificação falhou ou está bloqueada; os dois canais desligados): a
 * publicação segue pendente.
 * @param {{semNavegador?: boolean}=} opcoes semNavegador: a notificação desta publicação já saiu
 *   numa rodada em que o Telegram recusou, e não se repete
 */
export async function publicacao(pub, config, opcoes) {
  const op = opcoes || {};
  const msg = mensagens.publicacao(pub);
  const botoes = typeof mensagens.publicacaoBotoes === "function" ? mensagens.publicacaoBotoes(pub) : undefined;
  const t = await enviarTelegram(msg, config, botoes);
  if (!t.ok) return t;
  let n = { ok: true, erro: "", pulou: true };
  if (!(op.semNavegador && !t.pulou)) {
    const { titulo, corpo } = mensagens.notificacaoPublicacao(pub);
    n = await avisarNavegador("pub-" + pub.id, titulo, corpo, config);
  }
  if (t.pulou) {
    if (n.pulou) return { ok: false, erro: ERRO_SEM_CANAL, pulou: true, semCanal: true };
    if (!n.ok) return { ok: false, erro: n.erro, pulou: false };
  }
  // Falha só da notificação não faz a publicação ser reenviada ao Telegram: o aviso principal saiu.
  return { ok: true, erro: n.ok ? "" : n.erro, pulou: false };
}

/** Sem Telegram e com muitas publicações na rodada: uma notificação só, com a contagem. */
export async function lotePublicacoes(quantidade, config) {
  const { titulo, corpo } = mensagens.notificacaoLote(quantidade);
  const n = await avisarNavegador("pubs-lote", titulo, corpo, config);
  if (n.pulou) return { ok: false, erro: ERRO_SEM_CANAL, pulou: true, semCanal: true };
  return n;
}

/**
 * O Telegram recusou: mostra no navegador as publicações encontradas (uma notificação por
 * publicação até 5; acima disso, uma só com a contagem). Não conta como aviso dado.
 */
export async function publicacoesSoNoNavegador(pubs, config) {
  const lista = pubs || [];
  if (!lista.length) return { ok: true, erro: "", pulou: true };
  if (lista.length > 5) {
    const { titulo, corpo } = mensagens.notificacaoNaoEnviadas(lista.length);
    return avisarNavegador("pubs-nao-enviadas", titulo, corpo, config);
  }
  let ultimo = { ok: true, erro: "", pulou: true };
  for (const pub of lista) {
    const { titulo, corpo } = mensagens.notificacaoPublicacao(pub);
    ultimo = await avisarNavegador("pub-" + pub.id, titulo, corpo + "\nNão chegou ao Telegram.", config);
    if (!ultimo.ok || ultimo.pulou) return ultimo;
  }
  return ultimo;
}

/** Avisa movimentos novos de um processo (DataJud). */
export async function movimentos(processo, novos, resumo, config) {
  const msg = mensagens.movimentos(processo.cnj, processo.apelido, novos, resumo);
  const t = await enviarTelegram(msg, config);
  if (!t.ok) return t;
  const nome = processo.apelido ? processo.apelido : processo.cnj;
  const n = await avisarNavegador("proc-" + processo.digitos,
    "Novo andamento: " + nome,
    novos.length === 1 ? "1 movimentação nova no DataJud." : novos.length + " movimentações novas no DataJud.",
    config);
  if (t.pulou && n.pulou) return { ok: false, erro: ERRO_SEM_CANAL, pulou: true, semCanal: true };
  if (t.pulou && !n.ok) return { ok: false, erro: n.erro, pulou: false };
  return { ok: true, erro: n.ok ? "" : n.erro, pulou: false };
}

/** Avisa que a consulta ao DJEN falhou, pelos dois canais. */
export async function falha(erro, config) {
  const t = await enviarTelegram(mensagens.falhaDjen(erro), config);
  const aviso = mensagens.notificacaoFalha(erro);
  const n = await avisarNavegador("falha-djen", aviso.titulo, aviso.corpo, config);
  return { ok: t.ok || n.ok, erro: t.ok ? n.erro : t.erro, pulou: t.pulou && n.pulou };
}

/** Avisa o período que ficou fora da consulta, pelos dois canais (também fica no painel e no resumo). */
export async function lacuna(de, ate, config) {
  const t = await enviarTelegram(mensagens.lacunaDjen(de, ate), config);
  const aviso = mensagens.notificacaoLacuna(de, ate);
  const n = await avisarNavegador("lacuna-djen", aviso.titulo, aviso.corpo, config);
  return { ok: (t.ok && !t.pulou) || (n.ok && !n.pulou), erro: t.ok ? n.erro : t.erro, pulou: t.pulou && n.pulou };
}

/** O DJEN respondeu, mas o aviso das publicações não saiu: avisa pelos dois canais. */
export async function falhaEnvio(explicacao, pendentes, config) {
  const t = await enviarTelegram(mensagens.msgFalhaEnvio(explicacao, pendentes), config);
  const aviso = mensagens.notificacaoFalhaEnvio(explicacao);
  const n = await avisarNavegador("falha-envio", aviso.titulo, aviso.corpo, config);
  return { ok: (t.ok && !t.pulou) || (n.ok && !n.pulou), erro: t.ok ? n.erro : t.erro, pulou: t.pulou && n.pulou };
}

/**
 * Envia o resumo diário. Sem Telegram, sai uma notificação curta do navegador.
 * @param {Object} estadoResumo estado enriquecido (ver rotinas.montarEstadoResumo)
 * @param {string} linhaCurta texto da notificação do navegador
 */
export async function resumo(estadoResumo, linhaCurta, config) {
  const t = await enviarTelegram(mensagens.resumoDiario(estadoResumo), config);
  const n = await avisarNavegador("resumo-diario", "Robô DJEN: resumo do dia", linhaCurta, config);
  // O Telegram recusou: o resumo vale como enviado se saiu no navegador (e não se repete a cada meia hora).
  if (!t.ok) return { ok: n.ok && !n.pulou, erro: t.erro, pulou: false };
  if (t.pulou && n.pulou) return { ok: false, erro: ERRO_SEM_CANAL, pulou: true, semCanal: true };
  if (t.pulou && !n.ok) return { ok: false, erro: n.erro, pulou: false };
  return { ok: true, erro: n.ok ? "" : n.erro, pulou: false };
}

// ---------------------------------------------------------------------------
// Clique
// ---------------------------------------------------------------------------

/**
 * Trata o clique numa notificação: abre a certidão da publicação (pub-<id>) ou, nos demais
 * casos, o site do DJEN. As respostas do menu de contexto (ctx-...) só se fecham, sem abrir
 * aba. Devolve o endereço aberto ("" quando nenhum).
 */
export async function abrirDaNotificacao(id) {
  if (/^ctx-/.test(String(id || ""))) {
    try { await chrome.notifications.clear(String(id)); } catch (e) { /* já fechada */ }
    return "";
  }
  let url = URL_DJEN;
  const m = /^pub-(.+)$/.exec(String(id || ""));
  if (m) {
    try {
      const lista = await ler("publicacoes");
      const achada = lista.find((p) => String(p.id) === m[1]);
      if (achada && /^https:\/\//i.test(achada.linkCertidao || "")) url = achada.linkCertidao;
    } catch (e) { /* abre o DJEN */ }
  }
  try { await chrome.tabs.create({ url }); } catch (e) { /* sem aba */ }
  try { await chrome.notifications.clear(String(id)); } catch (e) { /* já fechada */ }
  return url;
}
