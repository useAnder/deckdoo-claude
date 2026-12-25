# DeckDoo no Claude

Você pede no [DeckDoo](https://studio.deckdoo.com), e o Claude separa os melhores clipes dos seus vídeos, no seu
computador. Só os clipes escolhidos sobem para o seu Banco de cenas; os vídeos inteiros ficam com você.

## Do que você precisa

- O aplicativo do Claude no computador, com um plano pago.
- Windows 10 ou 11, ou um Mac com chip Apple (M1 em diante). Mac com chip Intel não funciona.
- Uma conta no DeckDoo.

## Instalar

1. Baixe o arquivo
   [deckdoo.plugin](https://github.com/useAnder/deckdoo-claude/releases/latest/download/deckdoo.plugin).
2. No Claude, abra **Configurações > Plugins > Encontrar e adicionar mais plugins**.
3. Clique em **Adicionar > Enviar um plugin** e escolha o arquivo. O Claude mostra um aviso para só enviar plugins em
   que você confia: ele aparece com qualquer plugin enviado assim.
4. Comece uma conversa nova.

Para atualizar, baixe o arquivo de novo e envie do mesmo jeito.

Quem usa o Claude Code no terminal instala com uma linha:

```
/plugin install deckdoo --marketplace https://raw.githubusercontent.com/useAnder/deckdoo-claude/main/marketplace.json
```

## Usar

No Banco de cenas do DeckDoo, clique em **Separar com o Claude**, diga o que procura e copie o texto. No Claude, na
aba Code, abra a pasta dos vídeos e cole.

## O que roda no seu computador

- Um script que lê os vídeos da pasta que você abriu, tira imagens deles, corta os clipes e os envia. Ele não altera
  nem apaga os seus vídeos. O que ele cria fica numa pasta `_deckdoo`, ao lado deles, e é apagado no fim da tarefa.
- Na primeira vez, se faltarem, e só depois do seu sim, ele baixa dois programas gratuitos, uns 150 MB:
  [Node](https://nodejs.org), do site oficial, e [ffmpeg](https://ffmpeg.org), do
  [gyan.dev](https://github.com/GyanD/codexffmpeg) no Windows ou de
  [Martin Riedl](https://ffmpeg.martin-riedl.de) no Mac. Cada arquivo é conferido antes de abrir. Eles ficam na pasta
  do plugin, e nada é instalado no sistema.

## O que sai do seu computador

- **Para o Claude, na sua conta:** folhas com imagens pequenas dos vídeos, para ele escolher os clipes, e os nomes e
  durações dos arquivos da pasta.
- **Para o DeckDoo:** os clipes escolhidos, com o nome de cada um, o andamento da tarefa e um recado curto do Claude no
  fim.
- **Para mais ninguém.** Quando ele baixa os programas, o site de cada um recebe o pedido do download, como em qualquer
  download.

O texto que você cola leva um código que vale só para aquela tarefa, uma vez, por 24 horas. O acesso que ele abre dura
no máximo 48 horas e não alcança mais nada da sua conta.
