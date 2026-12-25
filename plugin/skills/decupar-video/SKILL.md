---
name: decupar-video
description: Faz a tarefa que a pessoa criou no DeckDoo ("faça a tarefa 12 do DeckDoo com os vídeos desta pasta"): vê os vídeos da pasta, separa os melhores clipes e manda só eles para o Banco de cenas dela. Use quando colarem ou pedirem "Faça a tarefa N do DeckDoo", "Do DeckDoo task N", "continua a tarefa do DeckDoo", ou pedirem para mandar vídeos ou clipes desta pasta para o DeckDoo.
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/decupar-video/decupar.mjs" *) PowerShell(node "${CLAUDE_PLUGIN_ROOT}/skills/decupar-video/decupar.mjs" *) Bash("${CLAUDE_PLUGIN_DATA}/ferramentas/bin/node" "${CLAUDE_PLUGIN_ROOT}/skills/decupar-video/decupar.mjs" *) Bash("${CLAUDE_PLUGIN_DATA}/ferramentas/bin/node.exe" "${CLAUDE_PLUGIN_ROOT}/skills/decupar-video/decupar.mjs" *) PowerShell(${CLAUDE_PLUGIN_DATA}/ferramentas/bin/node.exe "${CLAUDE_PLUGIN_ROOT}/skills/decupar-video/decupar.mjs" *) Bash(sh "${CLAUDE_PLUGIN_ROOT}/preparo/mac.sh" conferir "${CLAUDE_PLUGIN_DATA}") PowerShell(& "${CLAUDE_PLUGIN_ROOT}/preparo/windows.ps1" conferir "${CLAUDE_PLUGIN_DATA}")
---

# Separar clipes de vídeo para o DeckDoo

O script faz o trabalho mecânico (só Node, sem dependências). Quem decide **quais pedaços valem** é
você, olhando as folhas. Todo comando abaixo começa assim, com o caminho entre aspas duplas:

```
node "${CLAUDE_PLUGIN_ROOT}/skills/decupar-video/decupar.mjs" <subcomando> ...
```

Se o `conferir` do preparo (logo abaixo) responder `"node":"baixado"`, troque o `node` do começo pelo que foi
baixado, em todos eles:

- Mac: `"${CLAUDE_PLUGIN_DATA}/ferramentas/bin/node" "${CLAUDE_PLUGIN_ROOT}/skills/decupar-video/decupar.mjs" ...`
- Windows, no PowerShell: `${CLAUDE_PLUGIN_DATA}/ferramentas/bin/node.exe "${CLAUDE_PLUGIN_ROOT}/skills/decupar-video/decupar.mjs" ...`,
  com o primeiro caminho sem aspas e sem `&`: assim ele não pede permissão. Só se esse caminho tiver espaço,
  `& "${CLAUDE_PLUGIN_DATA}/ferramentas/bin/node.exe" ...`. No Bash, entre aspas, como no Mac.

Rode um comando por vez, sem `cd`, `&&`, `|`, `;`, variável nem redirecionamento: assim nenhum deles pede permissão.
Para os caminhos ficarem curtos, use os relativos à pasta dela, como nos exemplos (`_deckdoo/tarefa-12/...`).
Todo subcomando imprime JSON no stdout; o progresso e os erros vão no stderr. `preparar`, `cortar` e
`subir` podem demorar: dê a eles 10 minutos de limite.

**Toda vez que a pessoa responder alguma coisa** (o sim do download, uma dúvida no meio), chame de novo a skill
`deckdoo:decupar-video` antes do próximo comando, sem comentar. A liberação dos comandos acaba quando ela escreve, e sem
isso cada um deles pede permissão. Continue de onde estava: não recomece a tarefa.

## Antes de tudo: o computador está pronto?

O script precisa do Node e do ffmpeg. Confira antes de abrir a tarefa, com o comando do sistema:

- Mac: `sh "${CLAUDE_PLUGIN_ROOT}/preparo/mac.sh" conferir "${CLAUDE_PLUGIN_DATA}"`
- Windows, sempre no PowerShell: `& "${CLAUDE_PLUGIN_ROOT}/preparo/windows.ps1" conferir "${CLAUDE_PLUGIN_DATA}"`

Com `"pronto":true`, siga sem comentar. Num Linux, use os programas do sistema e pule esta parte.

Com `"pronto":false`, não abra a tarefa ainda: o código dela só vale uma vez.

1. **`"motivo":"MAC_INTEL"`:** pare. Diga que cortar vídeo pelo DeckDoo só funciona em Mac com chip Apple (M1 em
   diante) ou no Windows, e que a tarefa continua esperando no DeckDoo: ela pode copiar o texto e colar em outro
   computador.
2. **Peça licença**, com o tamanho de `baixarMB`: "Para cortar vídeo preciso de dois programas gratuitos, uns
   150 MB. Posso baixar? Eles ficam só na pasta do DeckDoo." Se faltar um só, diga "um programa gratuito". Com
   `"apagado":true`, eles já estiveram aqui e sumiram: diga que foi o antivírus, provavelmente, e que vai baixar de novo.
   Espere a resposta. Se ela não quiser, pare: sem eles não dá, e a tarefa continua esperando.
