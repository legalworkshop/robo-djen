// Funções puras das telas (opções e painel). Sem acesso a chrome.*, sem rede, sem DOM:
// recebem tudo por parâmetro, o que permite testar com node --test.

export const MAX_OABS = 3;
export const REPO_URL = 'https://github.com/legalworkshop/robo-djen';
export const FUSO = 'America/Sao_Paulo';
/** Separador de dados numa linha (data, tribunal, número, tipo): ponto médio, que não se lê como "I". */
export const SEP = ' · ';

export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/** Confere o formato do token do BotFather (números:letras), sem chamar a rede. */
export function validarFormatoToken(token) {
  const t = String(token == null ? '' : token).replace(/\s+/g, '');
  if (!t) return { ok: false, erro: 'Cole o token que o BotFather enviou.' };
  if (/^@/.test(t) || /^https?:/i.test(t) || /^t\.me\//i.test(t)) {
    return {
      ok: false,
      erro: 'Isto parece o endereço ou o usuário do bot, e não o token. O token é uma linha longa no formato ' +
        '123456789:ABC... que o BotFather manda logo depois de criar o bot. Volte à conversa com ele e copie essa linha.'
    };
  }
  if (!/^\d{6,14}:[A-Za-z0-9_-]{30,}$/.test(t)) {
    return {
      ok: false,
      erro: 'Este texto não parece um token. Ele tem o formato números, dois-pontos e letras (exemplo: ' +
        '123456789:AAH...). Copie a linha inteira da mensagem do BotFather, sem espaços.'
    };
  }
  return { ok: true, token: t };
}

/** Confere número da OAB e UF. Devolve { ok, oab, uf } ou { ok:false, erro }. */
export function validarOab(oab, uf) {
  const n = String(oab == null ? '' : oab).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const u = String(uf == null ? '' : uf).trim().toUpperCase();
  if (!n) return { ok: false, erro: 'Digite o número da OAB, só os algarismos.' };
  if (n.length > 7) return { ok: false, erro: 'O número da OAB tem no máximo 7 algarismos. Confira o que digitou.' };
  if (!UFS.includes(u)) return { ok: false, erro: 'Escolha o estado (UF) da sua inscrição na OAB.' };
  return { ok: true, oab: n, uf: u };
}

/** Quantas OABs da lista estão ativas (a desativada não conta para o teto). */
export function oabsAtivas(lista) {
  return (Array.isArray(lista) ? lista : []).filter((o) => o && o.ativa !== false).length;
}

/** Erro do teto de OABs: o mesmo texto do service worker (rotinas.js, mudarOab). */
export function erroLimiteOabs(max = MAX_OABS) {
  return `O limite é de ${max} inscrições ativas. Remova ou desative uma para adicionar outra.`;
}

/**
 * Acrescenta uma OAB à lista respeitando duplicidade e teto. O teto conta só as ativas, como o
 * service worker e o Telegram. Devolve { ok, lista } ou { ok:false, erro }.
 */
export function adicionarOabNaLista(lista, oab, uf, max = MAX_OABS) {
  const v = validarOab(oab, uf);
  if (!v.ok) return v;
  const atual = Array.isArray(lista) ? lista : [];
  if (atual.some((o) => String(o.oab) === v.oab && String(o.uf).toUpperCase() === v.uf)) {
    return { ok: false, erro: 'Esta OAB já está na lista.' };
  }
  if (oabsAtivas(atual) >= max) {
    return { ok: false, erro: erroLimiteOabs(max) };
  }
  return { ok: true, lista: atual.concat([{ oab: v.oab, uf: v.uf, ativa: true }]) };
}

/**
 * A OAB é a única ativa da lista: removê-la ou desativá-la deixaria o robô sem publicação a
 * buscar. Mesma regra do Telegram (comandos.js, ehUltimaOab) e do menu de contexto.
 */
export function ehUltimaOabAtiva(lista, o) {
  const atual = Array.isArray(lista) ? lista : [];
  const n = String(o && o.oab).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const u = String(o && o.uf).toUpperCase();
  const alvo = atual.find((x) => String(x.oab).replace(/\D/g, '').replace(/^0+(?=\d)/, '') === n &&
    String(x.uf).toUpperCase() === u);
  if (!alvo || alvo.ativa === false) return false;
  return oabsAtivas(atual) <= 1;
}

