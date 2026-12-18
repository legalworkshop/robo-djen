# Política de privacidade do Robô DJEN

Vigente desde 17/12/2026. Atualizada em 18/12/2026, na versão 1.1.0, porque a extensão passou a
consultar o DJEN também pelo número dos processos acompanhados.

O Robô DJEN é uma extensão de navegador gratuita, de código aberto, feita pela The Legal
Workshop. Esta política descreve o que a extensão faz com os seus dados.

## Onde ficam os seus dados

A extensão guarda no armazenamento local do seu navegador, neste computador:

- os números de OAB e as UFs que você cadastrar;
- os números dos processos que você acompanha e os apelidos que der a eles;
- o histórico das publicações avisadas (dados de cabeçalho e um resumo de até 300 caracteres);
- as publicações mais recentes de cada processo acompanhado, encontradas no DJEN pelo número do
  processo, inclusive as que não citam a sua OAB;
- as publicações e a linha do tempo do DataJud consultadas na página Histórico, guardadas como
  cópia local para navegar sem repetir a consulta;
- o token do seu bot de Telegram e o identificador do seu chat, se você usar o Telegram;
- as suas preferências e o registro das últimas execuções.

Esses dados não são sincronizados com outros computadores e não são enviados à The Legal
Workshop nem a terceiros. A The Legal Workshop não opera servidor para esta extensão e não tem
acesso a nada do que você cadastra.

## Para onde a extensão se conecta

Somente para quatro endereços, e só para o que cada um faz:

| Serviço | Para quê | O que é enviado |
|---|---|---|
| API de comunicações do DJEN, do CNJ | consultar as publicações da sua OAB e as dos processos que você acompanha | número de OAB, UF e período; número de cada processo acompanhado |
| API pública do DataJud, do CNJ | consultar a classe, o órgão e a linha do tempo dos processos que você acompanha | número do processo |
| Wiki do DataJud, do CNJ | obter a chave pública vigente do DataJud | nada |
| API de bots do Telegram | enviar os avisos ao seu chat e ler os seus comandos | o conteúdo dos avisos |

Os endereços exatos, os mesmos declarados no arquivo `manifest.json` da extensão:

```
https://comunicaapi.pje.jus.br
https://api-publica.datajud.cnj.jus.br
https://datajud-wiki.cnj.jus.br
https://api.telegram.org
```

Os avisos enviados pelo Telegram passam pelos servidores do Telegram, sujeitos à política de
privacidade dele. Se preferir que nada passe por lá, use a extensão sem Telegram: os avisos
chegam só como notificação do navegador.

## Sem rastreamento

A extensão não usa analytics, cookies de rastreamento, anúncios nem código carregado de fora.

O uso dos dados pela extensão segue a Política de Dados do Usuário da Chrome Web Store,
inclusive os requisitos de Uso Limitado.

## Como apagar tudo

Na página de configuração da extensão, use "Apagar todos os meus dados". Desinstalar a extensão
também apaga o armazenamento local dela. Para desligar o bot, envie `/deletebot` ao @BotFather.

## Contato

Dúvidas sobre esta política: abra uma *issue* em https://github.com/legalworkshop/robo-djen.
