import assert from "node:assert/strict";
import { findValidator, signer, ToolchainUnavailable } from "@bark/frontier-localnet/test";

let session;
try {
  session = await findValidator();
  const address = signer().publicKey;
  const first = session.evidence.genesis;
  const receipt = await session.airdrop(address, 1_000_000_000n);
  assert.equal(BigInt(receipt.account.lamports), 1_000_000_000n);
  const old = session;
  session = await session.reset();
  assert.notEqual(session.evidence.genesis, first);
  await assert.rejects(old.rpc("getGenesisHash"));
  assert.equal((await session.rpc("getAccountInfo",[address])).value,null);
  console.log(JSON.stringify({...session.evidence, fundedGenesis:first, resetVerified:true}));
} catch (error) {
  if (!(error instanceof ToolchainUnavailable)) throw error;
  console.error("blocked: toolchain", error.message);
  process.exitCode = 2;
} finally {
  await session?.stop();
}
