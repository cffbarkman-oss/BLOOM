#!/usr/bin/env python3
"""Decode private text parts and safely extract preservation data. Never starts Bark."""
import argparse,pathlib,json,base64,hashlib,tarfile,shutil
a=argparse.ArgumentParser();a.add_argument('--manifest',type=pathlib.Path,required=True);a.add_argument('--parts-root',type=pathlib.Path,required=True);a.add_argument('--output',type=pathlib.Path,required=True);n=a.parse_args()
m=json.loads(n.manifest.read_text());n.output.mkdir(parents=True,exist_ok=False)
for item in m['artifacts']:
    out=n.output/item['name'];digest=hashlib.sha256();count=0
    with out.open('xb') as f:
        for part in item['parts']:
            text=(n.parts_root/part['path']).read_bytes();assert len(text)==part['text_bytes'] and hashlib.sha256(text).hexdigest()==part['text_sha256']
            data=base64.b64decode(text,validate=True);assert len(data)==part['bytes'] and hashlib.sha256(data).hexdigest()==part['sha256']
            f.write(data);digest.update(data);count+=len(data)
    assert count==item['bytes'] and digest.hexdigest()==item['sha256']
archive=n.output/'bark-preserved-state.tar.gz';dest=n.output/'state';dest.mkdir()
with tarfile.open(archive,'r:gz') as t:
    for member in t:
        p=pathlib.PurePosixPath(member.name)
        if p.is_absolute() or '..' in p.parts or not (member.isdir() or member.isfile()):raise RuntimeError('UNSAFE_ARCHIVE_MEMBER')
        out=dest.joinpath(*p.parts)
        if member.isdir():out.mkdir(parents=True,exist_ok=True)
        else:
            out.parent.mkdir(parents=True,exist_ok=True)
            with out.open('xb') as f:shutil.copyfileobj(t.extractfile(member),f)
checks=json.loads((dest/'payload/PAYLOAD-SHA256.json').read_text())
for rec in checks:
    p=dest/rec['path'];b=p.read_bytes();assert len(b)==rec['bytes'] and hashlib.sha256(b).hexdigest()==rec['sha256']
print(json.dumps({'status':'PASS','artifacts':len(m['artifacts']),'payload_files_verified':len(checks),'tasks_started':False,'authority_transferred':False}))
