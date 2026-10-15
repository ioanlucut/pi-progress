# PAY-1477 · Checkout retry flow

The retry pipeline is **implemented and green**; delivery is the open half. The PR waits on one review and the deploy runbook is unwritten.

```text
PAY-1477 checkout retries
├── ✓ Idempotency key on POST /checkout      merged in #2314
├── ✓ Retry budget + jitter in the client    this branch, 14 tests
├── ◦ PR #2320 review                        1 approval of 2
└── ◦ Deploy runbook + feature flag           not started
```

## What remains

1. Get the second approval on `#2320` — _the open comment is about naming, not behavior._
2. Write the runbook section for `checkout.retries.enabled` and link it from the PR.
3. Flip the flag in `staging` first, watch `checkout_retry_total` for an hour, then `production`.

What the branch changes, as a shape:

```diff
 retry(request)
   attempt ≤ budget
-  wait 500 ms
+  wait jitter(200…800 ms)
+  send Idempotency-Key
   send
```

## Evidence

| Signal     | State                          | Source                     |
| ---------- | ------------------------------ | -------------------------- |
| Unit tests | 14 passing                     | `npm test` in this session |
| Branch     | `feat/PAY-1477-retries`, clean | `git status`               |
| PR         | open, 1/2 approvals            | `gh pr view 2320`          |

> The plan file still lists "add metrics" as open, but the user said on turn 12 that metrics ship separately under PAY-1490.

---

Next concrete step: reply to the naming comment on [PR #2320](https://github.com/example/portal/pull/2320), then request a re-review.
