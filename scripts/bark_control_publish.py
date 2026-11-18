"""Owner-operated publication of one accepted CONTROL bundle; never merge/review.

No arbitrary API path, repository, credential, source-file path or ref update is
accepted by the CLI. Requests and acceptance records live in protected state.
Every publication is one-shot. An uncertain operation requires read-only
reconciliation; it is never retried by this utility.
"""
import argparse
import base64
import datetime
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import sys
import urllib.error
import urllib.parse
import urllib.request

import bark_control_app as app
import bark_handoff as handoff

PREFIX='/repos/'+app.REPO
BASES={'main','workstreams/ps04-integration-2026-10-26'}
PARENTS=BASES|{'migration/workflow-v2-2026-10-28','control/control-authentication-recovery-20261031','control/worker-file-scope-closeout-20261108'}
ROOTS={'docs','scripts','tests','phase-a','qualification'}
ENTRYPOINTS={'AGENTS.md','CLAUDE.md'}
LIMIT=8*1024*1024
FILE_LIMIT=4*1024*1024
BUNDLE_LIMIT=32*1024*1024
APP_BOT_ID=350263885

def digest(raw):return hashlib.sha256(raw).hexdigest()
def canonical(data):return json.dumps(data,sort_keys=True,separators=(',',':')).encode()
def sha(value):return isinstance(value,str) and re.fullmatch(r'[0-9a-f]{40}',value)
def blob(raw):return hashlib.sha1(b'blob '+str(len(raw)).encode()+b'\0'+raw).hexdigest()
def operation(value):
    app.require(isinstance(value,str) and re.fullmatch(r'[a-z0-9][a-z0-9-]{7,79}',value),'Invalid operation ID')
    return value

def path_allowed(path):
    app.require(isinstance(path,str) and path.isascii() and '\\' not in path and '\x00' not in path,'Invalid file path')
    p=PurePosixPath(path)
    app.require(not p.is_absolute() and str(p)==path and all(s not in {'','.','..','.git'} for s in p.parts),'Noncanonical file path')
    app.require(path in ENTRYPOINTS or (len(p.parts)>1 and p.parts[0] in ROOTS),'File path outside approved source roots; workflow/credential changes unsupported')
    try:handoff.safe_path(path)
    except ValueError as error:raise app.BoundaryError(str(error)) from None

def plan(data):
    required={'version','operation_id','parent_branch','parent_sha','base_branch','base_sha','head_branch','title','body','message','files','acceptance_sha256'}
    app.require(isinstance(data,dict) and set(data)==required and data['version']==1,'Unexpected publication fields')
    op=operation(data['operation_id'])
    app.require(data['parent_branch'] in PARENTS and data['base_branch'] in BASES,'Unsupported parent/base branch')
    app.require(sha(data['parent_sha']) and sha(data['base_sha']),'Exact source/base commits required')
    app.require(data['head_branch']=='control/'+op,'Only one new operation-bound CONTROL branch may be created')
    app.require(isinstance(data['title'],str) and 1<=len(data['title'])<=200 and '\n' not in data['title'],'Invalid PR title')
    app.require(isinstance(data['body'],str) and 1<=len(data['body'])<=50000,'Missing reviewed PR body')
    app.require(isinstance(data['message'],str) and 1<=len(data['message'])<=4000,'Missing meaningful commit message')
    app.require(re.fullmatch(r'[0-9a-f]{64}',data['acceptance_sha256']),'Missing pinned implementation acceptance')
    files=data['files'];app.require(isinstance(files,list) and 1<=len(files)<=500,'Bounded nonempty file bundle required')
    seen=set();size=0
    for row in files:
        app.require(isinstance(row,dict) and set(row)=={'path','mode','before_sha','content_base64'},'Unexpected file fields')
        path_allowed(row['path']);app.require(row['path'] not in seen,'Duplicate file path');seen.add(row['path'])
        app.require(row['before_sha'] is None or sha(row['before_sha']),'Invalid file preimage')
        if row['content_base64'] is None:
            app.require(row['path'] not in ENTRYPOINTS,'Required instruction entrypoints cannot be deleted')
            app.require(row['before_sha'] is not None and row['mode'] is None,'Only an existing file may be deleted')
        else:
            app.require(row['mode'] in ({'100644'} if row['path'] in ENTRYPOINTS else {'100644','100755'}) and isinstance(row['content_base64'],str),'Only permitted regular file modes supported')
            try:raw=base64.b64decode(row['content_base64'],validate=True)
            except (ValueError,TypeError):raise app.BoundaryError('Noncanonical base64') from None
            app.require(base64.b64encode(raw).decode()==row['content_base64'],'Noncanonical base64')
            app.require(len(raw)<=FILE_LIMIT,'File exceeds bounded blob readback size')
            try:handoff.validate_file_bytes(row['path'],raw)
            except ValueError as error:raise app.BoundaryError(str(error)) from None
            size+=len(raw);app.require(size<=BUNDLE_LIMIT,'File bundle too large')
    return data