/** Explicação de por que a última OAB ativa não sai (a do Telegram, com o caminho desta página). */
export function textoUltimaOab(o) {
  return `A OAB ${o.oab}/${o.uf} é a única ativa, e sem OAB não há publicação a buscar. ` +
    'Se quer parar os avisos por um tempo, use o botão Pausar, no alto desta página.';
}

/** Código de uso único da conexão: 12 caracteres, só letras minúsculas e algarismos (cabe no /start). */
export function novoCodigo(aleatorio) {
  const alfabeto = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const fonte = aleatorio || ((n) => {
    const v = new Uint8Array(n);
    globalThis.crypto.getRandomValues(v);
    return v;
  });
  const bytes = fonte(12);
  let s = '';
  for (let i = 0; i < 12; i++) s += alfabeto[bytes[i] % alfabeto.length];
  return s;
}

export function linkBot(usuario, codigo) {
  const base = 'https://t.me/' + encodeURIComponent(String(usuario || ''));
  return codigo ? base + '?start=' + encodeURIComponent(codigo) : base;
}

/**
 * Procura, nas atualizações do Telegram, o /start com o código desta configuração, em conversa
 * privada. Um /start sem código (ou com código de outra pessoa) não conecta.
 * Devolve { achou: { chatId, nome } | null, semCodigo, maior } (maior = maior update_id visto).
 */
