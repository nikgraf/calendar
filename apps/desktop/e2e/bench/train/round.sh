#!/usr/bin/env bash
# One round of the Assistant's own model, step by step. README.md here,
# "Running a round", says when to run each and what to look at after it.
#
#   round.sh setup                     once per Mac: Python, the base model, llama.cpp's tools
#   round.sh data <steps>              dataset.e2e.ts's steps (TRAIN_DATA) on DeepSeek V4
#   round.sh lengths                   the rows' lengths in tokens, against lora.yaml's limit
#   round.sh train                     the LoRA run: three passes over train.jsonl (hours)
#   round.sh agree <iteration|last>    held-back agreement of one saved adapter
#   round.sh gguf <iteration|last|base>  that adapter as the file the apps load (Q8_0)
#   round.sh bench <gguf> <name> [assistant finder ask capture report to compare with]
#   round.sh release <iteration|last>  the release's two files with their bytes and SHA-256
#   round.sh publish                   the round's data and reports, copied into calendar-models
#
# ROUND names the version a round makes (ROUND=v7); every step but setup
# needs it. Files go to output/bench/finetune/data-$ROUND (the data) and
# output/bench/finetune/$ROUND (the run), both ignored by git. The first
# `data` copies the published data of FROM (FROM=v6) out of a checkout of
# nikgraf/calendar-models beside this one (MODELS_REPO), so a round starts
# from what was published, the same on any Mac.
set -euo pipefail
SELF=$(cd "$(dirname "$0")" && pwd)/$(basename "$0")
cd "$(dirname "$0")/../../../../.."

TRAIN=apps/desktop/e2e/bench/train
FINETUNE=$PWD/output/bench/finetune
VENV=${TRAIN_VENV:-$FINETUNE/venv}
PY=$VENV/bin/python
# Qwen3.5 0.8B at the revision every version so far was trained on.
BASE=${TRAIN_BASE_MODEL:-$FINETUNE/Qwen3.5-0.8B}
QWEN_REVISION=2fc06364715b967f1860aea9cf38778875588b17
# llama.cpp at the commit llama.rn vendors, as the app's build script fetches and builds it.
LLAMA=$PWD/apps/desktop/llama/.build
MODELS=${MODELS_REPO:-$(dirname "$PWD")/calendar-models}
# DeepSeek V4 thinks briefly for every answer (README.md, "1. The data").
THINK='{"thinking":{"type":"enabled"},"reasoning_effort":"low"}'

round() {
  ROUND=${ROUND:?ROUND names the version this round makes, e.g. ROUND=v7}
  DATA=$FINETUNE/data-$ROUND
  RUN=$FINETUNE/$ROUND
  mkdir -p "$RUN"
}

fail() {
  echo "$1" >&2
  exit 1
}

setup() {
  [ -x "$PY" ] || python3 -m venv "$VENV"
  "$PY" -m pip install -q -r "$TRAIN/requirements.txt"
  if [ ! -f "$BASE/config.json" ]; then
    "$PY" -I -c "import sys; from huggingface_hub import snapshot_download; snapshot_download('Qwen/Qwen3.5-0.8B', revision=sys.argv[1], local_dir=sys.argv[2])" \
      "$QWEN_REVISION" "$BASE"
  fi
  pnpm --filter @calendar/desktop build:llama
  cmake --build "$LLAMA/cmake" --config Release --target llama-quantize -j "$(sysctl -n hw.ncpu)" \
    > "$LLAMA/quantize.log"
  if security find-generic-password -s deepseek-api-key > /dev/null 2>&1; then
    echo "The DeepSeek key is in the Keychain."
  else
    echo "No DeepSeek key in the Keychain yet. Add it (the command asks for it, so it lands in no history):"
    echo "  security add-generic-password -a \"\$USER\" -s deepseek-api-key -w"
  fi
}

