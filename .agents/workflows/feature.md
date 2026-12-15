# Workflow: feature

1. **Clarify.** Name the plan task and the acceptance criteria this work serves. Check `context/open-decisions.md`; if an open item touches the work, ask the user.
2. **Short spec.** If the work is not in an approved plan, write a draft in `livrables/` with numbered acceptance criteria. Skip for a clear one-file change.
3. **Implement test-first.** A failing test first, then code. Labs: reference solution plus the integration test (fail before, pass after, Reset restores).
4. **Verify.** `~/.agents/bin/verify-receipt run fast -- bash scripts/verify.sh fast` after edits; the highest tier `AGENTS.md` allows before handing over. Report commands and real results; name skipped steps.
5. **Independent review.** Another agent reviews, one purpose per pass: `sandbox-isolation-reviewer` for sandbox, exec, terminal or container lifecycle; `lab-content-reviewer` for lessons and labs; the global reviewer for correctness. At most two fix-review rounds, then report to the user.
6. **Hand over.** Update `context/`, `MAP.md` if structure changed, `change-log/` and `CHANGELOG.md`. The user decides push, merge and every external action.
