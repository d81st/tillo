# Разметка в канонический вид: атрибуты по алфавиту, классы — отпечатком, служебные атрибуты Kobalte убраны
import re
import json, sys, difflib
from html.parser import HTMLParser
KOBALTE={'data-closed','data-expanded'}
VOID={'input','br','img','meta','link','hr','path'}
class Canon(HTMLParser):
    def __init__(s): super().__init__(convert_charrefs=True); s.out=[]; s.depth=0
    def handle_starttag(s, tag, attrs):
        attrs=[(k,(re.sub(r"[\s;]+","",v) if k=='style' else v)) for k,v in attrs if not (tag=='input' and k=='value' and v=='') and k not in KOBALTE]
        a=' '.join(f'{k}="{v}"' if v is not None else k for k,v in sorted(attrs) if k!='class') + (' class=#'+str(abs(hash(dict(attrs).get('class','')))%10000) if dict(attrs).get('class') else '')
        s.out.append('  '*s.depth+f'<{tag} {a}>'.replace(' >','>'))
        if tag not in VOID: s.depth+=1
    def handle_startendtag(s, tag, attrs): s.handle_starttag(tag, attrs); 
    def handle_endtag(s, tag):
        if tag in VOID: return
        s.depth-=1
    def handle_data(s, d):
        d=d.strip()
        if d: s.out.append('  '*s.depth+repr(d))
def canon(h):
    if h is None: return []
    c=Canon(); c.feed(h); return c.out

# Сравнение разметки и фокуса двух сторон: python3 domdiff.py <папка>/steps.json [шаги…] [--digits]
# --digits — цифры заменяются на # (идущие таймеры, «обновлено N сек назад»): видны только отличия разметки.
args=[a for a in sys.argv[1:] if a!='--digits']
digits='--digits' in sys.argv
steps=json.load(open(args[0]))
norm=lambda l: re.sub(r'\d','#',l) if digits else l
for name in args[1:] or [k for k in steps if k!='errors']:
    s=steps[name]
    if s['react'].get('focus')!=s['solid'].get('focus'): print(f'=== {name} фокус: {s["react"].get("focus")!r} | {s["solid"].get("focus")!r}')
    for k in ('dom','dialog'):
        a=[norm(x) for x in canon(s['react'].get(k))]; b=[norm(x) for x in canon(s['solid'].get(k))]
        d=[l for l in difflib.unified_diff(a,b,'было','стало',lineterm='',n=1)]
        if d:
            print(f'=== {name} {k}: {sum(1 for l in d if l[:1] in "+-" and l[:3] not in ("+++","---"))} строк')
            print('\n'.join(d[:60]))
print('ошибки страниц:', steps.get('errors'))
