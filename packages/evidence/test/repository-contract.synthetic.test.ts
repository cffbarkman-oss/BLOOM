import test from "node:test";
import { serializeBundle } from "../src/index.js";
import { evidenceSnapshotContract } from "../test-kit/repository.js";

test("evidence snapshot representation contract: local serializer", () => evidenceSnapshotContract(serializeBundle));
test.todo("Q08/Q09: evidence has no owned journal or memory/file receipt repository; retention, identity and adapter approval remain open");
