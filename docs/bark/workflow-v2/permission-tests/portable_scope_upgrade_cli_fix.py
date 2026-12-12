"""Exact new updater CLI view; reuse unchanged9e public transport/guards."""
import hashlib
from pathlib import Path
import stat
import types
from unittest import mock
BASE_SOURCE=Path(__file__).with_name('portable_source_views.py')
BASE_SHA256='a72755b4a6d52569aec415ac4ec4c91b72bf62af3cea7dcd0878f12727663740'
_raw=BASE_SOURCE.read_bytes()
if hashlib.sha256(_raw).hexdigest()!=BASE_SHA256:raise ValueError('Original source view changed')
_base=types.ModuleType('unchanged_bark_public_source_view');_base.__file__=str(BASE_SOURCE)
exec(compile(_raw,str(BASE_SOURCE),'exec'),_base.__dict__)
WORK=_base.WORK
require=_base.require
_read_packet=_base._read_packet
_execute=_base._execute

def run_scope_upgrade_cli_fix(packet,expected_manifest_sha256):
    """Revised35 updater tests over fixed public bytes/fake source metadata."""
    frozen,verify,manifest,_=_read_packet(packet,expected_manifest_sha256)
    scope=WORK/'v2-local/control-capture/task003-file-scope-refinement-20261108'
    plan=scope/'upgrade-plan';updater=WORK/'v2-local/control-capture/r7-mandatory-finding-fixes-20261108/candidate'
    fixed={'source/upgrade_reviewed_source.py':updater/'upgrade_reviewed_source.py',
        'source/test_upgrade.py':updater/'test_upgrade.py',
        'inputs/PLAN.json':plan/'PLAN.json','inputs/installation-before.json':plan/'installation-before.json',
        'inputs/installation-after.json':plan/'installation-after.json',
        'inputs/candidate/profiles.py':scope/'candidate/profiles.py','inputs/candidate/entry.py':scope/'candidate/entry.py',
        'inputs/before/profiles.py':scope/'before/profiles.py','inputs/before/entry.py':scope/'before/entry.py',
        'inputs/original-installer.py':WORK/'v2-local/control-capture/auth-installation-preparation-20261108/install_reviewed_source.py',
        'inputs/original-installation-plan.json':WORK/'v2-local/control-capture/auth-installation-preparation-20261108/INSTALLATION-PLAN.json'}
    for name in ('common.py','native_factory.py','provider_identity.py','resolver.py','storage.py','storage_observation.py','owner_driver.py'):
        fixed['retained/'+name]=WORK/'migration/scripts/bark_deepseek_auth_v1'/name
    for role in ('working-1','working-2','working-3','working-4','working-5','working-6','astra-specialist'):
        fixed['profiles/'+role+'.config.toml']=WORK/'v2-local/state'/role/'config.toml'
    require(set(frozen)==set(fixed)|{'metadata/test_metadata_view.py'},'Undeclared/missing scope updater source')
    require(manifest.get('expected_tests')==35 and manifest.get('updater_sha256')=='a8decc6e287499c7d057e69893263b4e4c93b395e9dce7884e43d2524cfc9365'
            and manifest.get('test_sha256')=='b24ffcfe14799f2a031a7d0cc6480eec068ae1ba51b6fd3a8b26bad9f8b3f4bc',
            'Exact reviewed CLI-fix updater/tests required')
    require(hashlib.sha256(frozen['source/upgrade_reviewed_source.py']).hexdigest()==manifest['updater_sha256']
            and hashlib.sha256(frozen['source/test_upgrade.py']).hexdigest()==manifest['test_sha256'],
            'Reviewed updater/test source drift')
    def modes_unchanged():
        for name in frozen:
            row=manifest['files'][name]
            require(type(row.get('mode')) is int and row['mode']==0o644 and
                    stat.S_IMODE((Path(packet)/name).lstat().st_mode)==row['mode'],'Public packet source mode drift')
    modes_unchanged()
    aliases={fixed[name]:frozen[name] for name in fixed}
    ancestors={parent for path in aliases for parent in path.parents}
    # Only this new view supplies metadata: unit source loaders can keep their
    # regular/single-link/hash assertions without touching any owner-local path.
    import types
    def public_lstat(path,*args,**kwargs):
        path=Path(path)
        if path in aliases:
            return types.SimpleNamespace(st_mode=stat.S_IFREG|0o644,st_nlink=1,st_size=len(aliases[path]),
                st_uid=0,st_dev=1,st_ino=sorted(aliases).index(path)+1,st_mtime_ns=0,st_ctime_ns=0)
        if path in ancestors:
            return types.SimpleNamespace(st_mode=stat.S_IFDIR|0o700,st_nlink=1,st_size=0,
                st_uid=0,st_dev=1,st_ino=0,st_mtime_ns=0,st_ctime_ns=0)
        raise AssertionError('UNMAPPED_PUBLIC_METADATA_FORBIDDEN')
    def public_resolve(path,*args,**kwargs):
        path=Path(path)
        require(path in aliases or path in ancestors,'Unmapped public path resolution forbidden')
        return path
    with (mock.patch.object(Path,'lstat',public_lstat),
          mock.patch.object(Path,'is_symlink',lambda path: stat.S_ISLNK(public_lstat(path).st_mode)),
          mock.patch.object(Path,'resolve',public_resolve)):
        result=_execute(aliases,[('scope_upgrade',updater/'test_upgrade.py',35)])
    verify();modes_unchanged()
    return {'successful':all(r['successful'] for r in result),'suites':result,'public_source_files_verified':len(frozen),
        'actual_native_or_provider_effects':0,'production_source_modified':False,'hosted_CI':False}
