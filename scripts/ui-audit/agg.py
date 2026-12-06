import json, glob, collections, sys
rows=[]
for f in glob.glob(sys.argv[1]+'/*.jsonl'):
    for l in open(f):
        l=l.strip()
        if l: rows.append(json.loads(l))
ok=[r for r in rows if r.get('ok')]
bad=[r for r in rows if not r.get('ok')]
print('страниц проверено:', len(ok), '| с находками:', len(bad))
# 1. горизонтальная прокрутка / вылезает за экран
h=collections.defaultdict(set)
for r in bad:
    if r['hscroll']>1 or r['off']:
        key=(r['route'],r.get('tab','').split('\n')[0],r['final'])
        h[key].add((r['w'],r['theme'],r['user']))
        h[key].add(tuple(r['off'][:2]))
print('\n== ГОРИЗОНТАЛЬНАЯ ПРОКРУТКА / ВЫЛЕЗАЕТ ЗА ЭКРАН ==')
for k,v in sorted(h.items()):
    ws=sorted({x[0] for x in v if isinstance(x[0],int)})
    offs=[x for x in v if not (len(x)>0 and isinstance(x[0],int))]
    print(k, 'ширины', ws, '|', list(offs)[:2])
# 2. обрезанный текст
c=collections.defaultdict(set)
for r in bad:
    for x in r['clip']: c[x.split(' ')[0]+' '+x.split('«')[-1][:25] if '«' in x else x].add((r['route'],r['w']))
print('\n== ОБРЕЗАННЫЙ ТЕКСТ ==')
for k,v in sorted(c.items(), key=lambda kv:-len(kv[1]))[:30]: print(len(v), k, sorted(v)[:2])
# 3. мелкие цели
s=collections.defaultdict(set); sizes={}
for r in bad:
    for x in r['small']:
        name=x.rsplit(' ',1)[0]; sz=x.rsplit(' ',1)[1]
        s[name].add((r['route'],r['user'])); sizes.setdefault(name,set()).add(sz)
print('\n== МЕЛКИЕ ЦЕЛИ (<40) на телефоне ==', len(s), 'различных')
for k,v in sorted(s.items(), key=lambda kv:-len(kv[1]))[:70]: print(len(v), k, sorted(sizes[k])[:2], sorted({a for a,b in v})[:3])
# 4. ошибки
e=collections.Counter()
for r in bad:
    for x in r['errs']: e[(r['route'],x)]+=1
print('\n== ОШИБКИ ==')
for k,v in e.most_common(20): print(v,k)
