"""Source-only synchronous merge adapter; no authentication or CLI entrypoint.

The unchanged typed merge client still permits exactly one original PUT body.
Only the local clean-state precondition gains a narrowly evidenced ref-fence
case. The observed PR state stays blocked. GitHub remains responsible for every
non-bypassable classic review/CI rule. No async fallback or retry is provided.
"""
import collections
import datetime
import hashlib
import json
import re

APP = 5541072
INSTALLATION = 176882537
BRANCH_RULE = 26770475
TAG_RULE = 26773250
IMMUTABLE_RULE = 26780130
IMMUTABLE_VERSION = '2026-11-08T01:42:12.455+01:00'
BRANCH = 'workstreams/ps04-integration-2026-10-26'
NAMES = {'Static artifact integrity', 'Bark workflow contract and handoff', 'Bark accepted runtime contracts'}
RULES = [{'type':'deletion'}, {'type':'creation'}, {'type':'update'}]
IMMUTABLE_CONDITIONS = {'ref_name':{'exclude':['refs/heads/'+BRANCH],'include':['~ALL']}}
IMMUTABLE_RULES = [{'type':'deletion'}, {'type':'update'}]
CLASSIC = {'required_PR':True, 'approvals':1, 'dismiss_stale':True,
    'latest_push_independent_approval':True, 'up_to_date':True, 'conversation_resolution':True,
    'admin_bypass_disabled':True, 'require_signed_commits':False, 'linear_history':False,
    'deployments_required':False, 'locked_branch':False, 'force_pushes':False, 'deletions':False}

def canonical(value): return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def sha(value): return hashlib.sha256(value).hexdigest()
def require(value,message):
    if not value: raise ValueError(message)

def rule_instant(value):
    # RFC3339 seconds with explicit offset, at most Python's exact microsecond
    # precision. Never truncate extra precision or interpret a naive/local date.
    require(type(value) is str and re.fullmatch(
        r'[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]'
        r'(?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])',value)
        and not value.endswith('-00:00'),
        'Invalid rule timestamp')
    try:
        stamp=datetime.datetime.fromisoformat(value[:-1]+'+00:00' if value.endswith('Z') else value)
        require(stamp.tzinfo is not None and stamp.utcoffset() is not None,'Invalid rule timestamp')
        return stamp.astimezone(datetime.timezone.utc)
    except (ValueError,OverflowError):
        raise ValueError('Invalid rule timestamp') from None

def same_rule_instant(left,right):
    return rule_instant(left)==rule_instant(right)

def failure_details(error):
    # Only fixed source messages become metadata; never return raw exceptions.
    reasons={'Invalid rule timestamp':'INVALID_RULE_TIMESTAMP',
        'Additional or missing repository rules':'RULESET_INVENTORY',
        'Inherited, inactive or unrelated rules require separate reconciliation':'RULESET_SOURCE_ENFORCEMENT',
        'Rule scope/content changed; no general blocked-state exemption':'RULE_SCOPE_CONTENT',
        'Owner/App rule-version or content differs':'OWNER_APP_VERSION_OR_CONTENT',
        'Actual App bypass scope differs':'APP_BYPASS_SCOPE',
        'Actual bypass actors widened/changed':'BRANCH_BYPASS_ACTORS',
        'Immutable non-integration refs policy changed or bypassable':'IMMUTABLE_POLICY_OR_BYPASS'}
    return {'reason_class':reasons.get(str(error),'UNCLASSIFIED_GUARD_OR_TRANSPORT')}

def policy_paths(base):
    return {'rulesets':base.PREFIX+'/rulesets?includes_parents=true',
        'branch_rule':base.PREFIX+'/rulesets/'+str(BRANCH_RULE),
        'tag_rule':base.PREFIX+'/rulesets/'+str(TAG_RULE),
        'immutable_rule':base.PREFIX+'/rulesets/'+str(IMMUTABLE_RULE)}

