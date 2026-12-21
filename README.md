# Docket

## Beside the factory

Docket is an optional add-on. The skill is included in the site skills install. Running Docket stays optional, and it is not one of the eleven-tool checkouts. The [release path](https://codebyben.dev/path) still ends at the human gate. This tool keeps that gate as one decision on one artifact. Install the skills with `npx skills@latest add codebyben001/codebyben.dev`. This standalone `SKILL.md` stays available. Review local skill customizations before switching origins.

This tool has one job: rank the decisions that need a person. Each thread keeps one decision artifact. The artifact is updated as the work progresses. The inbox shows only open decisions that need a person, ranked with production approval first. A person's choice is written back onto that artifact.

Baton shows which task is waiting. Docket uses the artifacts themselves as the inbox. Chat turns stay on the thread. They do not become extra production decisions.

The published sample is invented and scripted. No live model was scored.

## One command

```bash
git clone https://github.com/codebyben001/docket.git
cd docket
node docket.mjs demo
```

Expected: exit 0. The working cart thread stays off the inbox. The ranked inbox is migration, then missing-price, then receipt-copy. The migration artifact records twelve chat turns and still one production decision. The sample person holds production because the checkpoint is still stale. After that choice, the inbox is missing-price, then receipt-copy.

```bash
node --test test/*.test.mjs
```

## Keep a real inbox

```bash
node docket.mjs put --dir .docket --file artifact.json
node docket.mjs inbox --dir .docket
node docket.mjs show migration --dir .docket
node docket.mjs choose migration hold --dir .docket --note "The checkpoint is still stale."
```

One markdown file per thread lives in the directory. `put` updates that file. `choose` writes the person's choice onto the same file. A working thread with `needsPerson` false stays off the inbox.

`DOCKET_LIVE=1` exits without calling a model.

## Limits

The sample is invented. Ranking is production first, then priority, then thread id. Docket does not merge, deploy, or score a live model. A person still makes the release decision.

Board: https://codebyben.dev/docket
