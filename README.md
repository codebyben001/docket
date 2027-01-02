# Docket

The active product is one skill from `codebyben001/codebyben.dev`. For a new task, trigger Resume in the host with “What needs my decision?”. Read the guide at [https://codebyben.dev/guide](https://codebyben.dev/guide). Skills deliver instructions and bundled static resources. They do not install a CLI, provision a Worker or run a checkout. New installs use CodeByBen 2.0.0. Start a fresh session and check that one CodeByBen skill is enabled. If you see an older copy, save your edits before disabling it.

This standalone `SKILL.md` stays available as a legacy pointer under the same path and name. Pass selected thread context to Resume, or explain the site install if Resume is absent. Never read a whole account. The new skill never starts this repository, uploads the person's work here, or requires this checkout.

A standalone Docket install should not solicit a second source of truth for a decision already made on a thread. An answered production hold leaves work stopped. A changed question needs an explicit review. An ordinary repeated observation leaves the recorded answer intact.

The published sample is invented and scripted. No live model was scored. The invented migration stays BLOCK because its checkpoint is stale. A person decides production. Passing checks grant no release authority.

## Manual export

One manual export example, with no chat text:

```json
{
  "thread": "migration",
  "question": "May this database change move to production?",
  "decisionKind": "production",
  "answerState": "answered",
  "evidenceLocator": "invented/checkpoint.md"
}
```

An exported choice is a report only.

## Reproduce the example

```bash
git clone https://github.com/codebyben001/docket.git
cd docket
node docket.mjs demo
```

Expected: exit 0. The working cart thread stays off the inbox. The ranked inbox is migration, then missing-price, then receipt-copy. The migration artifact records twelve chat turns and still one production decision. The sample person holds production because the checkpoint is still stale. After that choice, the inbox is missing-price, then receipt-copy. Replaying the unchanged migration artifact leaves that hold off the open list. A changed question needs review.

```bash
node --test test/docket.test.mjs
```

## Existing integrations

```bash
node docket.mjs put --dir .docket --file artifact.json
node docket.mjs inbox --dir .docket
node docket.mjs show migration --dir .docket
node docket.mjs choose migration hold --dir .docket --note "The checkpoint is still stale."
```

Options for these commands require values and cannot be repeated. For a literal value starting with `--` (for example a note), use `--note=--review`. A malformed command fails before changing an artifact.

One markdown file per thread lives in the directory. `put` updates that file. An equivalent repeat of the same thread, kind and question keeps an answered choice. A changed question is rejected unless the local update input includes `reopen: true`, a new `reopenId`, and `expectedRevision` matching the current revision. That reopen keeps the prior answer, question, note and latest observation as a history entry and waits for a new explicit choice. Each new choice also records the evidence then stored on that revision; a later observation does not rewrite it. Older receipts may not contain evidence from the moment of choice. A stale or repeated reopen cannot restore an earlier question or clear a later hold. `choose` writes the person's choice onto the same file. A working thread with `needsPerson` false stays off the inbox.

`DOCKET_LIVE=1` exits without calling a model.

## Source

https://github.com/codebyben001/docket

## Limits

The sample is invented. Ranking is production first, then priority, then thread id. Docket does not merge, deploy, or score a live model. A person still makes the release decision.

Keep reachable:

- https://codebyben.dev/plugin
- https://codebyben.dev/guide
- https://codebyben.dev/docket
- https://codebyben.dev/docs/docket
- https://codebyben.dev/agents/docket