def acceptance(state,data):
    raw=app.private_read(state/'acceptance'/(data['acceptance_sha256']+'.json'),limit=LIMIT)
    app.require(digest(raw)==data['acceptance_sha256'],'Acceptance receipt hash mismatch')
    record=json.loads(raw)
    # The protected receipt is created by CONTROL after actual acceptance, never
    # by workers. Hashes bind it to this exact immutable bundle and source base.
    app.require(record.get('version')==1 and record.get('status')=='ACCEPTED_FOR_DRAFT_PUBLICATION','Implementation is not accepted')
    app.require(record.get('operation_id')==data['operation_id'] and record.get('parent_sha')==data['parent_sha'],'Acceptance/source mismatch')
    app.require(record.get('files_sha256')==digest(canonical(data['files'])),'Accepted bundle mismatch')
    app.require(record.get('title')==data['title'] and record.get('body')==data['body'] and record.get('message')==data['message'],'Publication description changed since acceptance')
    app.require(record.get('base_branch')==data['base_branch'] and record.get('base_sha')==data['base_sha'],'Accepted destination mismatch')
    app.require(record.get('technical_review')=='PASS' and record.get('tests')=='PASS','Review/test gates incomplete')
    app.require(record.get('risk') in {'LOW','MEDIUM','HIGH'},'Missing risk classification')
    if record['risk'] in {'MEDIUM','HIGH'}:app.require(record.get('specialist_review')=='PASS','Independent specialist review required')
    if record['risk']=='HIGH':app.require(record.get('owner_approval')=='APPROVED_FOR_DRAFT_PUBLICATION','Owner approval required for high risk')
    app.require(isinstance(record.get('evidence'),list) and record['evidence'] and all(isinstance(x,str) and x for x in record['evidence']),'Missing acceptance evidence references')
    return record

def branch_path(branch):return PREFIX+'/git/ref/heads/'+urllib.parse.quote(branch,safe='/')

class PublicationClient:
    """Transport with routes and payloads bound to one validated publication."""
    def __init__(self,data):
        self.data=plan(data);self.auth=app.Client();self.token=None
        p=self.data
        self.reads={branch_path(p['parent_branch']),branch_path(p['base_branch']),branch_path(p['head_branch']),
                    PREFIX+'/git/commits/'+p['parent_sha'],self.pr_list_path()}
        self.payloads={};self.optional={branch_path(p['head_branch'])}
        self.commit_identity_reads=set()

    def pr_list_path(self):
        return PREFIX+'/pulls?'+urllib.parse.urlencode({'state':'all','head':app.OWNER+':'+self.data['head_branch'],'base':self.data['base_branch'],'per_page':100})

    def authenticate(self,cfg,encrypted,password):
        client=self
        class AuthOnly:
            def call(self,method,path,authorization,body=None):
                result=client.auth.call(method,path,authorization,body)
                if method=='POST':client.token=result.get('token')
                return result
        result=app.verify_access(cfg,encrypted,password,AuthOnly())
        app.require(self.token,'Missing qualified installation token')
        return result

    def allow_object_read(self,kind,object_sha):
        app.require(kind in {'git/blobs','git/trees','git/commits','commits'} and sha(object_sha),'Invalid verified object')
        path=commit_identity_path(object_sha) if kind=='commits' else PREFIX+'/'+kind+'/'+object_sha+('?recursive=1' if kind=='git/trees' else '')
        self.reads.add(path)
        if kind=='commits':self.commit_identity_reads.add(path)

    def allow_payload(self,kind,body):
        # Each operation below constructs its own fixed semantic payload. No
        # caller-supplied HTTP path, method or arbitrary JSON is exposed by CLI.
        allowed={'blob':'/git/blobs','tree':'/git/trees','commit':'/git/commits','branch':'/git/refs','pr':'/pulls'}
        app.require(kind in allowed,'Unsupported publication operation')
        path=PREFIX+allowed[kind]
        self.payloads[(path,digest(canonical(body)))]=True

    def call(self,method,path,body=None):
        app.require(self.token,'Authenticate before publication')
        app.require((method=='GET' and path in self.reads and body is None) or
                    (method=='POST' and (path,digest(canonical(body))) in self.payloads),'API operation outside exact publication plan')
        request=urllib.request.Request('https://api.github.com'+path,method=method,
            data=canonical(body) if body is not None else None,
            headers={'Authorization':'Bearer '+self.token,'Accept':'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2026-03-10'})
        try:
            with self.auth.opener.open(request,timeout=30) as response:
                # GitHub paginates only the diff-file list on this endpoint;
                # static commit identity is complete on each page. File/tree
                # acceptance uses the separate complete Git-object checks.
                identity_only=method=='GET' and path in self.commit_identity_reads
                app.require('rel="next"' not in response.headers.get('Link','') or identity_only,
                            'Incomplete response pagination')
                raw=response.read(LIMIT+1);app.require(len(raw)<=LIMIT,'Response too large')
        except urllib.error.HTTPError as error:
            if method=='GET' and path in self.optional and error.code==404:return None
            raise app.BoundaryError('Publication API stopped (HTTP '+str(error.code)+'); reconcile before another attempt') from None
        result=json.loads(raw)
        if identity_only:
            app.require(isinstance(result,dict) and result.get('sha')==path.rsplit('/',1)[1].split('?',1)[0],
                        'Commit metadata identity mismatch')
            # A partial diff can never escape as an accepted file inventory.
            return {key:result.get(key) for key in ['sha','author','committer','commit','parents']}
        return result

