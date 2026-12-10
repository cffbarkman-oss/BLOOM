import test from "node:test";
import { InMemoryIdempotencyStore } from "../src/routes/launchpad/idempotency.js";
import { idempotencyRepositoryContract } from "../test-kit/repository.js";

test("memory launchpad idempotency repository contract (records only)", () => idempotencyRepositoryContract(() => new InMemoryIdempotencyStore()));
test.todo("Q08: durable idempotency repository must pass pending/completed restart contract");
