import {actionFingerprint} from '../interface/action-response.mjs';
import {standaloneChartDescriptor} from '../context-contract/index.mjs';
import {sourceBinding} from './current-view.mjs';
export async function makeViewSource(bars,project=null){return sourceBinding({kind:project?'project-dataset':'standalone-fixture',identity:JSON.stringify(project?project.binding:standaloneChartDescriptor()),digest:await actionFingerprint(bars),start:bars[0].time,end:bars.at(-1).time,bars:bars.length,priceScale:10000});}
