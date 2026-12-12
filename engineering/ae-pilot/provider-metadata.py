"""AE-PILOT-04 metadata-only selected provider projection; no URLs/headers/values/auth files."""
import pathlib,os,tomllib,json,re,hashlib,datetime
home=pathlib.Path(os.environ['CODEX_HOME']) if 'CODEX_HOME' in os.environ else pathlib.Path.home()/'.codex'
configs=[];observations=[]
for label,path in [('system',pathlib.Path('/etc/codex/config.toml')),('user-reference',home/'config.toml')]:
 if not path.is_file():configs.append({});observations.append({'source':label,'present':False});continue
 try:
  with path.open('rb') as f:c=tomllib.load(f)
 except Exception:raise SystemExit('KNOWN_CONFIG_PARSE_FAILED_NO_RAW_ERROR_OUTPUT')
 configs.append(c);observations.append({'source':label,'present':True,'model_provider':c.get('model_provider') if isinstance(c.get('model_provider'),str) else None})
system,user=configs;identifier=user.get('model_provider') or system.get('model_provider') or 'openai';system_identifier=system.get('model_provider') or 'openai'
def project(identifier,layers):
 name=None;keys=set()
 for c in layers:
  providers=c.get('model_providers',{});p=providers.get(identifier,{}) if isinstance(providers,dict) else {}
  if not isinstance(p,dict):continue
  if isinstance(p.get('name'),str):name=p['name'][:256]
  if isinstance(p.get('env_key'),str) and re.fullmatch('[A-Za-z_][A-Za-z0-9_]*',p['env_key']):keys.add(p['env_key'])
  refs=p.get('env_http_headers',{})
  if isinstance(refs,dict):
   for value in refs.values():
    if isinstance(value,str) and re.fullmatch('[A-Za-z_][A-Za-z0-9_]*',value):keys.add(value)
 return {'identifier':identifier,'name':name,'requiredEnvironmentKeyNames':sorted(keys)}
result={'scope':'AE_PILOT_04_PROVIDER_METADATA_ONLY','observedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sources':observations,'existingUserAndSystemSelection':project(identifier,configs),'ignoredUserSelection':project(system_identifier,[system]),'rawValuesURLsHeadersAuthRecorded':False,'helperSha256':hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest()}
del configs,system,user
print(json.dumps(result,indent=2))