def proof(raw, expected_sha256, s, now=None):
    require(type(raw) is bytes and re.fullmatch('[0-9a-f]{64}',expected_sha256 or '')
            and sha(raw)==expected_sha256,'Protected reviewed ref-fence proof hash differs')
    def unique(pairs):
        result={}
        for key,item in pairs:
            require(key not in result,'Duplicate proof JSON field');result[key]=item
        return result
    def finite(_):raise ValueError('Nonfinite proof JSON value')
    value=json.loads(raw,object_pairs_hook=unique,parse_constant=finite)
    required={'schema','operation_id','pr_number','head_sha','base_sha','tree_sha','main_sha',
        'base_branch','observed_at','caller','owner_branch_rule','owner_immutable_rule','classic','source_receipt_sha256'}
    require(type(value) is dict and set(value)==required and value['schema']=='BARK_REF_FENCE_MERGE_PROOF_V1','Ref-fence proof schema')
    for key in ('operation_id','pr_number','head_sha','base_sha','tree_sha','main_sha','base_branch'):
        require(value[key]==s[key],'Ref-fence proof belongs to different operation/source')
    require(value['base_branch']==BRANCH,'Main or unrelated target forbidden')
    when=datetime.datetime.fromisoformat(value['observed_at']);clock=now or datetime.datetime.now(datetime.timezone.utc)
    require(when.tzinfo is not None and -30 <= (clock-when).total_seconds() <= 1800,'Ref-fence owner observation is stale')
    require(value['caller']=={'app_id':APP,'installation_id':INSTALLATION},'Different caller bypass forbidden')
    require(type(value['source_receipt_sha256']) is dict and set(value['source_receipt_sha256'])=={'app_context','owner_rule','immutable_rule','classic_UI'}
        and all(type(x) is str and re.fullmatch('[0-9a-f]{64}',x) for x in value['source_receipt_sha256'].values()),'Missing reviewed provenance pins')
    owner=value['owner_branch_rule']
    require(type(owner) is dict and owner.get('bypass_actors')==[{'actor_id':APP,'actor_type':'Integration','bypass_mode':'always'}],
            'Only the existing exact App ref-rule exemption is permitted')
    require(type(owner.get('updated_at')) is str and owner['updated_at'],'Exact owner-observed rule version missing')
    rule_instant(owner['updated_at'])
    immutable=value['owner_immutable_rule']
    require(type(immutable) is dict and immutable.get('id')==IMMUTABLE_RULE and immutable.get('target')=='branch'
        and immutable.get('source')=='cffbarkman-oss/BLOOM' and immutable.get('source_type')=='Repository'
        and immutable.get('enforcement')=='active' and immutable.get('conditions')==IMMUTABLE_CONDITIONS
        and immutable.get('rules')==IMMUTABLE_RULES and same_rule_instant(immutable.get('updated_at'),IMMUTABLE_VERSION)
        and immutable.get('bypass_actors')==[],'Owner proof does not preserve the exact immutable-other-refs rule')
    classic=value['classic'];require(type(classic) is dict,'Missing independent classic-rule observation')
    require(all(classic.get(key)==expected and type(classic.get(key)) is type(expected) for key,expected in CLASSIC.items()),
        'Classic protections changed or would be bypassed')
    names=classic.get('required_GitHub_Actions_checks')
    require(type(names) is list and len(names)==3 and set(names)==NAMES,'Different classic CI bindings')
    return value

