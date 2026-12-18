/**
 * telegram.js: acesso à API de bots do Telegram.
 *
 * Nenhuma função aqui lança exceção para quem chama: o resultado sempre traz { ok, erro }.
 * O token nunca aparece em texto de erro (ver limparToken). Sem acesso direto a chrome.*: a
 * configuração vem de armazem.js.
 *
 * Segurança: quem decide se um chat é o dono é comandos.js (trava do chat dono); aqui só se
 * envia e se lê.
 */

import { ler } from "./armazem.js";
import { fetchJson, dormir } from "./util.js";

export const LIMITE_TEXTO = 4000;
const MARGEM_TAGS = 120;
const TAGS_HTML = "b|strong|i|em|u|ins|s|strike|del|code|pre|a|tg-spoiler";
const TIMEOUT_MS = 30000;
const ESPERA_MAXIMA_429_S = 30;

/** Pontos de ajuste para os testes (não usar em código de produção). */
export const ajustes = {
  esperar: (ms) => dormir(ms)
};

/** Tira o token de qualquer texto, para ele nunca ir parar em registro, notificação ou mensagem. */
export function limparToken(texto, token) {
  let t = String(texto === null || texto === undefined ? "" : texto);
  if (token) t = t.split(token).join("***");
  return t.replace(/bot\d{6,}:[A-Za-z0-9_-]{20,}/g, "bot***");
}

async function configAtual() {
  try {
    return (await ler("config")) || {};
  } catch (e) {
    return {};
  }
}

/**
 * Chamada genérica à API: POST JSON para https://api.telegram.org/bot<token>/<metodo>.
 * Em 429 espera retry_after (no máximo 30 s) e tenta mais uma vez.
 * @param {string} metodo
 * @param {Object} payload
 * @param {string=} token usa o token da configuração se omitido
 * @param {{timeoutMs?: number}=} opcoesChamada tempo limite próprio (a leitura com espera longa)
 * @return {Promise<{ok: boolean, result: *, erro: ?string, status: number}>}
 */
export async function api(metodo, payload, token, opcoesChamada) {
  const t = token || (await configAtual()).token;
  if (!t) {
    return { ok: false, result: null, erro: "O robô ainda não tem o token do bot.", status: 0 };
  }
  const url = "https://api.telegram.org/bot" + t + "/" + metodo;
  const limite = opcoesChamada && Number(opcoesChamada.timeoutMs) > 0 ? Number(opcoesChamada.timeoutMs) : TIMEOUT_MS;
  const opcoes = { metodo: "POST", corpo: JSON.stringify(payload || {}), cabecalhos: { "Content-Type": "application/json" }, timeoutMs: limite };
  let r = await fetchJson(url, opcoes);
  if (r.status === 429) {
    const espera = (r.json && r.json.parameters && Number(r.json.parameters.retry_after)) || 5;
    await ajustes.esperar(Math.min(Math.max(espera, 1), ESPERA_MAXIMA_429_S) * 1000);
    r = await fetchJson(url, opcoes);
  }
  if (r.json && r.json.ok === true) {
    return { ok: true, result: r.json.result, erro: null, status: r.status };
  }
  const descricao = (r.json && r.json.description) || r.erro || ("Resposta inesperada do Telegram (status " + r.status + ").");
  return { ok: false, result: null, erro: limparToken(descricao, t), status: r.status };
}

/** Confere o token e devolve os dados do bot (result.username, result.first_name). */
export function getMe(token) {
  return api("getMe", {}, token);
}

/**
 * Mostra "digitando..." no chat por até 5 s (ou até a próxima mensagem do bot). Nunca lança.
 */
export function digitando(chatId, token) {
  return api("sendChatAction", { chat_id: chatId, action: "typing" }, token).catch(() => ({ ok: false }));
}

/** Remove webhook, que impediria o getUpdates. Não descarta mensagens pendentes. */
export function deleteWebhook(token) {
  return api("deleteWebhook", { drop_pending_updates: false }, token);
}

/**
 * Divide o texto em pedaços de até `max` caracteres, preferindo quebrar em fim de linha.
 * Mantém balanceadas as marcações HTML abertas: fecha no fim de cada pedaço e reabre no começo
 * do seguinte. Pura.
 * @return {string[]}
 */
