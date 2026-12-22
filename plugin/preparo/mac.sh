#!/bin/sh
# Baixa o Node e o ffmpeg para a pasta do plugin, so com o que o macOS ja traz. Nada e instalado no sistema.
set -eu
DEST="$1"; mkdir -p "$DEST"; cd "$DEST"
pega() { # nome url sha256
  s=$(date +%s); curl -fsSL --retry 3 -o "$1" "$2"
  echo "$3  $1" | shasum -a 256 -c - >/dev/null || { echo "hash diferente: $1"; exit 1; }
  echo "$1: $(($(stat -f %z "$1") / 1048576)) MB em $(($(date +%s) - s)) s, hash ok"
}
FF=https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1
pega node.tar.gz https://nodejs.org/dist/v22.24.0/node-v22.24.0-darwin-arm64.tar.gz 3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b
pega ffmpeg.zip "$FF/ffmpeg.zip" 1f66e9a690a7f1c9e60b012379f8869c11818d1797f45b21dbb2f2564ba61ae1
pega ffprobe.zip "$FF/ffprobe.zip" 6ef2df5f575042923a28537ab37adf936f28bf3e7b85de23a1447ed447ec1dbd
mkdir -p bin; tar -xzf node.tar.gz; cp node-v22.24.0-darwin-arm64/bin/node bin/
unzip -oq ffmpeg.zip -d bin; unzip -oq ffprobe.zip -d bin; chmod +x bin/*
rm -rf node.tar.gz ffmpeg.zip ffprobe.zip node-v22.24.0-darwin-arm64
echo "Node $(bin/node -v)"; bin/ffmpeg -version | head -1; bin/ffprobe -version | head -1; echo PRONTO
