"""Root-authorized NAME/BOOLEAN-only inventory of one known system config.
No auth files, raw config copy/hash, command/URL/env/header output or server contact.
"""
import pathlib,tomllib,json,hashlib,re,datetime
source=pathlib.Path('/etc/codex/config.toml')
with source.open('rb') as file:config=tomllib.load(file)
servers=config.get('mcp_servers',{})
if not isinstance(servers,dict):raise SystemExit('INVALID_SYSTEM_MCP_TABLE')
metadata=[]
for name,value in sorted(servers.items()):
 if not re.fullmatch(r'[A-Za-z0-9_-]{1,128}',name):raise SystemExit('UNSUPPORTED_MCP_NAME_FORMAT_METADATA_BLOCKED')
 enabled=value.get('enabled') if isinstance(value,dict) else None
 if enabled is not None and not isinstance(enabled,bool):raise SystemExit('INVALID_MCP_ENABLED_BOOLEAN')
 metadata.append({'name':name,'enabled':enabled})
del config,servers
print(json.dumps({'scope':'SYSTEM_MCP_NAME_BOOLEAN_METADATA_ONLY','observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourcePath':str(source),'whitelist':['mcp_servers keys','enabled boolean or null only'],'servers':metadata,'sourceConfigValuesRecorded':False,'sourceConfigHashRecorded':False,'contactedServers':False,'helperSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest()},indent=2))
