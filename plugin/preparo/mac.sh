#!/bin/sh
# Prepara o computador para o DeckDoo, so com o que o macOS ja traz. Nada e instalado no sistema.
#   mac.sh conferir <pasta de dados do plugin>   diz se ha Node 22+ e um ffmpeg que sirva
#   mac.sh baixar <pasta de dados do plugin>     baixa o que falta, da origem, e confere o SHA-256
# O resultado e um JSON; a falha e "erro [CODIGO]: texto". O que dizer a pessoa esta no SKILL.md.
set -u

acao="${1:-}"
dados="${2:-}"
case "$acao" in conferir | baixar) ;; *) dados="" ;; esac
if [ -z "$dados" ]; then
  echo "uso: mac.sh conferir|baixar <pasta de dados do plugin>" >&2
  exit 2
fi
destino="$dados/ferramentas"
bin="$destino/bin"
marca="$destino/instalado.txt"
# Inteiro: o `baixar` troca de pasta no meio.
lista="${DECKDOO_PREPARO_LISTA:-$(cd "$(dirname "$0")" && pwd)/programas.txt}"

sair() {
  echo "erro [$1]: $2" >&2
  exit 1
}

[ -r "$lista" ] || sair PLUGIN_INCOMPLETO "Falta o programas.txt do preparo."

node_serve() {
  versao=$("$1" -v 2>/dev/null) || return 1
  versao=${versao#v}
  versao=${versao%%.*}
  case "$versao" in '' | *[!0-9]*) return 1 ;; esac
  [ "$versao" -ge 22 ]
}

# O corte usa o libx264, e as folhas escrevem o tempo na imagem com o drawtext.
ffmpeg_serve() {
  codecs=$("$1" -hide_banner -encoders 2>/dev/null) || return 1
  filtros=$("$1" -hide_banner -filters 2>/dev/null) || return 1
  "$2" -version >/dev/null 2>&1 || return 1
  case "$codecs" in *libx264*) ;; *) return 1 ;; esac
  case "$filtros" in *drawtext*) ;; *) return 1 ;; esac
}

situacao() {
  node=falta
  ffmpeg=falta
  if node_serve "$bin/node"; then node=baixado; elif node_serve node; then node=sistema; fi
  if ffmpeg_serve "$bin/ffmpeg" "$bin/ffprobe"; then
    ffmpeg=baixado
  elif ffmpeg_serve ffmpeg ffprobe; then
    ffmpeg=sistema
  fi
}

falta_grupo() {
  case "$1" in
    node) [ "$node" = falta ] ;;
    ffmpeg) [ "$ffmpeg" = falta ] ;;
    *) return 1 ;;
  esac
}

# Um programa rodando pelo Rosetta ve "x86_64" num Mac com chip Apple.
chip_apple() {
  [ "$(uname -m)" = arm64 ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ]
}

soma_mb() {
  mb=0
  while read -r sistema grupo tamanho _; do
    if [ "$sistema" = mac ] && falta_grupo "$grupo"; then mb=$((mb + tamanho)); fi
  done <"$lista"
}

# Diz ao script de corte onde estao os programas baixados.
aponta() {
  pasta="${DECKDOO_DADOS:-$HOME/Library/Application Support/DeckDoo}"
  mkdir -p "$pasta" && printf %s "$bin" >"$pasta/programas.txt"
}

conta() {
  if [ "$node" = baixado ] || [ "$ffmpeg" = baixado ]; then aponta; fi
  if [ "$node" != falta ] && [ "$ffmpeg" != falta ]; then
    echo "{\"pronto\":true,\"node\":\"$node\",\"ffmpeg\":\"$ffmpeg\"}"
    return
  fi
  soma_mb
  falta=""
  if [ "$node" = falta ]; then falta='"node"'; fi
  if [ "$ffmpeg" = falta ]; then falta="${falta:+$falta,}\"ffmpeg\""; fi
  apagado=false
  if [ -f "$marca" ]; then apagado=true; fi
  motivo=""
  if ! chip_apple; then motivo=',"motivo":"MAC_INTEL"'; fi
  echo "{\"pronto\":false,\"falta\":[$falta],\"baixarMB\":$mb,\"apagado\":$apagado$motivo}"
}

livre_mb() { df -Pk "$destino" | awk 'NR == 2 { print int($4 / 1024) }'; }
tamanho_de() { if [ -f "$1" ]; then wc -c <"$1" | tr -d ' '; else echo 0; fi; }
hash_certo() { [ "$(shasum -a 256 <"$1" | cut -d ' ' -f 1)" = "$2" ]; }

# Um zip ou um tar.gz, e nao a pagina de aviso de uma rede que bloqueia.
eh_pacote() {
  case "$(od -An -tx1 -N2 "$1" | tr -d ' \n')" in 504b | 1f8b) return 0 ;; *) return 1 ;; esac
}

