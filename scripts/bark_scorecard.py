"""Measure a provenance-pinned GitHub task export. No polling, writes or AI calls."""
import argparse
from collections import Counter,defaultdict
from datetime import datetime
from decimal import Decimal
import json
from pathlib import Path
import re
import unicodedata


def require(ok,message):
    if not ok:raise ValueError(message)


def timestamp(value):
    result=datetime.fromisoformat(value.replace('Z','+00:00'))
    require(result.tzinfo is not None,'Timestamp must include timezone')
    return result


def seconds(start,end):
    value=(timestamp(end)-timestamp(start)).total_seconds()
    require(value>=0,'Negative event duration')
    return value


def measure(export):
    require(export.get('source') and export.get('retrieved_at') and export.get('scope'),'Source, retrieval time and coverage scope required')
    now=timestamp(export['retrieved_at']);tasks=export['tasks'];seen=set();issues=set()
    counts=Counter();lead=[];queue=[];review_seconds=[];first_pass=[];workers=defaultdict(lambda:{'tasks':0,'accepted':0,'provider_tokens':0,'usage_samples':0,'account_cost':Decimal(0),'cost_sources':[]})
    for task in tasks:
        require(task['id'] not in seen and task['issue_url'] not in issues,'Duplicate task or Issue in scorecard export')
        seen.add(task['id']);issues.add(task['issue_url']);counts[task['status']]+=1
        worker=workers[(task['worker'],task['model'])];worker['tasks']+=1
        if task['status']=='Merged & Verified':
            require(re.fullmatch('[0-9a-f]{40}',task.get('merged_sha','')) and task.get('post_merge_evidence'),'Acceptance evidence missing')
            worker['accepted']+=1
            if task.get('assigned_at') and task.get('merged_verified_at'):lead.append(seconds(task['assigned_at'],task['merged_verified_at']))
        if task['status'] in {'Ready for CONTROL','CONTROL Review'} and task.get('submitted_at'):
            age=(now-timestamp(task['submitted_at'])).total_seconds();require(age>=0,'Submission timestamp is after retrieval');queue.append(age)
        reviews=task.get('reviews',[])
        if reviews:
            terminal={'accepted','rejected','needs-correction'}
            require(all(r.get('verdict') in terminal|{'pending','needs-investigation'} for r in reviews),'Unknown review verdict')
            if reviews[0]['verdict'] in terminal:first_pass.append(reviews[0]['verdict']=='accepted')
            for review in reviews:
                if review['verdict'] in terminal and review.get('started_at') and review.get('finished_at'):review_seconds.append(seconds(review['started_at'],review['finished_at']))
        for usage in task.get('provider_usage',[]):
            require(usage.get('source') and type(usage.get('tokens')) is int and usage['tokens']>=0,'Unsourced provider usage')
            worker['provider_tokens']+=usage['tokens']
            worker['usage_samples']+=1
        for cost in task.get('costs',[]):
            require(cost.get('kind')=='account-charge' and cost.get('currency')=='USD' and cost.get('source'),'Only sourced actual account charges may be aggregated')
            amount=Decimal(str(cost['amount']));require(amount.is_finite() and amount>=0,'Invalid actual charge')
            worker['account_cost']+=amount;worker['cost_sources'].append(cost['source'])
    average=lambda values:sum(values)/len(values) if values else None
    rows=[]
    for (worker,model),data in sorted(workers.items()):
        if not data['usage_samples']:data['provider_tokens']=None
        account_cost=data.pop('account_cost')
        data['actual_account_cost_usd']=str(account_cost) if data['cost_sources'] else None
        rows.append({'worker':worker,'model':model,**data})
    return {'source':export['source'],'retrieved_at':export['retrieved_at'],'scope':export['scope'],
            'status_counts':dict(counts),'accepted_tasks':counts['Merged & Verified'],
            'mean_assignment_to_verified_seconds':average(lead),'lead_time_samples':len(lead),
            'mean_review_seconds':average(review_seconds),'review_samples':len(review_seconds),
            'first_pass_acceptance':average(first_pass),'first_pass_samples':len(first_pass),
            'max_queue_age_seconds':max(queue) if queue else None,'queue_age_samples':len(queue),'workers':rows,
            'unmeasured':['utilization without activity intervals','regressions without post-merge observations','unknown provider charges','recovery without actual receipts'],
            'qualification':'Input coverage and evidence determine validity. Empty or fixture data does not establish operational throughput.'}


def inert(value, missing='not supplied'):
    """One line of literal text, without Markdown/HTML or control characters."""
    if value is None or value == '' or value == [] or value == {}:
        return missing
    text=value if isinstance(value,str) else json.dumps(value,sort_keys=True,ensure_ascii=True)
    visible=''.join(c if not unicodedata.category(c).startswith('C') and c not in '\u2028\u2029'
                    else c.encode('unicode_escape').decode('ascii') for c in text)
    # Entities are decoded as text after Markdown syntax is recognized. Encoding
    # punctuation also prevents autolinks, tables and entity double interpretation.
    return ''.join(c if c.isascii() and (c.isalnum() or c == ' ') else '&#%d;'%ord(c) for c in visible)