export function interpretarAtualizacoes(updates, codigo) {
  let achou = null;
  let semCodigo = false;
  let maior = null;
  const alvo = String(codigo || '').toLowerCase();
  for (const u of Array.isArray(updates) ? updates : []) {
    if (u && typeof u.update_id === 'number' && (maior === null || u.update_id > maior)) maior = u.update_id;
    const m = u && u.message;
    if (achou || !m || !m.chat || m.chat.type !== 'private') continue;
    const t = /^\/start(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?\s*$/.exec(String(m.text || '').trim());
    if (!t) continue;
    if (alvo && t[1] && t[1].toLowerCase() === alvo) {
      achou = { chatId: m.chat.id, nome: (m.from && m.from.first_name) || '' };
    } else {
      semCodigo = true;
    }
  }
  return { achou, semCodigo, maior };
}

/* ---------------- gravações da configuração (as mesmas da página de opções) ---------------- */

/**
 * O que a conexão do Telegram grava em config (passo 3 do assistente e "Trocar o bot"). Muda e
 * devolve c. bot = { token, nome, usuario, offset } do rascunho; achado = { chatId, nome }.
 * Bot novo: o offset da página passa a ser o do service worker, para o /start da conexão não ser
 * lido de novo. Mesmo bot de antes (bot.mesmoBot): o offset do service worker fica como está, porque
 * a página não confirmou nada no Telegram e as mensagens que chegaram enquanto ela esperava (um
 * /add, por exemplo) ainda precisam ser atendidas.
 */
export function aplicarConexao(c, bot, achado) {
  c.token = bot.token;
  c.nomeBot = bot.nome;
  c.usuarioBot = bot.usuario;
  c.chatId = achado.chatId;
  c.nomeUsuario = achado.nome || '';
  c.telegramAtivo = true;
  c.codigoConexao = null;
  if (!bot.mesmoBot) c.updateOffset = bot.offset || 0;
  delete c.conexaoEmCursoAte;
  return c;
}

/**
 * "Desligar o Telegram": sem ele, a notificação do navegador é o único canal, então ela é ligada.
 * Muda c e devolve { c, ligouNotificacoes } (true quando ela estava desligada).
 */
export function aplicarDesligarTelegram(c) {
  const ligouNotificacoes = c.notificacoesNavegador === false;
  c.telegramAtivo = false;
  c.notificacoesNavegador = true;
  delete c.conexaoEmCursoAte;
  return { c, ligouNotificacoes };
}

/** OABs do rascunho no formato de armazenamento (todas ativas). */
export function oabsDoRascunho(rascunho) {
  return ((rascunho && rascunho.oabs) || []).map((o) => ({ oab: o.oab, uf: o.uf, ativa: true }));
}

/**
 * O que o botão Concluir do assistente grava em config. Muda e devolve c.
 * @param {Object} c config atual (com o que a conexão do Telegram já gravou)
 * @param {Object} rascunho rascunho do assistente (conectado, aceiteEm)
 * @param {{horaResumo: number, notificacoesNavegador: boolean}} prefs saída de normalizarPrefs
 * @param {string} quando instante ISO da conclusão
 */
export function aplicarConclusao(c, rascunho, prefs, quando) {
  const telegramAtivo = !!(rascunho && rascunho.conectado);
  c.telegramAtivo = telegramAtivo;
  if (!telegramAtivo) { c.token = ''; c.chatId = null; c.usuarioBot = ''; c.nomeBot = ''; }
  c.notificacoesNavegador = prefs.notificacoesNavegador;
  c.horaResumo = prefs.horaResumo;
  c.aceiteTermosEm = (rascunho && rascunho.aceiteEm) || quando;
  c.pausado = false;
  c.configurado = true;
  c.configuradoEm = quando;
  delete c.rascunho;
  return c;
}

/** Preferências do passo 4: hora de 6 a 22 e ao menos um canal de aviso. */
export function normalizarPrefs(p, telegramAtivo) {
  const hora = Number(p && p.horaResumo);
  if (!Number.isInteger(hora) || hora < 6 || hora > 22) {
    return { ok: false, erro: 'Escolha uma hora do resumo diário entre 6h e 22h.' };
  }
  const notif = !!(p && p.notificacoesNavegador);
  if (!telegramAtivo && !notif) {
    return {
      ok: false,
      erro: 'Sem Telegram, o robô só consegue avisar pela notificação do navegador. Ligue as notificações ou volte e conecte o Telegram.'
    };
  }
  return { ok: true, horaResumo: hora, notificacoesNavegador: notif };
}

/* ---------------- CNJ ---------------- */

export function cnjDigitos(s) {
  return String(s == null ? '' : s).replace(/\D/g, '');
}

export function cnjFormatar(d) {
  const x = cnjDigitos(d);
  if (x.length !== 20) return String(d == null ? '' : d);
  return `${x.slice(0, 7)}-${x.slice(7, 9)}.${x.slice(9, 13)}.${x.slice(13, 14)}.${x.slice(14, 16)}.${x.slice(16, 20)}`;
}

/** Dígito verificador do CNJ: DD = 98 - ((NNNNNNN AAAA J TR OOOO 00) mod 97). */
export function cnjValido(d) {
  const x = cnjDigitos(d);
  if (x.length !== 20) return false;
  const base = BigInt(x.slice(0, 7) + x.slice(9) + '00');
  const dv = 98n - (base % 97n);
  return Number(dv) === Number(x.slice(7, 9));
}

/* ---------------- datas no fuso de São Paulo ---------------- */

function partes(data) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const o = {};
  for (const p of f.formatToParts(data)) o[p.type] = p.value;
  return o;
}

export function dataSp(instante) {
  const d = instante instanceof Date ? instante : new Date(instante);
  if (Number.isNaN(d.getTime())) return '';
  const p = partes(d);
  return `${p.year}-${p.month}-${p.day}`;
}

export function horaSp(instante) {
  const d = instante instanceof Date ? instante : new Date(instante);
  if (Number.isNaN(d.getTime())) return '';
  const p = partes(d);
  return `${p.hour}h${p.minute}`;
}

