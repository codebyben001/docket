#!/usr/bin/env node
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  choose,
  listArtifacts,
  putArtifact,
  rankInbox,
  readArtifact,
  writeArtifact,
} from "./lib.mjs";
import { SAMPLE_NOW, migrationUpdate, seed } from "./sample.mjs";

function usage() {
  return `Usage:
  node docket.mjs demo
  node docket.mjs inbox --dir DIR
  node docket.mjs show THREAD --dir DIR
  node docket.mjs put --dir DIR --file ARTIFACT.json
  node docket.mjs choose THREAD CHOICE --dir DIR [--note TEXT]`;
}

function arg(flag) {
  const index = process.argv.indexOf(flag);
  if (index < 0) return null;
  return process.argv[index + 1] ?? null;
}

function printInbox(rows) {
  if (rows.length === 0) {
    process.stdout.write("Inbox empty\n");
    return;
  }
  rows.forEach((row, index) => {
    process.stdout.write(`${index + 1}. ${row.thread} · ${row.kind} · ${row.question}\n`);
  });
}

function printArtifact(artifact) {
  process.stdout.write(`${artifact.thread} · ${artifact.status}\n`);
  process.stdout.write(`${artifact.question}\n`);
  process.stdout.write(`${artifact.progress}\n`);
  process.stdout.write(`chat turns: ${artifact.chatTurns}\n`);
  if (artifact.choice) {
    process.stdout.write(`choice: ${artifact.choice}\n`);
    if (artifact.note) process.stdout.write(`note: ${artifact.note}\n`);
  } else if (artifact.needsPerson) {
    process.stdout.write("choice: open\n");
    process.stdout.write(`choices: ${JSON.stringify(artifact.choices)}\n`);
    process.stdout.write(`recommended: ${JSON.stringify(artifact.recommended)}\n`);
  } else {
    process.stdout.write("choice: not awaiting a person\n");
  }
}

export function runDemo() {
  const dir = mkdtempSync(join(tmpdir(), "docket-demo-"));
  try {
    for (const artifact of seed) writeArtifact(dir, artifact);
    putArtifact(dir, migrationUpdate);
    const before = rankInbox(listArtifacts(dir));
    const hidden = listArtifacts(dir).filter((item) => !item.needsPerson);
    const answered = choose(dir, "migration", "hold", "The checkpoint is still stale.", SAMPLE_NOW);
    const after = rankInbox(listArtifacts(dir));
    return {
      sample: "scripted invented threads, not a live model score",
      liveModel: false,
      paidCalls: 0,
      dirWasTemporary: true,
      hidden: hidden.map((item) => item.thread),
      inboxBefore: before.map((item) => item.thread),
      productionChatTurns: 12,
      productionDecisionCount: 1,
      recorded: {
        thread: answered.thread,
        choice: answered.choice,
        note: answered.note,
        status: answered.status,
      },
      inboxAfter: after.map((item) => item.thread),
      artifacts: listArtifacts(dir),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function printDemo(report) {
  const lines = [
    "Docket · decision artifacts",
    report.sample,
    `live model: ${report.liveModel}`,
    `paid calls: ${report.paidCalls}`,
    "",
    "Hidden from the inbox",
    ...report.hidden.map((thread) => `- ${thread}`),
    "",
    "Ranked decisions that need a person",
    ...report.inboxBefore.map((thread, index) => `${index + 1}. ${thread}`),
    "",
    `Migration chat turns: ${report.productionChatTurns}`,
    `Production decisions: ${report.productionDecisionCount}`,
    "",
    "Recorded choice",
    `${report.recorded.thread} · ${report.recorded.choice}`,
    report.recorded.note,
    "",
    "Inbox after the choice",
    ...report.inboxAfter.map((thread, index) => `${index + 1}. ${thread}`),
    "",
    "The samples are invented and scripted. No live model was scored.",
    "A person makes the release decision. This tool does not merge or deploy.",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

const invokedDirectly = process.argv[1] === fileURLToPath(import.meta.url);
const command = process.argv[2] ?? "demo";

if (invokedDirectly && process.env.DOCKET_LIVE === "1") {
  console.error("Live scoring is not part of this offline tool.");
  process.exit(2);
}

if (invokedDirectly)
  try {
    if (command === "demo") {
      const report = runDemo();
      if (process.argv.includes("--json")) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        printDemo(report);
      }
    } else if (command === "inbox") {
      const dir = arg("--dir");
      if (!dir) throw new Error("inbox needs --dir.");
      printInbox(rankInbox(listArtifacts(dir)));
    } else if (command === "show") {
      const thread = process.argv[3];
      const dir = arg("--dir");
      if (!thread || !dir) throw new Error("show needs THREAD and --dir.");
      printArtifact(readArtifact(dir, thread));
    } else if (command === "put") {
      const dir = arg("--dir");
      const file = arg("--file");
      if (!dir || !file) throw new Error("put needs --dir and --file.");
      const input = JSON.parse(readFileSync(file, "utf8"));
      const saved = putArtifact(dir, input);
      process.stdout.write(`updated ${saved.thread}\n`);
    } else if (command === "choose") {
      const thread = process.argv[3];
      const choice = process.argv[4];
      const dir = arg("--dir");
      const note = arg("--note");
      if (!thread || !choice || !dir) {
        throw new Error("choose needs THREAD, CHOICE, and --dir.");
      }
      const saved = choose(dir, thread, choice, note);
      process.stdout.write(`recorded ${saved.thread} · ${saved.choice}\n`);
    } else {
      console.error(usage());
      process.exit(2);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