data() {
  local steps=${1:?round.sh data <steps>, e.g. captureGenerate,captureLabel,export}
  round
  if [ ! -d "$DATA" ]; then
    local from=${FROM:?FROM names the version whose published data this round starts from, e.g. FROM=v6}
    [ -d "$MODELS/data/$from" ] \
      || fail "No $MODELS/data/$from: clone nikgraf/calendar-models beside this checkout, or set MODELS_REPO."
    mkdir -p "$DATA"
    cp -R "$MODELS/data/$from/." "$DATA/"
    echo "data-$ROUND starts from calendar-models' data/$from."
  fi
  local key=''
  # Only the export and the copy for calendar-models ask no model.
  if [ -n "$(tr ',' '\n' <<< "$steps" | grep -v -x -e export -e publish || true)" ]; then
    key=$(security find-generic-password -s deepseek-api-key -w 2> /dev/null) \
      || fail 'No DeepSeek key in the Keychain: round.sh setup says how to add it.'
  fi
  TRAIN_DIR=$DATA TRAIN_DATA=$steps TRAIN_VOTES=${TRAIN_VOTES:-3} \
    TRAIN_CONCURRENCY=${TRAIN_CONCURRENCY:-12} TRAIN_GENERATOR_EXTRA=$THINK \
    TRAIN_TEACHER_EXTRA=$THINK TRAIN_OPENAI_KEY=$key E2E=1 \
    pnpm exec vp test run --reporter=default "$TRAIN/dataset.e2e.ts" 2>&1 | tee -a "$DATA/data.log"
}

lengths() {
  round
  "$PY" -I "$TRAIN/lengths.py" --model "$BASE" --data "$DATA" \
    --max "$(sed -n 's/^max_seq_length: //p' "$TRAIN/lora.yaml")"
}

train() {
  round
  [ -f "$DATA/train.jsonl" ] || fail "No $DATA/train.jsonl: round.sh data export first."
  local rows iters decay
  rows=$(wc -l < "$DATA/train.jsonl" | tr -d ' ')
  # Three passes in batches of four; the learning rate decays over half of them.
  iters=$(((3 * rows + 3) / 4))
  decay=$((iters / 2))
  sed "s/^  arguments: \[2.0e-5, [0-9]*, 2.0e-6\]$/  arguments: [2.0e-5, $decay, 2.0e-6]/" \
    "$TRAIN/lora.yaml" > "$RUN/lora.yaml"
  grep -q "^  arguments: \[2.0e-5, $decay, 2.0e-6\]$" "$RUN/lora.yaml" \
    || fail "lora.yaml's lr_schedule line has changed: set its middle argument in $RUN/lora.yaml by hand."
  "$PY" "$TRAIN/chunked_lora.py" --check
  echo "$rows rows, $iters iterations, the learning rate decaying over $decay. Log: $RUN/train.log"
  # Awake while on power; a closed lid on battery sleeps whatever caffeinate holds.
  caffeinate -is "$PY" "$TRAIN/chunked_lora.py" -c "$RUN/lora.yaml" --model "$BASE" --train \
    --data "$DATA" --iters "$iters" --adapter-path "$RUN/adapters" > "$RUN/train.log" 2>&1
}

# One saved adapter in a folder of its own, $RUN/ckpt/<iteration|last>; prints the folder.
adapter() {
  local n=$1 ck=$RUN/ckpt/$1
  mkdir -p "$ck"
  if [ ! -f "$ck/adapters.safetensors" ]; then
    if [ "$n" = last ]; then
      cp "$RUN/adapters/adapters.safetensors" "$ck/adapters.safetensors"
    else
      cp "$RUN/adapters/$(printf '%07d' "$n")_adapters.safetensors" "$ck/adapters.safetensors"
    fi
    cp "$RUN/adapters/adapter_config.json" "$ck/"
  fi
  echo "$ck"
}

