/** Runtime-only local navigation. Never a proxy, shared wallet or persisted port. */
const names={studio:'Creator visual studio',creator:'Creator and trader study',orders:'Manual order study',chart:'Project chart study',community:'Project community study'};
export function studyNavigation(input,expectedKind){
 if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).sort().join('|')!=='kind|origin')throw Error('EXACT_RELATED_STUDY_REQUIRED');
 const descriptors=Object.getOwnPropertyDescriptors(input);if(Reflect.ownKeys(input).length!==2||Object.values(descriptors).some(d=>!Object.hasOwn(d,'value')))throw Error('PLAIN_RELATED_STUDY_DATA_REQUIRED');
 if(input.kind!==expectedKind||!Object.hasOwn(names,input.kind))throw Error('EXACT_RELATED_STUDY_REQUIRED');
 if(typeof input.origin!=='string'||!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(input.origin))throw Error('LITERAL_LOOPBACK_STUDY_ORIGIN_REQUIRED');
 const url=new URL(input.origin);if(url.origin!==input.origin||Number(url.port)>65535)throw Error('NORMALIZED_LOOPBACK_STUDY_ORIGIN_REQUIRED');
 return Object.freeze({kind:input.kind,label:names[input.kind],href:url.origin+'/',boundary:input.kind==='studio'?'Separate appearance-only studio. No draft, account, quote, permission or attachment is transferred.':input.kind==='community'?'Separate fictional community journal and role fixture. No account, wallet or authority transfer.':'Separate synthetic journal and balances. No shared wallet, positions or authority.'});
}
