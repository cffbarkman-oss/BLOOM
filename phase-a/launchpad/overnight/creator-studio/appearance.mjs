/** Shared text-only appearance schema. No economics, permission, signing or publication fields. */
const fail=code=>{throw Error(code);};
function plain(value,expected){
 if(!value||Object.getPrototypeOf(value)!==Object.prototype)fail('APPEARANCE_PLAIN_RECORD_REQUIRED');
 const descriptors=Object.getOwnPropertyDescriptors(value),own=Reflect.ownKeys(value);
 if(own.some(k=>typeof k!=='string'||!descriptors[k].enumerable||!('value' in descriptors[k]))||own.sort().join('|')!==[...expected].sort().join('|'))fail('APPEARANCE_EXACT_DATA_FIELDS_REQUIRED');
}
function array(value){
 if(!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype)fail('APPEARANCE_PLAIN_ARRAY_REQUIRED');
 const d=Object.getOwnPropertyDescriptors(value),own=Reflect.ownKeys(value);
 if(own.length!==value.length+1||own.some(k=>typeof k!=='string'||k!=='length'&&!/^(0|[1-9][0-9]*)$/.test(k)))fail('APPEARANCE_PLAIN_ARRAY_REQUIRED');
 const out=[];for(let i=0;i<value.length;i++){if(!d[i]||!d[i].enumerable||!('value' in d[i]))fail('APPEARANCE_PLAIN_ARRAY_REQUIRED');out.push(d[i].value);}return out;
}
function text(value,max,{required=false}={}){if(typeof value!=='string'||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)||required&&!value.trim())fail('APPEARANCE_TEXT_INVALID');return value;}
export function safeLink(value){
 text(value,300,{required:true});let u;try{u=new URL(value);}catch{fail('APPEARANCE_LINK_INVALID');}
 if(u.protocol!=='https:'||u.username||u.password||u.port||!/^([a-z0-9-]+\.)+example$/.test(u.hostname)||/%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(u.href)||/[\r\n\t]/.test(value))fail('APPEARANCE_DEMO_HTTPS_LINK_REQUIRED');return u.href;
}
export const sectionIds=Object.freeze(['narrative','roadmap','links','announcement']);
export function validateAppearance(input){
 plain(input,['schema','displayName','tagline','narrative','roadmap','links','announcement','preset','layout','sections']);
 if(input.schema!=='BARK_LOCAL_APPEARANCE_V1'||!['orchard','lettermark'].includes(input.preset)||!['standard','compact'].includes(input.layout))fail('APPEARANCE_PRESET_OR_LAYOUT_INVALID');
 const roadmap=array(input.roadmap);if(roadmap.length>4)fail('APPEARANCE_ROADMAP_LIMIT');
 const links=array(input.links);if(links.length>3)fail('APPEARANCE_LINK_LIMIT');
 const sections=array(input.sections);if(sections.length!==sectionIds.length)fail('APPEARANCE_REQUIRED_SECTION_SCHEMA');
 const unique=new Set();const normalizedSections=sections.map(s=>{plain(s,['id','enabled']);if(!sectionIds.includes(s.id)||unique.has(s.id)||typeof s.enabled!=='boolean')fail('APPEARANCE_OPTIONAL_SECTIONS_ONLY');unique.add(s.id);return {id:s.id,enabled:s.enabled};});
 return {schema:input.schema,displayName:text(input.displayName,60,{required:true}),tagline:text(input.tagline,140),narrative:text(input.narrative,1400),roadmap:roadmap.map(x=>text(x,120,{required:true})),links:links.map(l=>{plain(l,['label','url']);return {label:text(l.label,32,{required:true}),url:safeLink(l.url)};}),announcement:text(input.announcement,400),preset:input.preset,layout:input.layout,sections:normalizedSections};
}
export function defaultAppearance(){return {schema:'BARK_LOCAL_APPEARANCE_V1',displayName:'Night Orchard',tagline:'A project page with room for your story.',narrative:'A synthetic community project in the Bark creator studio. Shape the story while the costs, warnings and permissions stay in view.',roadmap:['Share the project story','Gather community feedback','Review the next milestone'],links:[{label:'Project website',url:'https://orchard.example/'}],announcement:'A draft update for future visitors. Nothing has been published.',preset:'orchard',layout:'standard',sections:sectionIds.map(id=>({id,enabled:true}))};}