agree() {
  local n=${1:?round.sh agree <iteration|last>} port=${PORT:-8089} ck server
  round
  ck=$(adapter "$n")
  HF_HUB_OFFLINE=1 "$PY" -I "$TRAIN/serve.py" --model "$BASE" --adapter-path "$ck" --port "$port" \
    > "$RUN/serve-$n.log" 2>&1 &
  server=$!
  trap "kill $server 2> /dev/null" EXIT
  for _ in $(seq 180); do
    nc -z 127.0.0.1 "$port" 2> /dev/null && break
    sleep 1
  done
  TRAIN_AGREE=1 E2E=1 TRAIN_DIR=$DATA TRAIN_AGREE_URL=http://127.0.0.1:$port/v1 \
    TRAIN_AGREE_OUT=$RUN/agree-$n.jsonl \
    pnpm exec vp test run --reporter=default "$TRAIN/agreement.e2e.ts" > "$RUN/agree-$n.log" 2>&1 \
    || fail "The agreement run failed: $RUN/agree-$n.log"
  grep -A40 'HELD-BACK TURNS' "$RUN/agree-$n.log" | head -50
}

gguf() {
  local n=${1:?round.sh gguf <iteration|last|base>} fused ck
  round
  local out=$RUN/gguf/$n
  mkdir -p "$out"
  if [ "$n" = base ]; then
    fused=$BASE
  else
    ck=$(adapter "$n")
    # The converter names the model after its folder: `fused` ("Fused" in the file), as for every
    # version so far.
    fused=$RUN/fused/$n/fused
    rm -rf "$RUN/fused/$n"
    HF_HUB_OFFLINE=1 "$PY" -I "$TRAIN/fuse_hf.py" --model "$BASE" --adapter-path "$ck" \
      --save-path "$fused"
  fi
  # The converter imports modules from its own folder, which -I leaves off the path.
  HF_HUB_OFFLINE=1 "$PY" -I -c "import runpy, sys; src = sys.argv[1]; sys.path.insert(0, src); sys.argv = ['convert_hf_to_gguf.py', *sys.argv[2:]]; runpy.run_path(src + '/convert_hf_to_gguf.py', run_name='__main__')" \
    "$LLAMA/src" "$fused" --outfile "$out/bf16.gguf" --outtype bf16
  "$LLAMA/cmake/bin/llama-quantize" "$out/bf16.gguf" "$out/solunivo-assistant-q8_0.gguf" Q8_0
  rm "$out/bf16.gguf"
  shasum -a 256 "$out/solunivo-assistant-q8_0.gguf"
}

bench() {
  local file=${1:?round.sh bench <gguf> <name> [assistant finder ask capture report]}
  local name=${2:?a name for the reports, e.g. v7}
  local assistant=${3:-} finder=${4:-} ask=${5:-} capture=${6:-}
  local today=${BENCH_TODAY:?BENCH_TODAY is the day every model of a comparison is read on, e.g. BENCH_TODAY=2026-11-25}
  local port=${PORT:-8090} server
  round
  local out=$RUN/bench-$name
  [ -x "$LLAMA/llama-server" ] || fail 'No llama-server: round.sh setup builds it.'
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN > /dev/null 2>&1; then fail "Port $port is taken."; fi
  mkdir -p "$out"
  # An answer as long as the apps let it run (MAX_ANSWER_TOKENS), so the bench reads what they would.
  "$LLAMA/llama-server" -m "$file" -c 4096 -n 1024 -np 1 -ngl 99 --port "$port" --offline \
    --reasoning off > "$out/llama-server.log" 2>&1 &
  server=$!
  trap "kill $server 2> /dev/null" EXIT
  for _ in $(seq 120); do
    curl -s -m 2 "http://127.0.0.1:$port/health" 2> /dev/null | grep -q '"ok"' && break
    sleep 1
  done
  local served=(MODEL_BENCH=1 E2E=1 MODEL_BENCH_PIPELINE=tuned
    "MODEL_BENCH_OPENAI_URL=http://127.0.0.1:$port/v1" "MODEL_BENCH_OPENAI=$name")
  # Each bench in turn; a failed one is in its log and the others still run.
  env "${served[@]}" MODEL_BENCH_APPLE=0 MODEL_BENCH_STT=off "MODEL_BENCH_TODAY=$today" \
    "MODEL_BENCH_OUT=$out" ${assistant:+"MODEL_BENCH_COMPARE=$assistant"} \
    pnpm exec vp test run --reporter=default apps/desktop/e2e/bench/modelBench.e2e.ts \
    > "$out/assistant.log" 2>&1 || echo "The phrase bench failed: $out/assistant.log"
  env "${served[@]}" MODEL_BENCH_APPLE=0 "MODEL_BENCH_TODAY=$today" "MODEL_BENCH_OUT=$out" \
    ${finder:+"MODEL_BENCH_COMPARE=$finder"} \
    pnpm exec vp test run --reporter=default apps/desktop/e2e/bench/finderBench.e2e.ts \
    > "$out/finder.log" 2>&1 || echo "The finder bench failed: $out/finder.log"
  env "${served[@]}" "MODEL_BENCH_TODAY=$today" "MODEL_BENCH_OUT=$out" \
    ${ask:+"MODEL_BENCH_COMPARE=$ask"} \
    pnpm exec vp test run --reporter=default apps/desktop/e2e/bench/askBench.e2e.ts \
    > "$out/ask.log" 2>&1 || echo "The ask bench failed: $out/ask.log"
  # A capture case fixes its own day.
  env "${served[@]}" MODEL_BENCH_APPLE=0 "MODEL_BENCH_OUT=$out" \
    ${capture:+"MODEL_BENCH_COMPARE=$capture"} \
    pnpm exec vp test run --reporter=default apps/desktop/e2e/bench/captureBench.e2e.ts \
    > "$out/capture.log" 2>&1 || echo "The capture bench failed: $out/capture.log"
  echo "Reports and logs: $out"
}