def leaf_tree(result):
    app.require(result.get('truncated') is False,'Truncated tree cannot qualify publication')
    entries=result.get('tree',[]);app.require(isinstance(entries,list),'Invalid tree response')
    leaves={}
    for row in entries:
        if row.get('type')=='tree':continue
        app.require(row.get('path') not in leaves and sha(row.get('sha')),'Invalid/duplicate tree entry')
        leaves[row['path']]={'mode':row['mode'],'type':row['type'],'sha':row['sha']}
    return leaves

def commit_identity_path(commit):
    app.require(sha(commit),'Exact commit identity required')
    return PREFIX+'/commits/'+commit+'?per_page=1'

def pr_body(data):return data['body']+'\n\n<!-- bark-control-operation: '+data['operation_id']+' -->'

def validate_projected_paths(paths):
    spellings={};leaves={handoff.path_key(p) for p in paths}
    app.require(len(leaves)==len(paths),'Resulting tree has case/Unicode leaf aliases')
    for name in paths:
        p=PurePosixPath(name)
        for depth in range(1,len(p.parts)+1):
            spelling='/'.join(p.parts[:depth]);key=handoff.path_key(spelling)
            app.require(key not in spellings or spellings[key]==spelling,'Resulting tree has ambiguous directory spelling')
            spellings[key]=spelling
            if depth<len(p.parts):app.require(key not in leaves,'Resulting tree has file/directory collision')

def validate_marker(marker,raw,op):
    app.require(marker.get('operation_id')==op and marker.get('scope')=='DRAFT_PUBLICATION_ONLY','Started intent identity mismatch')
    app.require(marker.get('request_sha256')==digest(raw),'Request changed since original start; preserve original intent')
    app.require(marker.get('publisher_sha256')==digest(Path(__file__).read_bytes()) and marker.get('helper_sha256')==digest(Path(app.__file__).read_bytes()) and marker.get('handoff_sha256')==digest(Path(handoff.__file__).read_bytes()),'Original publication code changed; explicit recovery review required')

