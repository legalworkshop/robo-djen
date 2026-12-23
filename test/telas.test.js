import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as T from '../extensao/telas-util.js';
import * as M from '../extensao/lib/mensagens.js';

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'extensao');
const ARQUIVOS = ['opcoes.html', 'opcoes.js', 'opcoes.css', 'painel.html', 'painel.js', 'painel.css', 'telas-util.js',
  'historico.html', 'historico.js', 'historico.css'];
const HTMLS = ['opcoes.html', 'painel.html', 'historico.html'];
const ler = (f) => readFileSync(path.join(EXT, f), 'utf8');

/* ---------------- varredura dos arquivos ---------------- */

test('os arquivos das telas existem', () => {
  for (const f of ARQUIVOS) assert.ok(existsSync(path.join(EXT, f)), f);
  for (const t of [16, 32, 48, 128]) assert.ok(existsSync(path.join(EXT, 'icones', `icone-${t}.png`)), `icone-${t}`);
});

test('HTML sem script inline nem manipulador inline', () => {
  for (const f of HTMLS) {
    const html = ler(f);
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      assert.match(m[1], /\bsrc="[^"]+"/, `${f}: script sem src`);
      assert.equal(m[2].trim(), '', `${f}: script com conteúdo inline`);
    }
    assert.ok(!/\son[a-z]+\s*=/i.test(html.replace(/<!--[\s\S]*?-->/g, '')), `${f}: atributo de evento inline`);
    assert.ok(!/javascript:/i.test(html), `${f}: javascript:`);
  }
});