def fresh_ref_fence(base, client, value, *, stage='FIRST'):
    paths=policy_paths(base)
    require(stage in {'FIRST','FINAL'},'Invalid fixed policy-read stage')
    def read(name):
        try:return client.call('GET',paths[name])
        finally:client.last_phase='POLICY_'+stage+'_'+name.upper()
    # The existing typed client remains the only transport. Add fixed reads,
    # never a new mutation, token, host, endpoint parameter or PUT body.
    client.reads.update(paths.values())
    rows=read('rulesets')
    require(type(rows) is list and len(rows)==3 and {x.get('id') for x in rows}=={BRANCH_RULE,TAG_RULE,IMMUTABLE_RULE},'Additional or missing repository rules')
    require(all(x.get('source')==base.app.REPO and x.get('source_type')=='Repository' and x.get('enforcement')=='active' for x in rows),
        'Inherited, inactive or unrelated rules require separate reconciliation')
    branch=read('branch_rule');tag=read('tag_rule')
    immutable=read('immutable_rule')
    for item,rid,target in ((branch,BRANCH_RULE,'branch'),(tag,TAG_RULE,'tag')):
        require(type(item) is dict and item.get('id')==rid and item.get('target')==target and item.get('source')==base.app.REPO
            and item.get('source_type')=='Repository' and item.get('enforcement')=='active'
            and item.get('conditions')=={'ref_name':{'exclude':[],'include':['~ALL']}} and item.get('rules')==RULES,
            'Rule scope/content changed; no general blocked-state exemption')
    owner=value['owner_branch_rule']
    keys=('id','target','source','source_type','enforcement','conditions','rules')
    require(all(branch.get(key)==owner.get(key) for key in keys)
        and same_rule_instant(branch.get('updated_at'),owner.get('updated_at')),'Owner/App rule-version or content differs')
    require(branch.get('current_user_can_bypass')=='always' and tag.get('current_user_can_bypass')=='never','Actual App bypass scope differs')
    # App projections may omit bypass_actors. If supplied, they must match the
    # independently pinned owner list; omission alone never creates a grant.
    require(branch.get('bypass_actors') in (None,owner['bypass_actors']),'Actual bypass actors widened/changed')
    frozen=value['owner_immutable_rule']
    immutable_keys=('id','target','source','source_type','enforcement','conditions','rules')
    require(all(immutable.get(key)==frozen.get(key) for key in immutable_keys)
        and same_rule_instant(immutable.get('updated_at'),frozen.get('updated_at'))
        and immutable.get('bypass_actors') in (None,[])
        and immutable.get('current_user_can_bypass')=='never','Immutable non-integration refs policy changed or bypassable')
    return {'rule_id':BRANCH_RULE,'app_id':APP,'updated_at':branch['updated_at'],
        'scope':'Existing creation/update/deletion ref rule only', 'classic_bypass_permitted':False,
        'immutable_other_refs_rule_id':IMMUTABLE_RULE,'immutable_other_refs_version':IMMUTABLE_VERSION}

def pr_identity(base,s,p,*,merged=False,ref_fence=None):
    require(type(p) is dict,'Wrong PR response type')
    if merged or p.get('mergeable_state')=='clean':
        return base.pr_identity(s,p,merged=merged)
    # Keep every original identity/base/readiness axis. Do not manufacture a
    # clean projection for the old helper or accept a general blocked PR.
    require(type(p) is dict and p.get('number')==s['pr_number'] and p.get('user',{}).get('login')==base.BOT,'Wrong PR identity')
    require(p.get('head',{}).get('sha')==s['head_sha'] and p['head'].get('ref')==s['head_branch']
        and p.get('base',{}).get('ref')==BRANCH,'Wrong head/ref/target')
    for key in ('head','base'):
        repo=p[key].get('repo') or {};require(repo.get('id')==base.app.REPO_ID and repo.get('full_name')==base.app.REPO,'Repository substitution')
    require(p.get('merged') is False and p.get('draft') is False and p.get('state')=='open'
        and p['base'].get('sha')==s['base_sha'] and p.get('mergeable') is True
        and p.get('mergeable_state')=='blocked','Changed/unqualified PR conditions')
    require(type(ref_fence) is dict and ref_fence.get('rule_id')==BRANCH_RULE and ref_fence.get('app_id')==APP
        and ref_fence.get('classic_bypass_permitted') is False
        and ref_fence.get('immutable_other_refs_rule_id')==IMMUTABLE_RULE
        and ref_fence.get('immutable_other_refs_version')==IMMUTABLE_VERSION,'Missing exact current ref-fence qualification')

