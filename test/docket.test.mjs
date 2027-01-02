import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { assertThread, choose, listArtifacts, parseArtifact, putArtifact, rankInbox, readArtifact, writeArtifact } from "../lib.mjs";
import { runDemo } from "../docket.mjs";
import { SAMPLE_NOW, migrationUpdate, seed } from "../sample.mjs";

const CLI = fileURLToPath(new URL("../docket.mjs", import.meta.url));

function tempDir() {
  return mkdtempSync(join(tmpdir(), "docket-test-"));
}

function migrationSeed() {
  return seed.find((item) => item.thread === "migration");
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
}

function cliPut(dir, input) {
  const file = join(dir, "in.json");
  writeFileSync(file, JSON.stringify(input));
  return runCli(["put", "--dir", dir, "--file", file]);
}

function seedCli(dir) {
  for (const artifact of seed) {
    const result = cliPut(dir, artifact);
    assert.equal(result.status, 0, result.stderr);
  }
}

test("malformed CLI options refuse before reading or writing a decision", () => {
  const dir = tempDir();
  const first = join(dir, "first");
  const second = join(dir, "second");
  const file = join(dir, "input.json");
  const invoke = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: "utf8" });
  try {
    writeFileSync(file, JSON.stringify(migrationSeed()));
    const missingDir = invoke(["put", "--dir", "--file", file]);
    assert.notEqual(missingDir.status, 0);
    assert.match(missingDir.stderr, /--dir.*value/);
    assert.equal(existsSync(join(dir, "--file")), false);

    assert.equal(invoke(["put", "--dir", first, "--file", file]).status, 0);
    assert.equal(invoke(["put", "--file", file, "--dir", second]).status, 0);
    const before = readFileSync(join(first, "migration.md"), "utf8");
    const cases = [
      { args: ["--note", "--dir", first], error: /--note.*value/ },
      { args: ["--dir", first, "--note"], error: /--note.*value/ },
      { args: ["--dir", first, "--dir", second], error: /Duplicate.*--dir/ },
      { args: ["--dir", first, "--n0te", "wrong"], error: /Unknown.*--n0te/ },
      { args: ["--dir", first, "--note", "keep", "extra"], error: /Unexpected.*extra/ },
    ];
    for (const { args, error } of cases) {
      const result = invoke(["choose", "migration", "hold", ...args]);
      assert.notEqual(result.status, 0, JSON.stringify(args));
      assert.match(result.stderr, error);
      assert.equal(readFileSync(join(first, "migration.md"), "utf8"), before);
      assert.equal(readFileSync(join(second, "migration.md"), "utf8"), before);
    }
    const chosen = invoke(["choose", "migration", "hold", "--note=--review", "--dir", first]);
    assert.equal(chosen.status, 0, chosen.stderr);
    assert.equal(readArtifact(first, "migration").note, "--review");
    assert.equal(readArtifact(second, "migration").status, "open");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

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

test("cli show exposes exact decision choices and the stored recommendation only while waiting", () => {
  const dir = tempDir();
  try {
    seedCli(dir);
    const pending = runCli(["show", "migration", "--dir", dir]);
    assert.equal(pending.status, 0, pending.stderr);
    assert.match(pending.stdout, /choice: open/);
    assert.ok(pending.stdout.includes('choices: ["hold","approve"]'));
    assert.ok(pending.stdout.includes('recommended: "hold"'));

    const before = readFileSync(join(dir, "migration.md"), "utf8");
    const invalid = runCli(["choose", "migration", "not-a-choice", "--dir", dir]);
    assert.notEqual(invalid.status, 0);
    assert.equal(readFileSync(join(dir, "migration.md"), "utf8"), before);

    const finished = runCli(["choose", "migration", "hold", "--dir", dir, "--note", "Checkpoint stale."]);
    assert.equal(finished.status, 0, finished.stderr);
    const answered = runCli(["show", "migration", "--dir", dir]);
    assert.match(answered.stdout, /choice: hold/);
    assert.match(answered.stdout, /note: Checkpoint stale\./);
    assert.doesNotMatch(answered.stdout, /choices:|recommended:/);
    assert.doesNotMatch(runCli(["inbox", "--dir", dir]).stdout, /migration/);

    const reopened = cliPut(dir, {
      ...readArtifact(dir, "migration"),
      question: "Can the revised migration ship?",
      choices: ["keep hold", "approve, after review"],
      recommended: "keep hold",
      reopen: true,
      reopenId: "new-question",
      expectedRevision: 1,
    });
    assert.equal(reopened.status, 0, reopened.stderr);
    const shown = runCli(["show", "migration", "--dir", dir]);
    assert.ok(shown.stdout.includes('choices: ["keep hold","approve, after review"]'));
    assert.ok(shown.stdout.includes('recommended: "keep hold"'));
    assert.match(shown.stdout, /choice: open/);
    assert.match(runCli(["inbox", "--dir", dir]).stdout, /migration/);
    const chosen = runCli(["choose", "migration", "keep hold", "--dir", dir]);
    assert.equal(chosen.status, 0, chosen.stderr);
    assert.match(runCli(["show", "migration", "--dir", dir]).stdout, /choice: keep hold/);
    assert.doesNotMatch(runCli(["inbox", "--dir", dir]).stdout, /migration/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli show distinguishes a working thread from a decision waiting on a person", () => {
  const dir = tempDir();
  try {
    seedCli(dir);
    const shown = runCli(["show", "cart", "--dir", dir]);
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, /choice: not awaiting a person/);
    assert.doesNotMatch(shown.stdout, /choice: open|choices:|recommended:/);
    assert.doesNotMatch(runCli(["inbox", "--dir", dir]).stdout, /cart/);
    assert.notEqual(runCli(["choose", "cart", "keep-working", "--dir", dir]).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("persisted Markdown choice receipt distinguishes working, pending and answered threads", () => {
  const dir = tempDir();
  try {
    const cart = seed.find((item) => item.thread === "cart");
    const written = cliPut(dir, cart);
    assert.equal(written.status, 0, written.stderr);
    const path = join(dir, "cart.md");
    const working = readFileSync(path, "utf8");
    const receipt = (text) => text.match(/\n## Choice\n([\s\S]*?)\n\n## History\n/)?.[1];
    assert.equal(receipt(working), "Not awaiting a person.");
    const original = readArtifact(dir, "cart");
    assert.equal(original.status, "open");
    assert.equal(original.needsPerson, false);
    assert.equal(original.choice, null);

    // Previously written working receipts remain readable; a read never rewrites them.
    const legacy = working.replace("## Choice\nNot awaiting a person.", "## Choice\nOpen. A person still decides.");
    writeFileSync(path, legacy);
    assert.deepEqual(readArtifact(dir, "cart"), original);
    assert.equal(readFileSync(path, "utf8"), legacy);
    assert.equal(cliPut(dir, cart).status, 0);
    assert.equal(readFileSync(path, "utf8"), working);
    assert.deepEqual(readArtifact(dir, "cart"), original);

    assert.equal(cliPut(dir, migrationSeed()).status, 0);
    const pending = readFileSync(join(dir, "migration.md"), "utf8");
    assert.equal(receipt(pending), "Open. A person still decides.");
    const chosen = runCli(["choose", "migration", "hold", "--dir", dir, "--note", "Checkpoint stale."]);
    assert.equal(chosen.status, 0, chosen.stderr);
    const answered = readFileSync(join(dir, "migration.md"), "utf8");
    assert.equal(receipt(answered), "hold\nCheckpoint stale.");
    assert.equal(readArtifact(dir, "migration").status, "answered");
    assert.equal(readArtifact(dir, "migration").choice, "hold");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

test("twelve turns, hold replay and a changed question stay on one artifact", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    putArtifact(dir, migrationUpdate);
    const opened = readArtifact(dir, "migration");
    assert.equal(opened.chatTurns, 12);
    assert.equal(opened.status, "open");
    assert.equal(
      listArtifacts(dir).filter((item) => item.thread === "migration").length,
      1,
    );
    assert.deepEqual(
      rankInbox(listArtifacts(dir)).map((item) => item.thread),
      ["migration", "missing-price", "receipt-copy"],
    );
    choose(dir, "migration", "hold", "The checkpoint is still stale.", SAMPLE_NOW);
    const held = readArtifact(dir, "migration");
    assert.equal(held.choice, "hold");
    assert.equal(held.status, "answered");
    putArtifact(dir, { ...migrationUpdate });
    const replayed = readArtifact(dir, "migration");
    assert.equal(replayed.choice, "hold");
    assert.equal(replayed.status, "answered");
    assert.equal(replayed.question, held.question);
    assert.equal(replayed.note, "The checkpoint is still stale.");
    assert.deepEqual(
      rankInbox(listArtifacts(dir)).map((item) => item.thread),
      ["missing-price", "receipt-copy"],
    );
    assert.throws(
      () =>
        putArtifact(dir, {
          ...migrationUpdate,
          question: "May this rewritten schema move to production?",
        }),
      /reopen: true/,
    );
    const unchanged = readArtifact(dir, "migration");
    assert.equal(unchanged.choice, "hold");
    assert.equal(unchanged.question, held.question);
    const reopened = putArtifact(dir, {
      ...migrationUpdate,
      question: "May this rewritten schema move to production?",
      reopen: true,
      reopenId: "reopen-schema-1",
      expectedRevision: 1,
      updated: "2026-01-08T11:00:00Z",
    });
    assert.equal(reopened.status, "open");
    assert.equal(reopened.choice, null);
    assert.equal(reopened.needsPerson, true);
    assert.equal(reopened.question, "May this rewritten schema move to production?");
    assert.equal(
      reopened.history.some(
        (line) =>
          line.includes("prior question: May this database change move to production?") &&
          line.includes("prior answer: hold") &&
          line.includes("prior note: The checkpoint is still stale.") &&
          line.includes("prior evidence:"),
      ),
      true,
    );
    assert.equal(
      listArtifacts(dir).filter((item) => item.thread === "migration").length,
      1,
    );
    assert.deepEqual(
      rankInbox(listArtifacts(dir)).map((item) => item.thread),
      ["migration", "missing-price", "receipt-copy"],
    );
    assert.throws(() => choose(dir, "migration", "ship-now"), /Choice must be one of/);
    const answered = choose(dir, "migration", "hold", "Review the rewritten question.", SAMPLE_NOW);
    assert.equal(answered.choice, "hold");
    assert.deepEqual(
      rankInbox(listArtifacts(dir)).map((item) => item.thread),
      ["missing-price", "receipt-copy"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("explicit reopen keeps the question ranked with earlier fields", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    const held = choose(dir, "migration", "hold", "The checkpoint is still stale.", SAMPLE_NOW);
    assert.equal(held.needsPerson, false);
    const reopened = putArtifact(dir, {
      ...held,
      question: "May this rewritten schema move to production?",
      reopen: true,
      reopenId: "reopen-schema-1",
      expectedRevision: held.revision,
      updated: "2026-01-08T11:00:00Z",
    });
    assert.equal(reopened.status, "open");
    assert.equal(reopened.needsPerson, true);
    assert.equal(reopened.question, "May this rewritten schema move to production?");
    assert.equal(reopened.choice, null);
    assert.equal(
      reopened.history.some(
        (line) =>
          line.includes(`prior question: ${held.question}`) &&
          line.includes(`prior answer: ${held.choice}`) &&
          line.includes(`prior note: ${held.note}`) &&
          line.includes(`prior evidence: ${held.progress}`),
      ),
      true,
    );
    assert.deepEqual(
      rankInbox(listArtifacts(dir)).map((item) => item.thread),
      ["migration", "missing-price", "receipt-copy"],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli finish reopen retry replay and hold history stay on one question", () => {
  const dir = tempDir();
  try {
    seedCli(dir);
    const finished = runCli([
      "choose",
      "migration",
      "hold",
      "--dir",
      dir,
      "--note",
      "The checkpoint is still stale.",
    ]);
    assert.equal(finished.status, 0, finished.stderr);
    const heldShow = runCli(["show", "migration", "--dir", dir]);
    assert.equal(heldShow.status, 0, heldShow.stderr);
    assert.match(heldShow.stdout, /choice: hold/);
    const reopen = {
      ...readArtifact(dir, "migration"),
      question: "May this rewritten schema move to production?",
      reopen: true,
      reopenId: "reopen-schema-1",
      expectedRevision: 1,
      updated: "2026-01-08T11:00:00Z",
      progress: "Rewrite waiting.",
    };
    assert.equal(cliPut(dir, reopen).status, 0);
    const afterReopen = runCli(["show", "migration", "--dir", dir]);
    assert.match(afterReopen.stdout, /May this rewritten schema move to production\?/);
    assert.match(afterReopen.stdout, /choice: open/);
    assert.match(runCli(["inbox", "--dir", dir]).stdout, /migration/);
    const diskAfterReopen = readFileSync(join(dir, "migration.md"), "utf8");
    assert.match(diskAfterReopen, /prior note: The checkpoint is still stale/);
    assert.equal(cliPut(dir, { ...reopen, needsPerson: false, expectedRevision: 2 }).status, 0);
    const afterRetry = runCli(["show", "migration", "--dir", dir]);
    assert.match(afterRetry.stdout, /May this rewritten schema move to production\?/);
    assert.match(runCli(["inbox", "--dir", dir]).stdout, /migration/);
    const replay = cliPut(dir, {
      ...migrationUpdate,
      needsPerson: false,
      status: "answered",
      choice: "hold",
      note: "The checkpoint is still stale.",
    });
    assert.notEqual(replay.status, 0);
    const afterReplay = runCli(["show", "migration", "--dir", dir]);
    assert.match(afterReplay.stdout, /May this rewritten schema move to production\?/);
    assert.match(runCli(["inbox", "--dir", dir]).stdout, /migration/);
    const heldQ2 = runCli([
      "choose",
      "migration",
      "hold",
      "--dir",
      dir,
      "--note",
      "Rewrite still blocked.",
    ]);
    assert.equal(heldQ2.status, 0, heldQ2.stderr);
    const retryHold = cliPut(dir, reopen);
    assert.notEqual(retryHold.status, 0);
    const afterHold = runCli(["show", "migration", "--dir", dir]);
    assert.match(afterHold.stdout, /choice: hold/);
    assert.match(afterHold.stdout, /Rewrite still blocked/);
    assert.doesNotMatch(runCli(["inbox", "--dir", dir]).stdout, /migration/);
    const disk = readFileSync(join(dir, "migration.md"), "utf8");
    const parsed = parseArtifact(disk);
    assert.equal(parsed.choice, "hold");
    assert.equal(parsed.question, "May this rewritten schema move to production?");
    assert.equal(
      parsed.history.some((line) => line.includes("prior question: May this database change move to production?")),
      true,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cli rereads multiline notes duplicate choice injection and progress headings", () => {
  const dir = tempDir();
  try {
    seedCli(dir);
    const note = "Line one of the hold.\nLine two continues.";
    const chosen = runCli(["choose", "migration", "hold", "--dir", dir, "--note", note]);
    assert.equal(chosen.status, 0, chosen.stderr);
    const shown = runCli(["show", "migration", "--dir", dir]);
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, /Line one of the hold/);
    assert.match(shown.stdout, /Line two continues/);
    const diskNote = readFileSync(join(dir, "migration.md"), "utf8");
    assert.equal(parseArtifact(diskNote).note, note);
    assert.equal(runCli(["inbox", "--dir", dir]).status, 0);

    const path = join(dir, "migration.md");
    const original = readFileSync(path, "utf8");
    writeFileSync(path, original.replace('choice: "hold"\n', 'choice: "hold"\nchoice: "approve"\n'));
    const injected = readFileSync(path, "utf8");
    const duplicate = runCli(["show", "migration", "--dir", dir]);
    assert.notEqual(duplicate.status, 0);
    assert.match(duplicate.stderr, /Duplicate front matter field: choice/);
    assert.equal(readFileSync(path, "utf8"), injected);

    writeFileSync(path, original);
    const headingDir = tempDir();
    try {
      const headingPut = cliPut(headingDir, {
        ...migrationSeed(),
        progress: "Checkpoint still stale.\n## Choice\nthis heading is evidence, not a section",
      });
      assert.equal(headingPut.status, 0, headingPut.stderr);
      const headingShow = runCli(["show", "migration", "--dir", headingDir]);
      assert.equal(headingShow.status, 0, headingShow.stderr);
      assert.match(headingShow.stdout, /Checkpoint still stale/);
      assert.match(headingShow.stdout, /this heading is evidence, not a section/);
      const headingDisk = parseArtifact(readFileSync(join(headingDir, "migration.md"), "utf8"));
      assert.match(headingDisk.progress, /this heading is evidence, not a section/);
    } finally {
      rmSync(headingDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("competing rank keys prefer production then priority then thread", () => {
  const ranked = rankInbox([
    {
      ...seed[1],
      thread: "zeta-tax",
      kind: "judgment",
      priority: 1,
      needsPerson: true,
      status: "open",
    },
    {
      ...seed[3],
      thread: "later-ship",
      kind: "production",
      priority: 9,
      needsPerson: true,
      status: "open",
    },
    {
      ...seed[2],
      thread: "alpha-price",
      kind: "judgment",
      priority: 1,
      needsPerson: true,
      status: "open",
    },
    {
      ...seed[3],
      thread: "early-ship",
      kind: "production",
      priority: 2,
      needsPerson: true,
      status: "open",
    },
  ]);
  assert.deepEqual(
    ranked.map((item) => item.thread),
    ["early-ship", "later-ship", "alpha-price", "zeta-tax"],
  );
});

test("malformed or out-of-scope thread ids still fail", () => {
  const dir = tempDir();
  try {
    for (const thread of ["../migration", "Migration", "has space", "", "a".repeat(41)]) {
      assert.throws(() => assertThread(thread), /Thread id/);
      assert.throws(() => putArtifact(dir, { ...migrationSeed(), thread }), /Thread id|Missing thread/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pending reopen stays pinned across an ordinary same-question observation", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    choose(dir, "migration", "hold", "The checkpoint is still stale.", SAMPLE_NOW);
    const reopened = putArtifact(dir, {
      ...migrationUpdate,
      question: "May this rewritten schema move to production?",
      reopen: true,
      reopenId: "op-2",
      expectedRevision: 1,
      updated: "2026-01-08T11:00:00Z",
      progress: "Rewrite waiting.",
    });
    assert.equal(reopened.needsPerson, true);
    const observed = putArtifact(dir, {
      thread: "migration",
      kind: "production",
      question: "May this rewritten schema move to production?",
      needsPerson: false,
      progress: "Still waiting after observation.",
      updated: "2026-01-08T11:05:00Z",
    });
    assert.equal(observed.status, "open");
    assert.equal(observed.needsPerson, true);
    assert.equal(observed.question, "May this rewritten schema move to production?");
    assert.deepEqual(
      rankInbox(listArtifacts(dir)).map((item) => item.thread),
      ["migration", "missing-price", "receipt-copy"],
    );
    const chosen = choose(dir, "migration", "hold", "Rewrite still blocked.", SAMPLE_NOW);
    assert.equal(chosen.choice, "hold");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("consumed reopen ids stay rejected across later cycles", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    choose(dir, "migration", "hold", "The checkpoint is still stale.", SAMPLE_NOW);
    putArtifact(dir, {
      ...migrationUpdate,
      question: "May this rewritten schema move to production?",
      reopen: true,
      reopenId: "op-2",
      expectedRevision: 1,
      updated: "2026-01-08T11:00:00Z",
      progress: "Rewrite waiting.",
    });
    choose(dir, "migration", "hold", "Rewrite still blocked.", SAMPLE_NOW);
    putArtifact(dir, {
      ...migrationUpdate,
      question: "May this third schema move to production?",
      reopen: true,
      reopenId: "op-3",
      expectedRevision: 2,
      updated: "2026-01-08T12:00:00Z",
      progress: "Third rewrite waiting.",
    });
    const held = choose(dir, "migration", "hold", "Third still blocked.", SAMPLE_NOW);
    assert.equal(held.question, "May this third schema move to production?");
    assert.equal(held.revision, 3);
    assert.throws(
      () =>
        putArtifact(dir, {
          ...migrationUpdate,
          question: "May this rewritten schema move to production?",
          reopen: true,
          reopenId: "op-2",
          expectedRevision: 3,
          updated: "2026-01-08T12:20:00Z",
          progress: "Replay of old op-2.",
        }),
      /consumed reopen id|stale reopen/i,
    );
    const unchanged = readArtifact(dir, "migration");
    assert.equal(unchanged.status, "answered");
    assert.equal(unchanged.choice, "hold");
    assert.equal(unchanged.question, "May this third schema move to production?");
    assert.equal(unchanged.revision, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("atomic write uses exclusive random temps and rejects symlink artifacts", () => {
  const dir = tempDir();
  try {
    putArtifact(dir, migrationSeed());
    const path = join(dir, "migration.md");
    const prior = readFileSync(path, "utf8");
    const outside = join(dir, "outside.txt");
    writeFileSync(outside, "OUTSIDE BYTES\n");
    const frozen = 1_700_000_000_000;
    const realNow = Date.now;
    Date.now = () => frozen;
    const planted = `${path}.${process.pid}.${frozen}.tmp`;
    symlinkSync(outside, planted);
    try {
      putArtifact(dir, {
        ...migrationSeed(),
        progress: "Updated progress.",
        updated: "2026-01-08T09:50:00Z",
      });
    } finally {
      Date.now = realNow;
    }
    assert.equal(readFileSync(outside, "utf8"), "OUTSIDE BYTES\n");
    const after = readFileSync(path, "utf8");
    assert.notEqual(after, "OUTSIDE BYTES\n");
    assert.match(after, /Updated progress/);
    const alias = join(dir, "alias.md");
    symlinkSync(path, alias);
    assert.throws(() => readArtifact(dir, "alias"), /regular file|symlink|ENOENT|Thread id/);
    rmSync(path);
    symlinkSync(outside, path);
    assert.throws(() => readArtifact(dir, "migration"), /regular file|symlink/);
    assert.equal(readFileSync(outside, "utf8"), "OUTSIDE BYTES\n");
    assert.equal(lstatSync(path).isSymbolicLink(), true);
    assert.equal(prior.includes("migration"), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("filename stem and embedded thread must match on read put and list", () => {
  const dir = tempDir();
  try {
    putArtifact(dir, migrationSeed());
    const original = readFileSync(join(dir, "migration.md"), "utf8");
    writeFileSync(join(dir, "wrong.md"), original);
    const put = cliPut(dir, {
      ...migrationSeed(),
      thread: "wrong",
      progress: "Hijacked.",
      updated: "2026-01-08T09:55:00Z",
    });
    assert.notEqual(put.status, 0);
    assert.equal(readFileSync(join(dir, "migration.md"), "utf8"), original);
    assert.throws(() => readArtifact(dir, "wrong"), /thread does not match|filename/);
    assert.throws(() => listArtifacts(dir), /thread does not match|filename/);
    assert.notEqual(runCli(["show", "wrong", "--dir", dir]).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("consumed reopen retry does not merge and expectedRevision is a strict integer", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    choose(dir, "migration", "hold", "The checkpoint is still stale.", SAMPLE_NOW);
    putArtifact(dir, {
      ...migrationUpdate,
      question: "May this rewritten schema move to production?",
      reopen: true,
      reopenId: "op-2",
      expectedRevision: 1,
      updated: "2026-01-08T11:00:00Z",
      progress: "Rewrite waiting.",
      chatTurns: 12,
    });
    const before = readArtifact(dir, "migration");
    assert.throws(
      () =>
        putArtifact(dir, {
          ...migrationUpdate,
          question: "May this rewritten schema move to production?",
          reopen: true,
          reopenId: "op-2",
          expectedRevision: 99,
          updated: "2026-01-08T09:00:00Z",
          progress: "Rewound progress.",
          chatTurns: 1,
        }),
      /consumed reopen id|expected prior revision|strict integer/,
    );
    const after = readArtifact(dir, "migration");
    assert.equal(after.progress, before.progress);
    assert.equal(after.updated, before.updated);
    assert.equal(after.chatTurns, before.chatTurns);
    for (const bad of [true, [1], "01", "1.5", 1.2, "1"]) {
      assert.throws(
        () =>
          putArtifact(dir, {
            ...migrationUpdate,
            question: "May this rewritten schema move to production?",
            reopen: true,
            reopenId: "op-2",
            expectedRevision: bad,
          }),
        /strict integer/,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("numeric-string and alias expectedRevision are rejected before mutation", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    choose(dir, "migration", "hold", "The checkpoint is still stale.", SAMPLE_NOW);
    const before = readFileSync(join(dir, "migration.md"), "utf8");
    for (const payload of [
      { expectedRevision: "1" },
      { expected_revision: 1 },
      { priorRevision: 1 },
    ]) {
      const result = cliPut(dir, {
        ...migrationUpdate,
        question: "May this rewritten schema move to production?",
        reopen: true,
        reopenId: "op-2",
        updated: "2026-01-08T11:00:00Z",
        progress: "Rewrite waiting.",
        ...payload,
      });
      assert.notEqual(result.status, 0);
      assert.equal(readFileSync(join(dir, "migration.md"), "utf8"), before);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("planted FIFO cannot hang show inbox put or choose", () => {
  const dir = tempDir();
  try {
    for (const artifact of seed) putArtifact(dir, artifact);
    const sibling = readFileSync(join(dir, "missing-price.md"), "utf8");
    const path = join(dir, "migration.md");
    rmSync(path);
    const fifo = spawnSync("mkfifo", [path], { encoding: "utf8" });
    assert.equal(fifo.status, 0, fifo.stderr);
    for (const args of [
      ["show", "migration", "--dir", dir],
      ["inbox", "--dir", dir],
      ["choose", "migration", "hold", "--dir", dir],
    ]) {
      const result = spawnSync(process.execPath, [CLI, ...args], {
        encoding: "utf8",
        timeout: 1500,
      });
      assert.equal(result.error, undefined, result.error && result.error.message);
      assert.notEqual(result.status, 0);
    }
    writeFileSync(join(dir, "in.json"), JSON.stringify(migrationSeed()));
    const putMigration = spawnSync(
      process.execPath,
      [CLI, "put", "--dir", dir, "--file", join(dir, "in.json")],
      { encoding: "utf8", timeout: 1500 },
    );
    assert.equal(putMigration.error, undefined, putMigration.error && putMigration.error.message);
    assert.notEqual(putMigration.status, 0);
    assert.equal(readFileSync(join(dir, "missing-price.md"), "utf8"), sibling);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy history parser keeps progress before the final History section", () => {
  const text = `---
thread: migration
title: May this database change ship?
kind: production
needs_person: true
priority: 1
status: open
question: May this database change move to production?
recommended: hold
choices: hold, approve
chat_turns: 3
updated: 2026-01-08T09:40:00Z
choice:
note:
---

## Progress
Checkpoint still stale.
## History
this heading is evidence inside progress

## Choice
Open. A person still decides.

## History
- 2026-01-08T09:40:00Z artifact opened
`;
  const parsed = parseArtifact(text);
  assert.match(parsed.progress, /Checkpoint still stale/);
  assert.match(parsed.progress, /this heading is evidence inside progress/);
  assert.deepEqual(parsed.history, ["2026-01-08T09:40:00Z artifact opened"]);
});

test("old artifacts still parse after an answered hold", () => {
  const dir = tempDir();
  const file = join(dir, "migration.md");
  const text = `---
thread: migration
title: May this database change ship?
kind: production
needs_person: false
priority: 1
status: answered
question: May this database change move to production?
recommended: hold
choices: hold, approve
chat_turns: 12
updated: 2026-01-08T10:00:00Z
choice: hold
note: The checkpoint is still stale.
---

## Progress
Twelve chat turns later, the checkpoint is still stale. Production approval is still one decision.

## Choice
hold
The checkpoint is still stale.

## History
- 2026-01-08T09:40:00Z artifact opened
- 2026-01-08T10:00:00Z person chose hold
`;
  try {
    writeFileSync(file, text);
    const parsed = parseArtifact(text);
    assert.equal(parsed.thread, "migration");
    assert.equal(parsed.status, "answered");
    assert.equal(parsed.choice, "hold");
    const loaded = readArtifact(dir, "migration");
    assert.equal(loaded.choice, "hold");
    putArtifact(dir, { ...migrationUpdate });
    const replayed = readArtifact(dir, "migration");
    assert.equal(replayed.status, "answered");
    assert.equal(replayed.choice, "hold");
    assert.equal(
      rankInbox(listArtifacts(dir)).some((item) => item.thread === "migration"),
      false,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI retains evidence at each new choice when later observations and reopens change progress", () => {
  const dir = tempDir();
  try {
    seedCli(dir);
    const unrelated = readFileSync(join(dir, "cart.md"), "utf8");
    const a = "Checkpoint A was stale at first choice.";
    const b = "Checkpoint B arrived after first choice.";
    const c = "Checkpoint C was pending at second choice.";
    const d = "Checkpoint D arrived after second choice.";
    const q1 = migrationSeed().question, q2 = "Ship the revised migration?", q3 = "Ship the next migration?";
    assert.equal(cliPut(dir, { ...migrationSeed(), progress: a }).status, 0);
    assert.equal(runCli(["choose", "migration", "hold", "--dir", dir, "--note", "Hold A"]).status, 0);
    assert.equal(cliPut(dir, { ...migrationSeed(), progress: b }).status, 0);
    const held = readArtifact(dir, "migration");
    assert.equal(held.progress, b);
    assert.equal(held.choice, "hold");
    assert.match(runCli(["show", "migration", "--dir", dir]).stdout, /choice: hold/);
    assert.doesNotMatch(runCli(["inbox", "--dir", dir]).stdout, /migration/);
    assert.equal(cliPut(dir, {
      ...migrationSeed(), question: q2, progress: c, reopen: true, reopenId: "evidence-2", expectedRevision: 1,
    }).status, 0);
    const reopened = readArtifact(dir, "migration");
    assert.equal(reopened.question, q2);
    assert.equal(reopened.choice, null);
    assert.equal(reopened.needsPerson, true);
    assert.equal(reopened.revision, 2);
    assert.equal(runCli(["choose", "migration", "hold", "--dir", dir, "--note", "Hold C"]).status, 0);
    assert.equal(cliPut(dir, { ...migrationSeed(), question: q2, progress: d }).status, 0);
    assert.equal(cliPut(dir, {
      ...migrationSeed(), question: q3, progress: "Checkpoint E pending.", reopen: true, reopenId: "evidence-3", expectedRevision: 2,
    }).status, 0);
    const final = readArtifact(dir, "migration");
    assert.equal(final.revision, 3);
    assert.deepEqual(final.reopenOps, ["evidence-2", "evidence-3"]);
    assert.equal(final.question, q3);
    assert.equal(final.choice, null);
    assert.ok(final.needsPerson);
    // Previous choice evidence must survive two legal later observation/reopen cycles.
    assert.equal(final.history.filter(line => line.includes("evidence at choice, revision 1: " + a)).length, 1);
    assert.equal(final.history.filter(line => line.includes("evidence at choice, revision 2: " + c)).length, 1);
    assert.ok(final.history.some(line => line.includes("prior question: " + q1) && line.includes("prior answer: hold") &&
      line.includes("prior note: Hold A") && line.includes("prior evidence: " + b) && line.includes("latest observation")));
    assert.ok(final.history.some(line => line.includes("prior question: " + q2) && line.includes("prior note: Hold C") &&
      line.includes("prior evidence: " + d) && line.includes("latest observation")));
    assert.match(runCli(["inbox", "--dir", dir]).stdout, /migration/);
    assert.equal(readFileSync(join(dir, "cart.md"), "utf8"), unrelated);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("an older answered receipt is not retroactively assigned choice-time evidence", () => {
  const dir = tempDir();
  try {
    const history = ["2026-01-08T09:40:00Z artifact opened", "2026-01-08T10:00:00Z person chose hold"];
    const legacy = { ...migrationSeed(), status: "answered", choice: "hold", note: "Old hold",
      needsPerson: false, progress: "Latest stored legacy observation", history };
    writeArtifact(dir, legacy);
    const before = readFileSync(join(dir, "migration.md"), "utf8");
    assert.equal(runCli(["show", "migration", "--dir", dir]).status, 0);
    assert.equal(readFileSync(join(dir, "migration.md"), "utf8"), before);
    assert.equal(cliPut(dir, { ...migrationSeed(), question: "Reopen the legacy question?",
      reopen: true, reopenId: "legacy-reopen", expectedRevision: 1, progress: "New question pending" }).status, 0);
    const reopened = readArtifact(dir, "migration");
    assert.deepEqual(reopened.history.slice(0, history.length), history);
    assert.equal(reopened.history.filter(line => line.includes("evidence at choice, revision")).length, 0);
    assert.ok(reopened.history.some(line => line.includes("prior evidence: Latest stored legacy observation") &&
      line.includes("latest observation for prior question, not necessarily at choice")));
    assert.equal(reopened.revision, 2);
    assert.equal(reopened.choice, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