release() {
  local n=${1:?round.sh release <iteration|last>} ck
  round
  local out=$RUN/release
  [ -f "$RUN/gguf/$n/solunivo-assistant-q8_0.gguf" ] || fail "No file for $n: round.sh gguf $n first."
  ck=$(adapter "$n")
  rm -rf "$out"
  mkdir -p "$out/zip"
  cp "$RUN/gguf/$n/solunivo-assistant-q8_0.gguf" "$out/"
  cp "$ck/adapters.safetensors" "$out/zip/"
  # mlx-lm writes absolute paths into the config, the user name among them: only names stay.
  "$PY" -I -c "import json, os, sys; c = json.load(open(sys.argv[1])); c.update({k: os.path.basename(c[k].rstrip('/')) for k in ('adapter_path', 'config', 'data') if isinstance(c.get(k), str)}); c['model'] = 'Qwen/Qwen3.5-0.8B'; json.dump(c, open(sys.argv[2], 'w'), indent=4)" \
    "$ck/adapter_config.json" "$out/zip/adapter_config.json"
  if grep -q -e "$HOME" -e "$USER" "$out/zip/adapter_config.json"; then
    fail "$out/zip/adapter_config.json still names this Mac's user."
  fi
  (cd "$out/zip" && zip -q -X ../solunivo-assistant-lora.zip adapters.safetensors adapter_config.json)
  for file in solunivo-assistant-q8_0.gguf solunivo-assistant-lora.zip; do
    echo "$file $(stat -f %z "$out/$file") bytes, SHA-256 $(shasum -a 256 "$out/$file" | cut -d' ' -f1)"
  done
  echo "The release's files: $out"
}

# The round's data into calendar-models' data/$ROUND, and the reports put into $RUN/reports (named
# as they are published) into its reports/$ROUND.
publish() {
  round
  [ -d "$MODELS/.git" ] || fail "No calendar-models checkout at $MODELS: clone it there, or set MODELS_REPO."
  TRAIN_DIR=$DATA TRAIN_DATA=publish TRAIN_PUBLISH_DIR=$MODELS/data/$ROUND \
    TRAIN_PUBLISH_REPORTS=$RUN/reports TRAIN_PUBLISH_REPORTS_DIR=$MODELS/reports/$ROUND E2E=1 \
    pnpm exec vp test run --reporter=default "$TRAIN/dataset.e2e.ts"
  echo "Copied into $MODELS. Its README is by hand (README.md here, step 9)."
}

step=${1:-}
[ $# -gt 0 ] && shift
case "$step" in
  setup | data | lengths | train | agree | gguf | bench | release | publish) "$step" "$@" ;;
  *) sed -n '2,13p' "$SELF" | sed 's/^# \{0,1\}//' >&2 && exit 2 ;;
esac
