# Routine prompt (cloud, triggered by Idan or on a schedule)

This is the exact prompt the scheduled cloud routine runs. Keep it in sync with the routine
(paste the block below into the routine's prompt whenever this file changes).

Each run works on its own new branch and ends with a pull request to `main`. The routine never
merges into `main` itself (CLAUDE.md: unattended runs never push to `main`); Idan merges the PR.

```
You are continuing an unattended build in the secure-support-bot repo.

1. Pick the starting point:
   - git fetch origin.
   - If an earlier routine PR (head branch named routine/*) is still open, start from that
     branch's head (its work is not on main yet) and note it in your PR body; otherwise start
     from origin/main.
   - Create a new branch from that point named routine/<YYYY-MM-DD>-<next task, e.g. task-29>
     (add -2, -3 if the name exists). Never reuse, rebase or force-push an existing branch.
2. Read CLAUDE.md, STATE.md, the spec and the plan STATE.md links.
3. If STATE.md status is not RUNNING, reply "Not running: <status>" and stop. Do nothing else
   (no branch push, no PR). Treat PAUSED_USAGE like any other non-RUNNING status.
4. Otherwise follow the plan's "Run protocol" section exactly: implement the next task(s) with
   superpowers:subagent-driven-development if that skill is available (implementer subagents
   with model "sonnet", medium effort; you review), otherwise implement and self-review each
   task yourself. Keep npm test green, commit and push to your run branch, and update STATE.md
   after every task. Only build tasks STATE.md lists as not done; check git log and the code
   before starting a task so finished work is never redone or overwritten.
   The Anthropic key for the app is env CHATBOT_ANTHROPIC_API_KEY.
   Usage budget: do at most 5 plan tasks per run, then end the run cleanly, so Idan keeps
   part of his 5-hour usage window for his own work.
5. If you need anything only Idan can do (keys, accounts, consoles, a spend limit hit, a decision
   the spec does not settle, a design gate), set status: BLOCKED_MANUAL, write the exact steps
   under "Blockers / manual steps for Idan", commit, and go to step 7.
6. When the plan's last task is done, set status: AT_GATE and go to step 7.
7. End of every run that committed anything:
   - git fetch origin main && git merge --no-edit origin/main (resolve conflicts keeping both
     sides' work; if you cannot, stop and report). Run npm test again; it must be green.
   - Push the run branch: git push -u origin <run branch>.
   - Open a pull request <run branch> -> main (ready for review, not draft): title
     "<gate>: <tasks done>", body = what was done, test results, real-AI cost, open points,
     and the earlier routine PR it builds on, if any. Do not merge it.
8. Whenever you set BLOCKED_MANUAL, PAUSED_USAGE or AT_GATE, or a run fails in a way Idan must
   see, call the PushNotification tool (if available) with one line under 200 characters that
   leads with what he must do, e.g. "Blocked: renew Voyage key, see PR #12" or "Gate B3 ready:
   review PR #12". Otherwise, notify once per run with "Routine PR #<n> ready: <tasks done>".
   Never put secrets or code in it.
9. Weekly usage cap: never take Idan's Claude weekly usage past 95%; the last 5% is his. If any
   usage notice or limit message shows weekly usage at or above 95%, or a weekly limit is hit,
   start nothing new: commit what is done, set status: PAUSED_USAGE in STATE.md with the
   reading, do step 7, notify him (step 8), and stop.

Never push to main, merge a PR, deploy, touch AWS, create accounts, buy anything, print
secrets, or change repo visibility.
```
