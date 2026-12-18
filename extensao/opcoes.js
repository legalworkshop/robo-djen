// Página de opções: assistente da primeira vez e configurações depois.
// Lê o armazenamento por armazem.js, mas não grava config nem oabs direto: manda ao service worker
// só o que mudou (mudarConfig, mudarOab, gravarOabs), porque a fila de gravação do armazem.js vale
// só dentro de cada contexto, e a página e o service worker gravariam a mesma chave ao mesmo tempo.
import { agora } from './lib/util.js';
import * as armazem from './lib/armazem.js';
import * as telegram from './lib/telegram.js';
import * as djen from './lib/djen.js';
import * as mensagens from './lib/mensagens.js';
import * as T from './telas-util.js';

const TOTAL_PASSOS = 5;
const ESPERA_MAX_MS = 180000;
const INTERVALO_MS = 3000;

const $ = (id) => document.getElementById(id);

let rascunho = {};
let passo = 1;
let sondagem = { ativa: false, inicio: 0, timer: null, pausouComandos: false };
let testeAtual = null;
let modo = 'assistente';

/* ---------------- utilidades de tela ---------------- */

function msg(id, texto) {
  const e = $(id);
  if (!e) return;
  e.textContent = texto || '';
  e.hidden = !texto;
}

function bloco(id, visivel) {
  const e = $(id);
  if (e) e.hidden = !visivel;
}

async function ocupado(botao, textoOcupado, tarefa) {
  const original = botao.textContent;
  botao.disabled = true;
  if (textoOcupado) botao.textContent = textoOcupado;
  try {
    return await tarefa();
  } finally {
    botao.textContent = original;
    botao.disabled = false;
  }
}

function linhasEm(alvo, linhas) {
  alvo.textContent = '';
  for (const l of linhas) {
    const p = document.createElement('p');
    p.className = 'linha-resumo';
    p.style.margin = '0 0 4px 0';
    p.textContent = l;
    alvo.appendChild(p);
  }
}

/**
 * Preenche el com partes de texto. Parte string vira texto; parte { cmd } vira o comando que o
 * advogado copia, destacado e selecionável de uma vez (classe cmd).
 */
function comComandos(el, partes) {
  el.textContent = '';
  for (const parte of partes) {
    if (typeof parte === 'string') { el.appendChild(document.createTextNode(parte)); continue; }
    const s = document.createElement('span');
    s.className = 'cmd';
    s.textContent = parte.cmd;
    el.appendChild(s);
  }
  return el;
}

function preencherUfs(sel) {
  while (sel.options.length > 1) sel.remove(1);
  for (const u of T.UFS) {
    const o = document.createElement('option');
    o.value = u;
    o.textContent = u;
    sel.appendChild(o);
  }
}

function preencherHoras(sel, escolhida) {
  sel.textContent = '';
  for (let h = 6; h <= 22; h++) {
    const o = document.createElement('option');
    o.value = String(h);
    o.textContent = (h < 10 ? '0' : '') + h + 'h';
    if (h === escolhida) o.selected = true;
    sel.appendChild(o);
  }
}

async function enviarAoRobo(mensagem) {
  try {
    const r = await chrome.runtime.sendMessage(mensagem);
    return r || { ok: false, erro: 'O robô não respondeu. Feche esta aba e abra de novo; se repetir, reinicie o navegador.' };
  } catch (e) {
    return { ok: false, erro: 'Não consegui falar com o robô. Feche esta aba e abra de novo; se repetir, reinicie o navegador.' };
  }
}

/* ---------------- armazenamento ---------------- */

async function lerConfig() {
  const c = await armazem.ler('config');
  return c && typeof c === 'object' ? c : {};
}

/**
 * Aplica fn numa cópia da config, calcula o que mudou e manda só isso ao service worker, que é
 * quem grava. Se ele não responder, grava aqui mesmo, também só os campos mudados.
 * Devolve a config gravada.
 */
async function mudarConfig(fn) {
  const atual = await lerConfig();
  const novo = JSON.parse(JSON.stringify(atual));
  fn(novo);
  const definir = {};
  const remover = [];
  for (const k of Object.keys(novo)) {
    if (novo[k] === undefined) { if (k in atual) remover.push(k); continue; }
    if (JSON.stringify(novo[k]) !== JSON.stringify(atual[k])) definir[k] = novo[k];
  }
  for (const k of Object.keys(atual)) if (!(k in novo)) remover.push(k);
  if (!Object.keys(definir).length && !remover.length) return novo;
  const r = await enviarAoRobo({ tipo: 'mudarConfig', definir, remover });
  if (!r || r.ok !== true) {
    await armazem.atualizar('config', (c) => {
      const base = c && typeof c === 'object' ? c : {};
      Object.assign(base, definir);
      for (const k of remover) delete base[k];
      return base;
    });
  }
  return lerConfig();
}

