#!/usr/bin/env python3
"""Explicit read-only source/text capture; never imports/builds/executes vendor code."""
from pathlib import Path, PurePosixPath
import argparse
import datetime
import hashlib
import json
import subprocess
HERE = Path(__file__).resolve().parent
SELECTION = {
 'pump-fun/pump-public-docs': ['README.md','docs/instructions/COIN_CREATION.md','docs/PUMP_PROGRAM_README.md'],
 'raydium-io/raydium-cp-swap': ['LICENSE','README.md','programs/cp-swap/Cargo.toml','programs/cp-swap/src/lib.rs','programs/cp-swap/src/states/config.rs','programs/cp-swap/src/states/pool.rs','programs/cp-swap/src/instructions/initialize.rs','programs/cp-swap/src/instructions/initialize_with_permission.rs','programs/cp-swap/src/instructions/withdraw.rs','programs/cp-swap/src/instructions/collect_creator_fee.rs','programs/cp-swap/src/instructions/admin/update_config.rs','programs/cp-swap/src/utils/token.rs'],
 'raydium-io/raydium-sdk-V2': ['LICENSE','package.json','src/common/programId.ts','src/raydium/launchpad/instrument.ts','src/raydium/launchpad/layout.ts','src/raydium/launchpad/launchpad.ts','src/raydium/launchpad/type.ts','src/raydium/launchpad/curveRule.ts','src/raydium/cpmm/instruction.ts','src/raydium/cpmm/cpmm.ts','src/raydium/cpmm/layout.ts'],
 'raydium-io/raydium-sdk-V2-demo': ['README.md','package.json','src/launchpad/createMint.ts','src/launchpad/createPlatform.ts','src/launchpad/updatePlatform.ts','src/cpmm/createCpmmPool.ts','src/cpmm/lockLiquidity.ts','src/cpmm/harvestLockLiquidity.ts'],
 'raydium-io/raydium-idl': ['README.md','raydium_launchpad/raydium_launchpad.json','raydium_cpmm/raydium_cp_swap.json'],
 'MeteoraAg/dynamic-bonding-curve': ['license.md','README.md','programs/dynamic-bonding-curve/src/state/config.rs','programs/dynamic-bonding-curve/src/instructions/migration/dynamic_amm_v2/migrate_damm_v2_initialize_pool.rs','programs/dynamic-bonding-curve/src/migration_handler/concentrated_liquidity.rs'],
}
parser=argparse.ArgumentParser()
parser.add_argument('--capture',action='store_true',help='Read the already fetched exact Git objects into source-only text snapshots')
args=parser.parse_args()
pins=json.loads((HERE/'REPOSITORY-PINS.json').read_text())
if args.capture:
 rows=[]
 for record in pins['repositories']:
  repo=record['repository']
  if repo not in SELECTION or record['status']!='exact_git_object_fetched':continue
  git=HERE/'.objects'/repo.replace('/','__');pin=record['commit']
  for relative in SELECTION[repo]:
   p=PurePosixPath(relative);assert not p.is_absolute() and '..' not in p.parts
   data=subprocess.check_output(['git','--git-dir',str(git),'show',pin+':'+relative]);assert len(data)<1_500_000
   expected=subprocess.check_output(['git','--git-dir',str(git),'rev-parse',pin+':'+relative],text=True).strip();blob=hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest();assert blob==expected
   data.decode('utf-8');target=HERE/'sources'/repo.replace('/','__')/(relative+'.txt');target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
   rows.append({'repository':repo,'commit':pin,'source_path':relative,'url':f'https://github.com/{repo}/blob/{pin}/{relative}','git_blob_sha1':blob,'sha256':hashlib.sha256(data).hexdigest(),'bytes':len(data),'local':target.relative_to(HERE).as_posix()})
 (HERE/'SOURCE-MANIFEST.json').write_text(json.dumps({'captured_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'meaning':'Exact pinned source/IDL/package/license text samples only; no SDK/program code executed and no deployment/configuration inferred','sources':rows},indent=2)+'\n')
else:
 manifest=json.loads((HERE/'SOURCE-MANIFEST.json').read_text())
 for item in manifest['sources']:
  data=(HERE/item['local']).read_bytes();assert len(data)==item['bytes'] and hashlib.sha256(data).hexdigest()==item['sha256'];assert hashlib.sha1(f'blob {len(data)}\0'.encode()+data).hexdigest()==item['git_blob_sha1']
 print('Verified',len(manifest['sources']),'pinned source-only text samples; no vendor code executed')
