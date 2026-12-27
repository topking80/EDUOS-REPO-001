#!/usr/bin/env bash
# SRV-03: the coding server's local AI model.
#   offline-model.sh prepare DIR        with internet: downloads the pinned model and builds the pinned runtime into DIR
#   sudo offline-model.sh install DIR   without internet: checks DIR, then installs it as edos-model.service
set -euo pipefail

# llama.cpp, MIT.
RUNTIME_COMMIT=3bc92c8914db251f1eab3c01feddd2162ec3a71c
# Qwen3.5-4B, 4-bit, Apache-2.0. The address holds the file's own SHA-256.
MODEL_SHA256=a9d0a3e1d8c91732a3812becd31f8d4a8ff57414903f226306069f0437e2ac50
MODEL_LICENSE_SHA256=50cbab8a892c5f2993b8c7351a99182507472def3b1374558308605d99b86b32
MODEL_BLOBS=https://registry.ollama.ai/v2/library/qwen3.5/blobs
FILES=(llama-server model.gguf LICENSE.runtime LICENSE.model)

here=$(cd "$(dirname "$0")" && pwd)
die() { echo "EdOS model: $*" >&2; exit 1; }

fetch_blob() { # SHA256 FILE
  echo "$1  $2" | sha256sum --status -c - 2>/dev/null && return
  curl -fL --retry 5 --retry-connrefused "$MODEL_BLOBS/sha256:$1" -o "$2.part"
  echo "$1  $2.part" | sha256sum -c -
  mv "$2.part" "$2"
}

prepare_payload() {
  local tool dir=$1
  for tool in git curl cmake c++; do
    command -v $tool >/dev/null || die "$tool is missing: sudo apt install git curl cmake g++"
  done
  mkdir -p "$dir"
  dir=$(cd "$dir" && pwd)
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  fetch_blob $MODEL_SHA256 "$dir/model.gguf"
  fetch_blob $MODEL_LICENSE_SHA256 "$dir/LICENSE.model"
  # The commit id is the checksum.
  git init -q "$tmp/src"
  git -C "$tmp/src" fetch -q --depth 1 https://github.com/ggml-org/llama.cpp $RUNTIME_COMMIT
  git -C "$tmp/src" checkout -q FETCH_HEAD
  # The Dell's Xeon E5-2407 has AVX but none of the newer instructions. Static, so the server needs no extra packages.
  cmake -S "$tmp/src" -B "$tmp/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
    -DCMAKE_EXE_LINKER_FLAGS="-static-libstdc++ -static-libgcc" \
    -DGGML_NATIVE=OFF -DGGML_SSE42=ON -DGGML_AVX=ON -DGGML_AVX2=OFF -DGGML_FMA=OFF -DGGML_F16C=OFF -DGGML_BMI2=OFF \
    -DGGML_OPENMP=OFF -DLLAMA_CURL=OFF -DLLAMA_OPENSSL=OFF \
    -DLLAMA_BUILD_TESTS=OFF -DLLAMA_BUILD_EXAMPLES=OFF -DLLAMA_BUILD_WEBUI=OFF
  cmake --build "$tmp/build" --target llama-server -j "${JOBS:-2}" # two at a time fits in 6 GB
  install -m 755 "$tmp/build/bin/llama-server" "$dir/llama-server"
  install -m 644 "$tmp/src/LICENSE" "$dir/LICENSE.runtime"
  (cd "$dir" && sha256sum "${FILES[@]}" > SHA256SUMS)
  echo "EdOS model: ready in $dir. Next: sudo $0 install $dir"
}

install_payload() {
  local f sums dir=$1 to=/opt/edos/model
  for f in "${FILES[@]}" SHA256SUMS; do
    if [ ! -f "$dir/$f" ] || [ -L "$dir/$f" ]; then die "$dir/$f is missing; run prepare first"; fi
  done
  sums=$(cd "$dir" && sha256sum "${FILES[@]}")
  grep -qx "$MODEL_SHA256  model.gguf" <<< "$sums" || die "model.gguf is not the approved model"
  [ "$sums" = "$(cat "$dir/SHA256SUMS")" ] || die "$dir does not match its SHA256SUMS"
  [ "$(id -u)" = 0 ] || die "run install with sudo"
  id edos-model >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin edos-model
  rm -rf $to.new
  install -d -m 755 $to.new
  for f in "${FILES[@]}"; do install -m 644 "$dir/$f" $to.new/; done
  # The folder is not root's, so check what was copied too.
  [ "$(cd $to.new && sha256sum "${FILES[@]}")" = "$sums" ] || die "$dir changed while it was being copied"
  chmod 755 $to.new/llama-server
  systemctl stop edos-model 2>/dev/null || true
  rm -rf $to
  mv $to.new $to
  install -m 644 "$here/edos-model.service" /etc/systemd/system/
  systemctl daemon-reload
  echo "EdOS model: installed. Start: sudo systemctl start edos-model. Stop: sudo systemctl stop edos-model"
}

[ $# = 2 ] || die "usage: $0 prepare DIR | sudo $0 install DIR"
case $1 in
  prepare) prepare_payload "$2" ;;
  install) install_payload "$2" ;;
  *) die "usage: $0 prepare DIR | sudo $0 install DIR" ;;
esac
