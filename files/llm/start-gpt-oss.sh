#!/usr/bin/env bash
# One-click launcher for GPT-OSS 20B with llama.cpp.
# Starts the server, opens the chat page in your browser, and stops the
# server when you close this terminal window (or press Ctrl+C).

cd "$HOME/llama.cpp" || exit 1
PORT=8080
URL="http://127.0.0.1:$PORT"

if curl -s -m 2 "$URL/health" | grep -q ok; then
    echo "GPT-OSS is already running. Opening $URL"
    xdg-open "$URL" >/dev/null 2>&1
    exit 0
fi

echo "Starting GPT-OSS 20B... (takes about 20 seconds)"
echo "Keep this window open while chatting. Close it to stop the model."
echo

# --n-cpu-moe 15: experts of 15 of the 24 layers stay in RAM, rest on the GPU.
./build/bin/llama-server -hf ggml-org/gpt-oss-20b-GGUF --offline \
    -ngl 99 --n-cpu-moe 15 -c 8192 -fa on --jinja \
    --host 127.0.0.1 --port "$PORT" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT INT TERM HUP

until curl -s -m 2 "$URL/health" | grep -q ok; do
    kill -0 $SERVER 2>/dev/null || { echo; echo "The server stopped. See the messages above."; read -rp "Press Enter to close."; exit 1; }
    sleep 1
done

echo
echo "Ready! Opening $URL in your browser."
xdg-open "$URL" >/dev/null 2>&1
wait $SERVER