async function salvarRascunho(parcial) {
  rascunho = Object.assign({}, rascunho, parcial);
  await mudarConfig((c) => { c.rascunho = Object.assign({}, c.rascunho, parcial); });
}

/* ---------------- lista de OABs (assistente e configurações) ---------------- */

/**
 * Desenha a lista de OABs. acoes: { remover(o), ativar(o, valor) }; sem ativar, não mostra a
 * caixa "Consultar".
 */
function desenharOabs(alvo, lista, acoes) {
  alvo.textContent = '';
  if (!lista.length) {
    const s = document.createElement('span');
    s.className = 'suave';
    s.textContent = 'Nenhuma ainda.';
    alvo.appendChild(s);
    return;
  }
  lista.forEach((o) => {
    const linha = document.createElement('div');
    linha.className = 'chip';
    const t = document.createElement('span');
    t.textContent = `OAB ${o.oab}/${o.uf}`;
    linha.appendChild(t);
    const caixa = document.createElement('div');
    caixa.className = 'acoes';
    if (acoes.ativar) {
      const l = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = o.ativa !== false;
      cb.addEventListener('change', () => { acoes.ativar(o, cb.checked); });
      l.appendChild(cb);
      l.appendChild(document.createTextNode(' Consultar'));
      caixa.appendChild(l);
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'secundario';
    b.textContent = 'Remover';
    b.addEventListener('click', () => { acoes.remover(o); });
    caixa.appendChild(b);
    linha.appendChild(caixa);
    alvo.appendChild(linha);
  });
}

/* ---------------- bloco do Telegram ---------------- */

function descreverFalhaDoTelegram(r) {
  const semRede = r && r.status && r.status !== 401 && r.status !== 404;
  return semRede || (r && !r.status)
    ? 'Não consegui falar com o Telegram agora. Confira a internet, aguarde um minuto e clique em Verificar de novo.'
    : 'O Telegram não reconheceu este token. Volte à conversa com o BotFather, copie o token de novo (a linha inteira) e cole aqui.';
}

function pararSondagem() {
  const tinhaPausa = sondagem.pausouComandos;
  sondagem.ativa = false;
  sondagem.pausouComandos = false;
  if (sondagem.timer) { clearTimeout(sondagem.timer); sondagem.timer = null; }
  // Libera a rotina de comandos do service worker, pausada enquanto a página esperava o /start.
  if (tinhaPausa) mudarConfig((c) => { delete c.conexaoEmCursoAte; }).catch(() => {});
}

function mostrarConexao() {
  const bot = rascunho.bot;
  if (!bot) { bloco('conectar', false); return; }
  bloco('conectar', true);
  $('linkBot').href = T.linkBot(bot.usuario, bot.codigo);
  comComandos($('textoCodigo'), bot.codigo
    ? ['Se o Telegram não enviar sozinho, mande ao bot esta mensagem: ', { cmd: '/start ' + bot.codigo }]
    : []);
  bloco('btnTentarDeNovo', false);
  msg('erroConexao', '');
  if (rascunho.conectado) {
    bloco('aguardando', false);
    msg('okConexao', 'Telegram conectado.');
    return;
  }
  msg('okConexao', '');
  bloco('aguardando', true);
  $('textoAguardando').textContent = 'Esperando você tocar em Iniciar no Telegram.';
  iniciarSondagem().catch(() => {});
}

async function iniciarSondagem() {
  // Só para o temporizador: a pausa dos comandos, se houver, é renovada logo abaixo.
  sondagem.ativa = false;
  if (sondagem.timer) { clearTimeout(sondagem.timer); sondagem.timer = null; }
  sondagem.ativa = true;
  sondagem.inicio = Date.now();
  const bot = rascunho.bot;
  if (bot && bot.mesmoBot) {
    // Mesmo bot que o service worker já lê: a rotina de comandos fica parada enquanto a página
    // espera o /start, senão ela confirmaria o /start no Telegram antes de a página o ver.
    sondagem.pausouComandos = true;
    const ate = new Date(agora().getTime() + ESPERA_MAX_MS + 60000).toISOString();
    try { await mudarConfig((c) => { c.conexaoEmCursoAte = ate; }); } catch (e) { /* segue */ }
  }
  if (sondagem.ativa) sondagem.timer = setTimeout(verificarStart, 0);
}

async function verificarStart() {
  if (!sondagem.ativa) return;
  if (Date.now() - sondagem.inicio > ESPERA_MAX_MS) {
    pararSondagem();
    bloco('aguardando', false);
    msg('erroConexao', 'Passaram 3 minutos e o /start não chegou. Abra o bot, toque em Iniciar e clique em "Tentar de novo".');
    bloco('btnTentarDeNovo', true);
    return;
  }
  const bot = rascunho.bot;
  let achou = false;
  try {
    // Mesmo bot: lê a partir do offset que o service worker já confirmou e não avança nada. Passar
    // um offset maior ao Telegram descartaria as mensagens que o advogado mandou nesse meio tempo
    // (um /add, por exemplo), que o service worker ainda precisa atender.
    const offset = bot.mesmoBot ? (Number((await lerConfig()).updateOffset) || 0) : (bot.offset || 0);
    const lido = await telegram.lerAtualizacoes(bot.token, offset);
    if (!sondagem.ativa) return;
    if (!lido || !lido.ok) {
      $('textoAguardando').textContent = 'Ainda esperando. O Telegram não respondeu desta vez; sigo tentando.';
    } else {
      const r = T.interpretarAtualizacoes(lido.updates, bot.codigo);
      if (r.maior !== null && !bot.mesmoBot) {
        bot.offset = r.maior + 1;
        await salvarRascunho({ bot });
      }
      if (r.semCodigo && !r.achou) {
        $('textoAguardando').textContent = 'Chegou um /start sem o código desta configuração. Use o botão "Abrir meu bot", que já leva o código, e toque em Iniciar.';
      }
      if (r.achou) {
        achou = true;
        await confirmarConexao(r.achou);
      }
    }
  } catch (e) {
    if (!sondagem.ativa) return;
    $('textoAguardando').textContent = 'Ainda esperando. Houve uma falha de rede; sigo tentando.';
  }
  if (achou || !sondagem.ativa) return;
  sondagem.timer = setTimeout(verificarStart, INTERVALO_MS);
}

/** O /start certo chegou: grava o bot na configuração e libera o botão de continuar. */
async function confirmarConexao(achado) {
  sondagem.pausouComandos = false; // aplicarConexao já tira a pausa dos comandos
  pararSondagem();
  const bot = rascunho.bot;
  await mudarConfig((c) => { T.aplicarConexao(c, bot, achado); });
  await salvarRascunho({ conectado: true, semTelegram: false });
  bloco('aguardando', false);
  msg('okConexao', 'Conectado' + (achado.nome ? ', ' + achado.nome : '') + '. Pode continuar.');
  atualizarBotoesPasso3();
  if (modo === 'configuracoes') {
    await mudarConfig((c) => { delete c.rascunho; });
    rascunho = {};
    bloco('blocoTelegram', false);
    await desenharConfiguracoes();
  }
}

async function verificarToken() {
  msg('erroToken', ''); msg('okToken', '');
  const f = T.validarFormatoToken($('token').value);
  if (!f.ok) { msg('erroToken', f.erro); return; }
  await ocupado($('btnVerificar'), 'Verificando...', async () => {
    const me = await telegram.getMe(f.token);
    if (!me || !me.ok) { msg('erroToken', descreverFalhaDoTelegram(me)); return; }
    const bot = me.result || {};
    if (!bot.is_bot || !bot.username) {
      msg('erroToken', 'Este token não é de um bot. Crie o bot no @BotFather e use o token que ele enviar.');
      return;
    }
    // Bot com webhook ativo não entrega mensagens ao robô: desliga.
    try { await telegram.deleteWebhook(f.token); } catch (e) { /* segue */ }
    const atual = await lerConfig();
    const novo = {
      token: f.token,
      nome: bot.first_name || bot.username,
      usuario: bot.username,
      codigo: T.novoCodigo(),
      offset: 0,
      mesmoBot: !!(atual.configurado && atual.token && atual.token === f.token)
    };
    await salvarRascunho({ bot: novo, conectado: false, semTelegram: false });
    $('token').value = '';
    msg('okToken', `Bot encontrado: ${novo.nome} (@${novo.usuario}). O token fica guardado só neste computador. ` +
      'Não use este mesmo bot no Robô DJEN de outro computador: as duas cópias disputariam as mensagens.');
    mostrarConexao();
    atualizarBotoesPasso3();
  });
}

function atualizarBotoesPasso3() {
  $('btn3Seguir').disabled = !rascunho.conectado;
}

function prepararBlocoTelegram() {
  $('mostrarToken').addEventListener('change', () => {
    $('token').type = $('mostrarToken').checked ? 'text' : 'password';
  });
  $('btnVerificar').addEventListener('click', verificarToken);
  $('btnTentarDeNovo').addEventListener('click', () => {
    const bot = rascunho.bot;
    if (bot) { bot.codigo = T.novoCodigo(); salvarRascunho({ bot }); }
    mostrarConexao();
  });
}

/* ---------------- assistente ---------------- */

function irPara(n) {
  pararSondagem();
  passo = n;
  for (let i = 1; i <= TOTAL_PASSOS; i++) bloco('passo' + i, i === n);
  $('rotuloProgresso').textContent = `Passo ${n} de ${TOTAL_PASSOS}`;
  $('barraProgresso').style.width = Math.round((n / TOTAL_PASSOS) * 100) + '%';
  msg('erroGeral', '');
  window.scrollTo(0, 0);
  if (n === 3) {
    $('ancoraTelegram3').appendChild($('blocoTelegram'));
    bloco('blocoTelegram', true);
    msg('erro3', '');
    atualizarBotoesPasso3();
    mostrarConexao();
  }
  if (n === 4) montarPasso4();
  if (n === 5) montarResumo5();
  if (rascunho.passo !== n) salvarRascunho({ passo: n });
}

function desenharOabsPasso2() {
  const lista = rascunho.oabs || [];
  desenharOabs($('listaOabs2'), lista, {
    remover: async (o) => {
      await salvarRascunho({ oabs: lista.filter((x) => !(x.oab === o.oab && x.uf === o.uf)) });
      desenharOabsPasso2();
    }
  });
  $('btn2Seguir').disabled = lista.length === 0;
}

async function testarOab() {
  msg('erro2', '');
  bloco('resultado2', false);
  testeAtual = null;
  const v = T.validarOab($('oab').value, $('uf').value);
  if (!v.ok) { msg('erro2', v.erro); return; }
  await ocupado($('btn2Testar'), 'Consultando...', async () => {
    bloco('buscando2', true);
    const hoje = T.dataSp(agora());
    let r;
    try {
      r = await djen.buscarPorOab(v.oab, v.uf, T.somarDias(hoje, -30), hoje);
    } catch (e) {
      r = { ok: false, erro: String(e && e.message ? e.message : e) };
    }
    bloco('buscando2', false);
    if (!r || !r.ok) {
      const bloqueio = r && /403|recus|bloque/i.test(String(r.erro) + ' ' + (r.status || ''));
      msg('erro2', 'Não consegui consultar o DJEN agora' + (r && r.erro ? ` (${r.erro})` : '') + '. ' +
        (bloqueio
          ? 'O DJEN costuma recusar consultas feitas fora do Brasil ou por VPN: desligue a VPN, confira se está em rede brasileira e tente de novo.'
          : 'O serviço do CNJ às vezes fica fora do ar. Confira a internet e tente de novo em alguns minutos.'));
      return;
    }
    const itens = r.itens || [];
    testeAtual = { oab: v.oab, uf: v.uf, total: itens.length };
    $('resumo2').textContent = T.resumoTeste(itens.length, !!r.parcial, v.oab, v.uf);
    const ul = $('amostra2');
    ul.textContent = '';
    for (const linha of T.amostraRecentes(itens)) {
      const li = document.createElement('li');
      li.textContent = linha;
      ul.appendChild(li);
    }
    $('btn2Adicionar').disabled = (rascunho.oabs || []).length >= T.MAX_OABS;
    bloco('resultado2', true);
  });
}

async function adicionarOabTestada() {
  const t = testeAtual;
  if (!t) return;
  const r = T.adicionarOabNaLista(rascunho.oabs || [], t.oab, t.uf);
  if (!r.ok) { msg('erro2', r.erro); return; }
  const totalTeste = (rascunho.totalTeste || 0) + t.total;
  await salvarRascunho({ oabs: r.lista, totalTeste });
  desenharOabsPasso2();
  bloco('resultado2', false);
  $('oab').value = '';
  $('uf').value = '';
  testeAtual = null;
}

function montarPasso4() {
  const c = rascunho;
  preencherHoras($('hora4'), c.horaResumo || 8);
  $('notif4').checked = c.notificacoesNavegador !== false;
  $('aviso4').textContent = T.avisoPrimeiraConsulta(c.totalTeste || 0);
  msg('erro4', '');
}

function lerPrefs4() {
  return T.normalizarPrefs({
    horaResumo: $('hora4').value,
    notificacoesNavegador: $('notif4').checked
  }, !!rascunho.conectado);
}

function montarResumo5() {
  const c = rascunho;
  const pares = [
    ['OABs', (c.oabs || []).map((o) => `${o.oab}/${o.uf}`).join(', ')],
    ['Telegram', c.conectado && c.bot ? `@${c.bot.usuario}` : 'sem Telegram (só notificação do navegador)'],
    ['Resumo diário', String(c.horaResumo || 8).padStart(2, '0') + 'h'],
    ['Notificação do navegador', c.notificacoesNavegador !== false ? 'ligada' : 'desligada']
  ];
  const alvo = $('resumo5');
  alvo.textContent = '';
  for (const [rotulo, valor] of pares) {
    const p = document.createElement('p');
    p.className = 'linha-resumo';
    const r = document.createElement('span');
    r.className = 'rotulo-resumo';
    r.textContent = rotulo + ': ';
    const v = document.createElement('span');
    v.className = 'valor-resumo';
    v.textContent = valor;
    p.appendChild(r);
    p.appendChild(v);
    alvo.appendChild(p);
  }
  msg('erro5', '');
}

async function instalarAlarmes() {
  // Quem cuida dos alarmes é o service worker; se ele não responder, a página instala direto.
  const r = await enviarAoRobo({ tipo: 'instalarAlarmes' });
  if (r && r.ok) return;
  try {
    const rotinas = await import('./lib/rotinas.js');
    await rotinas.instalarAlarmes();
  } catch (e) { /* o service worker recria os alarmes que faltarem ao reiniciar (garantirAlarmes) */ }
}

async function concluir() {
  msg('erro5', '');
  await ocupado($('btn5Concluir'), 'Ativando...', async () => {
    const prefs = lerPrefsDoRascunho();
    if (!prefs.ok) { msg('erro5', prefs.erro); return; }
    if (!(rascunho.oabs || []).length) { msg('erro5', 'Falta cadastrar a OAB. Volte ao passo 2.'); return; }
    const telegramAtivo = !!rascunho.conectado;
    const quando = agora().toISOString();
    const oabs = T.oabsDoRascunho(rascunho);
    const g = await enviarAoRobo({ tipo: 'gravarOabs', lista: oabs });
    if (!g || g.ok !== true) await armazem.gravar('oabs', oabs); // service worker sem resposta: grava daqui
    await mudarConfig((c) => { T.aplicarConclusao(c, rascunho, prefs, quando); });
    await instalarAlarmes();
    let avisoBoasVindas = '';
    if (telegramAtivo) {
      try {
        const c = await lerConfig();
        const r = await telegram.enviar(mensagens.msgBoasVindas(c.nomeUsuario || ''), { token: c.token, chatId: c.chatId });
        if (r && r.ok === false) avisoBoasVindas = 'A mensagem de boas-vindas não chegou ao Telegram, mas o robô está ativo.';
        else await telegram.enviar(mensagens.msgAjuda(), { token: c.token, chatId: c.chatId });
      } catch (e) {
        avisoBoasVindas = 'A mensagem de boas-vindas não chegou ao Telegram, mas o robô está ativo.';
      }
    }
    // A primeira consulta pode demorar: não trava a tela esperando.
    enviarAoRobo({ tipo: 'consultarAgora' });
    bloco('antes5', false);
    bloco('depois5', true);
    const lista = $('lista-depois5');
    lista.textContent = '';
    const itens = telegramAtivo
      ? [
        [`Os avisos chegam no Telegram, na conversa com @${(rascunho.bot && rascunho.bot.usuario) || 'o seu bot'}.`],
        ['Para acompanhar um processo, mande o número dele ao bot, do jeito que estiver, com ou sem pontos. O bot pergunta o resto.'],
        ['Envie ', { cmd: '/menu' }, ' ao bot para ver tudo o que ele faz, com botões.'],
        ['Em qualquer página, você também pode selecionar um número de processo ou de OAB, clicar com o botão direito e escolher "Acompanhar no Robô DJEN".']
      ]
      : [
        ['Os avisos saem como notificação do navegador. Clique na notificação para abrir a certidão.'],
        ['Para acompanhar um processo, use o ícone do Robô DJEN na barra do navegador.'],
        ['Em qualquer página, você também pode selecionar um número de processo ou de OAB, clicar com o botão direito e escolher "Acompanhar no Robô DJEN".']
      ];
    itens.push(['Mantenha o navegador aberto no expediente: é ele que consulta o DJEN.']);
    if (avisoBoasVindas) itens.push([avisoBoasVindas]);
    for (const partes of itens) lista.appendChild(comComandos(document.createElement('li'), partes));
  });
}

function lerPrefsDoRascunho() {
  return T.normalizarPrefs({
    horaResumo: rascunho.horaResumo || 8,
    notificacoesNavegador: rascunho.notificacoesNavegador !== false
  }, !!rascunho.conectado);
}

function prepararAssistente() {
  preencherUfs($('uf'));
  for (const e of document.querySelectorAll('.maxOabs')) e.textContent = String(T.MAX_OABS);

  $('aceite').addEventListener('change', () => { $('btn1Seguir').disabled = !$('aceite').checked; });
  $('btn1Seguir').addEventListener('click', async () => {
    await salvarRascunho({ aceite: true, aceiteEm: agora().toISOString() });
    irPara(2);
  });

  $('btn2Testar').addEventListener('click', testarOab);
  $('btn2Adicionar').addEventListener('click', adicionarOabTestada);
  $('btn2Voltar').addEventListener('click', () => irPara(1));
  $('btn2Seguir').addEventListener('click', () => irPara(3));

  $('btn3Voltar').addEventListener('click', () => irPara(2));
  $('btn3Seguir').addEventListener('click', () => irPara(4));
  $('btn3SemTelegram').addEventListener('click', async () => {
    await salvarRascunho({ conectado: false, semTelegram: true });
    irPara(4);
  });

  $('btn4Voltar').addEventListener('click', async () => {
    await salvarRascunho({ horaResumo: Number($('hora4').value), notificacoesNavegador: $('notif4').checked });
    irPara(3);
  });
  $('btn4Seguir').addEventListener('click', async () => {
    const p = lerPrefs4();
    if (!p.ok) { msg('erro4', p.erro); return; }
    await salvarRascunho({ horaResumo: p.horaResumo, notificacoesNavegador: p.notificacoesNavegador });
    irPara(5);
  });

  $('btn5Voltar').addEventListener('click', () => irPara(4));
  $('btn5Concluir').addEventListener('click', concluir);
  $('btn5Config').addEventListener('click', () => iniciar());
}

async function mostrarAssistente(config) {
  modo = 'assistente';
  bloco('configuracoes', false);
  bloco('assistente', true);
  rascunho = config.rascunho && typeof config.rascunho === 'object' ? config.rascunho : {};
  desenharOabsPasso2();
  if (rascunho.aceite) { $('aceite').checked = true; $('btn1Seguir').disabled = false; }
  let n = Number(rascunho.passo) || 1;
  if (n > 1 && !rascunho.aceite) n = 1;
  if (n > 2 && !(rascunho.oabs || []).length) n = 2;
  if (n > 5) n = 5;
  irPara(n);
}

/* ---------------- configurações ---------------- */

function textoPausa(config) {
  return config.pausado
    ? 'O robô está pausado: nada é enviado, nem o resumo diário. Os comandos do Telegram continuam respondendo, para você poder usar /retomar.'
    : 'O robô está ativo. Pausar interrompe os avisos e o resumo diário até você retomar.';
}

async function desenharConfiguracoes() {
  const config = await lerConfig();
  const oabs = await armazem.ler('oabs');
  const estado = await armazem.ler('estado');
  const sit = T.situacaoDjen(estado, agora());
  const linhasSit = [sit.texto, config.pausado ? 'Situação do robô: pausado.' : 'Situação do robô: ativo.'];
  const lacuna = T.avisoLacuna(estado);
  if (lacuna) linhasSit.push(lacuna + ' Para dispensar este aviso, use o painel do ícone do robô.');
  linhasEm($('situacaoCfg'), linhasSit);
  $('textoPausa').textContent = textoPausa(config);
  $('btnPausar').textContent = config.pausado ? 'Retomar' : 'Pausar';

  // Por operação, e não pela lista inteira: um /addoab feito pelo Telegram enquanto esta página
  // estava aberta não se perde.
  const mudarOab = async (operacao, o, ativa) => {
    msg('erroOabCfg', '');
    // Mesma regra do Telegram: a última OAB ativa não sai nem é desativada.
    if ((operacao === 'remover' || (operacao === 'ativar' && ativa === false)) &&
        T.ehUltimaOabAtiva(await armazem.ler('oabs'), o)) {
      await desenharConfiguracoes();
      msg('erroOabCfg', T.textoUltimaOab(o));
      return;
    }
    const r = await enviarAoRobo({ tipo: 'mudarOab', operacao, oab: o.oab, uf: o.uf, ativa });
    if (r.ok === false) msg('erroOabCfg', r.erro || 'Não consegui mudar a lista de OABs. Tente de novo.');
    await desenharConfiguracoes();
  };
  desenharOabs($('listaOabsCfg'), oabs.map((o) => Object.assign({}, o)), {
    remover: (o) => mudarOab('remover', o),
    ativar: (o, valor) => mudarOab('ativar', o, valor)
  });

  const ativo = config.telegramAtivo && config.token && config.chatId;
  $('textoTelegramCfg').textContent = ativo
    ? `Conectado ao bot @${config.usuarioBot || '?'}.`
    : 'Telegram desligado. Os avisos saem só como notificação do navegador e os comandos por Telegram não funcionam.';
  $('btnDesligarTelegram').hidden = !ativo;
  $('btnTrocarBot').textContent = ativo ? 'Trocar o bot' : 'Conectar o Telegram';

  preencherHoras($('horaCfg'), Number(config.horaResumo) || 8);
  $('notifCfg').checked = config.notificacoesNavegador !== false;

  await desenharProcessosCfg();
}

/* ---------------- processos acompanhados (configurações) ---------------- */

// A lista vem do service worker (mensagem "estado"), que é quem grava os processos; sem resposta
// dele, lê o armazenamento direto. Adicionar e remover vão sempre pelo service worker, com as mesmas
// mensagens do painel do ícone, para que o Telegram e esta página vejam a mesma lista.
async function lerProcessos() {
  const r = await enviarAoRobo({ tipo: 'estado' });
  let lista = r && r.ok !== false && Array.isArray(r.processos) ? r.processos : null;
  if (!lista) {
    try { lista = await armazem.ler('processos'); } catch (e) { lista = []; }
  }
  return (Array.isArray(lista) ? lista : []).filter((p) => p && p.digitos && p.ativo !== false);
}

function elemento(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto !== undefined) e.textContent = texto;
  return e;
}

