# agent-memory/

Approved lessons for agents in this repo. Kept in the repo, not in one tool's private memory.

- The agent proposes; the human approves; then it is added to `lessons.md`.
- Propose only after: a mistake the agent could not self-correct, a user correction, a test failure from a hidden convention, a repeated review finding.
- A proposal states: what happened, evidence, destination, 1-2 lines of text, and the answer to "if this line were missing, would the agent repeat a mistake it cannot self-correct?".
- Prefer a mechanism (test, lint, hook, CI) over prose. Delete a lesson once a test covers it.
- Nothing derivable from code or git. No secrets.