export function somarDias(dataIso, n) {
  const [a, m, d] = String(dataIso).split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** "AAAA-MM-DD" (ou ISO completo) para "DD/MM/AAAA". */
export function dataBr(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}

/** "hoje às 13h02", "ontem às 19h00" ou "em 15/12 às 07h10". */
export function descreverQuando(iso, agoraData) {
  if (!iso) return '';
  const dia = dataSp(iso);
  if (!dia) return '';
  const hoje = dataSp(agoraData);
  const hora = horaSp(iso);
  if (dia === hoje) return `hoje às ${hora}`;
  if (dia === somarDias(hoje, -1)) return `ontem às ${hora}`;
  const br = dataBr(dia);
  return `em ${br.slice(0, 5)} às ${hora}`;
}

/* ---------------- textos de situação ---------------- */

function plural(n, um, varios) {
  return n === 1 ? `1 ${um}` : `${n} ${varios}`;
}

/** Linha de situação do painel. */
export function situacaoDjen(estado, agoraData) {
  const dj = estado && estado.djen;
  if (!dj || !dj.em) {
    return { nivel: 'info', texto: 'O robô ainda não consultou o DJEN. A primeira consulta acontece em até meia hora.' };
  }
  const quando = descreverQuando(dj.em, agoraData);
  if (dj.ok === false) {
    // Situação real (última tentativa e último sucesso), sem tom de pane: falha passageira é rotina,
    // e o robô busca o período quando o DJEN voltar. "Atenção" só depois de 24 h sem contato.
    const ok = estado.ultimaDjenOk;
    if (ok && dataSp(ok) === dataSp(agoraData)) {
      return {
        nivel: 'info',
        texto: `Última consulta bem-sucedida ao DJEN ${descreverQuando(ok, agoraData)}. A última tentativa, ${quando}, ficou sem resposta; o robô tenta de novo a cada meia hora.`
      };
    }
    const desdeIso = estado.djenSemContatoDesde || dj.em;
    const desde = Date.parse(desdeIso);
    const longo = !Number.isNaN(desde) && new Date(agoraData).getTime() - desde > 24 * 60 * 60 * 1000;
    const ultimaOk = ok ? `Última consulta bem-sucedida ${descreverQuando(ok, agoraData)}.` : 'Ainda não houve consulta bem-sucedida.';
    const bloqueio = /\b403\b/.test(String(dj.erro || ''))
      ? ' O DJEN recusou a conexão (resposta 403): ele só aceita conexão vinda do Brasil. Se você usa VPN ou rede corporativa com saída no exterior, desligue ou troque de rede; sem VPN, o bloqueio costuma passar sozinho.'
      : '';
    return {
      nivel: longo ? 'erro' : 'info',
      texto: `Sem resposta do DJEN desde ${descreverQuando(desdeIso, agoraData).replace(/^em /, '')}; última tentativa ${quando}. ${ultimaOk} ` +
        `O robô continua tentando a cada meia hora e busca o período quando o DJEN voltar.${bloqueio}`
    };
  }
  if (dj.falhaEnvio) {
    const p = Number(dj.pendentes) || 0;
    const quantas = p ? plural(p, 'publicação encontrada não pôde ser avisada', 'publicações encontradas não puderam ser avisadas') : 'há publicações que não puderam ser avisadas';
    return {
      nivel: 'erro',
      texto: `O DJEN foi consultado ${quando}, mas ${quantas}. ${dj.falhaEnvio}`
    };
  }
  const n = Number(dj.novas) || 0;
  const novas = n === 0 ? 'nenhuma publicação nova' : plural(n, 'publicação nova', 'publicações novas');
  return { nivel: 'ok', texto: `Última consulta ao DJEN ${quando}: ${novas}.` };
}

/** Aviso do período que ficou fora da busca automática, ou '' se não há (ou já foi dispensado). */
export function avisoLacuna(estado) {
  const l = estado && estado.ultimaLacuna;
  if (!l || !l.de) return '';
  return `Período sem consulta: as publicações de ${dataBr(l.de)} a ${dataBr(l.ate)} ficaram fora da busca ` +
    'automática (o robô recupera no máximo os últimos 30 dias). Confira esse período direto no DJEN.';
}

/** Resultado do teste de OAB (passo 2). */
export function resumoTeste(total, parcial, oab, uf) {
  if (!total) {
    return `A consulta funcionou, mas não há publicações em nome da OAB ${oab}/${uf} nos últimos 30 dias. ` +
      'Confira se número e UF estão certos; se estiverem, pode adicionar.';
  }
  return `Encontrei ${plural(total, 'publicação', 'publicações')} nos últimos 30 dias` +
    (parcial ? ' (a lista pode estar incompleta)' : '') + (total === 1 ? ':' : '. As mais recentes:');
}

/** Três mais recentes, já formatadas para exibição. */
export function amostraRecentes(itens, quantas = 3) {
  return (Array.isArray(itens) ? itens : [])
    .slice()
    .sort((a, b) => String(b.dataDisponibilizacao).localeCompare(String(a.dataDisponibilizacao)))
    .slice(0, quantas)
    .map((p) => [dataBr(p.dataDisponibilizacao), p.tribunal || '', p.processo || '', p.tipo || '']
      .filter(Boolean).join(SEP));
}


/** Aviso do passo 4 sobre a primeira consulta. */
export function avisoPrimeiraConsulta(totalTeste) {
  const base = 'Na primeira consulta, o robô busca os últimos 7 dias e avisa de uma vez tudo o que encontrar, ' +
    'uma mensagem por publicação.';
  if (!totalTeste) return base;
  return base + ` O teste da sua OAB achou ${plural(totalTeste, 'publicação', 'publicações')} em 30 dias, ` +
    'então espere algo dessa ordem ou menos.';
}

/**
 * Processo acompanhado, no formato único do painel e das configurações:
 *   titulo  apelido, ou o número quando não há apelido;
 *   meta    [número (se houver apelido), tribunal], para a linha de baixo, unidas por SEP;
 *   detalhe a última publicação no DJEN (a fonte dos avisos, desde a 1.1.0) e, depois, o último
 *           andamento do DataJud com a data dos dados do tribunal, ou a situação do DataJud;
 *   djen    só a parte do DJEN; datajud só a parte do DataJud;
 *   nome    apelido com o número entre parênteses, para as frases de confirmação.
 */
export function descreverProcesso(p) {
  const numero = cnjFormatar(p.digitos);
  const nome = p.apelido ? `${p.apelido} (${numero})` : numero;
  const titulo = p.apelido || numero;
  const meta = [p.apelido ? numero : '', p.tribunal || ''].filter(Boolean);
  let djen;
  if (p.djenUltima && p.djenUltima.data) {
    djen = `Última publicação no DJEN: ${dataBr(p.djenUltima.data)}${p.djenUltima.tipo ? ` (${p.djenUltima.tipo})` : ''}.`;
  } else if (p.djenSemeadoEm) {
    djen = 'Sem publicação no DJEN ainda.';
  } else {
    djen = 'Publicações no DJEN: aguardando a primeira consulta.';
  }
  let datajud;
  const situacao = String(p.situacao || '').trim();
  const situacaoEspecial = situacao && situacao !== 'OK' && !/^aguardando/i.test(situacao);
  if (p.ultimaDescricao) {
    datajud = `No DataJud: ${String(p.ultimaDescricao).trim().replace(/\.+$/, '')}`;
    if (p.ultimaVista) datajud += ` em ${dataBr(p.ultimaVista)}`;
    if (p.ultimaCarga) datajud += ` (dados do tribunal de ${dataBr(p.ultimaCarga)})`;
    datajud += '.';
    if (situacaoEspecial) datajud += ` ${situacao}`;
  } else if (situacaoEspecial) {
    datajud = situacao;
  } else if (/aguardando/i.test(situacao) || !p.ultimaConsulta) {
    datajud = 'DataJud: aguardando a primeira consulta.';
  } else {
    datajud = 'Sem andamento no DataJud ainda.';
  }
  return { nome, titulo, meta, detalhe: `${djen} ${datajud}`, djen, datajud };
}

/** Quebra uma linha digitada ("0000000-00... apelido") em CNJ e apelido. */
export function separarCnjEApelido(texto) {
  const t = String(texto || '').trim();
  const m = /(\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4})/.exec(t);
  if (!m) return { cnj: '', apelido: t };
  const resto = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).trim().replace(/\s+/g, ' ');
  return { cnj: cnjDigitos(m[1]), apelido: resto.slice(0, 60) };
}
