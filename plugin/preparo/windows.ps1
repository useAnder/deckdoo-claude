# Prepara o computador para o DeckDoo, so com o que o Windows ja traz. Nada e instalado no sistema.
#   windows.ps1 conferir <pasta de dados do plugin>   diz se ha Node 22+ e um ffmpeg que sirva
#   windows.ps1 baixar <pasta de dados do plugin>     baixa o que falta, da origem, e confere o SHA-256
# Sem acento de proposito: o PowerShell do Windows le este arquivo na pagina de codigo do sistema.
# O resultado e um JSON; a falha e "erro [CODIGO]: texto". O que dizer a pessoa esta no SKILL.md.
param([Parameter(Mandatory)][ValidateSet('conferir', 'baixar')][string]$Acao, [Parameter(Mandatory)][string]$Dados)
$ErrorActionPreference = 'Stop'

$destino = Join-Path $Dados 'ferramentas'
$bin = Join-Path $destino 'bin'
$marca = Join-Path $destino 'instalado.txt'
$curl = Join-Path $env:SystemRoot 'System32\curl.exe'
$tar = Join-Path $env:SystemRoot 'System32\tar.exe'
$lista = if ($env:DECKDOO_PREPARO_LISTA) { $env:DECKDOO_PREPARO_LISTA } else { Join-Path $PSScriptRoot 'programas.txt' }
# O Claude roda este arquivo dentro do terminal da conversa: a pasta de la tem de voltar a ser a mesma.
$volta = (Get-Location).ProviderPath

function Sair([string]$codigo, [string]$texto) {
  Set-Location -LiteralPath $volta
  [Console]::Error.WriteLine("erro [$codigo]: $texto")
  exit 1
}

if (-not (Test-Path -LiteralPath $lista)) { Sair 'PLUGIN_INCOMPLETO' 'Falta o programas.txt do preparo.' }
$linhas = @([IO.File]::ReadAllLines($lista) | Where-Object { $_ -like 'windows *' } | ForEach-Object { , ($_ -split ' +') })

# O texto que o programa imprime, ou vazio se ele nao existe, nao abre ou falha.
function Roda([string]$programa, [string[]]$opcoes) {
  $ErrorActionPreference = 'Continue'
  try {
    $texto = & $programa @opcoes 2>$null | Out-String
    if ($LASTEXITCODE -eq 0) { return $texto }
  } catch { }
  return ''
}

function NodeServe([string]$programa) {
  return (Roda $programa @('-v')) -match '^v(\d+)\.' -and [int]$Matches[1] -ge 22
}

# O corte usa o libx264, e as folhas escrevem o tempo na imagem com o drawtext.
function FfmpegServe([string]$ffmpeg, [string]$ffprobe) {
  return (Roda $ffmpeg @('-hide_banner', '-encoders')) -match 'libx264' -and
    (Roda $ffmpeg @('-hide_banner', '-filters')) -match 'drawtext' -and
    (Roda $ffprobe @('-version')) -ne ''
}

function Situacao {
  $node = if (NodeServe "$bin\node.exe") { 'baixado' } elseif (NodeServe 'node') { 'sistema' } else { 'falta' }
  $ffmpeg = if (FfmpegServe "$bin\ffmpeg.exe" "$bin\ffprobe.exe") { 'baixado' }
    elseif (FfmpegServe 'ffmpeg' 'ffprobe') { 'sistema' } else { 'falta' }
  return @{ node = $node; ffmpeg = $ffmpeg }
}

# Diz ao script de corte onde estao os programas baixados.
function Aponta {
  $pasta = if ($env:DECKDOO_DADOS) { $env:DECKDOO_DADOS } else { Join-Path $env:LOCALAPPDATA 'DeckDoo' }
  [void][IO.Directory]::CreateDirectory($pasta)
  [IO.File]::WriteAllText((Join-Path $pasta 'programas.txt'), $bin)
}