export function dividirTexto(texto, max) {
  const limite = max || LIMITE_TEXTO;
  const t = String(texto === null || texto === undefined ? "" : texto);
  if (t.length <= limite) return [t];

  const alvo = Math.max(limite - MARGEM_TAGS, 200);
  const brutos = [];
  let atual = "";
  const linhas = t.split("\n");
  for (let i = 0; i < linhas.length; i++) {
    let linha = linhas[i];
    while (linha.length > alvo) {
      let corte = linha.lastIndexOf(" ", alvo);
      if (corte < alvo / 2) corte = alvo;
      if (atual) {
        brutos.push(atual);
        atual = "";
      }
      brutos.push(linha.slice(0, corte));
      linha = linha.slice(corte).replace(/^ /, "");
    }
    if (atual && (atual.length + 1 + linha.length) > alvo) {
      brutos.push(atual);
      atual = linha;
    } else {
      atual = atual ? (atual + "\n" + linha) : linha;
    }
  }
  if (atual) brutos.push(atual);

  // Balanceamento das marcações HTML entre os pedaços.
  const reTag = new RegExp("<(\\/?)(" + TAGS_HTML + ")(\\s[^>]*)?>", "gi");
  let abertas = [];
  const saida = [];
  for (let k = 0; k < brutos.length; k++) {
    let pedaco = abertas.map((a) => a.abre).join("") + brutos[k];
    const pilha = abertas.slice();
    const novo = brutos[k];
    reTag.lastIndex = 0;
    let m;
    while ((m = reTag.exec(novo)) !== null) {
      const nome = m[2].toLowerCase();
      if (m[1] === "/") {
        for (let p = pilha.length - 1; p >= 0; p--) {
          if (pilha[p].nome === nome) {
            pilha.splice(p, 1);
            break;
          }
        }
      } else {
        pilha.push({ nome, abre: m[0] });
      }
    }
    abertas = pilha;
    if (k < brutos.length - 1 && abertas.length) {
      pedaco += abertas.slice().reverse().map((a) => "</" + a.nome + ">").join("");
    }
    saida.push(pedaco);
  }
  return saida;
}

