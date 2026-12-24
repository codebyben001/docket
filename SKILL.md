---
name: docket
description: Legacy pointer. Pass selected thread context to Resume.
disable-model-invocation: true
---

# Docket

This file is a legacy pointer for existing references. The skill name and this path stay `docket`.

The active product is one skill from `codebyben001/codebyben.dev`. For a new task, trigger Resume in the host with “What needs my decision?”. Read the guide at https://codebyben.dev/guide. New installs use CodeByBen 2.0.0. Start a fresh session and check that one CodeByBen skill is enabled. If you see an older copy, save your edits before disabling it.

## When

A person already chose on a thread, or a selected thread still needs a decision.

## Pass selected context

Pass only the selected thread context to Resume. Never read a whole account.

If Resume is present, give it that selected context. If Resume is absent, name the host trigger “What needs my decision?” and the guide at https://codebyben.dev/guide.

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

The new skill never starts this repository, uploads the person's work here, or requires this checkout.

## Stop

- Do not solicit a second source of truth for a decision already made on a thread.
- Do not treat chat turns as extra production decisions.
- Do not merge or deploy.
- Do not report a live-model score.
- No live model was scored.
- Skills deliver instructions and bundled static resources. They do not install a CLI, provision a Worker or run a checkout.

Source: https://github.com/codebyben001/docket
Install: https://codebyben.dev/plugin
Guide: https://codebyben.dev/guide
Board: https://codebyben.dev/docs/docket
Walkthrough: https://codebyben.dev/docket
Agent page: https://codebyben.dev/agents/docket
