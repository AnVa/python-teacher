#!/usr/bin/env bash
# Sets up Gemma 12B for a graphics card with 8 GB of memory (see docs/MODELS.md, "Gemma 12B on an 8 GB GPU"):
# makes a variant that is placed on the GPU completely, tries it, and only then selects it in .env.local.
# Before running it: ollama pull gemma4:12b-it-qat
set -euo pipefail

BASE_MODEL="gemma4:12b-it-qat"
MODEL="gemma4-12b-fullgpu"
GPU_LAYERS=49
CONTEXT=8192
OLLAMA_URL="${OLLAMA_BASE_URL:-http://localhost:11434}"
ENV_FILE="$(cd "$(dirname "$0")/.." && pwd)/.env.local"

fail() {
  echo "Error: $1" >&2
  exit 1
}

check_ready() {
  command -v ollama >/dev/null || fail "Ollama is not installed: https://ollama.com/download"
  command -v curl >/dev/null || fail "curl is not installed"
  curl -sf "$OLLAMA_URL/api/version" >/dev/null || fail "Ollama does not answer at $OLLAMA_URL. Start it and try again."
  ollama show "$BASE_MODEL" >/dev/null 2>&1 || fail "the model is not downloaded. Run: ollama pull $BASE_MODEL"
}

create_model() {
  local modelfile
  modelfile=$(mktemp)
  printf 'FROM %s\nPARAMETER num_gpu %s\n' "$BASE_MODEL" "$GPU_LAYERS" >"$modelfile"
  ollama create "$MODEL" -f "$modelfile"
  rm -f "$modelfile"
}

# Out of memory shows here, and not in the middle of a lesson.
try_model() {
  echo "Trying the model..."
  curl -sf --max-time 300 "$OLLAMA_URL/api/generate" -d "{
    \"model\": \"$MODEL\", \"stream\": false, \"think\": false,
    \"prompt\": \"Explain Python lists in three sentences.\", \"options\": { \"num_ctx\": $CONTEXT }
  }" >/dev/null || fail "the model did not start, most likely for lack of video memory. Unload other models
(ollama ps, ollama stop <name>), close programs that use the GPU and start the Ollama server with OLLAMA_FLASH_ATTENTION=1 and OLLAMA_KV_CACHE_TYPE=q8_0 (see docs/MODELS.md). .env.local was not changed."
}

set_env() {
  local key="$1" value="$2" updated
  updated=$(mktemp)
  awk -v key="$key" -v line="$key=$value" '
    index($0, key "=") == 1 { if (!done) print line; done = 1; next }
    { print }
    END { if (!done) print line }
  ' "$ENV_FILE" >"$updated"
  cat "$updated" >"$ENV_FILE"
  rm -f "$updated"
}

select_model() {
  if [ -f "$ENV_FILE" ]; then
    cp "$ENV_FILE" "$ENV_FILE.backup"
  else
    cp "$(dirname "$ENV_FILE")/.env.example" "$ENV_FILE"
  fi
  set_env OLLAMA_MODEL "$MODEL"
  set_env OLLAMA_NUM_CTX "$CONTEXT"
}

check_ready
create_model
try_model
select_model
echo "Done: .env.local now uses $MODEL with a context of $CONTEXT. Restart the app."
