import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const THREAD = /^[a-z][a-z0-9-]{0,39}$/;
const KINDS = new Set(["production", "judgment"]);
const STATUSES = new Set(["open", "answered"]);

export function assertThread(thread) {
  if (!THREAD.test(thread)) {
    throw new Error("Thread id must be lowercase letters, digits, and hyphens.");
  }
}

function required(value, name) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Missing ${name}.`);
  }
  return value.trim();
}

export function parseArtifact(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error("Artifact is missing front matter.");
  const fields = {};
  for (const line of match[1].split("\n")) {
    if (!line.trim()) continue;
    const split = line.indexOf(":");
    if (split < 1) throw new Error(`Bad front matter line: ${line}`);
    fields[line.slice(0, split).trim()] = line.slice(split + 1).trim();
  }
  const body = match[2];
  const section = (name) => {
    const found = body.match(new RegExp(`## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`));
    return found ? found[1].trim() : "";
  };
  const history = section("History")
    .split("\n")
    .map((line) => line.replace(/^- /, "").trim())
    .filter(Boolean);
  const choices = (fields.choices ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  return normalize({
    thread: fields.thread,
    title: fields.title,
    kind: fields.kind,
    needsPerson: fields.needs_person === "true",
    priority: Number(fields.priority),
    status: fields.status,
    question: fields.question,
    recommended: fields.recommended,
    choices,
    chatTurns: Number(fields.chat_turns),
    updated: fields.updated,
    progress: section("Progress"),
    choice: fields.choice || null,
    note: fields.note || null,
    history,
  });
}

export function normalize(input) {
  assertThread(required(input.thread, "thread"));
  const kind = required(input.kind, "kind");
  if (!KINDS.has(kind)) throw new Error("Kind must be production or judgment.");
  const status = required(input.status ?? "open", "status");
  if (!STATUSES.has(status)) throw new Error("Status must be open or answered.");
  const choices = Array.isArray(input.choices)
    ? input.choices.map((item) => String(item).trim()).filter(Boolean)
    : [];
  if (choices.length < 1) throw new Error("An artifact needs at least one choice.");
  const recommended = required(input.recommended, "recommended");
  if (!choices.includes(recommended)) {
    throw new Error("Recommended choice must be one of the listed choices.");
  }
  const priority = Number(input.priority);
  if (!Number.isInteger(priority) || priority < 1) {
    throw new Error("Priority must be an integer of 1 or more.");
  }
  const chatTurns = Number(input.chatTurns ?? 0);
  if (!Number.isInteger(chatTurns) || chatTurns < 0) {
    throw new Error("Chat turns must be a whole number.");
  }
  const artifact = {
    thread: input.thread,
    title: required(input.title, "title"),
    kind,
    needsPerson: Boolean(input.needsPerson),
    priority,
    status,
    question: required(input.question, "question"),
    recommended,
    choices,
    chatTurns,
    updated: required(input.updated, "updated"),
    progress: required(input.progress, "progress"),
    choice: input.choice ? String(input.choice).trim() : null,
    note: input.note ? String(input.note).trim() : null,
    history: Array.isArray(input.history) ? input.history.map(String) : [],
  };
  if (artifact.status === "answered") {
    if (!artifact.choice) throw new Error("An answered artifact needs a recorded choice.");
    if (!artifact.choices.includes(artifact.choice)) {
      throw new Error("Recorded choice is not one of the listed choices.");
    }
    artifact.needsPerson = false;
  }
  if (artifact.status === "open" && artifact.choice) {
    throw new Error("An open artifact cannot already hold a choice.");
  }
  return artifact;
}

export function renderArtifact(artifact) {
  const choiceBlock =
    artifact.status === "answered"
      ? `${artifact.choice}${artifact.note ? `\n${artifact.note}` : ""}`
      : "Open. A person still decides.";
  const history = artifact.history.map((line) => `- ${line}`).join("\n");
  return `---
thread: ${artifact.thread}
title: ${artifact.title}
kind: ${artifact.kind}
needs_person: ${artifact.needsPerson}
priority: ${artifact.priority}
status: ${artifact.status}
question: ${artifact.question}
recommended: ${artifact.recommended}
choices: ${artifact.choices.join(", ")}
chat_turns: ${artifact.chatTurns}
updated: ${artifact.updated}
choice: ${artifact.choice ?? ""}
note: ${artifact.note ?? ""}
---

## Progress
${artifact.progress}

## Choice
${choiceBlock}

## History
${history}
`;
}

