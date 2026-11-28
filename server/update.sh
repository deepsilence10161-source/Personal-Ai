#!/data/data/com.termux/files/usr/bin/bash
# MAB सर्वर अपडेट (v2.0) — फोन पर हमेशा यही एक कमांड:  bash ~/mab/server/update.sh
set -e
cd ~
ZIP=mab-server-v2.0.zip
DIST="https://lqfddcwwdofljmszfaqt.supabase.co/functions/v1/mab-dist"
echo "[1/5] नया zip उतारो…"
termux-setup-storage >/dev/null 2>&1 || true
curl -sL --fail "$DIST?f=$ZIP" -o mab20.zip 2>/dev/null || echo "(supabase फेल — fallback आज़माते हैं)"
if ! unzip -tq mab20.zip >/dev/null 2>&1; then
  if cp -f ~/storage/downloads/$ZIP mab20.zip 2>/dev/null && unzip -tq mab20.zip >/dev/null 2>&1; then
    echo "(Drive ऐप-डाउनलोड से लिया)"
  else
    echo "❌ zip नहीं मिला। Drive ऐप → MAB Project → $ZIP डाउनलोड करो, फिर यह कमांड दोबारा चलाओ।"; exit 1
  fi
fi
echo "[2/5] unzip…"
unzip -o -q mab20.zip -d ~/
cd ~/mab/server
echo "[3/5] npm install…"
npm install --silent
echo "[4/5] server restart…"
pkill -x node || true; sleep 1
nohup node src/server.js > ~/mab/server.log 2>&1 &
echo "[5/5] health…"
sleep 2
curl -s http://127.0.0.1:8917/v1/health && echo "" && echo "✔ SERVER_UP (v2.0) — tunnel बंद हो तो: cloudflared tunnel --url http://127.0.0.1:8917"
