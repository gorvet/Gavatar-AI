import pathlib,urllib.request,concurrent.futures,time,re,sys,hashlib
url,out,sha=sys.argv[1:4];dest=pathlib.Path(out);dest.parent.mkdir(exist_ok=True,parents=True)
req=urllib.request.Request(url,headers={'Range':'bytes=0-0','Connection':'close','User-Agent':'Mozilla/5.0'})
with urllib.request.urlopen(req,timeout=25) as r:
 final=r.geturl();cr=r.headers.get('Content-Range','');total=int(cr.split('/')[-1]) if cr else int(r.headers['Content-Length'])
 print('Total',total,'Range',bool(cr),flush=True)
 if not cr:raise SystemExit('El servidor no acepta rangos')
parts=dest.parent/(dest.name+'.parts');parts.mkdir(exist_ok=True)
step=65536
def part(i):
 start=i*step;end=min(total-1,start+step-1);length=end-start+1;fn=parts/str(i)
 if fn.exists() and fn.stat().st_size==length:return
 for retry in range(4):
  try:
   q=urllib.request.Request(url+('&' if '?' in url else '?')+f'aria_part={i}',headers={'Range':f'bytes={start}-{end}','Connection':'close','User-Agent':'Mozilla/5.0'})
   with urllib.request.urlopen(q,timeout=18) as r:
    if r.status!=206 or not r.headers.get('Content-Range','').startswith(f'bytes {start}-'):raise ValueError('Rango no respetado')
    data=r.read(length)
   if len(data)!=length:raise ValueError('Parte incompleta')
   fn.write_bytes(data);return
  except Exception:
   if retry==3:raise
   time.sleep(.2)
count=(total+step-1)//step;done=0;last=-1
with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
 for _ in pool.map(part,range(count)):
  done+=1;percent=int(done/count*10)
  if percent!=last:last=percent;print('Descarga',percent*10,'%',flush=True)
with dest.open('wb') as w:
 for i in range(count):w.write((parts/str(i)).read_bytes())
actual=hashlib.sha256(dest.read_bytes()).hexdigest()
if sha!='-' and actual!=sha:raise SystemExit('SHA256 incorrecto')
print('Descarga completa y verificada',dest.name,total,flush=True)
