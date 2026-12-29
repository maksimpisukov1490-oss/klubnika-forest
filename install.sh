#!/usr/bin/env bash
# Установка темы Klubnika Forest в Millennium (Steam)
set -e
NAME="KlubnikaForest"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STEAM_HOME="${STEAM_HOME:-$HOME/.local/share/Steam}"
DEST="$STEAM_HOME/millennium/themes/$NAME"
CFG="$HOME/.config/millennium/config.json"

mkdir -p "$(dirname "$DEST")"
rm -rf "$DEST"
cp -r "$SRC/theme" "$DEST"

python3 - "$CFG" "$NAME" <<'PY'
import json, os, shutil, sys
cfg_path, name = sys.argv[1], sys.argv[2]
data = {}
if os.path.exists(cfg_path):
    shutil.copy(cfg_path, cfg_path + '.bak-klubnika')
    data = json.load(open(cfg_path, encoding='utf-8'))
data.setdefault('themes', {})['activeTheme'] = name
os.makedirs(os.path.dirname(cfg_path), exist_ok=True)
json.dump(data, open(cfg_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print('activeTheme =', name)
PY

echo "Тема установлена в $DEST"
echo "Перезапусти Steam: steam -shutdown && steam"
