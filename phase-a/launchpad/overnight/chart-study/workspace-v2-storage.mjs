/** Narrow localStorage adapter for the accepted V2 codec; no V1 writes or automatic migration. */
import {parseWorkspaceV2,validateWorkspaceV2,serializeWorkspaceV2} from './device-workspace-v2.mjs';
import {parseWorkspace,WORKSPACE_KEY} from './device-workspace.mjs';
export const WORKSPACE_V2_KEY='bark.local-chart.device-workspace.v2';
export function readV2Slot(storage,bounds){const text=storage.getItem(WORKSPACE_V2_KEY);return {text,state:text===null?null:parseWorkspaceV2(text,bounds)};}
export function readV1Slot(storage,bounds){const text=storage.getItem(WORKSPACE_KEY);if(text===null)throw Error('ORIGINAL_WORKSPACE_NOT_FOUND');return {text,state:parseWorkspace(text,bounds)};}
export function saveV2Slot(storage,expectedText,value,bounds){
 const before=readV2Slot(storage,bounds);if(before.text!==expectedText)throw Error('SAVED_V2_CHANGED_REVIEW_REQUIRED');
 const state=validateWorkspaceV2(value,bounds);state.revision=Math.max(state.revision,before.state?.revision??0)+1;
 const text=serializeWorkspaceV2(state,bounds);storage.setItem(WORKSPACE_V2_KEY,text);
 try{if(storage.getItem(WORKSPACE_V2_KEY)!==text)throw Error();}catch{throw Error('V2_SAVE_UNCONFIRMED');}
 return {text,state};
}
