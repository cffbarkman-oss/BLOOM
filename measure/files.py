import json,re,glob
pk=json.load(open('package.json'));run=set()
for x in pk['scripts']['test'].split():
    if x.endswith(('.js','.mjs')) and 'with-tmpdir' not in x and '=' not in x: run|=set(glob.glob(x))
src=open('scripts/check-all.mjs').read()
gate=set(re.findall(r'"(scripts/[^"]*test\.mjs)"',src))-run
import sys; print('\n'.join(sorted(run if sys.argv[1]=='npm' else gate)))
