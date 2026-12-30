from pathlib import Path
import re,base64,mimetypes
root=Path(__file__).resolve().parents[1]
dist=root/'dist'
s=(dist/'index.html').read_text()
s=re.sub(r'<link rel="stylesheet" href="/([^"]+)">',lambda m:'<style>'+(dist/m[1]).read_text()+'</style>',s)
s=re.sub(r'<script src="/([^"?]+)[^"]*"></script>',lambda m:'<script>'+(dist/m[1]).read_text()+'</script>',s)
def asset(m):
 f=dist/m[0][1:]
 return 'data:'+mimetypes.guess_type(f.name)[0]+';base64,'+base64.b64encode(f.read_bytes()).decode()
s=re.sub(r'(?<![a-zA-Z])/media/[\w.-]+\.(?:webp|jpeg|jpg|png)',asset,s)
s=s.replace('href="/#','href="#')
s=re.sub(r'(href|data-link)="(/[^"]*)"',r'\1="https://workshopsakira.com\2"',s)
assert '<style>' in s and '<script src=' not in s and 'src="/' not in s
(root/'Preview-V3.html').write_text(s)
