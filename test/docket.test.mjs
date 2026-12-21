import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { choose, listArtifacts, putArtifact, rankInbox, readArtifact } from "../lib.mjs";
import { runDemo } from "../docket.mjs";
import { SAMPLE_NOW, seed } from "../sample.mjs";

function tempDir() {
  return mkdtempSync(join(tmpdir(), "docket-test-"));
}

test("demo ranks only person decisions and records the production hold", () => {
  const report = runDemo();
  assert.equal(report.liveModel, false);
  assert.equal(report.paidCalls, 0);
  assert.deepEqual(report.hidden, ["cart"]);
  assert.deepEqual(report.inboxBefore, ["migration", "missing-price", "receipt-copy"]);
  assert.equal(report.productionChatTurns, 12);
  assert.equal(report.productionDecisionCount, 1);
  assert.equal(report.recorded.choice, "hold");
  assert.deepEqual(report.inboxAfter, ["missing-price", "receipt-copy"]);
});

test("one artifact per thread is updated in place", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    putArtifact(dir, {
      ...seed.find((item) => item.thread === "migration"),
      chatTurns: 12,
      progress: "Checkpoint still stale.",
      updated: SAMPLE_NOW,
    });
    const files = listArtifacts(dir);
    assert.equal(files.filter((item) => item.thread === "migration").length, 1);
    const migration = readArtifact(dir, "migration");
    assert.equal(migration.chatTurns, 12);
    assert.match(migration.progress, /stale/);
    assert.match(readFileSync(join(dir, "migration.md"), "utf8"), /## Progress/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("inbox hides working threads and answered choices", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    assert.deepEqual(
      rankInbox(listArtifacts(dir)).map((item) => item.thread),
      ["migration", "missing-price", "receipt-copy"],
    );
    choose(dir, "missing-price", "stop-checkout", "Keep missing prices distinct.", SAMPLE_NOW);
    const after = rankInbox(listArtifacts(dir)).map((item) => item.thread);
    assert.deepEqual(after, ["migration", "receipt-copy"]);
    const recorded = readArtifact(dir, "missing-price");
    assert.equal(recorded.choice, "stop-checkout");
    assert.equal(recorded.needsPerson, false);
    assert.equal(recorded.status, "answered");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("put rejects a second recommended choice outside the list", () => {
  const dir = tempDir();
  try {
    assert.throws(
      () =>
        putArtifact(dir, {
          ...seed[0],
          recommended: "approve",
        }),
      /Recommended choice/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("choose refuses a thread that is not waiting", () => {
  const dir = tempDir();
  try {
    putArtifact(dir, seed[0]);
    assert.throws(() => choose(dir, "cart", "keep-working"), /not waiting/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("json put file round-trips through the artifact", () => {
  const dir = tempDir();
  const file = join(dir, "in.json");
  try {
    writeFileSync(file, JSON.stringify(seed[1]));
    putArtifact(dir, JSON.parse(readFileSync(file, "utf8")));
    assert.equal(readArtifact(dir, "receipt-copy").question.includes("Tax"), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
