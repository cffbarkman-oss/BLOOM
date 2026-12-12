"""Read frozen sanitized Git evidence only. Does not inspect configuration or run a CLI."""
import subprocess,json,hashlib
rev='f83d34a44a90b2c157f525986fa2885ab43ad68c';prefix='docs/bark/engineering/2026-10-26-ae-pilot/mcp-admission-01/'
read=lambda p:subprocess.check_output(['git','show',rev+':'+p]);sha=lambda b:hashlib.sha256(b).hexdigest()
names=['RECEIPT.json','EFFECTIVE-MCP-METADATA.json','MCP-LAYER-METADATA.json','SYSTEM-MCP-CONTINUATION.json','SYSTEM-MCP-CONTINUATION-TRUSTED.json']
rows={n:json.loads(read(prefix+n)) for n in names};r=rows['RECEIPT.json'];effective=rows['EFFECTIVE-MCP-METADATA.json']
assert r['native_candidate']=='8750422cb158aa60a240c3debe199572529b6cd6';assert sha(read(r['system_projection_helper']))==r['helper_sha256']
assert effective['exit']==0 and effective['servers']==[] and effective['noInheritedMcpEntries'] is True
assert effective['appsDisabled'] and effective['pluginsDisabled'] and effective['hooksDisabled'] and effective['workerNetworkDisabled']
assert effective['modelRequests']==0 and effective['serverConnectionsInitiated'] is False and effective['rawConfigOrListJsonRecorded'] is False
assert all(layer['servers']==[] for layer in rows['MCP-LAYER-METADATA.json']['layers'])
for n in names[3:]:
 assert rows[n]['servers']==[] and rows[n]['helperSha256']==r['helper_sha256'] and rows[n]['contactedServers'] is False
 assert rows[n]['sourceConfigValuesRecorded'] is False and rows[n]['sourceConfigHashRecorded'] is False
assert subprocess.check_output(['git','diff','--name-only',r['native_candidate'],rev,'--','engineering/ae-pilot']).strip()==b''
print(json.dumps({'status':'PASS_SANITIZED_RETAINED_EVIDENCE_NOT_MODEL_CANARY','sourceCommit':rev,'candidate':r['native_candidate'],'evidenceFiles':{prefix+n:sha(read(prefix+n)) for n in names},'helperSha256Verified':r['helper_sha256'],'configuredInventoryEmpty':True,'emptyTableDoesNotDeleteInheritedServers':True,'actualModelToolsAccountAndTransport':'NOT_PROVED','reviewerConfigReadsCliOrModelCalls':0},indent=2))