def markdown_report(export):
    metrics=measure(export)
    lines=['# Workflow scorecard owner report','',
           '- Source: '+inert(metrics['source']),
           '- Retrieved at: '+inert(metrics['retrieved_at']),
           '- Coverage: '+inert(metrics['scope']),
           '- Supplied task count: '+str(len(export['tasks'])), '',
           'States and evidence are supplied export claims. The export does not prove a process is currently running.',
           'Empty or fixture data does not establish operational throughput.','']
    groups=[('Merged & Verified',{'Merged & Verified'}),
            ('Tasks reported as implementing',{'Implementing'}),
            ('Blocked tasks',{'Blocked'}),
            ('CONTROL intake and review',{'Ready for CONTROL','CONTROL Review'}),
            ('Outstanding owner decisions',{'Awaiting Owner Decision'})]
    categorized=set().union(*(states for _,states in groups))
    groups.append(('Other supplied task states',set(t['status'] for t in export['tasks'])-categorized))
    for heading,states in groups:
        lines.extend(['## '+heading,''])
        tasks=sorted((t for t in export['tasks'] if t['status'] in states),key=lambda t:(t['id'],t['issue_url']))
        if not tasks:
            lines.append('No tasks supplied in this category.')
        for task in tasks:
            lines.extend(['- Task: '+inert(task['id'])+'; title: '+inert(task.get('title')),
                          '  - Issue: '+inert(task['issue_url']),
                          '  - Supplied state: '+inert(task['status']),
                          '  - Worker: '+inert(task['worker'])+'; model: '+inert(task['model']),
                          '  - Supplied acceptance evidence: '+inert(task.get('acceptance_evidence'))])
            if task['status']=='Merged & Verified':
                lines.extend(['  - Merge SHA: '+inert(task['merged_sha']),
                              '  - Post-merge evidence: '+inert(task['post_merge_evidence'])])
            if task['status']=='Blocked':
                lines.append('  - Recorded reasons: '+inert(task.get('blockers')))
            if task['status'] in {'Ready for CONTROL','CONTROL Review'}:
                lines.extend(['  - Submitted at: '+inert(task.get('submitted_at')),
                              '  - Supplied reviews: '+inert(task.get('reviews'))])
            if task['status']=='Awaiting Owner Decision':
                lines.append('  - Decision description: '+inert(task.get('decision_description')))
        if heading=='Outstanding owner decisions':
            lines.append('Additional supplied owner decisions: '+inert(export.get('owner_decisions')))
        lines.append('')
    lines.extend(['## Measured metrics','',
                  '- Accepted tasks: '+str(metrics['accepted_tasks']),
                  '- Supplied status counts: '+inert(metrics['status_counts'])])
    for label,value,samples in [
            ('Mean assignment to verified (seconds)','mean_assignment_to_verified_seconds','lead_time_samples'),
            ('Mean review duration (seconds)','mean_review_seconds','review_samples'),
            ('First-pass acceptance (fraction)','first_pass_acceptance','first_pass_samples'),
            ('Maximum CONTROL queue age (seconds)','max_queue_age_seconds','queue_age_samples')]:
        lines.append('- '+label+': '+inert(metrics[value],missing='unavailable')+
                     '; samples: '+str(metrics[samples]))
    lines.extend(['','### Worker measurements',''])
    if not metrics['workers']:
        lines.append('No worker measurements supplied; usage and actual account costs unavailable.')
    for worker in metrics['workers']:
        lines.extend(['- Worker: '+inert(worker['worker'])+'; model: '+inert(worker['model']),
                      '  - Tasks: '+str(worker['tasks'])+'; accepted: '+str(worker['accepted']),
                      '  - Provider tokens: '+inert(worker['provider_tokens'],missing='unavailable')+
                      '; usage samples: '+str(worker['usage_samples']),
                      '  - Actual account cost (USD): '+inert(worker['actual_account_cost_usd'],missing='unavailable')+
                      '; sourced charge samples: '+str(len(worker['cost_sources'])),
                      '  - Charge sources: '+inert(sorted(worker['cost_sources'],key=lambda source:json.dumps(source,sort_keys=True,ensure_ascii=True)),missing='unavailable')])
    lines.extend(['','## Limitations','',metrics['qualification'],
                  'Missing titles, reasons and decision descriptions are not supplied. Missing usage or charges are unavailable.',
                  'Account charges include only supplied sourced actual charges; list-price estimates are not actual charges.',
                  'Supplied evidence is displayed without fetching or independently verifying it. Partial samples do not cover all tasks.'])
    lines.extend('- Unmeasured: '+inert(item) for item in metrics['unmeasured'])
    return '\n'.join(lines)+'\n'


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('export')
    parser.add_argument('--format',choices=['json','markdown'],default='json')
    args=parser.parse_args()
    export=json.loads(Path(args.export).read_text())
    if args.format=='markdown':
        print(markdown_report(export),end='')
    else:
        print(json.dumps(measure(export),indent=2))