3. **Com o sim, chame a skill de novo** (o porquê está acima) **e baixe:** o mesmo comando do `conferir`, com `baixar` no lugar de `conferir`, e 10 minutos de limite. O Claude ainda
   mostra a ela um pedido de permissão. Se o tempo acabar, rode de novo: continua de onde parou.
4. Terminou com `"pronto":true`? Diga "Pronto, já posso começar" e siga para a tarefa.

Se vier `erro [CÓDIGO]`, pare e diga em uma frase o que houve e o que fazer. Não instale nada por outro caminho:

- `SEM_INTERNET`: a internet caiu. O que já veio ficou guardado; quando voltar, é só pedir para continuar.
- `REDE_BLOQUEIA`: há internet, mas a rede (de empresa ou de escola, em geral) não deixa baixar programas. Ela
  tenta em outra, como a de casa ou a do celular.
- `DISCO_CHEIO`: falta espaço. Diga quanto o erro pede e que ela libere espaço e peça para continuar.
- `ANTIVIRUS`: o programa chegou certo, e o antivírus apagou ou não deixou abrir. Ela pode liberar a pasta do DeckDoo no
  antivírus e pedir para continuar. Em computador de empresa, quem libera é o pessoal de informática.
- `ORIGEM_FORA` ou `ARQUIVO_DIFERENTE`: o endereço de onde o programa vem está fora do ar ou mudou. Não é nada no
  computador dela: peça para tentar mais tarde e, se repetir, avisar o DeckDoo.
- `SISTEMA_ANTIGO`: o Windows é antigo demais; precisa do Windows 10 atualizado ou do 11.
- `PLUGIN_INCOMPLETO`: falta um pedaço do DeckDoo instalado no Claude. Ela remove e instala de novo.
- `SEM_ESCRITA`: o computador não deixou criar a pasta. Em computador de empresa, quem libera é o pessoal de
  informática.

## Fazer uma tarefa do DeckDoo

**Sem uma tarefa** (ela pediu para mandar um vídeo, e não há número), não dá para mandar nada. Diga para abrir o
Banco de cenas no DeckDoo, clicar em "Separar com o Claude" e colar aqui o texto que aparece.

A pessoa criou a tarefa no DeckDoo, colou "Faça a tarefa 12 do DeckDoo com os vídeos desta pasta.
Código: K7QF2-MXP4D" e espera os clipes aparecerem lá. Ela provavelmente não programa: fale simples e
curto, sem nome de comando, código de erro, API, ambiente ou `brandId`, e não peça que ela escolha nada no
meio. O que ela quer já está na tarefa.

A pasta de trabalho é `_deckdoo/tarefa-<numero>`, dentro da pasta dela (`<obra>` abaixo).

1. **Abrir.** `tarefa <numero> --codigo <codigo>`, com o número e o código do texto colado (sem código no
   texto, só `tarefa <numero>`). O script guarda o acesso à tarefa e o usa nos outros comandos: não o
   procure nem o mostre. Devolve `taskId`, `brandId`, o que a pessoa procura (`want`), o limite
   (`maxClips`), as `instructions` e o que já chegou (`received`). **Siga as `instructions`**: valem sobre
   este texto se os dois divergirem. O `taskId` vai em `--tarefa` e o `brandId` em `--marca`.
2. **Ver o que há na pasta.** `videos .`. Cada vídeo tem um `numero`, que vale em todos os comandos que
   recebem a pasta (`.`). Sem nenhum vídeo que sirva, avise a falha (passo 7) com `no_videos` e diga à
   pessoa. Se houver `ignorados`, siga com os outros e conte no fim.
3. **Olhar tudo.** Conforme o `preparoTotalSeg`:
   - **até 180, ou um vídeo já editado:** `preparar <video...> --saida <obra> --tarefa <taskId> --marca <brandId>`,
     com o nome de cada arquivo (aqui o `numero` não vale).
     Devolve, para cada um, o vídeo `leve` e a `listaDeTomadas`. Depois, para cada um,
     `folhas <leve> --tomadas <listaDeTomadas> --saida <obra>/folhas-<n>`: três quadros por tomada, com o
     número e o tempo em amarelo no primeiro.
   - **mais que isso** (gravação pesada, ou muitos arquivos):
     `folhas . --saida <obra>/folhas --tarefa <taskId> --marca <brandId>`. Vai direto nos originais e põe a pasta
     inteira em até 12 folhas. O primeiro quadro de cada vídeo traz, em amarelo, o `numero` e a duração; os
     outros, o tempo.

   Abra **todas** as imagens.

