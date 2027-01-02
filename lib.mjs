import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { basename, join } from "node:path";

const THREAD = /^[a-z][a-z0-9-]{0,39}$/;
const REOPEN_ID = /^[A-Za-z0-9._:-]{1,80}$/;
const KINDS = new Set(["production", "judgment"]);
const STATUSES = new Set(["open", "answered"]);
const FRONT_KEYS = new Set([
  "thread",
  "title",
  "kind",
  "needs_person",
  "priority",
  "status",
  "question",
  "recommended",
  "choices",
  "chat_turns",
  "updated",
  "choice",
  "note",
  "revision",
  "reopen_id",
  "reopen_ops",
  "progress",
  "history",
]);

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

function encodeScalar(value) {
  return JSON.stringify(value);
}

function decodeScalar(raw) {
  const text = String(raw ?? "").trim();
  if (text === "") return "";
  if (
    text.startsWith('"') ||
    text.startsWith("[") ||
    text.startsWith("{") ||
    text === "true" ||
    text === "false" ||
    /^-?\d+(?:\.\d+)?$/.test(text)
  ) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

function asText(value) {
  if (value == null) return "";
  return String(value);
}

function parseFrontMatter(block) {
  const fields = {};
  for (const line of block.split("\n")) {
    if (!line.trim()) continue;
    const split = line.indexOf(":");
    if (split < 1) throw new Error(`Bad front matter line: ${line}`);
    const key = line.slice(0, split).trim();
    if (!FRONT_KEYS.has(key)) throw new Error(`Unknown front matter field: ${key}`);
    if (Object.hasOwn(fields, key)) throw new Error(`Duplicate front matter field: ${key}`);
    fields[key] = line.slice(split + 1).trim();
  }
  return fields;
}

function sectionBody(body, name, nextNames) {
  const startToken = `## ${name}\n`;
  const start = body.startsWith(startToken) ? 0 : body.indexOf(`\n${startToken}`);
  if (start < 0) return "";
  const contentStart = start === 0 ? startToken.length : start + 1 + startToken.length;
  let end = body.length;
  for (const next of nextNames) {
    const at = body.lastIndexOf(`\n## ${next}\n`);
    if (at >= contentStart && at < end) end = at;
  }
  return body.slice(contentStart, end).trim();
}

function lastHeadingIndex(body, name) {
  const token = `## ${name}\n`;
  if (body.startsWith(token)) {
    const later = body.lastIndexOf(`\n${token}`);
    return later >= 0 ? later + 1 : 0;
  }
  const at = body.lastIndexOf(`\n${token}`);
  return at >= 0 ? at + 1 : -1;
}

function sectionUntil(body, name, endHeadings) {
  const start = body.startsWith(`## ${name}\n`) ? 0 : (() => {
    const first = body.indexOf(`\n## ${name}\n`);
    return first >= 0 ? first + 1 : -1;
  })();
  if (start < 0) return "";
  const contentStart = start + `## ${name}\n`.length;
  let end = body.length;
  for (const heading of endHeadings) {
    const at = lastHeadingIndex(body, heading);
    if (at >= contentStart && at < end) end = at;
  }
  return body.slice(contentStart, end).trim();
}

function parseHistory(fields, body) {
  if (fields.history != null && fields.history !== "") {
    const decoded = decodeScalar(fields.history);
    if (!Array.isArray(decoded)) throw new Error("History must be a list.");
    return decoded.map(String);
  }
  const start = lastHeadingIndex(body, "History");
  if (start < 0) return [];
  return body
    .slice(start + "## History\n".length)
    .split("\n")
    .map((line) => line.replace(/^- /, "").trim())
    .filter(Boolean);
}

function parseChoices(raw) {
  const decoded = decodeScalar(raw ?? "");
  if (Array.isArray(decoded)) {
    return decoded.map((item) => String(item).trim()).filter(Boolean);
  }
  return asText(decoded)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBoolean(raw, fallback = false) {
  const decoded = decodeScalar(raw);
  if (decoded === true || decoded === "true") return true;
  if (decoded === false || decoded === "false") return false;
  return fallback;
}

export function parseArtifact(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error("Artifact is missing front matter.");
  const fields = parseFrontMatter(match[1]);
  const body = match[2];
  const progress =
    fields.progress != null && fields.progress !== ""
      ? asText(decodeScalar(fields.progress))
      : sectionUntil(body, "Progress", ["Choice", "History"]);
  const choiceRaw = fields.choice == null ? "" : asText(decodeScalar(fields.choice));
  const noteRaw = fields.note == null ? "" : asText(decodeScalar(fields.note));
  const revisionRaw = fields.revision == null || fields.revision === "" ? 1 : Number(decodeScalar(fields.revision));
  const reopenRaw = fields.reopen_id == null ? "" : asText(decodeScalar(fields.reopen_id));
  const reopenOps = parseReopenOps(fields.reopen_ops, reopenRaw);
  return normalize({
    thread: asText(decodeScalar(fields.thread)),
    title: asText(decodeScalar(fields.title)),
    kind: asText(decodeScalar(fields.kind)),
    needsPerson: parseBoolean(fields.needs_person, false),
    priority: Number(decodeScalar(fields.priority)),
    status: asText(decodeScalar(fields.status)),
    question: asText(decodeScalar(fields.question)),
    recommended: asText(decodeScalar(fields.recommended)),
    choices: parseChoices(fields.choices),
    chatTurns: Number(decodeScalar(fields.chat_turns)),
    updated: asText(decodeScalar(fields.updated)),
    progress,
    choice: choiceRaw || null,
    note: noteRaw || null,
    history: parseHistory(fields, body),
    revision: revisionRaw,
    reopenId: reopenRaw || null,
    reopenOps,
  });
}

function parseReopenOps(raw, reopenId) {
  if (raw == null || raw === "") {
    return reopenId ? [reopenId] : [];
  }
  const decoded = decodeScalar(raw);
  if (!Array.isArray(decoded)) throw new Error("Reopen ops must be a list.");
  return decoded.map((item) => String(item).trim()).filter(Boolean);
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
  const revision = Number(input.revision ?? 1);
  if (!Number.isInteger(revision) || revision < 1) {
    throw new Error("Revision must be an integer of 1 or more.");
  }
  const reopenId = input.reopenId ? String(input.reopenId).trim() : null;
  if (reopenId && !REOPEN_ID.test(reopenId)) {
    throw new Error("Reopen id must be a short token.");
  }
  const reopenOps = Array.isArray(input.reopenOps)
    ? input.reopenOps.map((item) => String(item).trim()).filter(Boolean)
    : reopenId
      ? [reopenId]
      : [];
  for (const op of reopenOps) {
    if (!REOPEN_ID.test(op)) throw new Error("Reopen id must be a short token.");
  }
  if (reopenId && !reopenOps.includes(reopenId)) reopenOps.push(reopenId);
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
    revision,
    reopenId,
    reopenOps,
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
      : artifact.needsPerson
        ? "Open. A person still decides."
        : "Not awaiting a person.";
  const history = artifact.history.map((line) => `- ${line}`).join("\n");
  return `---
thread: ${encodeScalar(artifact.thread)}
title: ${encodeScalar(artifact.title)}
kind: ${encodeScalar(artifact.kind)}
needs_person: ${encodeScalar(artifact.needsPerson)}
priority: ${encodeScalar(artifact.priority)}
status: ${encodeScalar(artifact.status)}
question: ${encodeScalar(artifact.question)}
recommended: ${encodeScalar(artifact.recommended)}
choices: ${encodeScalar(artifact.choices)}
chat_turns: ${encodeScalar(artifact.chatTurns)}
updated: ${encodeScalar(artifact.updated)}
choice: ${encodeScalar(artifact.choice ?? "")}
note: ${encodeScalar(artifact.note ?? "")}
revision: ${encodeScalar(artifact.revision)}
reopen_id: ${encodeScalar(artifact.reopenId ?? "")}
reopen_ops: ${encodeScalar(artifact.reopenOps)}
progress: ${encodeScalar(artifact.progress)}
history: ${encodeScalar(artifact.history)}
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

function filenameThread(path) {
  const name = basename(path);
  if (!name.endsWith(".md")) throw new Error("Artifact filename must end with .md.");
  const stem = name.slice(0, -3);
  assertThread(stem);
  return stem;
}

function assertIdentity(path, artifact) {
  const stem = filenameThread(path);
  if (artifact.thread !== stem) {
    throw new Error("Artifact thread does not match the filename.");
  }
}

function readRegular(path) {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = openSync(path, flags);
  } catch (error) {
    if (error && (error.code === "ELOOP" || error.code === "EINVAL")) {
      throw new Error("Artifact must be a regular file.");
    }
    throw error;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("Artifact must be a regular file.");
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

function readParsed(path) {
  const artifact = parseArtifact(readRegular(path));
  assertIdentity(path, artifact);
  return artifact;
}

export function readArtifact(dir, thread) {
  assertThread(thread);
  return readParsed(artifactPath(dir, thread));
}

function atomicWrite(path, text) {
  try {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error("Artifact must be a regular file.");
    }
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
  const tmp = `${path}.${randomBytes(16).toString("hex")}.tmp`;
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
  const fd = openSync(tmp, flags, 0o600);
  try {
    const buf = Buffer.from(text);
    let offset = 0;
    while (offset < buf.length) {
      offset += writeSync(fd, buf, offset, buf.length - offset);
    }
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    try {
      unlinkSync(tmp);
    } catch {
    }
    throw error;
  }
  closeSync(fd);
  try {
    renameSync(tmp, path);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
    }
    throw error;
  }
}

export function writeArtifact(dir, artifact) {
  mkdirSync(dir, { recursive: true });
  const next = normalize(artifact);
  const path = artifactPath(dir, next.thread);
  try {
    readParsed(path);
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
  atomicWrite(path, renderArtifact(next));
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
    .map((name) => readParsed(join(dir, name)))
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

function incomingReopenId(input) {
  const value = input.reopenId ?? input.reopen_id;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function incomingExpectedRevision(input) {
  if (!Object.hasOwn(input, "expectedRevision") || input.expectedRevision == null) return null;
  const value = input.expectedRevision;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error("expectedRevision must be a strict integer.");
  }
  return value;
}

function consumedOps(existing) {
  if (Array.isArray(existing.reopenOps) && existing.reopenOps.length > 0) return existing.reopenOps;
  return existing.reopenId ? [existing.reopenId] : [];
}

function readExisting(dir, thread) {
  try {
    return readArtifact(dir, thread);
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

function mergeObservation(existing, input, history) {
  return {
    ...existing,
    title: incomingText(input.title, existing.title),
    priority: input.priority ?? existing.priority,
    chatTurns: input.chatTurns ?? existing.chatTurns,
    updated: incomingText(input.updated, existing.updated),
    progress: incomingText(input.progress, existing.progress),
    history,
  };
}

function observationHistory(existing, input, history) {
  if (input.progress && existing.progress !== input.progress) {
    history.push(`${incomingText(input.updated, existing.updated)} progress updated`);
  }
  return history;
}

export function putArtifact(dir, input) {
  const thread = required(input.thread, "thread");
  assertThread(thread);
  const existing = readExisting(dir, thread);
  const history = [...(existing?.history ?? input.history ?? [])];
  const kind = incomingText(input.kind, existing?.kind);
  const question = incomingText(input.question, existing?.question);
  const reopen = input.reopen === true;
  const reopenId = incomingReopenId(input);

  if (!existing) {
    if (reopen) throw new Error("A new artifact cannot reopen.");
    if (history.length === 0) history.push(`${input.updated} artifact opened`);
    return writeArtifact(dir, {
      ...input,
      thread,
      status: "open",
      choice: null,
      note: null,
      revision: 1,
      reopenId: null,
      reopenOps: [],
      history,
    });
  }

  if (existing.status === "answered") {
    const equivalent = existing.kind === kind && existing.question === question;
    if (equivalent) {
      if (reopen) throw new Error("A repeated reopen cannot clear a recorded choice.");
      return writeArtifact(dir, {
        ...mergeObservation(existing, input, observationHistory(existing, input, history)),
        status: "answered",
        choice: existing.choice,
        note: existing.note,
        needsPerson: false,
        question: existing.question,
        kind: existing.kind,
        revision: existing.revision,
        reopenId: existing.reopenId,
        reopenOps: consumedOps(existing),
      });
    }
    if (!reopen) throw new Error("A changed question needs reopen: true.");
    if (!reopenId) throw new Error("A reopen needs a reopen id.");
    if (consumedOps(existing).includes(reopenId)) {
      throw new Error("A consumed reopen id cannot open a new question.");
    }
    const expectedRevision = incomingExpectedRevision(input);
    if (expectedRevision == null) throw new Error("A reopen needs the expected prior revision.");
    if (expectedRevision !== existing.revision) {
      throw new Error("A stale reopen cannot skip the current revision.");
    }
    history.push(
      `${incomingText(input.updated, existing.updated)} prior question: ${existing.question}; prior answer: ${existing.choice}; prior note: ${existing.note ?? ""}; prior evidence: ${existing.progress}; evidence timing: latest observation for prior question, not necessarily at choice`,
    );
    return writeArtifact(dir, {
      ...existing,
      title: incomingText(input.title, existing.title),
      kind,
      priority: input.priority ?? existing.priority,
      chatTurns: input.chatTurns ?? existing.chatTurns,
      updated: incomingText(input.updated, existing.updated),
      progress: incomingText(input.progress, existing.progress),
      recommended: incomingText(input.recommended, existing.recommended),
      choices: Array.isArray(input.choices) ? input.choices : existing.choices,
      question,
      thread,
      status: "open",
      choice: null,
      note: null,
      needsPerson: true,
      revision: existing.revision + 1,
      reopenId,
      reopenOps: [...consumedOps(existing), reopenId],
      history,
    });
  }

  if (reopen) {
    if (reopenId && consumedOps(existing).includes(reopenId)) {
      const expectedRevision = incomingExpectedRevision(input);
      if (expectedRevision == null) throw new Error("A reopen needs the expected prior revision.");
      if (
        existing.reopenId === reopenId &&
        existing.question === question &&
        expectedRevision === existing.revision
      ) {
        return existing;
      }
      throw new Error("A consumed reopen id cannot open a new question.");
    }
    throw new Error("A repeated or stale reopen cannot replace the open question.");
  }

  if (question !== existing.question || kind !== existing.kind) {
    throw new Error("A stale observation cannot replace the open question.");
  }

  return writeArtifact(dir, {
    ...mergeObservation(existing, input, observationHistory(existing, input, history)),
    status: "open",
    choice: null,
    note: null,
    needsPerson: existing.reopenId ? true : (input.needsPerson ?? existing.needsPerson),
    question: existing.question,
    kind: existing.kind,
    revision: existing.revision,
    reopenId: existing.reopenId,
    reopenOps: consumedOps(existing),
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
    history: [...current.history, `${stamp} person chose ${choice}; evidence at choice, revision ${current.revision}: ${current.progress}`],
  });
}
