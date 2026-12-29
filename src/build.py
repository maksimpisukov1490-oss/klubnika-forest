#!/usr/bin/env python3
"""Сборка темы Klubnika Forest из исходников в theme/."""
import base64
import json
import os

ROOT = os.path.dirname(os.path.abspath(__file__))
THEME = os.path.normpath(os.path.join(ROOT, '..', 'theme'))
WEBKIT = os.path.join(THEME, 'webkit')

games = json.load(open(os.path.join(ROOT, 'data/games.json'), encoding='utf-8'))
out_games = []
for aid, name, rel in games:
    b64 = base64.b64encode(open(os.path.normpath(os.path.join(ROOT, '..', rel)), 'rb').read()).decode()
    out_games.append([aid, name, 'data:image/jpeg;base64,' + b64])

trees = open(os.path.join(ROOT, 'data/trees.json'), encoding='utf-8').read()
bear = open(os.path.join(ROOT, 'data/bear.json'), encoding='utf-8').read()
scene = open(os.path.join(ROOT, 'scene.js'), encoding='utf-8').read()
scene = scene.replace('__GAMES__', json.dumps(out_games, ensure_ascii=False))
scene = scene.replace('__TREES__', trees)
scene = scene.replace('__BEAR__', bear)

three = open(os.path.join(ROOT, 'three.min.js'), encoding='utf-8').read()
js = three + '\n;\n' + scene
css = open(os.path.join(ROOT, 'main.css'), encoding='utf-8').read()

os.makedirs(WEBKIT, exist_ok=True)
open(os.path.join(WEBKIT, 'main.js'), 'w', encoding='utf-8').write(js)
open(os.path.join(WEBKIT, 'main.css'), 'w', encoding='utf-8').write(css)
print('Built theme ->', THEME)
print('  webkit/main.js', os.path.getsize(os.path.join(WEBKIT, 'main.js')), 'bytes')
print('  webkit/main.css', os.path.getsize(os.path.join(WEBKIT, 'main.css')), 'bytes')