def verify_app_commit_identity(result,app_slug):
    """Recognize App authorship and GitHub's verified service signing separately."""
    bot=app_slug+'[bot]';author=result.get('author') or {};committer=result.get('committer') or {}
    app.require(author.get('login')==bot,'Commit was not genuinely App-authored')
    if committer.get('login')==bot:return 'APP_AUTHOR_APP_COMMITTER'
    raw=result.get('commit') or {};raw_author=raw.get('author') or {};raw_committer=raw.get('committer') or {}
    verified=raw.get('verification') or {};bot_id=author.get('id')
    app.require(author.get('type')=='Bot' and type(bot_id) is int and bot_id==APP_BOT_ID and
                raw_author.get('name')==bot and raw_author.get('email')==str(bot_id)+'+'+bot+'@users.noreply.github.com',
                'GitHub-signed commit has unexpected App author metadata')
    app.require(committer.get('login')=='web-flow' and committer.get('id')==19864447 and committer.get('type')=='User' and
                raw_committer.get('name')=='GitHub' and raw_committer.get('email')=='noreply@github.com' and
                verified.get('verified') is True and verified.get('reason')=='valid' and
                isinstance(verified.get('signature'),str) and bool(verified['signature']) and
                isinstance(verified.get('payload'),str) and bool(verified['payload']),
                'Commit has neither the App committer nor GitHub verified service signing')
    payload=verified['payload'];parts=payload.split('\n\n',1)
    app.require(len(parts)==2 and parts[1]==raw.get('message'),'Verified signed message differs from commit')
    parents=[x['sha'] for x in result.get('parents',[])]
    lines=parts[0].split('\n');expected=['tree '+raw.get('tree',{}).get('sha','')]+['parent '+x for x in parents]
    app.require(lines[:len(expected)]==expected and len(lines)==len(expected)+2,'Verified signed tree/parents differ from commit')
    for line,kind,metadata in zip(lines[len(expected):],['author','committer'],[raw_author,raw_committer]):
        prefix=kind+' '+metadata['name']+' <'+metadata['email']+'> '
        app.require(line.startswith(prefix),'Verified signed identity differs from commit')
        clock=re.fullmatch(r'([0-9]+) ([+-][0-9]{4})',line[len(prefix):])
        app.require(clock is not None,'Invalid signed identity time')
        try:
            actual_time=datetime.datetime.fromtimestamp(int(clock[1]),datetime.timezone.utc)
            reported_time=datetime.datetime.fromisoformat(metadata['date'].replace('Z','+00:00'))
        except (KeyError,TypeError,ValueError,OverflowError):raise app.BoundaryError('Invalid reported identity time') from None
        app.require(actual_time==reported_time,'Verified signed identity time differs from commit')
    return 'APP_AUTHOR_GITHUB_VERIFIED_SERVICE_COMMITTER'