function Conta($situacao) {
  $falta = @('node', 'ffmpeg' | Where-Object { $situacao[$_] -eq 'falta' })
  if ($situacao.Values -contains 'baixado') { Aponta }
  if ($falta.Count -eq 0) {
    return '{"pronto":true,"node":"' + $situacao.node + '","ffmpeg":"' + $situacao.ffmpeg + '"}'
  }
  $mb = 0
  $linhas | Where-Object { $falta -contains $_[1] } | ForEach-Object { $mb += [long]$_[2] }
  $apagado = if (Test-Path -LiteralPath $marca) { 'true' } else { 'false' }
  return '{"pronto":false,"falta":["' + ($falta -join '","') + '"],"baixarMB":' + $mb + ',"apagado":' + $apagado + '}'
}

function LivreMB {
  return [long]((New-Object IO.DriveInfo ([IO.Path]::GetPathRoot([IO.Path]::GetFullPath($destino)))).AvailableFreeSpace / 1MB)
}

function Hash([string]$arquivo) {
  $sha = [Security.Cryptography.SHA256]::Create()
  $fluxo = [IO.File]::OpenRead($arquivo)
  try { return [BitConverter]::ToString($sha.ComputeHash($fluxo)).Replace('-', '').ToLower() }
  finally { $fluxo.Dispose(); $sha.Dispose() }
}

# Um zip ou um tar.gz, e nao a pagina de aviso de uma rede que bloqueia.
function EhPacote([string]$arquivo) {
  $fluxo = [IO.File]::OpenRead($arquivo)
  try { $a = $fluxo.ReadByte(); $b = $fluxo.ReadByte() } finally { $fluxo.Dispose() }
  return ($a -eq 0x50 -and $b -eq 0x4B) -or ($a -eq 0x1F -and $b -eq 0x8B)
}

function Tamanho([string]$arquivo) {
  if (Test-Path -LiteralPath $arquivo) { return (Get-Item -LiteralPath $arquivo).Length } else { return 0 }
}

# O curl nao le o proxy do Windows sozinho.
function Proxy([string]$url) {
  $saida = [Net.WebRequest]::GetSystemWebProxy().GetProxy($url)
  if ($null -eq $saida -or $saida.AbsoluteUri -eq ([Uri]$url).AbsoluteUri) { return @() }
  return @('--proxy', $saida.AbsoluteUri, '--proxy-anyauth', '--proxy-user', ':')
}

function SemCaminho([string]$nome) {
  $teste = $linhas | Where-Object { $_[1] -eq 'internet' } | Select-Object -First 1
  $proxy = Proxy $teste[3]
  $pagina = Roda $curl (@('-fsS', '--max-time', '15') + $proxy + $teste[3])
  if ($pagina -match $teste[5]) { Sair 'REDE_BLOQUEIA' "Ha internet, mas esta rede nao deixa baixar o $nome." }
  Sair 'SEM_INTERNET' "Sem internet para baixar o $nome. O que ja veio fica guardado."
}

# Baixa para $arquivo (relativo a pasta atual), de onde parou, e so volta com o hash certo.
function Baixa([string]$nome, [string]$url, [string]$arquivo, [string]$hash) {
  $caminho = Join-Path $destino $arquivo
  $proxy = Proxy $url
  $paradas = 0
  $recomecou = $false
  while ($true) {
    if ((Tamanho $caminho) -gt 0 -and (Hash $caminho) -eq $hash) { return }
    $antes = Tamanho $caminho
    $ErrorActionPreference = 'Continue'
    $http = & $curl -sSfL -C - --connect-timeout 20 --speed-limit 2000 --speed-time 40 -o $arquivo -w '%{http_code}' @proxy $url 2>$null
    $fim = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($fim -eq 0) {
      if (-not (Test-Path -LiteralPath $caminho)) { Sair 'ANTIVIRUS' "O $nome sumiu logo depois de chegar." }
      if ((Hash $caminho) -eq $hash) { return }
      $pacote = EhPacote $caminho
      [IO.File]::Delete($caminho)
      if (-not $pacote) { Sair 'REDE_BLOQUEIA' "A rede respondeu outra coisa no lugar do $nome." }
      if ($recomecou) { Sair 'ARQUIVO_DIFERENTE' "O $nome chegou diferente do esperado, duas vezes." }
      $recomecou = $true
      continue
    }
    if ($fim -eq 23 -or (LivreMB) -lt 20) { Sair 'DISCO_CHEIO' "Nao deu para gravar o $nome no disco." }
    # A origem nao sabe continuar de onde parou: comeca de novo.
    if ($antes -gt 0 -and ($fim -eq 33 -or $http -eq '416')) { [IO.File]::Delete($caminho); continue }
    if ($fim -eq 22 -and $http -match '^(404|410)$') { Sair 'ORIGEM_FORA' "O endereco do $nome saiu do ar." }
    if ($fim -eq 22 -and $http -match '^(401|403|407|451)$') { Sair 'REDE_BLOQUEIA' "A rede recusou o $nome (HTTP $http)." }
    if ((Tamanho $caminho) -gt $antes) { $paradas = 0 } else { $paradas++ }
    if ($paradas -ge 3) {
      if ($fim -eq 22) { Sair 'ORIGEM_FORA' "O endereco do $nome respondeu HTTP $http." }
      SemCaminho $nome
    }
    Start-Sleep -Seconds 2
  }
}

