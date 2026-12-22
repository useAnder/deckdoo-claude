---
name: conferir
description: Confere se este computador está pronto para o DeckDoo e, com a permissão da pessoa, baixa os programas que faltam. Use quando pedirem "confira o DeckDoo neste computador" ou "prepara o DeckDoo".
---

# Conferir o DeckDoo neste computador

A pessoa provavelmente não programa: fale simples e curto, sem nome de comando.

1. Diga: "O DeckDoo está instalado. Para cortar vídeo preciso de dois programas gratuitos, uns 150 MB. Posso
   baixar? Eles ficam só na pasta do DeckDoo." Se a pessoa já tiver dito que pode, siga.
2. Com o sim, rode **um** comando, conforme o computador:
   - Mac: `sh "${CLAUDE_PLUGIN_ROOT}/preparo/mac.sh" "${CLAUDE_PLUGIN_DATA}/ferramentas"`
   - Windows, pelo PowerShell:
     `powershell -NoProfile -ExecutionPolicy Bypass -File "${CLAUDE_PLUGIN_ROOT}/preparo/windows.ps1" -Destino "${CLAUDE_PLUGIN_DATA}/ferramentas"`
3. Se a última linha for `PRONTO`, diga que o computador está pronto e quais versões vieram. Se falhar, mostre a
   última mensagem e pare: não tente outro caminho nem instale nada por conta própria.
