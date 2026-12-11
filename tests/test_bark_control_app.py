"""Real system crypto with synthetic keys; network and real credentials forbidden."""
import base64
import copy
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
import bark_control_app as app

def configuration():
    return {'version':1,'app_id':123,'client_id':'IvDUMMY_ONLY123','slug':'bark-control-dummy','installation_id':456,
            'repository':app.REPO,'repository_id':app.REPO_ID,'permissions':dict(app.PERMISSIONS)}

class FakeGitHub:
    def __init__(self,change=None):self.calls=[];self.change=change
    def call(self,method,path,authorization,body=None):
        self.calls.append((method,path,body))
        if path=='/app':r={'id':123,'slug':'bark-control-dummy','owner':{'login':app.OWNER},'permissions':dict(app.PERMISSIONS)}
        elif path.endswith('/installation'):r={'id':456,'account':{'login':app.OWNER},'repository_selection':'selected','permissions':dict(app.PERMISSIONS),'suspended_at':None}
        elif path.endswith('/access_tokens'):r={'token':'DUMMY_NOT_A_REAL_TOKEN','permissions':dict(app.PERMISSIONS),'expires_at':'2026-10-29T23:00:00Z'}
        elif path.startswith('/installation/repositories'):r={'total_count':1,'repositories':[{'id':app.REPO_ID,'full_name':app.REPO,'private':True,'temp_clone_token':'DUMMY_MUST_NOT_RETURN'}]}
        elif path.endswith('/main'):r={'object':{'sha':'a'*40}}
        else:raise AssertionError('Unexpected route')
        if self.change:self.change(path,r)
        return r

class ControlAppTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        cls.key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
        cls.raw=cls.key.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption())
        cls.password=b'DUMMY_ONLY_local_test_passphrase_2026'
        cls.encrypted=app.encrypt_key(cls.raw,cls.password)

    def test_encrypted_pkcs8_roundtrip_and_wrong_password(self):
        self.assertIn(b'BEGIN ENCRYPTED PRIVATE KEY',self.encrypted[:80])
        self.assertNotIn(self.raw,self.encrypted)
        self.assertEqual(app.encrypted_public_key(self.encrypted,self.password),app.public_key(self.raw))
        with self.assertRaises(ValueError):app.encrypted_public_key(self.encrypted,b'DUMMY_WRONG_PASSWORD')

    def test_rs256_signature_and_bounded_claims(self):
        token=app.app_jwt(self.encrypted,self.password,'IvDUMMY_ONLY123',clock=1793300000)
        header,claims,signature=token.split('.')
        decode=lambda value:base64.urlsafe_b64decode(value+'='*((4-len(value)%4)%4))
        self.assertEqual(json.loads(decode(header)),{'alg':'RS256','typ':'JWT'})
        self.assertEqual(json.loads(decode(claims)),{'iat':1793299940,'exp':1793300540,'iss':'IvDUMMY_ONLY123'})
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding
        self.key.public_key().verify(decode(signature),(header+'.'+claims).encode(),padding.PKCS1v15(),hashes.SHA256())

    def test_configuration_rejects_other_repo_owner_and_extra_grants(self):
        for key,value in [('repository','cffbarkman-oss/bark-research'),('repository_id',1),('app_id',True),('slug','unrelated-app')]:
            row=configuration();row[key]=value
            with self.assertRaises(app.BoundaryError):app.config(row)
        for key in ['administration','workflows','secrets','deployments']:
            row=configuration();row['permissions'][key]='write'
            with self.assertRaises(app.BoundaryError):app.config(row)

    def test_every_mutation_action_rejected_before_credentials(self):
        for action in ['approve','review','dismiss_review','merge','release','deploy','publish_commit','open_pr','update_issue','https://example.com','verify_access/../reviews']:
            with self.assertRaises(app.BoundaryError):app.qualify_action(action)
        app.qualify_action('verify_access')

    def test_network_surface_rejects_mutations_and_unrelated_routes(self):
        client=app.Client()
        with patch.object(client.opener,'open',side_effect=AssertionError('No network permitted in this test')):
            for method,path in [('POST','/repos/'+app.REPO+'/pulls/13/reviews'),('PUT','/repos/'+app.REPO+'/pulls/13/reviews/1/dismissals'),
                                ('POST','/repos/'+app.REPO+'/releases'),('POST','/repos/'+app.REPO+'/deployments'),
                                ('GET','/repos/cffbarkman-oss/bark-research'),('GET','https://evil.invalid/'),('POST','/app/installations/1/access_tokens')]:
                with self.assertRaises(app.BoundaryError):client.call(method,path,'DUMMY',{})

    def test_fixed_token_scope_and_no_credential_in_result(self):
        client=FakeGitHub()
        with patch.object(app,'app_jwt',return_value='DUMMY_JWT'):
            result=app.verify_access(configuration(),b'DUMMY_ENCRYPTED',b'DUMMY_PASSWORD',client)
        self.assertEqual(client.calls[2],('POST','/app/installations/456/access_tokens',{'repository_ids':[app.REPO_ID],'permissions':app.PERMISSIONS}))
        text=json.dumps(result)
        for secret in ['DUMMY_JWT','DUMMY_NOT_A_REAL_TOKEN','DUMMY_MUST_NOT_RETURN']:self.assertNotIn(secret,text)
        self.assertFalse(result['source_write_tested'])

    def test_wrong_app_installation_and_effective_scope_rejected(self):
        changes=[lambda p,r:r.update(id=999) if p=='/app' else None,
                 lambda p,r:r['permissions'].update(administration='write') if p.endswith('/installation') else None,
                 lambda p,r:r.update(repository_selection='all') if p.endswith('/installation') else None,
                 lambda p,r:r.update(total_count=2) if p.startswith('/installation/repositories') else None,
                 lambda p,r:r['repositories'][0].update(full_name='other/private') if p.startswith('/installation/repositories') else None]
        for change in changes:
            with patch.object(app,'app_jwt',return_value='DUMMY_JWT'),self.assertRaises(app.BoundaryError):
                app.verify_access(configuration(),b'DUMMY',b'DUMMY',FakeGitHub(change))

    def test_private_state_symlink_modes_and_overwrite(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();root.chmod(0o700);p=root/'encrypted.pem'
            app.private_create(p,self.encrypted);self.assertEqual(p.stat().st_mode&0o777,0o600)
            self.assertEqual(app.private_read(p),self.encrypted)
            with self.assertRaises(FileExistsError):app.private_create(p,b'overwrite')
            link=root/'link.pem';link.symlink_to(p)
            with self.assertRaises(OSError):app.private_read(link)
            p.chmod(0o644)
            with self.assertRaises(app.BoundaryError):app.private_read(p)

    def test_no_tty_never_requests_key_or_password(self):
        with patch.object(sys.stdin,'isatty',return_value=False),patch.object(app.getpass,'getpass',side_effect=AssertionError('No prompt permitted')):
            with self.assertRaises(app.BoundaryError):app.hidden('DUMMY')

    def test_replaced_file_rejected_before_content_read(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();root.chmod(0o700);p=root/'dummy.pem'
            original=app.private_create(p,b'DUMMY-original');p.rename(root/'retained')
            app.private_create(p,b'DUMMY-replacement')
            with patch.object(app.os,'read',side_effect=AssertionError('Replaced file contents must not be read')):
                with self.assertRaises(app.BoundaryError):app.private_read(p,expected_identity=original)

    def test_real_key_entry_requires_current_completed_qualification(self):
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp).resolve();root.chmod(0o700)
            with self.assertRaises(FileNotFoundError):app.require_qualified_setup(root)
            probe=json.dumps({'phase':'COMPLETE','cleanup_complete':True,'verdict':'PASS_ENCRYPTED_STORE_AND_REQUEST_BOUNDARIES_TESTED_PROFILES'}).encode()
            app.private_create(root/'SETUP-PROBE.json',probe)
            approval={'helper_sha256':hashlib.sha256(Path(app.__file__).read_bytes()).hexdigest(),'probe_sha256':hashlib.sha256(probe).hexdigest(),'independent_review':'PASS_SETUP_READ_ONLY_SCOPE'}
            app.private_create(root/'QUALIFIED-SETUP.json',json.dumps(approval).encode());app.require_qualified_setup(root)
            (root/'SETUP-PROBE.json').write_text('{"phase":"CLEANUP_PENDING"}')
            with self.assertRaises(app.BoundaryError):app.require_qualified_setup(root)

    def test_redirects_rejected_without_forwarding_credentials(self):
        with self.assertRaises(app.BoundaryError):app.NoRedirect().redirect_request(None,None,None,None,None,None)

if __name__=='__main__':unittest.main()