def publish(data,client,log,*,verified_source_parent=None):
    """No retries. An internal recovery caller may bind a separately verified parent.

    The normal CLI never supplies that override. Live parent/base leases always
    use the original request; recovery verifies its preserved intermediate
    commit before invoking this shared exact-tree publication engine.
    """
    p=plan(data)
    app.require(client.call('GET',branch_path(p['parent_branch']))['object']['sha']==p['parent_sha'],'Parent branch changed')
    app.require(client.call('GET',branch_path(p['base_branch']))['object']['sha']==p['base_sha'],'Destination branch changed')
    app.require(client.call('GET',branch_path(p['head_branch'])) is None,'Operation branch already exists; reconcile')
    app.require(client.call('GET',client.pr_list_path())==[],'Operation PR already exists; reconcile')
    source_parent=p['parent_sha'] if verified_source_parent is None else verified_source_parent
    app.require(sha(source_parent),'Invalid verified recovery source')
    if verified_source_parent is not None:client.allow_object_read('git/commits',source_parent)
    parent=client.call('GET',PREFIX+'/git/commits/'+source_parent);base_tree=parent['tree']['sha'];app.require(sha(base_tree),'Invalid parent tree')
    client.allow_object_read('git/trees',base_tree)
    original=leaf_tree(client.call('GET',PREFIX+'/git/trees/'+base_tree+'?recursive=1'));expected=dict(original);entries=[]
    # Check every preimage before the first immutable Git object is created.
    for row in p['files']:
        old=original.get(row['path']);app.require((old['sha'] if old else None)==row['before_sha'],'File preimage mismatch')
        app.require(old is None or old['type']=='blob' and old['mode'] in {'100644','100755'},'Unsupported preimage type')
        if row['content_base64'] is not None and old:
            app.require(blob(base64.b64decode(row['content_base64']))!=old['sha'] or row['mode']!=old['mode'],'Unchanged file does not justify publication')
        if row['content_base64'] is None:expected.pop(row['path'])
        else:expected[row['path']]={'mode':row['mode'],'type':'blob','sha':blob(base64.b64decode(row['content_base64']))}
    validate_projected_paths(expected)
    for row in p['files']:
        if row['content_base64'] is None:
            entries.append({'path':row['path'],'mode':original[row['path']]['mode'],'type':'blob','sha':None});continue
        content=base64.b64decode(row['content_base64']);expected_sha=blob(content)
        payload={'encoding':'base64','content':row['content_base64']};client.allow_payload('blob',payload)
        result=client.call('POST',PREFIX+'/git/blobs',payload);app.require(result.get('sha')==expected_sha,'Blob readback identity mismatch')
        log('blob',{'path':row['path'],'sha':expected_sha})
        client.allow_object_read('git/blobs',expected_sha);readback=client.call('GET',PREFIX+'/git/blobs/'+expected_sha)
        app.require(readback.get('sha')==expected_sha and readback.get('encoding')=='base64' and
                    re.sub(r'\s','',readback.get('content',''))==row['content_base64'],'Exact published bytes differ from accepted file')
        entry={'mode':row['mode'],'type':'blob','sha':expected_sha};expected[row['path']]=entry;entries.append({'path':row['path'],**entry})
    payload={'base_tree':base_tree,'tree':entries};client.allow_payload('tree',payload)
    tree=client.call('POST',PREFIX+'/git/trees',payload)['sha'];app.require(sha(tree) and tree!=base_tree,'No meaningful tree change')
    log('tree',{'sha':tree});client.allow_object_read('git/trees',tree)
    app.require(leaf_tree(client.call('GET',PREFIX+'/git/trees/'+tree+'?recursive=1'))==expected,'Complete resulting tree differs from accepted bundle')
    payload={'message':p['message'],'tree':tree,'parents':[source_parent]};client.allow_payload('commit',payload)
    commit=client.call('POST',PREFIX+'/git/commits',payload)['sha'];app.require(sha(commit),'Invalid integration commit');log('commit',{'sha':commit})
    client.allow_object_read('commits',commit);authored=client.call('GET',commit_identity_path(commit))
    bot=client.app_slug+'[bot]';attribution=verify_app_commit_identity(authored,client.app_slug)
    app.require(authored.get('commit',{}).get('tree',{}).get('sha')==tree and [x['sha'] for x in authored.get('parents',[])]==[source_parent],'Commit source binding mismatch')
    # A new branch only: never update main, a protected base or an existing ref.
    app.require(client.call('GET',branch_path(p['parent_branch']))['object']['sha']==p['parent_sha'],'Parent changed during publication')
    app.require(client.call('GET',branch_path(p['base_branch']))['object']['sha']==p['base_sha'],'Destination changed during publication')
    payload={'ref':'refs/heads/'+p['head_branch'],'sha':commit};client.allow_payload('branch',payload)
    result=client.call('POST',PREFIX+'/git/refs',payload)
    app.require(result.get('ref')==payload['ref'] and result.get('object',{}).get('sha')==commit,'Branch identity mismatch');log('branch',{'ref':payload['ref'],'sha':commit})
    app.require(client.call('GET',branch_path(p['head_branch']))['object']['sha']==commit,'Published branch changed')
    payload={'title':p['title'],'body':pr_body(p),'head':p['head_branch'],'base':p['base_branch'],'draft':True,'maintainer_can_modify':False};client.allow_payload('pr',payload)
    result=client.call('POST',PREFIX+'/pulls',payload)
    app.require(result.get('user',{}).get('login')==bot and result.get('draft') is True and result.get('state')=='open','PR identity/state mismatch')
    app.require(result.get('head',{}).get('sha')==commit and result.get('head',{}).get('ref')==p['head_branch'] and result.get('base',{}).get('ref')==p['base_branch'],'PR ref mismatch')
    app.require(result.get('title')==p['title'] and result.get('body')==pr_body(p),'PR description mismatch')
    number=result.get('number');app.require(type(number) is int and number>0,'Invalid PR number')
    url='https://github.com/'+app.REPO+'/pull/'+str(number)
    app.require(result.get('html_url')==url,'Unexpected PR URL');log('pr',{'number':number,'url':url,'sha':commit})
    # The created artifact is acknowledged before any late-base failure; a
    # consumed operation can only reconcile and never repeat the PR POST.
    app.require(result.get('base',{}).get('sha')==p['base_sha'],
                'PR base commit differs from accepted base; preserve created PR and reconcile')
    app.require(client.call('GET',branch_path(p['head_branch']))['object']['sha']==commit,'Head changed after PR creation')
    return {'operation_id':p['operation_id'],'commit':commit,'source_parent_commit':source_parent,'commit_attribution':attribution,'pr_url':url,'pr_number':number,'draft':True,'merged':False,'human_review_eligibility_tested':False,'CI_status':'NOT_QUALIFIED_BY_PUBLICATION','V2_active':False}