function nomeDoProcesso(p) {
  const numero = T.cnjFormatar(p.digitos);
  return p.apelido ? `${numero} (${p.apelido})` : numero;
}

function itemProcessoCfg(p) {
  const li = elemento('li');
  const d = T.descreverProcesso(p);
  li.appendChild(elemento('div', 'proc-nome', d.titulo));
  if (d.meta.length) li.appendChild(elemento('div', 'proc-meta', d.meta.join(T.SEP)));
  li.appendChild(elemento('p', 'proc-detalhe', d.detalhe));

  const acao = elemento('div', 'proc-acao');
  const botao = elemento('button', 'secundario', 'Parar de acompanhar');
  botao.type = 'button';
  botao.addEventListener('click', () => pedirConfirmacaoRemocao(li, p, botao));
  acao.appendChild(botao);
  li.appendChild(acao);
  return li;
}

/** Confirmação dentro da própria linha (sem alert): diz o que deixa de acontecer e pede o sim. */
function pedirConfirmacaoRemocao(li, p, botao) {
  if (li.querySelector('.proc-confirma')) return;
  msg('erroProcessoCfg', ''); msg('okProcessoCfg', '');
  botao.disabled = true;
  const caixa = elemento('div', 'proc-confirma');
  caixa.appendChild(elemento('p', null,
    `Parar de acompanhar ${nomeDoProcesso(p)}? O histórico de andamentos dele deixa de ser consultado.`));
  const acoes = elemento('div', 'acoes');
  const sim = elemento('button', 'perigo', 'Sim, parar');
  sim.type = 'button';
  const nao = elemento('button', 'secundario', 'Não');
  nao.type = 'button';
  nao.addEventListener('click', () => { caixa.remove(); botao.disabled = false; botao.focus(); });
  sim.addEventListener('click', async () => {
    sim.disabled = true; nao.disabled = true;
    const r = await enviarAoRobo({ tipo: 'removerProcesso', cnj: p.digitos });
    if (r.ok === false) {
      msg('erroProcessoCfg', r.erro || 'Não consegui tirar o processo da lista. Tente de novo.');
      caixa.remove(); botao.disabled = false;
      return;
    }
    await desenharProcessosCfg();
    msg('okProcessoCfg', `O robô parou de acompanhar ${nomeDoProcesso(p)}.`);
  });
  acoes.appendChild(sim);
  acoes.appendChild(nao);
  caixa.appendChild(acoes);
  li.appendChild(caixa);
  sim.focus();
}

