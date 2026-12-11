import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { FixtureReservation } from "../src/reservation.js";
import { scenario } from "./scenario.synthetic.js";

test("single reservation model compares every stage command from every reachable prefix", t => {
  const commands = ["handoff", "verified", "simulation", "dispatch"] as const;
  for (let prefix = 0; prefix <= commands.length; prefix++) {
    for (const command of commands) {
      const s = scenario();
      t.after(s.clean);
      function reopened() { return new FixtureReservation(s.directory, s.c); }
      for (const previous of commands.slice(0, prefix)) reopened().advance(s.c.attempt, s.fingerprint, previous);
      const accepted = commands[prefix] === command;
      const transition = () => reopened().advance(s.c.attempt, s.fingerprint, command);
      if (accepted) transition();
      else assert.throws(transition);
      const projected = ["binding", ...commands.slice(0, prefix + Number(accepted))].sort();
      assert.deepEqual(readdirSync(join(s.directory, "reserved")).sort(), projected);
    }
  }
});

test("session model compares every prefix of expiry, disconnect, recovery and replay schedules", t => {
  const events = ["tick", "disconnect", "recover", "replay"] as const;
  const s = scenario();
  t.after(s.clean);
  // 4^4 event orders. A new identity proof starts each isolated history.
  for (let schedule = 0; schedule < 256; schedule++) {
    const start = 201 + schedule * 10;
    s.state.now = start;
    s.session.beginConnection().select(s.wallet, s.account);
    const challenge = s.session.connect(s.c.address, start + 2);
    const signature = s.signProof(challenge);
    const { scope, token } = s.session.complete(challenge, signature);
    let elapsed = 0, revoked = false;
    for (let i = 0; i < 4; i++) {
      const event = events[(schedule >>> (2 * i)) & 3];
      switch (event) {
        case "tick": s.state.now++; elapsed++; break;
        case "disconnect": s.session.disconnect(); revoked = true; break;
        case "recover": s.session.recover(); revoked = true; break;
        case "replay": assert.throws(() => s.session.complete(challenge, signature)); break;
      }
      const expected: boolean = !revoked && elapsed < 2;
      assert.equal(s.session.current(scope), expected);
      assert.equal(s.session.authenticate("Bearer " + token, s.state.now) !== null, expected);
    }
  }
});
