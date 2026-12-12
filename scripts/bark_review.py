"""Validate CONTROL review findings and stable adjudication against exact task pins.

This deterministic checker does not establish truth, independence or acceptance.
No LLM calls, task dispatch, source writes, commits, PRs or merges occur here.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re

DISPOSITIONS = {'Fix required before integration','Fix accepted and verified','Needs investigation',
                'Deferred to backlog','Not reproducible','Rejected with rationale',
                'Accepted exception with owner approval when required'}
RESOLVED = DISPOSITIONS - {'Fix required before integration','Needs investigation'}
BUG_SCORING = 'Rate each bug from 1 to 10 on how often it would happen and how bad it would be. If the two scores multiplied are below 5, just file it as an issue and leave the code alone.'
NO_SPECULATION = 'Do not design for rare or future cases nobody asked about.'


def require(condition, message):
    if not condition:raise ValueError(message)


def validate(record):
    require(record.get('version')==1, 'Invalid review record')
    require(re.fullmatch(r'(?:00[1-9]|0[1-9][0-9]|[1-9][0-9]{2,})',record.get('task_id','')), 'Invalid task ID')
    require(re.fullmatch(r'https://github.com/cffbarkman-oss/BLOOM/issues/[1-9][0-9]*',record.get('issue_url','')), 'Canonical task Issue required')
    for key,length in [('base_commit',40),('handoff_sha256',64)]:
        require(re.fullmatch('[0-9a-f]{'+str(length)+'}',record.get(key,'')), 'Missing exact review pin: '+key)
    require(record.get('risk') in {'LOW','MEDIUM','HIGH'}, 'Risk classification required')
    require(record.get('risk_rationale'), 'Changed-behavior risk rationale required')
    require(record.get('control_reviewer') and record.get('deterministic_evidence'), 'CONTROL and deterministic evidence required')
    if record['risk']=='HIGH':
        require(any(r.get('independent') is True and r.get('specialty') in {'security-financial','domain'} and r.get('evidence') for r in record.get('specialists',[])), 'High risk needs independent security/domain evidence')
        require(record.get('human_approval'), 'High risk needs human approval evidence')
    findings=record.get('findings');require(isinstance(findings,list), 'Missing findings')
    identities=set(); fingerprints=set()
    for finding in findings:
        for key in ['id','file','code','description','evidence','confidence','disposition','decision','fingerprint']:
            require(isinstance(finding.get(key),str) and finding[key].strip(), 'Incomplete finding: '+key)
        require(finding['id'] not in identities, 'Duplicate finding ID');identities.add(finding['id'])
        require(finding['fingerprint'] not in fingerprints, 'Duplicate material finding');fingerprints.add(finding['fingerprint'])
        for key in ['frequency','severity']:
            require(type(finding.get(key)) is int and 1<=finding[key]<=10, 'Invalid '+key+' score')
        score=finding['frequency']*finding['severity']
        require(finding.get('score')==score, 'Incorrect frequency/severity product')
        require(type(finding.get('mandatory_invariant')) is bool and type(finding.get('critical')) is bool, 'Safety classification missing')
        require(finding['disposition'] in DISPOSITIONS, 'Invalid adjudication')
        if finding['mandatory_invariant'] or finding['critical']:
            require(finding['disposition'] not in {'Deferred to backlog','Rejected with rationale'}, 'Safety invariant cannot be score-deferred or dismissed')
        elif score<5 and finding['disposition']=='Fix required before integration':
            require(finding.get('override_authority') and finding.get('override_rationale'), 'Low score requires documented correction authority and reason')
        if finding['disposition']=='Deferred to backlog':require(finding.get('backlog_reference'), 'Deferred finding needs durable backlog reference')
        if finding['disposition']=='Fix accepted and verified':require(finding.get('verification_evidence'), 'Fix verification evidence required')
        if finding['disposition']=='Accepted exception with owner approval when required':require(finding.get('owner_approval'), 'Exception requires owner approval evidence')
        rounds=finding.get('history',[])
        for before,after in zip(rounds,rounds[1:]):
            if before.get('status') in RESOLVED and after.get('status')!=before.get('status'):
                require(after.get('new_evidence') or after.get('changed_implementation'), 'Adjudicated finding reopened without new evidence')
        if rounds:
            require(rounds[-1].get('status')==finding['disposition'], 'Disposition contradicts latest adjudication')
    return record


def integration_ready(record,current_task,expected_handoff_sha256,prior=None):
    validate(record)
    for key in ['id','issue_url','base_commit','risk','ownership_epoch','assignment_revision']:
        actual=record['task_id'] if key=='id' else record[key]
        require(actual==current_task[key], 'Review differs from current task: '+key)
    require(record['handoff_sha256']==expected_handoff_sha256, 'Review differs from authoritative handoff')
    expected_prior=current_task.get('last_review_sha256')
    if expected_prior:
        require(isinstance(prior,bytes) and hashlib.sha256(prior).hexdigest()==expected_prior, 'Prior durable review pin missing or changed')
        previous=validate(json.loads(prior))
        require(previous['task_id']==record['task_id'] and previous['issue_url']==record['issue_url'], 'Prior review belongs to another task')
        current={f['id']:f for f in record['findings']}
        for old in previous['findings']:
            require(old['id'] in current, 'Previously adjudicated finding disappeared')
            new=current[old['id']]
            require(new['fingerprint']==old['fingerprint'], 'Stable finding identity changed')
            old_history=old.get('history',[]);new_history=new.get('history',[])
            require(new_history[:len(old_history)]==old_history, 'Prior adjudication history rewritten')
            if old['disposition'] in RESOLVED and new['disposition']!=old['disposition']:
                require(any(event.get('status')==new['disposition'] and
                            (event.get('new_evidence') or event.get('changed_implementation'))
                            for event in new_history[len(old_history):]),
                        'Durable adjudication reopened without new evidence')
    else:
        require(prior is None, 'Unexpected unbound prior review')
    return all(f['disposition'] in RESOLVED for f in record['findings'])


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('record')
    parser.add_argument('--register',required=True);parser.add_argument('--snapshot',required=True)
    parser.add_argument('--expected-handoff-sha256',required=True)
    parser.add_argument('--current-main',required=True);parser.add_argument('--prior-record');args=parser.parse_args()
    data=validate(json.loads(Path(args.record).read_text()))
    import bark_handoff as handoff
    register=json.loads(Path(args.register).read_text());tasks=handoff.check_tasks(register)
    require(register['version']==3 and data['task_id'] in tasks,'Current task missing')
    task=tasks[data['task_id']]
    handoff.validate_submission(args.snapshot,task,args.expected_handoff_sha256,args.current_main)
    prior=Path(args.prior_record).read_bytes() if args.prior_record else None
    ready=integration_ready(data,task,args.expected_handoff_sha256,prior)
    print(json.dumps({'record_valid':True,'unresolved_findings':not ready,'authority':'CONTROL adjudication and independent GitHub gates still required'}))

if __name__=='__main__':main()
