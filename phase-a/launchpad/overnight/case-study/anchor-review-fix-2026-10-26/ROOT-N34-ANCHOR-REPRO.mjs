import {initialCaseStudy,caseView} from '../../../../../../phase-a/launchpad/overnight/case-study/model.mjs';
import {validateCaseProjection} from '../../../../../../phase-a/launchpad/overnight/case-study/view-contract.mjs';
const view=caseView(initialCaseStudy(),'mock-owner','mock-curve-case');
const originalMinute=view.record.anchors.receipt.minute;
view.record.anchors.receipt.minute=0;
let accepted=false;
try{validateCaseProjection(view,'mock-owner','mock-curve-case');accepted=true;}catch{}
console.log(JSON.stringify({scope:'Root finite first-response fidelity probe; no production/security acceptance',case:'altered fixed initial receipt anchor',originalMinute,alteredMinute:view.record.anchors.receipt.minute,accepted},null,2));
process.exitCode=accepted?1:0;
