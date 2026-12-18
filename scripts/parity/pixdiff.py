import sys, glob, os
from PIL import Image, ImageChops
d=sys.argv[1]
for r in sorted(glob.glob(f'{d}/*.react.png')):
    s=r.replace('.react.png','.solid.png'); name=os.path.basename(r)[:-10]
    if not os.path.exists(s): print(f'{name:22} нет снимка Solid'); continue
    a=Image.open(r).convert('RGB'); b=Image.open(s).convert('RGB')
    if a.size!=b.size: print(f'{name:22} РАЗНЫЙ РАЗМЕР {a.size} {b.size}'); continue
    diff=ImageChops.difference(a,b); bbox=diff.getbbox()
    if not bbox: print(f'{name:22} совпало пиксель в пиксель'); continue
    n=sum(1 for p in diff.getdata() if max(p)>16)
    diff.point(lambda v: 255 if v>16 else 0).save(f'{d}/{name}.diff.png')
    print(f'{name:22} отличаются {n} пикс. (из {a.size[0]*a.size[1]}), область {bbox}')
