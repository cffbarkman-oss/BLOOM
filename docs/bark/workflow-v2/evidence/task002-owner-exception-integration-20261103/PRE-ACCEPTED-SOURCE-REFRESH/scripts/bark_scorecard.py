"""Measure a provenance-pinned GitHub task export. No polling, writes or AI calls."""
import argparse
from collections import Counter,defaultdict
from datetime import datetime
from decimal import Decimal
import json
from pathlib import Path
import re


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
        data['actual_account_cost_usd']=str(data.pop('account_cost')) if data['cost_sources'] else None
        rows.append({'worker':worker,'model':model,**data})
    return {'source':export['source'],'retrieved_at':export['retrieved_at'],'scope':export['scope'],
            'status_counts':dict(counts),'accepted_tasks':counts['Merged & Verified'],
            'mean_assignment_to_verified_seconds':average(lead),'lead_time_samples':len(lead),
            'mean_review_seconds':average(review_seconds),'review_samples':len(review_seconds),
            'first_pass_acceptance':average(first_pass),'first_pass_samples':len(first_pass),
            'max_queue_age_seconds':max(queue) if queue else None,'queue_age_samples':len(queue),'workers':rows,
            'unmeasured':['utilization without activity intervals','regressions without post-merge observations','unknown provider charges','recovery without actual receipts'],
            'qualification':'Input coverage and evidence determine validity. Empty or fixture data does not establish operational throughput.'}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('export');args=parser.parse_args()
    print(json.dumps(measure(json.loads(Path(args.export).read_text())),indent=2))