test('nenhum recurso externo é carregado (script, estilo, imagem, fonte, import, fetch)', () => {
  for (const f of HTMLS) {
    const html = ler(f);
    for (const m of html.matchAll(/<(script|link|img|iframe|source|video|audio|embed|object)\b[^>]*>/gi)) {
      assert.ok(!/(?:src|href|data)\s*=\s*["']?(?:https?:)?\/\//i.test(m[0]), `${f}: recurso externo em ${m[0]}`);
    }
  }
  for (const f of ['opcoes.css', 'painel.css', 'historico.css']) {
    const css = ler(f);
    assert.ok(!/@import|url\(\s*["']?(?:https?:)?\/\//i.test(css), `${f}: recurso externo`);
  }
  for (const f of ['opcoes.js', 'painel.js', 'telas-util.js', 'historico.js']) {
    const js = ler(f);
    assert.ok(!/import\s*(?:\(|[^;]*from)\s*["']https?:/i.test(js), `${f}: import remoto`);
    assert.ok(!/\bfetch\s*\(\s*["'`]https?:/i.test(js), `${f}: fetch para endereço fixo`);
    assert.ok(!/\beval\s*\(|new Function\s*\(|document\.write|innerHTML\s*=/.test(js), `${f}: eval, Function, document.write ou innerHTML`);
    assert.ok(!/analytics|gtag|googletagmanager/i.test(js), `${f}: analytics`);
  }
});

test('todo link externo abre com rel noopener', () => {
  for (const f of HTMLS) {
    for (const m of ler(f).matchAll(/<a\b[^>]*href="https?:[^>]*>/gi)) {
      assert.match(m[0], /rel="noopener"/, `${f}: ${m[0]}`);
    }
  }
});

test('separador entre dados é o ponto médio, que não se lê como "I"', () => {
  assert.equal(T.SEP, ' · ');
  for (const f of ['painel.js', 'opcoes.js', 'telas-util.js', 'historico.js']) assert.ok(!/' \| '|\} \| \$\{/.test(ler(f)), `${f}: barra vertical como separador`);
  assert.ok(!/content:\s*"\|"/.test(ler('opcoes.css')), 'opcoes.css: barra vertical como separador');
});

test('painel cabe em 600 px: três publicações à vista, processos e configurações em atalhos', () => {
  const html = ler('painel.html');
  for (const id of ['btnMaisPublicacoes', 'btnProcessos', 'contaProcessos', 'blocoProcessos', 'linkConfig']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /id="blocoProcessos" hidden/, 'a lista de processos começa recolhida');
  assert.match(ler('painel.js'), /PUBLICACOES_VISIVEIS = 3/);
});

test('textos sem travessão nem emoji, e sem alert()', () => {
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}\u{200D}]/u;
  for (const f of ARQUIVOS) {
    const texto = ler(f);
    assert.ok(!/[\u2014\u2013]/.test(texto), `${f}: travessão`);
    assert.ok(!emoji.test(texto), `${f}: emoji`);
    if (f.endsWith('.js')) assert.ok(!/\b(alert|confirm|prompt)\s*\(/.test(texto), `${f}: alert, confirm ou prompt`);
  }
});

test('opcoes.html tem os cinco passos, o "Seguir sem Telegram" e o apagar com confirmação na página', () => {
  const html = ler('opcoes.html');
  for (let i = 1; i <= 5; i++) assert.match(html, new RegExp(`id="passo${i}"`));
  assert.match(html, /Seguir sem Telegram/);
  assert.match(html, /Apagar todos os meus dados/);
  assert.match(html, /id="confirmaApagar"/);
  assert.match(html, /Exportar histórico \(CSV\)/);
  assert.match(html, /Robô DJEN é uma ferramenta gratuita da/);
  assert.match(html, /https:\/\/github\.com\/legalworkshop\/robo-djen/);
});

test('painel.html tem o rodapé, a consulta e o campo de processo; scripts como módulo', () => {
  const html = ler('painel.html');
  assert.match(html, /id="btnConsultar"/);
  assert.match(html, /id="novoProcesso"/);
  assert.match(html, /Robô DJEN é uma ferramenta gratuita da/);
  for (const f of HTMLS) assert.match(ler(f), /<script type="module" src="[a-z]+\.js"><\/script>/);
});

test('os ids usados por getElementById existem no HTML correspondente', () => {
  const pares = [['opcoes.js', 'opcoes.html'], ['painel.js', 'painel.html'], ['historico.js', 'historico.html']];
  for (const [js, html] of pares) {
    const ids = new Set([...ler(html).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const usados = new Set();
    for (const m of ler(js).matchAll(/\$\('([^']+)'\)/g)) usados.add(m[1]);
    for (const m of ler(js).matchAll(/\b(?:msg|bloco)\('([^']+)'\s*[,)]/g)) usados.add(m[1]);
    for (const id of usados) assert.ok(ids.has(id), `${js} usa #${id}, que não existe em ${html}`);
  }
});

test('opcoes.js só importa módulos que existem', () => {
  for (const f of ['opcoes.js', 'painel.js', 'historico.js']) {
    for (const m of ler(f).matchAll(/from '(\.\/[^']+)'/g)) {
      assert.ok(existsSync(path.join(EXT, m[1])), `${f} importa ${m[1]}`);
    }
  }
});

/* ---------------- funções puras ---------------- */

test('validarFormatoToken', () => {
  const bom = '123456789:AAH-abcdefghijklmnopqrstuvwxyz012345';
  assert.deepEqual(T.validarFormatoToken('  ' + bom + ' \n'), { ok: true, token: bom });
  assert.equal(T.validarFormatoToken('').ok, false);
  assert.match(T.validarFormatoToken('@meu_bot').erro, /usuário do bot/);
  assert.match(T.validarFormatoToken('https://t.me/meu_bot').erro, /endereço/);
  assert.match(T.validarFormatoToken('abc').erro, /não parece um token/);
});

test('validarOab: normaliza e recusa', () => {
  assert.deepEqual(T.validarOab('987.654', 'sp'), { ok: true, oab: '987654', uf: 'SP' });
  assert.equal(T.validarOab('0012', 'RJ').oab, '12');
  assert.equal(T.validarOab('', 'SP').ok, false);
  assert.equal(T.validarOab('12345678', 'SP').ok, false);
  assert.match(T.validarOab('123', '').erro, /UF/);
  assert.equal(T.validarOab('123', 'XX').ok, false);
});

test('adicionarOabNaLista: duplicidade e teto de 3', () => {
  let r = T.adicionarOabNaLista([], '987654', 'SP');
  assert.equal(r.ok, true);
  assert.deepEqual(r.lista, [{ oab: '987654', uf: 'SP', ativa: true }]);
  assert.match(T.adicionarOabNaLista(r.lista, '987654', 'sp').erro, /já está/);
  r = T.adicionarOabNaLista(r.lista, '1', 'RJ');
  r = T.adicionarOabNaLista(r.lista, '2', 'MG');
  assert.equal(r.lista.length, 3);
  assert.match(T.adicionarOabNaLista(r.lista, '3', 'BA').erro, /limite/);
});

test('adicionarOabNaLista: o teto conta só as ativas, com o texto do service worker', () => {
  const lista = [
    { oab: '1', uf: 'RJ', ativa: false },
    { oab: '2', uf: 'MG', ativa: true },
    { oab: '3', uf: 'BA', ativa: true }
  ];
  const r = T.adicionarOabNaLista(lista, '4', 'SP');
  assert.equal(r.ok, true, 'a desativada não conta para o teto');
  const erro = T.adicionarOabNaLista(r.lista, '5', 'PR').erro;
  assert.equal(erro, 'O limite é de 3 inscrições ativas. Remova ou desative uma para adicionar outra.');
  const sw = readFileSync(path.join(EXT, 'lib', 'rotinas.js'), 'utf8');
  assert.ok(sw.includes('" inscrições ativas. Remova ou desative uma para adicionar outra."'), 'mesmo texto em rotinas.js');
});

test('a última OAB ativa não sai nem é desativada pela página, com a explicação do Telegram', () => {
  const o = { oab: '123456', uf: 'SP' };
  assert.equal(T.ehUltimaOabAtiva([{ ...o, ativa: true }], o), true);
  assert.equal(T.ehUltimaOabAtiva([{ ...o, ativa: true }, { oab: '9', uf: 'RJ', ativa: false }], o), true);
  assert.equal(T.ehUltimaOabAtiva([{ ...o, ativa: true }, { oab: '9', uf: 'RJ', ativa: true }], o), false);
  assert.equal(T.ehUltimaOabAtiva([{ ...o, ativa: false }, { oab: '9', uf: 'RJ', ativa: true }], o), false, 'desativada sai');
  assert.equal(T.ehUltimaOabAtiva([{ oab: '0123456', uf: 'sp', ativa: true }], o), true, 'zero à esquerda e UF minúscula');
  const primeira = (s) => s.split('. ')[0];
  assert.equal(primeira(T.textoUltimaOab(o)), primeira(M.msgUltimaOab(o)), 'mesma explicação do Telegram');
  assert.match(T.textoUltimaOab(o), /Pausar/);
  const js = ler('opcoes.js');
  assert.match(js, /T\.ehUltimaOabAtiva\(/, 'a página consulta a regra antes de remover ou desativar');
  assert.match(js, /T\.textoUltimaOab\(/);
});

test('novoCodigo: 12 caracteres aceitos pelo /start do Telegram', () => {
  const c = T.novoCodigo();
  assert.match(c, /^[a-z0-9]{12}$/);
  assert.notEqual(c, T.novoCodigo());
  assert.equal(T.novoCodigo(() => new Uint8Array(12)), 'a'.repeat(12));
});

test('linkBot leva o código', () => {
  assert.equal(T.linkBot('meu_bot', 'abc123'), 'https://t.me/meu_bot?start=abc123');
  assert.equal(T.linkBot('meu_bot'), 'https://t.me/meu_bot');
});

test('interpretarAtualizacoes: só o /start com o código certo, em conversa privada, conecta', () => {
  const up = (id, texto, tipo = 'private', chat = 77) => ({
    update_id: id, message: { chat: { id: chat, type: tipo }, from: { first_name: 'Ana' }, text: texto }
  });
  let r = T.interpretarAtualizacoes([up(5, '/start'), up(6, '/start errado')], 'abc123');
  assert.equal(r.achou, null);
  assert.equal(r.semCodigo, true);
  assert.equal(r.maior, 6);
  r = T.interpretarAtualizacoes([up(7, '/start abc123', 'group')], 'abc123');
  assert.equal(r.achou, null);
  r = T.interpretarAtualizacoes([up(8, '/start@meu_bot ABC123')], 'abc123');
  assert.deepEqual(r.achou, { chatId: 77, nome: 'Ana' });
  assert.deepEqual(T.interpretarAtualizacoes([], 'x'), { achou: null, semCodigo: false, maior: null });
  assert.equal(T.interpretarAtualizacoes([up(9, '/start abc123')], '').achou, null);
});

test('normalizarPrefs: hora de 6 a 22 e ao menos um canal', () => {
  assert.deepEqual(T.normalizarPrefs({ horaResumo: '8', notificacoesNavegador: true }, false),
    { ok: true, horaResumo: 8, notificacoesNavegador: true });
  assert.equal(T.normalizarPrefs({ horaResumo: 5, notificacoesNavegador: true }, true).ok, false);
  assert.equal(T.normalizarPrefs({ horaResumo: 23, notificacoesNavegador: true }, true).ok, false);
  assert.match(T.normalizarPrefs({ horaResumo: 8, notificacoesNavegador: false }, false).erro, /Sem Telegram/);
  assert.equal(T.normalizarPrefs({ horaResumo: 8, notificacoesNavegador: false }, true).ok, true);
});

test('CNJ: formatar e dígito verificador', () => {
  // número sintético com DV calculado: 0000001-DD.2020.8.26.0001
  const base = BigInt('0000001' + '2020' + '8' + '26' + '0001' + '00');
  const dd = String(98n - (base % 97n)).padStart(2, '0');
  const digitos = '0000001' + dd + '2020826' + '0001';
  assert.equal(T.cnjValido(digitos), true);
  assert.equal(T.cnjFormatar(digitos), `0000001-${dd}.2020.8.26.0001`);
  const errado = digitos.slice(0, 7) + String((Number(dd) + 1) % 100).padStart(2, '0') + digitos.slice(9);
  assert.equal(T.cnjValido(errado), false);
  assert.equal(T.cnjValido('123'), false);
  assert.equal(T.cnjDigitos('0000001-12.2020.8.26.0001'), '00000011220208260001');
});

test('separarCnjEApelido', () => {
  const r = T.separarCnjEApelido('0000001-12.2020.8.26.0001 Caso Silva');
  assert.equal(r.cnj, '00000011220208260001');
  assert.equal(r.apelido, 'Caso Silva');
  assert.equal(T.separarCnjEApelido('Caso Silva 0000001-12.2020.8.26.0001').apelido, 'Caso Silva');
  assert.equal(T.separarCnjEApelido('sem número').cnj, '');
});

test('datas no fuso de São Paulo', () => {
  assert.equal(T.dataSp('2026-12-17T02:30:00Z'), '2026-12-16');
  assert.equal(T.horaSp('2026-12-17T16:02:00Z'), '13h02');
  assert.equal(T.somarDias('2026-12-31', 1), '2027-01-01');
  assert.equal(T.somarDias('2026-03-01', -1), '2026-02-28');
  assert.equal(T.dataBr('2026-12-05'), '05/12/2026');
  assert.equal(T.dataBr('2026-12-05T10:00:00Z'), '05/12/2026');
});

test('descreverQuando: hoje, ontem e data', () => {
  const agora = new Date('2026-12-17T18:00:00Z');
  assert.equal(T.descreverQuando('2026-12-17T16:02:00Z', agora), 'hoje às 13h02');
  assert.equal(T.descreverQuando('2026-12-16T22:00:00Z', agora), 'ontem às 19h00');
  assert.equal(T.descreverQuando('2026-12-10T10:10:00Z', agora), 'em 10/12 às 07h10');
  assert.equal(T.descreverQuando('', agora), '');
});

test('situacaoDjen: sucesso, nenhuma, falha e sem consulta', () => {
  const agora = new Date('2026-12-17T18:00:00Z');
  const ok = T.situacaoDjen({ djen: { em: '2026-12-17T16:02:00Z', ok: true, novas: 1 } }, agora);
  assert.equal(ok.texto, 'Última consulta ao DJEN hoje às 13h02: 1 publicação nova.');
  assert.equal(ok.nivel, 'ok');
  assert.match(T.situacaoDjen({ djen: { em: '2026-12-17T16:02:00Z', ok: true, novas: 0 } }, agora).texto, /nenhuma publicação nova/);
  assert.match(T.situacaoDjen({ djen: { em: '2026-12-17T16:02:00Z', ok: true, novas: 4 } }, agora).texto, /4 publicações novas/);
  // 1.1.1: situação real, sem tom de pane; "Atenção" (nivel erro) só depois de 24 h sem contato.
  const falha = T.situacaoDjen({ djen: { em: '2026-12-17T16:02:00Z', ok: false, erro: 'x' }, djenSemContatoDesde: '2026-12-17T13:03:00Z' }, agora);
  assert.equal(falha.nivel, 'info');
  assert.equal(falha.texto, 'Sem resposta do DJEN desde hoje às 10h03; última tentativa hoje às 13h02. Ainda não houve consulta bem-sucedida. ' +
    'O robô continua tentando a cada meia hora e busca o período quando o DJEN voltar.');
  assert.ok(!/falhou|FALHOU/.test(falha.texto));
  const comSucesso = T.situacaoDjen({ djen: { em: '2026-12-17T16:02:00Z', ok: false, erro: 'x' }, ultimaDjenOk: '2026-12-17T10:05:00Z' }, agora);
  assert.equal(comSucesso.nivel, 'info');
  assert.equal(comSucesso.texto, 'Última consulta bem-sucedida ao DJEN hoje às 07h05. A última tentativa, hoje às 13h02, ficou sem resposta; o robô tenta de novo a cada meia hora.');
  const dias = T.situacaoDjen({ djen: { em: '2026-12-17T16:02:00Z', ok: false, erro: 'OAB 1/SP: O DJEN recusou a consulta (resposta 403).' },
    ultimaDjenOk: '2026-12-14T10:05:00Z', djenSemContatoDesde: '2026-12-14T13:03:00Z' }, agora);
  assert.equal(dias.nivel, 'erro');
  assert.match(dias.texto, /^Sem resposta do DJEN desde 14\/12 às 10h03; última tentativa hoje às 13h02\. Última consulta bem-sucedida em 14\/12 às 07h05\./);
  assert.match(dias.texto, /só aceita conexão vinda do Brasil.*VPN/);
  assert.equal(T.situacaoDjen({}, agora).nivel, 'info');
});

test('resumoTeste, amostraRecentes e avisoPrimeiraConsulta', () => {
  assert.match(T.resumoTeste(0, false, '987654', 'SP'), /não há publicações em nome da OAB 987654\/SP/);
  assert.match(T.resumoTeste(1, false, '1', 'SP'), /^Encontrei 1 publicação /);
  assert.match(T.resumoTeste(5, true, '1', 'SP'), /5 publicações.*incompleta/);
  const itens = [
    { dataDisponibilizacao: '2026-12-01', tribunal: 'TJSP', processo: 'A', tipo: 'Intimação' },
    { dataDisponibilizacao: '2026-12-10', tribunal: 'TRT2', processo: 'B' },
    { dataDisponibilizacao: '2026-12-05', tribunal: 'TJRJ', processo: 'C' },
    { dataDisponibilizacao: '2026-11-20', tribunal: 'STJ', processo: 'D' }
  ];
  const am = T.amostraRecentes(itens);
  assert.equal(am.length, 3);
  assert.equal(am[0], '10/12/2026 · TRT2 · B');
  assert.equal(am[2], '01/12/2026 · TJSP · A · Intimação');
  assert.match(T.avisoPrimeiraConsulta(12), /12 publicações em 30 dias/);
  assert.match(T.avisoPrimeiraConsulta(0), /últimos 7 dias/);
});

test('descreverProcesso: DJEN primeiro (última publicação pelo número), depois o DataJud', () => {
  const d = '00000011220208260001';
  const a = T.descreverProcesso({ digitos: d, apelido: 'Silva', ultimaDescricao: 'Juntada', ultimaCarga: '2026-10-09T00:00:00Z',
    djenSemeadoEm: '2026-12-17T10:00:00Z', djenUltima: { data: '2026-12-10', tipo: 'Intimação' } });
  assert.equal(a.nome, 'Silva (0000001-12.2020.8.26.0001)');
  assert.equal(a.djen, 'Última publicação no DJEN: 10/12/2026 (Intimação).');
  assert.equal(a.datajud, 'No DataJud: Juntada (dados do tribunal de 09/10/2026).');
  assert.equal(a.detalhe, a.djen + ' ' + a.datajud);
  assert.equal(a.titulo, 'Silva');
  assert.deepEqual(a.meta, ['0000001-12.2020.8.26.0001']);
  const b = T.descreverProcesso({ digitos: d, tribunal: 'TJSP', ultimaDescricao: 'Juntada de petição.',
    ultimaVista: '2026-11-12T14:30:00Z', ultimaCarga: '2026-11-30T00:00:00Z', djenSemeadoEm: '2026-12-17T10:00:00Z' });
  assert.equal(b.titulo, '0000001-12.2020.8.26.0001', 'sem apelido, o número é o título');
  assert.deepEqual(b.meta, ['TJSP'], 'e não se repete embaixo');
  assert.equal(b.detalhe, 'Sem publicação no DJEN ainda. No DataJud: Juntada de petição em 12/11/2026 (dados do tribunal de 30/11/2026).');
  const c = T.descreverProcesso({ digitos: d, situacao: 'aguardando primeira consulta' });
  assert.equal(c.detalhe, 'Publicações no DJEN: aguardando a primeira consulta. DataJud: aguardando a primeira consulta.');
  assert.match(T.descreverProcesso({ digitos: d, ultimaConsulta: '2026-12-01T00:00:00Z' }).datajud, /Sem andamento no DataJud ainda/);
});

test('textos das funções puras também seguem a regra de escrita', () => {
  const textos = [
    T.validarFormatoToken('').erro, T.validarFormatoToken('@x').erro, T.validarFormatoToken('abc').erro,
    T.validarOab('', 'SP').erro, T.normalizarPrefs({ horaResumo: 8 }, false).erro,
    T.resumoTeste(0, false, '1', 'SP'), T.avisoPrimeiraConsulta(3),
    T.situacaoDjen({}, new Date()).texto
  ];
  for (const t of textos) assert.ok(!/[\u2014\u2013]/.test(t), t);
});

/* ---------------- correções da revisão ---------------- */

test('situação do DJEN separa falha da consulta de aviso recusado pelo Telegram', () => {
  const agoraData = new Date('2026-12-17T14:00:00-03:00');
  const s = T.situacaoDjen({ djen: { em: '2026-12-17T16:02:00.000Z', ok: true, novas: 0, pendentes: 3, falhaEnvio: 'Reconecte o bot.' } }, agoraData);
  assert.equal(s.nivel, 'erro');
  assert.match(s.texto, /O DJEN foi consultado hoje às 13h02, mas 3 publicações encontradas não puderam ser avisadas\. Reconecte o bot\./);
  assert.ok(!/falhou/.test(s.texto));
});

test('aviso de lacuna aparece enquanto não for dispensado', () => {
  assert.equal(T.avisoLacuna({}), '');
  assert.match(T.avisoLacuna({ ultimaLacuna: { de: '2026-11-01', ate: '2026-11-16' } }), /01\/11\/2026 a 16\/11\/2026/);
});

test('processo não localizado no DataJud mostra a situação, e não "sem movimentação"', () => {
  const d = T.descreverProcesso({ digitos: '00043214020218260100', ultimaConsulta: '2026-12-17T10:00:00Z', situacao: 'Processo não localizado no DataJud (pode estar em segredo de justiça ou ainda não carregado).' });
  assert.match(d.detalhe, /não localizado/);
  assert.equal(T.descreverProcesso({ digitos: '00043214020218260100', ultimaConsulta: 'x', situacao: 'OK' }).datajud, 'Sem andamento no DataJud ainda.');
  assert.match(T.descreverProcesso({ digitos: '00043214020218260100', situacao: 'aguardando primeira consulta' }).datajud, /aguardando/);
});

test('reconectar o mesmo bot não mexe no offset do service worker; bot novo usa o da página', () => {
  const mesmo = T.aplicarConexao({ updateOffset: 50, conexaoEmCursoAte: 'x' }, { token: 't', nome: 'n', usuario: 'u', offset: 99, mesmoBot: true }, { chatId: 1 });
  assert.equal(mesmo.updateOffset, 50);
  assert.equal(mesmo.conexaoEmCursoAte, undefined);
  const novo = T.aplicarConexao({ updateOffset: 50 }, { token: 't2', nome: 'n', usuario: 'u', offset: 7 }, { chatId: 1 });
  assert.equal(novo.updateOffset, 7);
});

test('desligar o Telegram liga a notificação do navegador, único canal que sobra', () => {
  const r = T.aplicarDesligarTelegram({ telegramAtivo: true, notificacoesNavegador: false });
  assert.equal(r.c.telegramAtivo, false);
  assert.equal(r.c.notificacoesNavegador, true);
  assert.equal(r.ligouNotificacoes, true);
  assert.equal(T.aplicarDesligarTelegram({ telegramAtivo: true }).ligouNotificacoes, false);
});

/* ---------------- pele no padrão da marca ---------------- */

test('pacote visual: Manrope embarcada com a licença, sem Neutral Face, logo de tinta clara e ilustração da abertura', () => {
  for (const f of ['Manrope-Regular.woff2', 'Manrope-SemiBold.woff2', 'Manrope-Bold.woff2', 'OFL.txt']) {
    assert.ok(existsSync(path.join(EXT, 'fontes', f)), `fontes/${f}`);
  }
  assert.match(readFileSync(path.join(EXT, 'fontes', 'OFL.txt'), 'utf8'), /SIL Open Font License/);
  assert.ok(existsSync(path.join(EXT, 'marca', 'logo-horizontal-light.png')), 'marca/logo-horizontal-light.png');
  assert.ok(existsSync(path.join(EXT, 'ilustracoes', 'abertura.webp')), 'ilustracoes/abertura.webp');
  for (const f of ['opcoes.css', 'painel.css', 'historico.css']) {
    const css = ler(f);
    assert.ok(!/Neutral Face/i.test(css), `${f}: Neutral Face é licenciada só para a TLW`);
    for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
      assert.ok(existsSync(path.join(EXT, m[1])), `${f}: ${m[1]} não existe`);
    }
  }
  for (const f of HTMLS) {
    for (const m of ler(f).matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)) {
      assert.ok(existsSync(path.join(EXT, m[1])), `${f}: ${m[1]} não existe`);
    }
  }
});

test('configurações listam, acrescentam e removem processos pelas mensagens do service worker', () => {
  const html = ler('opcoes.html');
  for (const id of ['listaProcessosCfg', 'cnjCfg', 'apelidoCfg', 'btnAddProcessoCfg', 'erroProcessoCfg', 'okProcessoCfg']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /Os processos e as OABs são os mesmos do Telegram/);
  const js = ler('opcoes.js');
  for (const tipo of ['estado', 'adicionarProcesso', 'removerProcesso']) assert.match(js, new RegExp(`tipo: '${tipo}'`), tipo);
  assert.match(js, /deixa de avisar as publicações dele/, 'remover pede confirmação');
  assert.match(html, /cada publicação dos processos que você escolher acompanhar, pelo número/);
});

test('as telas oferecem parar de acompanhar, dispensar a lacuna e o aviso da sincronização', () => {
  assert.match(ler('painel.js'), /tipo: 'removerProcesso'/);
  assert.match(ler('painel.js'), /tipo: 'dispensarLacuna'/);
  assert.match(ler('opcoes.html'), /sincronização do navegador/);
  assert.ok(!/armazem\.gravar\('oabs', lista\)/.test(ler('opcoes.js')), 'a página não grava a lista de OABs inteira');
});

/* ---------------- histórico (contrato-historico.md, seção 2) ---------------- */

test('histórico: link no painel junto de Configurações, cabendo em 600 px, e nas configurações', () => {
  const painel = ler('painel.html');
  assert.match(painel, /<a href="historico\.html" class="atalho pagina" id="linkHistorico"[^>]*>Histórico<\/a>/);
  const nav = /<nav class="atalhos">([\s\S]*?)<\/nav>/.exec(painel)[1];
  assert.ok(nav.indexOf('linkHistorico') < nav.indexOf('linkConfig'), 'Histórico ao lado de Configurações');
  assert.match(ler('painel.js'), /chrome\.tabs\.create\(\{ url: chrome\.runtime\.getURL\('historico\.html'\) \}\)/);
  assert.match(ler('opcoes.html'), /<a class="botao secundario" href="historico\.html">Ver o histórico<\/a>/);
  assert.match(ler('historico.html'), /<a class="topo-link" href="opcoes\.html">Configurações<\/a>/, 'volta às configurações');
});

test('histórico: abas Publicações e Processos, navegação, filtros com origem, número avulso', () => {
  const html = ler('historico.html');
  for (const id of ['abaPublicacoes', 'abaProcessos', 'painelPublicacoes', 'painelProcessos', 'listaPublicacoes',
    'btnRecentes', 'btnAntigas', 'numPagina', 'filtroOrigem', 'filtroOab', 'filtroTribunal', 'filtroTipo', 'buscando', 'fimPub',
    'erroPub', 'listaProcessos', 'cnjAvulso', 'btnAvulso', 'resultadoAvulso']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.ok(!/Andamentos/.test(html), 'a aba Andamentos virou Processos');
  assert.match(html, />Processos<\/button>/);
  assert.match(html, /<option value="oab">Minha OAB<\/option>/);
  assert.match(html, /<option value="processos">Processos acompanhados<\/option>/);
  assert.match(html, /role="tablist"/);
  assert.match(html, />Mais recentes</);
  assert.match(html, />Mais antigas</);
  assert.match(html, /Antes de 2025 a cobertura do DJEN é parcial/);
  assert.match(html, /<link rel="stylesheet" href="opcoes\.css">\s*<link rel="stylesheet" href="historico\.css">/, 'herda o idioma das configurações');
});

test('histórico: a página usa o motor e não grava historico, andamentos, config nem oabs', () => {
  const js = ler('historico.js');
  assert.match(js, /from '\.\/lib\/historico\.js'/);
  for (const f of ['paginaPublicacoes', 'filtrosDisponiveis', 'linhaDoTempo']) assert.match(js, new RegExp(`H\\.${f}\\(`), f);
  assert.match(js, /tamanho: H\.TAMANHO_PAGINA/, '10 por página, pela constante do motor');
  assert.ok(!/armazem\.(gravar|atualizar)\(/.test(js), 'escrita no armazém só pelo motor');
  assert.match(js, /tipo: 'mudarConfig', definir: \{ datajudChave/, 'chave nova do DataJud vai ao service worker');
  assert.match(js, /Buscando no DJEN publicações de/);
  assert.match(js, /Não há publicações anteriores a/);
  assert.match(js, /cerca de um minuto/);
  // Aba Processos: publicações do DJEN pelo número e linha do tempo do DataJud, por processo.
  assert.match(js, /from '\.\/lib\/processoDjen\.js'/);
  for (const f of ['doProcesso', 'atualizarCache']) assert.match(js, new RegExp(`PD\\.${f}\\(`), f);
  for (const r of ['Ver as publicações', 'Ver a linha do tempo', 'Atualizar pelo DataJud', 'Atualizar pelo DJEN']) assert.ok(js.includes(r), r);
  assert.match(js, /location\.hash === '#andamentos'/, 'endereço antigo da aba continua abrindo Processos');
});

test('histórico: vocabulário do DataJud (andamento, nunca intimação nem prazo do DataJud)', () => {
  const textos = [ler('historico.html'), ler('historico.js')].join('\n');
  assert.ok(!/nunca perca/i.test(textos));
  assert.ok(!/intima[çc][ãa]o (do|pelo) DataJud/i.test(textos));
  assert.ok(!/prazo (do|pelo) DataJud/i.test(textos));
  assert.match(ler('historico.html'), /Para prazo, vale a publicação no DJEN\./);
  // Regra 8 da casa: sem a fórmula de correção "X, não Y".
  assert.ok(!/, não para contar prazo/.test(textos));
});