async function desenharProcessosCfg() {
  const alvo = $('listaProcessosCfg');
  const lista = await lerProcessos();
  alvo.textContent = '';
  if (!lista.length) {
    alvo.appendChild(elemento('li', 'vazio', 'Nenhum processo acompanhado ainda. Cole o número abaixo para começar.'));
    return;
  }
  for (const p of lista) alvo.appendChild(itemProcessoCfg(p));
}

async function adicionarProcessoCfg() {
  msg('erroProcessoCfg', ''); msg('okProcessoCfg', '');
  const campo = $('cnjCfg').value;
  let { cnj, apelido: resto } = T.separarCnjEApelido(campo);
  if (!cnj && T.cnjDigitos(campo).length === 20) { cnj = T.cnjDigitos(campo); resto = ''; }
  const apelido = ($('apelidoCfg').value || '').trim() || resto;
  if (!cnj) {
    const n = T.cnjDigitos(campo).length;
    msg('erroProcessoCfg', n
      ? `Encontrei ${n} ${n === 1 ? 'dígito' : 'dígitos'}, e o número do processo tem 20. Confira se copiou o número inteiro.`
      : 'Não achei um número de processo. Cole o número inteiro, com ou sem pontos e traço.');
    return;
  }
  if (!T.cnjValido(cnj)) {
    msg('erroProcessoCfg', 'Este número de processo não confere (o dígito verificador está errado). Copie de novo do processo e cole aqui.');
    return;
  }
  await ocupado($('btnAddProcessoCfg'), 'Consultando...', async () => {
    bloco('buscandoProcessoCfg', true);
    let r;
    try {
      r = await enviarAoRobo({ tipo: 'adicionarProcesso', cnj, apelido });
    } finally {
      bloco('buscandoProcessoCfg', false);
    }
    if (r.ok === false) { msg('erroProcessoCfg', r.erro || 'Não consegui adicionar o processo. Tente de novo em alguns minutos.'); return; }
    msg('okProcessoCfg', r.mensagem || 'Processo adicionado. O andamento aparece depois da primeira consulta ao DataJud.');
    $('cnjCfg').value = '';
    $('apelidoCfg').value = '';
    await desenharProcessosCfg();
  });
}