4. **Escolher.** `avisar --tarefa <taskId> --marca <brandId> --etapa choosing`. Primeiro as candidatas; depois uma
   folha densa só delas, tirada do original, para achar imagem tremida, foco que vai e volta e as bordas
   certas:
   - com a lista de tomadas: `folhas <video> --tomadas <listaDeTomadas> --so 4,7,12 --quadros 9 --saida <obra>/densa`;
   - com a pasta, o número do vídeo e os tempos: `folhas . --tomadas 3:61.5-70,7:0-9 --quadros 9 --saida <obra>/densa`.

   - Duas tomadas seguidas que são o mesmo plano (uma luz que acendeu, um clarão) são uma só: junte.
   - De uma tomada longa, corte o momento que vale, de 2 a 10 segundos. Ela pode render mais de um.
   - Prefira variedade: três ângulos valem mais que três vezes o mesmo.
5. **Cortar.** Tudo num comando só: `cortar <video> --pedacos 1.25-2.46,6.01-7.13 --lado 1920 --saida <obra>/cortes --tarefa <taskId> --marca <brandId>`.
   Com vários vídeos, a pasta e os números: `cortar . --pedacos 3:61.5-66,7:2-8.5 --lado 1920 ...`.
   Use os tempos da lista de tomadas como estão: o corte é exato e não leva quadro da tomada vizinha. Não dê
   `nome`: o do arquivo já diz o vídeo e o momento, e é por ele que se sabe o que já foi mandado.
6. **Mandar.** `subir <obra>/cortes/<arquivos...> --marca <brandId> --tarefa <taskId>`. Os direitos são os
   da tarefa. Não mande de novo o que está em `received`, a não ser o que vier como `failed`.
7. **Fechar.** `avisar --tarefa <taskId> --marca <brandId> --fim delivered --recado "<uma frase>"`. Só diga à
   pessoa que terminou depois que isto for aceito. Se não der para fazer:
   `--fim failed --motivo <no_videos|nothing_fits|tool_missing|stopped> --recado "<o que houve>"`.
8. **Contar e limpar.** Diga quantos clipes foram e por que escolheu aqueles, numa lista curta, e que eles
   já aparecem no Banco de cenas. Depois, `limpar <obra>`: apaga só os arquivos de trabalho.

**Se parou no meio** (a conversa fechou, o computador reiniciou), é só abrir a tarefa de novo, com o mesmo
texto: `received` diz o que já chegou, e a pasta de trabalho guarda o que já foi preparado e cortado.

**Se a tarefa não abrir, ou parar com um destes códigos**, pare também e diga em uma frase o que fazer.
Não tente outro código nem outro caminho:

- `TASK_CODE_INVALID`: o código já foi usado, venceu ou há um mais novo. Ela clica em "Copiar o texto" na
  tarefa, no DeckDoo, e cola aqui.
- `NO_ACCESS`: o texto veio sem o código. O mesmo pedido.
- `PASS_INVALID`: o acesso venceu, ou a tarefa foi aberta em outra conversa. Se foi ela que abriu, siga por
  lá; senão, o mesmo pedido. Não apague a pasta de trabalho: a outra conversa pode estar usando.
- `PLUGIN_OUTDATED`: há uma versão nova do DeckDoo para o Claude. Na tarefa, no DeckDoo, ela clica em "Ver os
  passos" e em "Instalar ou atualizar", baixa o arquivo e o envia aqui no Claude, como da primeira vez. Depois,
  abre uma conversa nova nesta pasta e cola o mesmo texto: o código continua valendo.
- `TOO_MANY_ATTEMPTS`: muitas tentativas com código errado. Espere 10 minutos e cole um texto novo.
- `UNREACHABLE`: não deu para falar com o DeckDoo. Confira a internet e peça para continuar.

**Se aparecer `TASK_CLOSED`**, a pessoa cancelou no DeckDoo ou a tarefa já terminou. Pare, limpe a pasta de
trabalho, se houver, e diga isso em uma frase, com o que fazer: criar outra tarefa no DeckDoo. Não tente
reabrir.

**Se aparecer `TOOL_MISSING`** no meio, o ffmpeg sumiu ou foi bloqueado, em geral pelo antivírus. Volte ao preparo
do computador, lá em cima, e depois repita o comando que falhou. Se o preparo não resolver, feche com
`--fim failed --motivo tool_missing`.

## O que não fazer

- Não descreva os clipes para o DeckDoo: ele olha e descreve de novo tudo o que chega.
- Não escolha a marca nem os direitos: os dois são os da tarefa.
- Não mexa nos vídeos dela. O script só lê os originais, e grava tudo na pasta de trabalho.
- Só sobem `.mp4`, `.mov` e `.webm`; o `cortar` já devolve `.mp4`.

## Outros erros

O script imprime `erro [CÓDIGO]: texto` e sai com código 1.

- `UPLOAD_SIZE_MISMATCH` ou `UPLOAD_PARTS_INVALID`: o envio falhou no meio. Rode `subir` de novo para o arquivo.
- `FOOTAGE_NOT_UPLOADING`: o envio já foi fechado. Abra a tarefa de novo e veja em `received` se o clipe chegou, antes
  de mandar outra vez.
- `QUOTA_EXCEEDED`: não há mais espaço no Banco de cenas dela. Diga que ela libere espaço lá e peça para continuar.
- Qualquer outro: conte o que houve em palavras simples, sem adivinhar a causa.
