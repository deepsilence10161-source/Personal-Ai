#!/usr/bin/env bash
# MAB watchdog — सर्वर गिरे तो 2 सेकंड में स्वतः पुनः-प्रारंभ (Termux अनुकूलित)।
# चलाना:  bash watchdog.sh
# रोकना:  Ctrl+C (सर्वर भी साथ बंद)
cd "$(dirname "$0")"

while true; do
  node src/server.js
  CODE=$?
  echo "[watchdog] सर्वर exit=$CODE — 2 सेकंड में पुनः-प्रारंभ (रोकने के लिए Ctrl+C)"
  sleep 2
done
