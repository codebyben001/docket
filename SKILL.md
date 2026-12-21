---
name: docket
description: Rank the decisions that need a person, using one artifact per thread.
---

# Docket

Rank the decisions that need a person.

This skill is included in the default site skills install. Running Docket stays optional. This standalone path stays available. Review local skill customizations before switching origins.

## When

A thread has produced chat, and a person still needs to choose. Production approval is one decision.

## Run

```
git clone https://github.com/codebyben001/docket.git
cd docket
node docket.mjs demo
node --test test/*.test.mjs
```

## Expect

- cart stays off the inbox
- ranked inbox is migration, missing-price, receipt-copy
- migration keeps one production decision after twelve chat turns
- the recorded choice is hold
- after the choice the inbox is missing-price, receipt-copy

## Stop

- Do not treat chat turns as extra production decisions.
- Do not merge or deploy.
- Do not report a live-model score.
- No live model was scored.

Source: https://github.com/codebyben001/docket
Board: https://codebyben.dev/docs/docket
Walkthrough: https://codebyben.dev/docket