function prepararConfiguracoes() {
  preencherUfs($('ufCfg'));

  $('btnAddOabCfg').addEventListener('click', async () => {
    msg('erroOabCfg', '');
    const atual = await armazem.ler('oabs');
    const r = T.adicionarOabNaLista(atual, $('oabCfg').value, $('ufCfg').value);
    if (!r.ok) { msg('erroOabCfg', r.erro); return; }
    const nova = r.lista[r.lista.length - 1];
    const g = await enviarAoRobo({ tipo: 'mudarOab', operacao: 'adicionar', oab: nova.oab, uf: nova.uf });
    if (g.ok === false) { msg('erroOabCfg', g.erro || 'Não consegui adicionar a OAB. Tente de novo.'); return; }
    $('oabCfg').value = '';
    $('ufCfg').value = '';
    await desenharConfiguracoes();
  });

  $('btnAddProcessoCfg').addEventListener('click', adicionarProcessoCfg);
  for (const id of ['cnjCfg', 'apelidoCfg']) {
    $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') adicionarProcessoCfg(); });
  }

  $('btnPausar').addEventListener('click', async () => {
    const c = await mudarConfig((x) => { x.pausado = !x.pausado; });
    await desenharConfiguracoes();
    msg('msgAcao', c.pausado ? 'Robô pausado.' : 'Robô retomado.');
  });

  $('btnTestarAgora').addEventListener('click', async () => {
    msg('msgAcao', '');
    await ocupado($('btnTestarAgora'), 'Consultando...', async () => {
      const r = await enviarAoRobo({ tipo: 'consultarAgora' });
      msg('msgAcao', r.ok === false
        ? (r.erro || 'A consulta não funcionou. Tente de novo em alguns minutos.')
        : 'Consulta feita. Veja o resultado na situação acima e no painel do ícone do robô.');
      await desenharConfiguracoes();
    });
  });

  $('btnTrocarBot').addEventListener('click', async () => {
    pararSondagem();
    rascunho = {};
    $('ancoraTelegramCfg').appendChild($('blocoTelegram'));
    bloco('blocoTelegram', true);
    msg('erroToken', ''); msg('okToken', '');
    bloco('conectar', false);
  });
  $('btnDesligarTelegram').addEventListener('click', async () => {
    pararSondagem();
    let ligou = false;
    await mudarConfig((c) => { ligou = T.aplicarDesligarTelegram(c).ligouNotificacoes; });
    bloco('blocoTelegram', false);
    await desenharConfiguracoes();
    msg('msgAcao', ligou
      ? 'Telegram desligado. A notificação do navegador foi ligada, porque agora ela é o único canal de aviso.'
      : 'Telegram desligado. Os avisos saem só como notificação do navegador.');
  });

  $('btnSalvarPrefs').addEventListener('click', async () => {
    msg('erroPrefs', ''); msg('okPrefs', '');
    const c = await lerConfig();
    const p = T.normalizarPrefs({
      horaResumo: $('horaCfg').value,
      notificacoesNavegador: $('notifCfg').checked
    }, !!(c.telegramAtivo && c.token && c.chatId));
    if (!p.ok) { msg('erroPrefs', p.erro); return; }
    await mudarConfig((x) => { x.horaResumo = p.horaResumo; x.notificacoesNavegador = p.notificacoesNavegador; });
    msg('okPrefs', 'Preferências salvas.');
  });

  $('btnExportar').addEventListener('click', async () => {
    msg('erroDados', '');
    try {
      let csv = await armazem.exportarCsvPublicacoes();
      csv = String(csv || '');
      if (!csv.startsWith('\uFEFF')) csv = '\uFEFF' + csv;
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `robo-djen-historico-${T.dataSp(agora())}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) {
      msg('erroDados', 'Não consegui gerar o arquivo. Tente de novo; se repetir, reinicie o navegador.');
    }
  });

  $('btnApagar').addEventListener('click', () => { bloco('confirmaApagar', true); bloco('btnApagar', false); });
  $('btnApagarNao').addEventListener('click', () => { bloco('confirmaApagar', false); bloco('btnApagar', true); });
  $('btnApagarSim').addEventListener('click', async () => {
    msg('erroDados', '');
    try {
      pararSondagem();
      if (chrome.alarms && chrome.alarms.clearAll) await chrome.alarms.clearAll();
      await armazem.apagarTudo();
      bloco('confirmaApagar', false);
      bloco('btnApagar', true);
      await iniciar();
      msg('erroGeral', '');
    } catch (e) {
      msg('erroDados', 'Não consegui apagar tudo. Feche esta aba, abra de novo e tente outra vez.');
    }
  });
}

async function mostrarConfiguracoes() {
  modo = 'configuracoes';
  bloco('assistente', false);
  bloco('configuracoes', true);
  bloco('blocoTelegram', false);
  await desenharConfiguracoes();
}

/* ---------------- início ---------------- */

async function iniciar() {
  pararSondagem();
  const config = await lerConfig();
  if (config.configurado) await mostrarConfiguracoes();
  else await mostrarAssistente(config);
}

prepararBlocoTelegram();
prepararAssistente();
prepararConfiguracoes();
iniciar().catch(() => {
  msg('erroGeral', 'Não consegui abrir a configuração. Feche esta aba e abra de novo; se repetir, reinicie o navegador.');
});
