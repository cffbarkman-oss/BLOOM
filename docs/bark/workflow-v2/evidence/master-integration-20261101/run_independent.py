from run_commands import *
import shutil
(O/'tests').mkdir(exist_ok=True)
prior=P/'review-2484c04ebea5/tests/independent_checks.py'
src=prior.read_text();old="    path=OUT/label/'scripts/bark_scorecard.py'";assert old in src
new="    path={'reconstructed':CANDIDATE,'base':BASE,'revision2':REVISION2}[label]/'scripts/bark_scorecard.py'"
src=src.replace('OUT=Path(__file__).resolve().parents[1]','OUT=Path(__file__).resolve().parents[1]\nCANDIDATE=Path('+repr(str(C))+')\nBASE=Path('+repr(str(P/'review-2484c04ebea5/base'))+')\nREVISION2=Path('+repr(str(P/'review-2484c04ebea5/revision2'))+')').replace(old,new)
(O/'tests/independent_checks.py').write_text(src)
shutil.copytree(P/'review-2484c04ebea5/tests/original-ordering',O/'tests/original-ordering')
(O/'tests/independent-adaptation.json').write_text(json.dumps({'source':str(prior),'source_sha256':hashlib.sha256(prior.read_bytes()).hexdigest(),'changes':'Only module paths load exact integration candidate/accepted baseline/revision2; OUT resolves to NEW review root. Assertions and fixture bytes unchanged.','candidate_script_sha256':hashlib.sha256(src.encode()).hexdigest()},indent=2)+'\n')
run('independent-scorecard-8-checks',[PY,'-B',str(O/'tests/independent_checks.py')])