export function artifactPath(dir, thread) {
  assertThread(thread);
  return join(dir, `${thread}.md`);
}

export function readArtifact(dir, thread) {
  return parseArtifact(readFileSync(artifactPath(dir, thread), "utf8"));
}

export function writeArtifact(dir, artifact) {
  mkdirSync(dir, { recursive: true });
  const next = normalize(artifact);
  writeFileSync(artifactPath(dir, next.thread), renderArtifact(next));
  return next;
}

export function listArtifacts(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
  return names
    .filter((name) => name.endsWith(".md"))
    .map((name) => parseArtifact(readFileSync(join(dir, name), "utf8")))
    .sort((left, right) => left.thread.localeCompare(right.thread));
}

export function rankInbox(artifacts) {
  return artifacts
    .filter((artifact) => artifact.needsPerson && artifact.status === "open")
    .sort((left, right) => {
      if (left.kind !== right.kind) return left.kind === "production" ? -1 : 1;
      if (left.priority !== right.priority) return left.priority - right.priority;
      return left.thread.localeCompare(right.thread);
    });
}

function incomingText(value, fallback) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : fallback;
}

export function putArtifact(dir, input) {
  const thread = required(input.thread, "thread");
  assertThread(thread);
  const existing = listArtifacts(dir).find((item) => item.thread === thread);
  const history = [...(existing?.history ?? input.history ?? [])];
  const kind = incomingText(input.kind, existing?.kind);
  const question = incomingText(input.question, existing?.question);
  if (existing?.status === "answered") {
    const equivalent = existing.kind === kind && existing.question === question;
    if (equivalent && input.reopen !== true) {
      if (input.progress && existing.progress !== input.progress) {
        history.push(`${input.updated ?? existing.updated} progress updated`);
      }
      return writeArtifact(dir, {
        ...existing,
        title: incomingText(input.title, existing.title),
        priority: input.priority ?? existing.priority,
        chatTurns: input.chatTurns ?? existing.chatTurns,
        updated: incomingText(input.updated, existing.updated),
        progress: incomingText(input.progress, existing.progress),
        status: "answered",
        choice: existing.choice,
        note: existing.note,
        needsPerson: false,
        history,
      });
    }
    if (input.reopen !== true) {
      throw new Error("A changed question needs reopen: true.");
    }
    history.push(
      `${incomingText(input.updated, existing.updated)} prior question: ${existing.question}; prior answer: ${existing.choice}; prior note: ${existing.note ?? ""}; prior evidence: ${existing.progress}`,
    );
    return writeArtifact(dir, {
      ...existing,
      ...input,
      thread,
      status: "open",
      choice: null,
      note: null,
      needsPerson: true,
      history,
    });
  }
  if (input.progress && existing && existing.progress !== input.progress) {
    history.push(`${input.updated} progress updated`);
  } else if (!existing && history.length === 0) {
    history.push(`${input.updated} artifact opened`);
  }
  return writeArtifact(dir, {
    ...existing,
    ...input,
    thread,
    status: "open",
    choice: null,
    note: null,
    history,
  });
}

export function choose(dir, thread, choice, note, updated) {
  const current = readArtifact(dir, thread);
  if (current.status !== "open" || !current.needsPerson) {
    throw new Error("That thread is not waiting on a person.");
  }
  if (!current.choices.includes(choice)) {
    throw new Error(`Choice must be one of: ${current.choices.join(", ")}.`);
  }
  const stamp = updated ?? new Date().toISOString();
  return writeArtifact(dir, {
    ...current,
    status: "answered",
    needsPerson: false,
    choice,
    note: note ?? null,
    updated: stamp,
    history: [...current.history, `${stamp} person chose ${choice}`],
  });
}