$situacao = Situacao
if ($Acao -eq 'conferir') { Conta $situacao; exit 0 }

$pedidos = @($linhas | Where-Object { $situacao[$_[1]] -eq 'falta' })
if ($pedidos.Count -gt 0) {
  if (-not [Environment]::Is64BitOperatingSystem -or -not (Test-Path $curl) -or -not (Test-Path $tar)) {
    Sair 'SISTEMA_ANTIGO' 'Este Windows e antigo demais para o preparo.'
  }
  $mb = 0
  $pedidos | ForEach-Object { $mb += [long]$_[2] }
  # Os pacotes mais o que sai de dentro deles, com folga.
  $precisa = $mb * 4
  $livre = LivreMB
  if ($livre -lt $precisa) { Sair 'DISCO_CHEIO' "Precisa de $precisa MB livres e ha $livre MB." }
  try { [void][IO.Directory]::CreateDirectory($bin) } catch { Sair 'SEM_ESCRITA' 'Nao deu para criar a pasta do DeckDoo.' }
  # Caminhos relativos: o curl e o tar se perdem com acento no nome da pessoa.
  Set-Location -LiteralPath $destino
  $n = 0
  foreach ($p in $pedidos) {
    $n++
    $nome = $p[1]
    "Baixando $n de $($pedidos.Count): $nome, $($p[2]) MB"
    # O nome leva o hash: a sobra de outra versao nao e continuada.
    $arquivo = "$nome-$($p[4].Substring(0, 12)).parcial"
    Baixa $nome $p[3] $arquivo $p[4]
    $abre = "abre-$n"
    if (Test-Path -LiteralPath $abre) { Remove-Item -LiteralPath $abre -Recurse -Force }
    [void](New-Item -ItemType Directory -Path $abre)
    $membros = @($p[5..($p.Count - 1)])
    [void](Roda $tar (@('-xf', $arquivo, '-C', $abre) + $membros))
    foreach ($membro in $membros) {
      $solto = Join-Path $abre $membro
      try { Move-Item -LiteralPath $solto -Destination (Join-Path $bin (Split-Path $membro -Leaf)) -Force }
      catch {
        if ((LivreMB) -lt 50) { Sair 'DISCO_CHEIO' "O disco encheu ao abrir o $nome." }
        Sair 'ANTIVIRUS' "O $nome sumiu ao ser aberto."
      }
    }
    Remove-Item -LiteralPath $abre -Recurse -Force
    [IO.File]::WriteAllText($marca, 'sim')
  }
  $situacao = Situacao
  foreach ($grupo in 'node', 'ffmpeg') {
    # O pacote fica guardado: se o antivirus liberar, nao baixa de novo.
    if ($situacao[$grupo] -eq 'falta') { Sair 'ANTIVIRUS' "O $grupo chegou certo, mas o Windows nao deixou abrir." }
  }
  Get-ChildItem -LiteralPath $destino -Filter '*.parcial' | Remove-Item -Force
  Set-Location -LiteralPath $volta
}
Conta $situacao