def qualified_extension(state):
    receipt=json.loads(app.private_read(state/'QUALIFIED-PUBLISHER.json'))
    app.require(receipt.get('publisher_sha256')==digest(Path(__file__).read_bytes()) and receipt.get('helper_sha256')==digest(Path(app.__file__).read_bytes()),'Publication code changed since independent qualification')
    app.require(receipt.get('handoff_sha256')==digest(Path(handoff.__file__).read_bytes()),'Shared credential guard changed since independent qualification')
    app.require(receipt.get('review')=='PASS_TYPED_DRAFT_PUBLICATION_ONLY' and receipt.get('negative_controls')=='PASS','Publication interface is unqualified')

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('command',choices=['publish','reconcile']);parser.add_argument('operation_id');args=parser.parse_args()
    op=operation(args.operation_id);state=app.private_directory(app.STATE);app.require_qualified_setup(state);qualified_extension(state)
    raw=app.private_read(state/'requests'/(op+'.json'),limit=BUNDLE_LIMIT*2);data=plan(json.loads(raw));app.require(data['operation_id']==op,'Request/operation mismatch');accepted=acceptance(state,data)
    app.require(accepted.get('recovery_required') is not True,'Recovery-only intent requires the separately qualified recovery entry point')
    folder=state/'publications';app.private_directory(folder);marker=folder/(op+'.STARTED.json')
    if args.command=='publish':app.require(not marker.exists(),'One-shot operation already started; use read-only reconcile')
    else:
        app.require(marker.exists(),'No started operation to reconcile')
        validate_marker(json.loads(app.private_read(marker)),raw,op)
    cfg=app.config(json.loads(app.private_read(state/'app.json')))
    app.require(sys.stdin.isatty() and sys.stdout.isatty(),'Owner-operated Terminal required')
    print(json.dumps({'operation_id':op,'command':args.command,'files':len(data['files']),'parent_sha':data['parent_sha'],'base_sha':data['base_sha'],'new_branch':data['head_branch'],'title':data['title'],'request_sha256':digest(raw),'merge_allowed':False,'reviews_allowed':False},indent=2))
    app.require(input('Type '+args.command.upper()+' to continue: ')==args.command.upper(),'Operation not authorized')
    password=app.hidden('Local App-key passphrase (hidden, not saved): ').encode()
    client=PublicationClient(data);client.app_slug=cfg['slug'];client.authenticate(cfg,app.private_read(state/'credentials/app-key.pkcs8.pem'),password)
    if args.command=='reconcile':
        result={'operation_id':op,'branch':client.call('GET',branch_path(data['head_branch'])),'pull_requests':client.call('GET',client.pr_list_path()),'writes_attempted':False}
        # Filter all returned API metadata before saving/printing.
        result={'operation_id':op,'branch_sha':result['branch'].get('object',{}).get('sha') if result['branch'] else None,'pull_requests':[{'number':x.get('number'),'author':x.get('user',{}).get('login'),'head_sha':x.get('head',{}).get('sha'),'state':x.get('state'),'draft':x.get('draft')} for x in result['pull_requests']],'writes_attempted':False,'automatic_retry_allowed':False}
        app.private_create(folder/(op+'.RECONCILED-'+str(__import__('time').time_ns())+'.json'),canonical(result)+b'\n');print(json.dumps(result,indent=2));return
    app.private_create(marker,canonical({'utc':app.now(),'operation_id':op,'request_sha256':digest(raw),'publisher_sha256':digest(Path(__file__).read_bytes()),'helper_sha256':digest(Path(app.__file__).read_bytes()),'handoff_sha256':digest(Path(handoff.__file__).read_bytes()),'scope':'DRAFT_PUBLICATION_ONLY'})+b'\n')
    sequence=0
    def log(kind,facts):
        nonlocal sequence
        sequence+=1;app.private_create(folder/(op+'.'+str(sequence).zfill(4)+'.json'),canonical({'utc':app.now(),'effect':kind,**facts})+b'\n')
    result=publish(data,client,log);app.private_create(folder/(op+'.COMPLETE.json'),canonical(result)+b'\n');print(json.dumps(result,indent=2))

if __name__=='__main__':
    try:main()
    except (Exception,KeyboardInterrupt) as error:
        print('CONTROL publication stopped: '+type(error).__name__+'. Preserve the operation records and reconcile; no credential contents printed.',file=sys.stderr);raise SystemExit(1)