/** Converte HTML do Telegram em texto simples (usado quando o Telegram recusa a marcação). */
export function tirarHtml(texto) {
  return String(texto === null || texto === undefined ? "" : texto)
    .replace(/<[^>]*>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

/**
 * Envia texto ao chat dono (config.chatId) ou a opcoes.chatId (resposta a estranho e conexão).
 * parse_mode HTML, sem pré-visualização de link. Texto acima de 4.000 caracteres vai em várias
 * mensagens. opcoes.botoes: [[{text, url}]] ou [[{text, callback_data}]], aplicado à última mensagem. opcoes.token e
 * opcoes.chatId dispensam a leitura da configuração.
 * @return {Promise<{ok: boolean, enviadas: number, erro: ?string}>}
 */
export async function enviar(texto, opcoes) {
  const op = opcoes || {};
  let chatId = op.chatId;
  let token = op.token;
  if (!chatId || !token) {
    const c = await configAtual();
    chatId = chatId || c.chatId;
    token = token || c.token;
  }
  if (!chatId) {
    return { ok: false, enviadas: 0, erro: "Ainda não há um chat conectado ao robô." };
  }
  const corpo = String(texto === null || texto === undefined ? "" : texto);
  if (!corpo.trim()) {
    return { ok: false, enviadas: 0, erro: "Texto vazio." };
  }
  const partes = dividirTexto(corpo, LIMITE_TEXTO);
  let enviadas = 0;
  let ultimoErro = null;
  let mensagemId = null;
  for (let i = 0; i < partes.length; i++) {
    const payload = {
      chat_id: chatId,
      text: partes[i],
      parse_mode: "HTML",
      disable_web_page_preview: true
    };
    if (op.botoes && op.botoes.length && i === partes.length - 1) {
      payload.reply_markup = { inline_keyboard: op.botoes };
    }
    let r = await api("sendMessage", payload, token);
    if (!r.ok && /parse entities|can't parse|unsupported start tag/i.test(String(r.erro))) {
      payload.text = tirarHtml(partes[i]);
      delete payload.parse_mode;
      r = await api("sendMessage", payload, token);
    }
    if (r.ok) {
      enviadas++;
      if (r.result && r.result.message_id !== undefined) mensagemId = r.result.message_id;
    } else {
      ultimoErro = r.erro;
      break;
    }
  }
  return { ok: enviadas === partes.length, enviadas, erro: ultimoErro, mensagemId };
}

/** Envia um documento (PDF) por URL; o Telegram baixa o arquivo. */
export async function enviarDocumentoPorUrl(url, legenda, opcoes) {
  const op = opcoes || {};
  let chatId = op.chatId;
  let token = op.token;
  if (!chatId || !token) {
    const c = await configAtual();
    chatId = chatId || c.chatId;
    token = token || c.token;
  }
  if (!chatId) {
    return { ok: false, erro: "Ainda não há um chat conectado ao robô." };
  }
  const payload = { chat_id: chatId, document: url };
  if (legenda) {
    payload.caption = String(legenda).slice(0, 1000);
    payload.parse_mode = "HTML";
  }
  let r = await api("sendDocument", payload, token);
  if (!r.ok && legenda && /parse entities|can't parse/i.test(String(r.erro))) {
    payload.caption = tirarHtml(legenda).slice(0, 1000);
    delete payload.parse_mode;
    r = await api("sendDocument", payload, token);
  }
  return { ok: r.ok, erro: r.erro };
}

/** Tipos de atualização que o robô lê: mensagens e toques em botão. */
export const TIPOS_ATUALIZACAO = ["message", "callback_query"];
/** Folga do tempo limite da leitura sobre a espera longa pedida ao Telegram. */
export const FOLGA_ESPERA_MS = 8000;

/**
 * Lê as mensagens e os toques em botão novos. `offset` é o próximo update_id esperado;
 * `limite` (opcional, padrão 100) limita quantos vêm de uma vez; `esperaS` (opcional, padrão 0)
 * é a espera longa: o Telegram segura a resposta até chegar algo ou o tempo passar. O tempo
 * limite da chamada é a espera mais 8 s, para a soma ficar abaixo dos 30 s em que o Chrome pode
 * encerrar o service worker com um fetch sem resposta (com a espera de 20 s de rotinas.js, 28 s).
 * `status` 409 quer dizer que outra leitura no mesmo bot
 * estava em curso (o Telegram encerra a anterior).
 * @return {Promise<{ok: boolean, updates: Object[], erro: ?string, status: number}>}
 */
export async function lerAtualizacoes(token, offset, limite, esperaS) {
  const espera = Math.max(0, Math.floor(Number(esperaS) || 0));
  const payload = { timeout: espera, limit: limite || 100, allowed_updates: TIPOS_ATUALIZACAO };
  if (offset) payload.offset = Number(offset);
  const r = await api("getUpdates", payload, token, espera > 0 ? { timeoutMs: espera * 1000 + FOLGA_ESPERA_MS } : undefined);
  return {
    ok: r.ok,
    updates: (r.ok && Array.isArray(r.result)) ? r.result : [],
    erro: r.erro,
    status: r.status
  };
}

/**
 * Responde ao toque num botão (answerCallbackQuery). Sem isso o botão fica girando no aplicativo.
 * texto (opcional, até 200 caracteres) aparece como aviso curto no topo da conversa.
 */
export async function responderBotao(callbackId, texto, token) {
  const payload = { callback_query_id: String(callbackId || "") };
  if (texto) {
    payload.text = String(texto).slice(0, 200);
    payload.show_alert = false;
  }
  return api("answerCallbackQuery", payload, token);
}

/**
 * Troca o texto e os botões de uma mensagem já enviada (editMessageText), como faz o BotFather ao
 * navegar pelo menu. Texto acima do limite não é editado (devolve ok:false, e quem chama manda
 * mensagem nova). "message is not modified" conta como sucesso (semMudanca: true), porque a tela
 * já está certa. opcoes: { chatId, mensagemId, token, botoes }.
 * @return {Promise<{ok: boolean, erro: ?string, semMudanca?: boolean}>}
 */
export async function editar(texto, opcoes) {
  const op = opcoes || {};
  const corpo = String(texto === null || texto === undefined ? "" : texto);
  if (!op.chatId || !op.mensagemId) return { ok: false, erro: "Sem mensagem para editar." };
  if (!corpo.trim() || corpo.length > LIMITE_TEXTO) return { ok: false, erro: "Texto fora do limite para edição." };
  const payload = {
    chat_id: op.chatId,
    message_id: op.mensagemId,
    text: corpo,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: { inline_keyboard: op.botoes && op.botoes.length ? op.botoes : [] }
  };
  const r = await api("editMessageText", payload, op.token);
  // A mensagem já mostra este texto e estes botões (dois toques rápidos no mesmo botão): a tela
  // está certa, e mandar outra igual só duplicaria a lista no chat.
  if (!r.ok && /message is not modified/i.test(String(r.erro))) return { ok: true, erro: null, semMudanca: true };
  return { ok: r.ok, erro: r.erro };
}

/**
 * Grava a lista de comandos que o Telegram mostra no botão Menu, ao lado do campo de texto
 * (setMyCommands, escopo e idioma padrão). comandos: [{ command, description }].
 */
export async function definirComandos(comandos, token) {
  return api("setMyCommands", { commands: comandos || [] }, token);
}
