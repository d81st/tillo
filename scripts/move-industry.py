#!/usr/bin/env python3
"""
Переезд отрасли в modules/<отрасль>/ (учебник, глава 13): серверная (apps/hub/src/industries/<отрасль>) и экранная
(apps/desk/src/industries/<отрасль>) половины — в одну папку, с историей файлов (git mv).

Каждый относительный импорт переписывается по своей настоящей цели (цель ищется ДО переезда):
- цель переезжает вместе с отраслью — новый относительный путь (у сервера — с .js, у экрана — без расширения);
- экранный файл берёт общее из apps/desk/src — путь @/…;
- серверный файл берёт ядро сервера — @hub/kit (имена из одного файла склеиваются в один импорт; набору
  apps/hub/src/kit.ts эти имена нужно отдавать — список печатается в конце);
- описание модуля (*.manifest.ts) берёт defineModule относительным путём: оно общее с экраном;
- серверный файл берёт другую, ещё не переехавшую отрасль — относительный путь к её нынешнему месту (список
  печатается: когда та отрасль переедет, перевести на @modules/…).

Совпадение имён сервера и экрана в одной подпапке: экранный *.types.ts получает имя *.api.types.ts (типы ответов
адресов — до перевода на серверные функции); другие совпадения скрипт не решает сам — печатает и останавливается.
Файлы вне отрасли, которые на неё ссылаются (server.ts, modules.ts, catalog/directions.ts, app/modules.ts, другие
отрасли), и CSS-импорты скрипт НЕ правит — их найдёт проверка типов и сборка экранов.

Запуск из корня репозитория: python3 scripts/move-industry.py <отрасль>   (например: club, cafe, salon)
"""
import json, os, re, subprocess, sys

name = sys.argv[1]
HUB, DESK, DST = f'apps/hub/src/industries/{name}', f'apps/desk/src/industries/{name}', f'modules/{name}'


def files(root):
    out = []
    for d, _, fs in os.walk(root):
        out += [os.path.join(d, f) for f in fs]
    return sorted(out)


hub, desk = files(HUB), files(DESK)
mp = {f: DST + f[len(HUB):] for f in hub}
problems = []
for f in desk:
    n = DST + f[len(DESK):]
    if n in mp.values():
        if n.endswith('.types.ts'):
            n = n[: -len('.types.ts')] + '.api.types.ts'
        else:
            problems.append(f)
    mp[f] = n
if problems:
    sys.exit('Совпадают имена сервера и экрана — решить вручную: ' + ', '.join(problems))


def resolve(src, spec):
    base = os.path.normpath(os.path.join(os.path.dirname(src), spec))
    cands = ([base[:-3] + '.ts'] if base.endswith('.js') else []) + [base] + [base + e for e in ('.ts', '.tsx', '/index.ts', '/index.tsx')]
    return next((c for c in cands if os.path.isfile(c)), None)


def rel(frm, to):
    r = os.path.relpath(to, os.path.dirname(frm))
    return r if r.startswith('.') else './' + r


kit_names, unresolved, cross = set(), [], []


def rewrite(src, text):
    new, is_hub = mp[src], src.startswith(HUB)

    def repl(m):
        full, spec = m.group(0), m.group('spec')
        if not spec.startswith('.'):
            return full
        tgt = resolve(src, spec)
        if tgt is None:
            unresolved.append((src, spec))
            return full
        if tgt in mp:
            r = rel(new, mp[tgt])
            r = re.sub(r'\.ts$', '.js', r) if is_hub else re.sub(r'\.(ts|tsx)$', '', r)
        elif is_hub and tgt.endswith('catalog/manifest.ts'):
            r = re.sub(r'\.ts$', '.js', rel(new, tgt))
        elif is_hub and tgt.startswith('apps/hub/src/industries/'):
            # Другая отрасль ещё не переехала: путь к её нынешнему месту; перевести на @modules/…, когда переедет
            r = re.sub(r'\.ts$', '.js', rel(new, tgt))
            cross.append((mp[src], r))
        elif is_hub:
            r = '@hub/kit'
        elif tgt.startswith('apps/desk/src/'):
            r = re.sub(r'/index$', '', '@/' + re.sub(r'\.(ts|tsx)$', '', tgt[len('apps/desk/src/'):]))
        else:
            unresolved.append((src, spec))
            return full
        return full.replace(f"'{spec}'", f"'{r}'")

    text = re.sub(r"(?:import|export)\s[^;]*?from\s*'(?P<spec>[^']+)'", repl, text, flags=re.S)
    text = re.sub(r"import\(\s*'(?P<spec>[^']+)'\s*\)", repl, text)
    if is_hub:
        text = merge_kit(text)
    return text


def merge_kit(s):
    imps = list(re.finditer(r"import\s+(type\s+)?\{([^}]*)\}\s+from\s+'@hub/kit';\n", s))
    if not imps:
        return s
    specs = []
    for m in imps:
        for p in (x.strip() for x in m.group(2).split(',') if x.strip()):
            p = 'type ' + p if m.group(1) and not p.startswith('type ') else p
            if p not in specs:
                specs.append(p)
    vals = {p for p in specs if not p.startswith('type ')}
    specs = sorted((p for p in specs if not (p.startswith('type ') and p[5:] in vals)), key=lambda p: p.replace('type ', '').lower())
    kit_names.update(p.replace('type ', '') for p in specs)
    first = imps[0].start()
    for m in reversed(imps):
        s = s[: m.start()] + s[m.end():]
    return s[:first] + "import { " + ', '.join(specs) + " } from '@hub/kit';\n" + s[first:]


# Сначала переписать (цели ещё на старых местах), потом перенести и записать
texts = {f: rewrite(f, open(f).read()) if re.search(r'\.(ts|tsx)$', f) else None for f in mp}
for f, n in mp.items():
    os.makedirs(os.path.dirname(n), exist_ok=True)
    subprocess.run(['git', 'mv', f, n], check=True)
    if texts[f] is not None:
        open(n, 'w').write(texts[f])
print(f'Перенесено файлов: {len(mp)}')
print('Имена из @hub/kit:', ', '.join(sorted(kit_names)))
if cross:
    print('Связи с другими отраслями (перевести на @modules/…, когда переедут):', json.dumps(cross, ensure_ascii=False, indent=1))
if unresolved:
    print('Не разобраны (проверить вручную):', json.dumps(unresolved, ensure_ascii=False, indent=1))
