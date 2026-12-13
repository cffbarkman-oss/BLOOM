/** Phase-A launchpad local authority boundary. No network, SDK, transaction or wallet module. */
export const productionFields = Object.freeze(['deployment_addresses','code_hashes','provider_version','quote_asset','quote_decimals','token_decimals','exact_curve_or_pool_parameters','integer_supply_allocation','final_fee_parameters','protected_position_controller','migration_constraints','vesting_parameters','finality_and_expiry','cost_and_slippage_limits','bridge_configuration','reward_settlement_controls','usage_license_review','acceptance_evidence']);
export function mockBoundary() {
  return {mode:'LOCAL_MOCK',chain:'solana',network:'none',signingScope:'NONE',broadcastable:false,handlesFunds:false,provider:null,realProgramAddresses:[],realAccountAddresses:[],serializedTransactions:[],production:Object.fromEntries(productionFields.map(k=>[k,null]))};
}
export function assertMockBoundary(value) {
  const expected=mockBoundary();
  if(!value || JSON.stringify(Object.keys(value).sort())!==JSON.stringify(Object.keys(expected).sort()))throw new Error('LOCAL_MOCK_FIELDS_ONLY');
  for(const key of ['mode','chain','network','signingScope','broadcastable','handlesFunds','provider'])if(value[key]!==expected[key])throw new Error('LOCAL_MOCK_ONLY');
  for(const key of ['realProgramAddresses','realAccountAddresses','serializedTransactions'])if(!Array.isArray(value[key])||value[key].length)throw new Error('NONBROADCASTABLE_PLAN_ONLY');
  if(!value.production || JSON.stringify(Object.keys(value.production).sort())!==JSON.stringify([...productionFields].sort()) || productionFields.some(k=>value.production[k]!==null))throw new Error('PRODUCTION_QUALIFICATION_REMAINS_NULL');
  return structuredClone(value);
}
