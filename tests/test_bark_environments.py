"""Preparation must check out original objects without executing inherited hooks."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_environments as environments


class PreparationIsolationTests(unittest.TestCase):
    def test_replacement_refs_and_post_checkout_hook_cannot_change_preparation(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();repo=root/'repo';repo.mkdir()
            def git(*args):
                return subprocess.check_output(['/usr/bin/git','-C',str(repo),*args],
                    env=environments.git_environment(),stderr=subprocess.PIPE).decode().strip()
            git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid')
            (repo/'source.txt').write_text('approved original\n')
            git('add','source.txt');git('commit','-qm','original');original=git('rev-parse','HEAD')
            (repo/'source.txt').write_text('replacement must not be adopted\n')
            git('commit','-qam','replacement');replacement=git('rev-parse','HEAD')
            git('replace',original,replacement)
            marker=root/'hook-executed'
            hook=repo/'.git/hooks/post-checkout'
            hook.write_text('#!/bin/sh\nprintf ran > '+shlex.quote(str(marker))+'\n');hook.chmod(0o700)
            # Positive fixture control: ordinary lookup does see the replacement.
            ordinary=subprocess.check_output(['/usr/bin/git','-C',str(repo),'show',original+':source.txt'],
                env={'PATH':'/usr/bin:/bin','GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':'/dev/null'})
            self.assertEqual(ordinary,b'replacement must not be adopted\n')
            docs=root/'context/docs/bark/workflow-v2';docs.mkdir(parents=True)
            (docs/'WORKER-ROSTER.json').write_text(json.dumps({'workers':[
                {'id':'working-1','name':'WORKING 1','model':'gpt-6.1-sol','target_directory':'working-1'}]}))
            with mock.patch.object(environments,'PREPARATION_BASE',original),mock.patch.dict(os.environ,{
                'GIT_INDEX_FILE':str(root/'wrong-index'),
                'GIT_CONFIG_COUNT':'1','GIT_CONFIG_KEY_0':'core.hooksPath','GIT_CONFIG_VALUE_0':str(repo/'.git/hooks')}):
                result=environments.prepare(repo,root/'prepared',docs)
            self.assertFalse(marker.exists(),'Preparation executed a Git hook')
            self.assertFalse((root/'wrong-index').exists(),'Caller index leaked into preparation')
            self.assertTrue(result['original_index_unchanged'])
            for row in result['prepared']:
                self.assertEqual((Path(row['worktree'])/'source.txt').read_text(),'approved original\n')
                self.assertEqual(row['base'],original)
                self.assertTrue(row['clean'])
                if row['model'].startswith('claude'):
                    settings=json.loads((Path(row['configuration'])/'claude.settings.json').read_text())
                    write_root=Path(row['configuration'])/'artifacts' if row['id']=='opus-design' else Path(row['worktree'])
                    # Native Claude checks file-writing tools against Edit(path),
                    # not Write(path). A scoped Write rule silently never matches.
                    self.assertEqual(['Edit(/'+str(write_root)+'/**)'],settings['permissions'].get('allow',[]))
                    self.assertFalse(any(rule.startswith('Write(') for rule in settings['permissions']['allow']))
                    self.assertIn('Edit(/'+str(repo/'.git')+'/**)',settings['permissions']['deny'])
                    self.assertEqual(settings['sandbox']['filesystem']['allowWrite'],[str(write_root)])
                    if row['id']=='opus-design':
                        self.assertIn(row['worktree'],settings['sandbox']['filesystem']['denyWrite'])
                        self.assertIn('Edit(/'+row['worktree']+'/**)',settings['permissions']['deny'])
            # The fixture replacement ref is retained, not silently deleted.
            self.assertEqual(git('rev-parse','refs/replace/'+original),replacement)


if __name__=='__main__':unittest.main()
