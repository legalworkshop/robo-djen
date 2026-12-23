# Robô DJEN

O Robô DJEN é uma extensão gratuita para Chrome e Edge. Ele avisa no Telegram e no navegador cada
publicação do DJEN (Diário de Justiça Eletrônico Nacional) em nome da sua OAB e cada publicação
nova nos processos que você escolher acompanhar, pelo número do processo. Para consulta, mostra
também a linha do tempo desses processos no DataJud do CNJ.

Tudo roda no seu navegador, com os seus dados guardados no seu computador. Ninguém mais recebe
a sua OAB, os seus processos ou as suas publicações, nem a The Legal Workshop, que fez a
ferramenta.

## O que o robô faz

- Consulta o DJEN pela sua OAB (até três inscrições) e pelo número de cada processo acompanhado
  (até 50) às 7h, às 13h e às 19h, e sempre que o navegador abre depois de um período fechado,
  recuperando os últimos 7 dias.
- Avisa cada publicação nova uma vez, com o processo, o tribunal, o órgão e o link da certidão
  oficial em PDF. Num processo acompanhado, o aviso vem com o apelido do processo e chega
  esteja a sua OAB entre os destinatários ou não. A publicação achada pela OAB e pelo número do
  processo gera um aviso só.
- Ao incluir um processo, mostra a última publicação dele no DJEN e quantas existem, ou informa
  que ainda não há publicação. As publicações antigas não geram aviso; as novas, sim. Quem
  atualiza da versão 1.0.0 recebe o mesmo tratamento nos processos que já acompanhava.
- Manda um resumo diário no horário que você escolher, com as publicações novas separadas entre a
  sua OAB e os processos acompanhados, inclusive quando não há nada: se o resumo não chegou, o
  robô não rodou.
- Quando o DJEN não responde, continua tentando a cada meia hora, sem mandar mensagem a cada
  tentativa. Se o dia inteiro passar sem nenhuma consulta bem-sucedida, avisa uma vez, por volta
  das 20h30, com o número de tentativas, o motivo e o que fazer. Entre 21h e 7h não manda aviso de
  falha. Quando o DJEN volta, o robô busca o período que ficou sem consulta, pela OAB e pelo número
  dos processos acompanhados (até 30 dias), e o resumo seguinte informa o período conferido. O
  DataJud nunca gera aviso de falha.
- Mostra, para consulta, a classe, o órgão e a linha do tempo de cada processo acompanhado no
  DataJud. O DataJud não gera aviso.
- Reúne tudo na página **Histórico** da extensão, em duas abas: **Publicações**, com filtro entre
  a sua OAB e os processos acompanhados, e **Processos**, com as publicações de cada processo no
  DJEN e, abaixo delas, a linha do tempo do DataJud e a data da última carga do tribunal.
- Conversa com você no Telegram por menu e botões, passo a passo, como o @BotFather: inclui e
  remove processos e OABs, consulta agora e pausa os avisos sem que você precise digitar comando.
- Acompanha, pelo menu do botão direito do navegador, o número de processo ou a OAB que você
  selecionar em qualquer página (item **Acompanhar no Robô DJEN**).

## O que o robô não faz

- **Não substitui a consulta ao DJEN.** É um aviso auxiliar; a fonte oficial é o próprio DJEN.
- **Não cobre** intimação pessoal, comunicação pelo Domicílio Judicial Eletrônico nem intimação
  feita dentro do sistema do tribunal (PJe, eproc, e-SAJ e outros), que não passam pelo DJEN.
- **Só consulta com o navegador aberto.** Computador desligado por mais de 7 dias deixa uma
  lacuna, e o robô avisa qual período ficou sem consulta.
- **Não avisa movimentação sem publicação.** Juntada, conclusão ou remessa que não sai no DJEN
  aparece só na linha do tempo do DataJud, sem aviso.
- **A linha do tempo do DataJud chega com atraso** de um a três meses, conforme o tribunal, e o
  serviço fica fora do ar com frequência. Use-a para conhecer o histórico do processo, nunca
  para contar prazo.

## Instalar

1. Instale pela Chrome Web Store (link na primeira versão publicada). Funciona também no Edge.
2. A página de configuração abre sozinha. Siga os cinco passos: aceite, sua OAB (com teste na
   hora), Telegram (opcional, com passo a passo do @BotFather), preferências e conclusão.
3. Instale em **um computador só**, de preferência o que fica ligado durante o expediente. Se o
   seu navegador sincroniza extensões entre computadores, desative a sincronização desta, ou
   configure o robô apenas em um deles.

Sem Telegram, os avisos chegam como notificação do navegador, e a gestão de processos e OABs
fica no painel do ícone da extensão e na página de configuração.

## Comandos no Telegram

No Telegram, o robô conversa por botões, como o @BotFather. Envie /menu, ou toque no botão
Menu ao lado do campo de texto, e escolha:

- **Processos acompanhados:** a lista, com um botão por processo. Tocando em um, você vê o
  tribunal e o último andamento registrado no DataJud, renomeia ou para de acompanhar (com
  confirmação). O botão **Publicações** mostra as 5 publicações mais recentes do processo no
  DJEN, buscadas pelo número. O botão **Linha do tempo** mostra os 10 andamentos mais recentes
  que a extensão guardou do DataJud. A consulta ao DataJud leva cerca de um minuto, por isso é
  feita no navegador, na página Histórico da extensão (aba Processos, botão Atualizar pelo
  DataJud); depois dela, o Telegram mostra o resultado.
- **Publicações anteriores:** as publicações do DJEN nas suas OABs, da mais recente para a mais
  antiga, 5 por tela, com os botões **Mais antigas** e **Mais recentes**. Tocando no número, a
  publicação vem em mensagem nova, com a certidão e o link do DJEN. O robô busca no DJEN para
  trás conforme você avança, até 2020; antes de 2025 o DJEN pode não ter todas as publicações.
  Abrir uma publicação do histórico não gera aviso novo.
- **Acompanhar um processo:** o robô pede o número (pode colar do jeito que estiver, com ou sem
  pontos), depois um apelido opcional, por exemplo o nome do cliente, e mostra a última
  publicação do processo no DJEN. Se o número não aparece nem no DJEN nem no DataJud, o robô
  avisa que ele pode estar errado e oferece o botão **Parar de acompanhar**.
- **Minhas OABs:** inclui ou remove inscrições. Se você mandar o número sem a UF, o robô mostra
  os estados em botões. A última OAB ativa não sai; para parar os avisos, use Pausar.
- **Consultar agora, Situação do robô, Pausar e Retomar avisos e Ajuda.** Pausar pede
  confirmação.

Colou um número de processo em qualquer mensagem? O robô pergunta se você quer acompanhá-lo. Com
vários números na mesma mensagem (até 10), ele pergunta uma vez e inclui todos. "cancelar"
encerra qualquer passo a passo sem alterar nada.

Para quem prefere digitar, os atalhos:

| Atalho | O que faz |
|---|---|
| `/acompanhar` | acompanha um processo, passo a passo (`/acompanhar NÚMERO APELIDO` faz direto) |
| `/processos`, `/oabs` | abrem as listas |
| `/historico` | abre as publicações anteriores (também `/publicacoes`) |
| `/agora`, `/situacao` | consultam o DJEN já e mostram a situação |
| `/pausar`, `/retomar` | suspendem e retomam os avisos (o resumo também para) |
| `/cancelar`, `/ajuda` | encerram o passo a passo e explicam o uso |

Os nomes antigos (`/add`, `/remover`, `/addoab`, `/removeroab`, `/status`) continuam valendo.

O robô fica ouvindo o Telegram enquanto o navegador está aberto e responde em cerca de um
segundo, mostrando "digitando..." enquanto trabalha. Logo depois de o navegador abrir, ou de o
computador sair da suspensão, a primeira resposta pode levar até meio minuto. Com o navegador
fechado, o robô não responde.

No navegador, selecione um número de processo ou uma OAB em qualquer página, clique com o botão
direito e escolha **Acompanhar no Robô DJEN**. A OAB precisa vir com a palavra "OAB" (por exemplo,
OAB/SP 123.456) ou ser a única coisa selecionada, com a UF em maiúsculas (123456/SP); assim um
trecho como "15 dias, se manifestar" não vira OAB de outra pessoa. A notificação traz o botão
**Parar de acompanhar**, que desfaz na hora a inclusão ou tira da lista o que já estava nela. Em
alguns sistemas (no macOS, por exemplo) o botão não aparece; aí use o painel do robô ou as
configurações.

O robô atende só o seu chat. A conexão é feita por um link com código de uso único gerado na
configuração.

## Perguntas frequentes

**Por que extensão, e não um site ou um aplicativo?** A API do DJEN só responde a quem acessa do
Brasil. Rodando no seu navegador, a consulta sai da sua conexão, sem servidor intermediário e
sem custo para ninguém.

**O robô diz que o DJEN recusou a conexão (resposta 403).** O DJEN só aceita conexão vinda do
Brasil e às vezes bloqueia um endereço de internet por um tempo. Se você usa VPN ou rede
corporativa com saída no exterior, desligue a VPN ou troque de rede. Se não usa, o bloqueio
costuma passar sozinho, e as publicações do período são buscadas assim que o DJEN volta.

**Quanto custa?** Nada. O código é aberto, sob a licença MIT, sem garantia.

**Encontrei um erro.** Abra uma *issue* neste repositório, sem colar seu token do Telegram nem
dados de processo sob sigilo.

## Para desenvolvedores

```
npm test                  # testes offline (Node 24)
VIVO=1 VIVO_OAB=123456 VIVO_UF=SP npm test   # inclui chamadas reais ao DJEN e ao DataJud, com a sua OAB
python scripts/empacotar.py
```

Para carregar sem a loja: `chrome://extensions`, ative o modo do desenvolvedor, "Carregar sem
compactação" e escolha a pasta `extensao/`.

## Autoria

Feito pela [The Legal Workshop](https://legalworkshop.com.br), consultoria de operações jurídicas.
Licença MIT.
