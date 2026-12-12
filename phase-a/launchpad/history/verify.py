#!/usr/bin/env python3
"""Read-only history/capsule verification with negative controls. No application/protocol code."""
import copy, hashlib, json, os
from fractions import Fraction
from pathlib import Path
HERE=Path(__file__).resolve().parent
sha=lambda b:hashlib.sha256(b).hexdigest()
def read(name): return json.loads((HERE/name).read_text())
def require(condition,message):
    if not condition: raise AssertionError(message)
manifest=read('SOURCES.json');evidence=read('EVIDENCE.json');capsule=read('CAPSULE.json')
roots={k:Path(v) for k,v in manifest['sourceRoots'].items()}
if os.environ.get('BARK_HISTORY_SOURCE_ROOT'): roots['BARK']=Path(os.environ['BARK_HISTORY_SOURCE_ROOT'])
if os.environ.get('BARK_HISTORY_COORDINATOR_ROOT'): roots['coordinator']=Path(os.environ['BARK_HISTORY_COORDINATOR_ROOT'])
sources={r['id']:r for r in manifest['sources']}
for r in sources.values():
    p=Path(r['path']);require(not p.is_absolute() and '..' not in p.parts,'source path escaped root')
    b=(roots[r['root']]/p).read_bytes();require(len(b)==r['bytes'] and sha(b)==r['sha256'],'source drift '+r['id'])
messages=json.loads((roots['BARK']/sources['messages']['path']).read_text())['messages'];byid={m['id']:m for m in messages}
def validate_quotes(candidate):
    for key,q in candidate['quotes'].items():
        m=byid[q['messageId']]
        require(sha(m['text'].encode())==m['sha256']==q['messageSha256'],'message hash '+key)
        require(m['role']==q['role'] and m['source_line']==q['sourceLine'],'message identity '+key)
        require(m['text'][q['start']:q['end']]==q['quote'],'exact quotation '+key)
    for link in candidate['bindings']:
        require(candidate['quotes'][link['ownerChoice']]['role']=='user','approval must be user')
        if link['proposal']: require(candidate['quotes'][link['proposal']]['role']=='assistant','proposal role')
validate_quotes(evidence)
require(len({r['id'] for r in capsule['rules']})==len(capsule['rules']),'duplicate rule ID')
for rule in capsule['rules']:
    require(all(ref in sources for ref in rule['sourceRefs']),'unknown rule source '+rule['id'])
    require(all(ref in evidence['quotes'] for ref in rule['messageRefs']),'unknown rule message '+rule['id'])