sem_caminho() {
  linha=$(grep '^mac internet ' "$lista" | head -n 1)
  pagina=$(curl -fsS --max-time 15 "$(echo "$linha" | cut -d ' ' -f 4)" </dev/null 2>/dev/null)
  case "$pagina" in
    *"$(echo "$linha" | cut -d ' ' -f 6)"*) sair REDE_BLOQUEIA "Ha internet, mas esta rede nao deixa baixar o $1." ;;
  esac
  sair SEM_INTERNET "Sem internet para baixar o $1. O que ja veio fica guardado."
}

# Baixa para o arquivo, de onde parou, e so volta com o hash certo.
baixa() { # nome url arquivo hash
  paradas=0
  recomecou=nao
  while :; do
    antes=$(tamanho_de "$3")
    if [ "$antes" -gt 0 ] && hash_certo "$3" "$4"; then return; fi
    http=$(curl -sSfL -C - --connect-timeout 20 --speed-limit 2000 --speed-time 40 -o "$3" -w '%{http_code}' "$2" </dev/null 2>/dev/null)
    fim=$?
    if [ "$fim" -eq 0 ]; then
      [ -f "$3" ] || sair ANTIVIRUS "O $1 sumiu logo depois de chegar."
      if hash_certo "$3" "$4"; then return; fi
      if ! eh_pacote "$3"; then
        rm -f "$3"
        sair REDE_BLOQUEIA "A rede respondeu outra coisa no lugar do $1."
      fi
      rm -f "$3"
      if [ "$recomecou" = sim ]; then sair ARQUIVO_DIFERENTE "O $1 chegou diferente do esperado, duas vezes."; fi
      recomecou=sim
      continue
    fi
    if [ "$fim" -eq 23 ] || [ "$(livre_mb)" -lt 20 ]; then
      sair DISCO_CHEIO "Nao deu para gravar o $1 no disco."
    fi
    # A origem nao sabe continuar de onde parou: comeca de novo.
    if [ "$antes" -gt 0 ] && { [ "$fim" -eq 33 ] || [ "$http" = 416 ]; }; then
      rm -f "$3"
      continue
    fi
    if [ "$fim" -eq 22 ]; then
      case "$http" in
        404 | 410) sair ORIGEM_FORA "O endereco do $1 saiu do ar." ;;
        401 | 403 | 407 | 451) sair REDE_BLOQUEIA "A rede recusou o $1 (HTTP $http)." ;;
      esac
    fi
    if [ "$(tamanho_de "$3")" -gt "$antes" ]; then paradas=0; else paradas=$((paradas + 1)); fi
    if [ "$paradas" -ge 3 ]; then
      if [ "$fim" -eq 22 ]; then sair ORIGEM_FORA "O endereco do $1 respondeu HTTP $http."; fi
      sem_caminho "$1"
    fi
    sleep 2
  done
}

situacao
if [ "$acao" = conferir ]; then
  conta
  exit 0
fi

if [ "$node" = falta ] || [ "$ffmpeg" = falta ]; then
  chip_apple || sair MAC_INTEL "Os programas so existem para Mac com chip Apple."
  mkdir -p "$bin" 2>/dev/null || sair SEM_ESCRITA "Nao deu para criar a pasta do DeckDoo."
  cd "$destino" || exit 1
  soma_mb
  # Os pacotes mais o que sai de dentro deles, com folga.
  precisa=$((mb * 4))
  livre=$(livre_mb)
  if [ "$livre" -lt "$precisa" ]; then sair DISCO_CHEIO "Precisa de $precisa MB livres e ha $livre MB."; fi
  n=0
  while read -r sistema grupo tamanho url hash membros; do
    if [ "$sistema" != mac ] || ! falta_grupo "$grupo"; then continue; fi
    n=$((n + 1))
    echo "Baixando $n: $grupo, $tamanho MB"
    # O nome leva o hash: a sobra de outra versao nao e continuada.
    arquivo="$grupo-$(echo "$hash" | cut -c 1-12).parcial"
    baixa "$grupo" "$url" "$arquivo" "$hash"
    rm -rf "abre-$n"
    mkdir "abre-$n"
    # Sem aspas de proposito: cada membro e um argumento.
    # shellcheck disable=SC2086
    tar -xf "$arquivo" -C "abre-$n" $membros </dev/null 2>/dev/null
    for membro in $membros; do
      chmod +x "abre-$n/$membro" 2>/dev/null
      if ! mv -f "abre-$n/$membro" bin/ 2>/dev/null; then
        if [ "$(livre_mb)" -lt 50 ]; then sair DISCO_CHEIO "O disco encheu ao abrir o $grupo."; fi
        sair ANTIVIRUS "O $grupo sumiu ao ser aberto."
      fi
    done
    rm -rf "abre-$n"
    echo sim >"$marca"
  done <"$lista"
  situacao
  # O pacote fica guardado: se o antivirus liberar, nao baixa de novo.
  if [ "$node" = falta ]; then sair ANTIVIRUS "O node chegou certo, mas o Mac nao deixou abrir."; fi
  if [ "$ffmpeg" = falta ]; then sair ANTIVIRUS "O ffmpeg chegou certo, mas o Mac nao deixou abrir."; fi
  rm -f ./*.parcial
fi
conta
