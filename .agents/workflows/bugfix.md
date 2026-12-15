# Workflow: bugfix

1. **Reproduce.** Write a failing test that shows the bug. A bug in sandbox setup, Check or Reset is reproduced against a real sandbox, not only a fixture.
2. **Root cause.** Find it before fixing. Do not mask the symptom.
3. **Smallest fix.** Fix it in the shared function every caller uses. No drive-by cleanup.
4. **Verify.** The new test passes; run the verify tier from `AGENTS.md` through `verify-receipt`. Report real results.
5. **Review.** Isolation-related: `sandbox-isolation-reviewer`. Lesson or lab content: `lab-content-reviewer`.
6. **Lesson.** If a hidden convention caused it, propose a lesson per `.agents/agent-memory/README.md`. Do not write it yourself.