registry=json.loads((roots['BARK']/sources['registry']['path']).read_text())
require(len(registry['families'])==9 and len(registry['instances'])==19,'registry coverage')
require(all(r['evidence_stage']=='specified_only' and r['live_enabled'] is False for r in registry['instances']),'no qualified/live registry entry')
require(all(len(r['resolved_configuration'])==18 and all(v is None for v in r['resolved_configuration'].values()) for r in registry['instances']),'registry nulls are not qualification')
require(capsule['templates']['instances']==[{k:r[k] for k in ['id','network','family_id','path','role','evidence_stage','live_enabled','required_allocation_variants']} for r in registry['instances']],'exact template instance extraction')
require(capsule['templates']['coverage']==registry['coverage'],'coverage numbers are planning counts')
require(capsule['authority']['ownerDirectiveSha256']==sources['currentOwner']['sha256'],'owner directive hash')
require(capsule['marketplace']['approvedPurpose']=='Curated research and tools' and capsule['marketplace']['selectedOption']==1,'ID143 fixed purpose')
require(evidence['quotes']['marketplaceVote']['quote']=='ID 143 - Option 1','exact marketplace vote')
require(capsule['marketplace']['purposeReopened'] is False and capsule['marketplace']['exploratoryCategoriesApproved'] is False,'no exploratory marketplace expansion')
params=capsule['provisionalParameters'];curve=params['curve'];rates=params['rates'];lock=params['candidateA']
require(int(curve['economicMaximumTokens'])==int(curve['curveSaleTokens'])+int(curve['netPrimaryPoolTokens']),'zero-deduction reference supply')
require(curve['directPoolInheritsTheseTargets'] is False,'no curve targets on direct pool')
require(sum(Fraction(rates[k]) for k in ['serviceFraction','creatorFraction','ecosystemFraction'])==Fraction(rates['curveTotalFraction']),'provisional fee total')
require(rates['finalRatesSelected'] is False and rates['universalProviderTariff'] is False,'not final tariffs')
conflict=capsule['knownSupplyConflict']['fixedExample'];actual=Fraction(conflict['grossPoolTokens'])*(1-Fraction(conflict['tokenDeductionFraction']))
require(actual==int(conflict['resultingNetPoolTokens']) and actual<int(conflict['promisedNetPoolTokens']) and conflict['valid'] is False,'token-deduction conflict remains blocked')
require(lock['providerFamily']=='S1' and lock['nativeTimedLpPercent']=='11' and lock['cliffFromMigrationSeconds']=='90000' and lock['initiallyNativeUnlockedControllerProtectedPercent']=='89','Candidate A exact provisional profile')
require(not lock['privatePrincipalWithdrawalBeforeExpiry'] and not lock['privatePrincipalWithdrawalAfterExpiry'] and not lock['automaticMigrationAtExpiry'] and not lock['appliesToDirectCpmm'],'native expiry grants no private right')
require(params['fundingStatusPilot']['universalRefundDeadline'] is None and params['fundingStatusPilot']['providerRetryDebitCap'] is None,'no invented provider recovery cap')
require(params['boostPilot']['protectedOrOwedFundsEligible'] is False,'owed/protected funds not boost budget')
contract=capsule['localContract'];boundary=contract['nonbroadcastability']
require(boundary['mockOnly'] is True and boundary['signingScope']=='NONE' and boundary['broadcastable'] is False and boundary['provider'] is None,'mock only authority boundary')
require(not boundary['realProgramAddresses'] and not boundary['realAccountAddresses'] and not boundary['serializedTransactions'] and not boundary['privateKeysOrCredentials'],'nonbroadcastable, no real accounts/keys')
require(all(t['providerSelected'] is False and t['qualification']=='mock_only_not_provider_qualified' and t['id'].startswith('MOCK-') for t in contract['proposedFixtureTemplateIds']),'proposed mock IDs not provider qualification')
require(capsule['applicationCodeCreated'] is False and capsule['liveIntegrationExecuted'] is False and capsule['childAgentsSpawned'] is False,'research lease only')
# Mutation controls prove exact wording/identity errors cannot silently pass the evidence checker.
negative=[]
for label,mutation in [('quotation mutation',lambda c:c['quotes']['marketplaceVote'].__setitem__('quote','ID 143 - Option 2')),('message hash mutation',lambda c:c['quotes']['L11254'].__setitem__('messageSha256','0'*64))]:
    altered=copy.deepcopy(evidence);mutation(altered)
    try: validate_quotes(altered)
    except AssertionError: negative.append(label+' detected')
    else: raise AssertionError(label+' escaped verification')
report={'status':'passed','scope':'source/quotation/contract-integrity research checks only; no application or protocol acceptance','baseCommit':capsule['baseCommit'],'rules':len(capsule['rules']),'hashedSources':len(sources),'exactQuotations':len(evidence['quotes']),'explicitOwnerBindings':len(evidence['bindings']),'templateFamilies':len(registry['families']),'specifiedOnlyInstances':len(registry['instances']),'nullFieldsPerInstance':18,'negativeControls':negative,'verifiedArtifacts':{name:sha((HERE/name).read_bytes()) for name in ['CAPSULE.json','EVIDENCE.json','SOURCES.json']},'applicationCodeCreated':False,'externalRequests':0,'newSpendUSD':0}
print(json.dumps(report,indent=2))
if '--write' in __import__('sys').argv: (HERE/'CHECKS.json').write_text(json.dumps(report,indent=2)+'\n')
else:
    require(report==read('CHECKS.json'),'recorded check artifact drift; inspect before deliberate --write')