def preflight(base,client,proof_raw,proof_sha256):
    s,p=client.spec,client.path;value=proof(proof_raw,proof_sha256,s)
    exemption=fresh_ref_fence(base,client,value,stage='FIRST')
    observed=client.call('GET',p['pr']);pr_identity(base,s,observed,ref_fence=exemption)
    require(client.call('GET',p['ref']).get('object',{}).get('sha')==s['base_sha'],'Target changed')
    require(client.call('GET',p['main']).get('object',{}).get('sha')==s['main_sha'],'Main changed')
    h=client.call('GET',p['head']);require(h.get('sha')==s['head_sha'] and h.get('tree',{}).get('sha')==s['tree_sha'],'Accepted tree changed')
    reviews=client.call('GET',p['reviews']);require(type(reviews) is list,'Invalid review inventory');latest={}
    for row in sorted(reviews,key=lambda x:x['id']):
        if row.get('state') not in {'PENDING','COMMENTED'}:latest[row['user']['login']]=row
    r=latest.get('cffbarkman-oss',{})
    require(r.get('id')==s['human_review_id'] and r.get('state')=='APPROVED' and r.get('commit_id')==s['head_sha']
        and r.get('user',{}).get('id')==312189392,'Exact independent human approval missing')
    require(not any(x.get('state')=='CHANGES_REQUESTED' for x in latest.values()),'Unresolved requested changes')
    checks=client.call('GET',p['checks']);rows=checks.get('check_runs')
    require(type(rows) is list and checks.get('total_count')==len(rows)==6 and {r.get('id') for r in rows}==set(s['check_ids'])
        and collections.Counter(r.get('name') for r in rows)==collections.Counter({name:2 for name in NAMES}),'Changed/incomplete checks')
    require(all(r.get('head_sha')==s['head_sha'] and r.get('status')=='completed' and r.get('conclusion')=='success'
        and r.get('app',{}).get('slug')=='github-actions' for r in rows),'Exact-head Actions checks not successful')
    opened=client.call('GET',p['open_prs']);require(type(opened) is list and all(x.get('auto_merge') is None
        for x in opened if x.get('base',{}).get('ref')==BRANCH),'Competing auto-merge route')
    exemption=fresh_ref_fence(base,client,value,stage='FINAL')
    pr_identity(base,s,client.call('GET',p['pr']),ref_fence=exemption)
    return {'pr_number':s['pr_number'],'head':s['head_sha'],'base':s['base_sha'],'tree':s['tree_sha'],
        'human_review_id':s['human_review_id'],'checks':6,'observed_mergeable_state':observed['mergeable_state'],
        'ref_fence_exemption':exemption,'proof_sha256':proof_sha256,'V2_active':False}

def merge_once(base,client,record,hold,proof_raw,proof_sha256,*,owner_authorized=False):
    require(owner_authorized is True,'Original explicit owner merge gate required')
    s,p=client.spec,client.path;exclusion=base.writer_hold(s,hold,owner_authorized=True)
    before=preflight(base,client,proof_raw,proof_sha256);base.writer_hold(s,hold,owner_authorized=True)
    record('STARTED',{'operation_id':s['operation_id'],**before,'writer_exclusion':exclusion})
    result=client.call('PUT',p['merge'],base.payload(s))  # Original synchronous body, exactly once.
    safe={'merged':result.get('merged') is True if type(result) is dict else False,
          'sha':result.get('sha') if type(result) is dict and type(result.get('sha')) is str and re.fullmatch('[0-9a-f]{40}',result['sha']) else None,
          'raw_response_recorded':False}
    record('PUT-RESULT',safe);require(type(result) is dict and result.get('merged') is True,'PUT uncertain; reconcile, never retry or fall through')
    merged_sha=result.get('sha');client.merged_commit(merged_sha)
    c=client.call('GET',base.PREFIX+'/git/commits/'+merged_sha)
    require(c.get('sha')==merged_sha and c.get('tree',{}).get('sha')==s['tree_sha']
        and [x.get('sha') for x in c.get('parents',[])]==[s['base_sha'],s['head_sha']],'Merge source/parents/tree mismatch')
    merged=client.call('GET',p['pr']);pr_identity(base,s,merged,merged=True)
    require(merged.get('state')=='closed' and merged.get('merged_by',{}).get('login')==base.BOT,'Merged actor/state mismatch')
    if 'merge_commit_sha' in merged:require(merged['merge_commit_sha']==merged_sha,'Conflicting optional merge summary')
    require(client.call('GET',p['ref']).get('object',{}).get('sha')==merged_sha,'Target advanced; reconcile')
    require(client.call('GET',p['main']).get('object',{}).get('sha')==s['main_sha'],'Main advanced; reconcile')
    outcome={'operation_id':s['operation_id'],'pr_number':s['pr_number'],'merge_commit':merged_sha,'head':s['head_sha'],
        'previous_base':s['base_sha'],'tree':s['tree_sha'],'human_review_id':s['human_review_id'],'merge_put_attempts':1,
        'PR_merge_SHA_field':'MATCHED' if 'merge_commit_sha' in merged else 'ABSENT_VERIFIED_BY_OTHER_MANDATORY_PROOFS',
        'post_merge_CI':'PENDING_ACTUAL_MERGED_HEAD_VERIFICATION','task_allocation_performed':False,
        'writer_hold_released':False,'operational_CONTROL_transfer':False,'V2_active':False}
    record('COMPLETE',outcome);return outcome
