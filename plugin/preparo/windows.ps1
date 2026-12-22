# Baixa o Node e o ffmpeg para a pasta do plugin, so com o que o Windows ja traz. Nada e instalado no sistema.
param([Parameter(Mandatory)][string]$Destino)
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$bin = Join-Path $Destino 'bin'; New-Item -ItemType Directory -Force $bin | Out-Null
$itens = @(
  @{ n='node'; u='https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-x64.zip'; h='4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'; f=@('node-v22.24.0-win-x64\node.exe') },
  @{ n='ffmpeg'; u='https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip'; h='b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd'; f=@('ffmpeg-9.1-essentials_build\bin\ffmpeg.exe','ffmpeg-9.1-essentials_build\bin\ffprobe.exe') }
)
foreach ($i in $itens) {
  $zip = Join-Path $Destino "$($i.n).zip"; $pasta = Join-Path $Destino "$($i.n)-tmp"
  Invoke-WebRequest -UseBasicParsing -Uri $i.u -OutFile $zip
  if ((Get-FileHash $zip -Algorithm SHA256).Hash.ToLower() -ne $i.h) { Remove-Item $zip; throw "O arquivo $($i.n) chegou diferente do esperado." }
  New-Item -ItemType Directory -Force $pasta | Out-Null
  & "$env:SystemRoot\System32\tar.exe" -xf $zip -C $pasta
  if ($LASTEXITCODE -ne 0) { throw "Nao consegui abrir $($i.n)." }
  foreach ($f in $i.f) { Copy-Item (Join-Path $pasta $f) $bin -Force }
  Remove-Item $zip; Remove-Item -Recurse -Force $pasta
}
"Node $(& "$bin\node.exe" -v)"; (& "$bin\ffmpeg.exe" -version)[0]; (& "$bin\ffprobe.exe" -version)[0]; 'PRONTO'
