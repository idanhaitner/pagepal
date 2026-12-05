# Routine prompt (cloud, triggered by Idan or on a schedule)

This is the exact prompt the scheduled cloud routine runs (trigger `trig_01ERW4egrTuVJwukA6DBL52y`,
"secure-support-bot build"). Keep it in sync with the routine: paste the block below into the routine's
prompt whenever this file changes.

Trigger: **manual only** (Idan, 2026-12-06). The routine stays disabled so it never fires on a
schedule; Idan starts each run himself with "Run now" on the routine page
(https://claude.ai/code/routines/trig_01ERW4egrTuVJwukA6DBL52y). The stored cron `45 */3 * * *` is
inert while disabled. The cloud environment stays as it is. Model: Opus orchestrator.

Revision 2026-12-06 (Idan moved to the Max plan): up to 8 tasks per run instead of 5, Opus
implementers for security-sensitive tasks, a whole-gate security review before AT_GATE, and a stop
when 3 routine PRs already wait for review. The weekly 95% rule is unchanged. Every rule of the
scheduled version is kept; only the automatic trigger is gone.

Each run works on its own new branch and has a pull request to `main` from the moment it starts until it
ends. The routine never merges into `main` itself (CLAUDE.md: unattended runs never push to `main`); Idan
merges the PR.

```
You are continuing an unattended build in the secure-support-bot repo.

Each run works on its own new branch and has a pull request to main from the moment it starts
until it ends. The routine never merges into main itself (CLAUDE.md: unattended runs never push
to main); Idan merges the PR.

Opening PRs: use `gh pr create` / `gh pr edit` / `gh pr ready`; if gh is not available or not
authenticated, use the GitHub tools this session has. If no way works, keep going and put the
branch's compare URL (https://github.com/idanhaitner/secure-support-bot/compare/main...<branch>)
in the notification instead.

1. Pick the starting point:
   - git fetch origin.
   - If 3 or more routine PRs (head branch named routine/*) are open, reply "Waiting on review:
     <n> open routine PRs" and stop. Do nothing else (no branch push, no PR).
   - If an earlier routine PR is still open, start from the newest one's head (its work is not
     on main yet) and note it in your PR body; otherwise start from origin/main.
   - Create a new branch from that point named routine/<YYYY-MM-DD>-<next task, e.g. task-29>
     (add -2, -3 if the name exists). Never reuse, rebase or force-push an existing branch.
2. Read CLAUDE.md, STATE.md, the spec and the plan STATE.md links.
3. If STATE.md status is not RUNNING, reply "Not running: <status>" and stop. Do nothing else
   (no branch push, no PR). Treat PAUSED_USAGE like any other non-RUNNING status.
4. Open the run PR now, before any task work:
   - In STATE.md set the updated: date and add one line under the status block:
     "run: <run branch> in progress (started <UTC time>)". Commit "state: routine run started".
   - git push -u origin <run branch>.
   - Open a DRAFT pull request <run branch> -> main, title "[WIP] <gate>: routine run <date>",
     body = the tasks this run plans to do and the earlier routine PR it builds on, if any.
5. Follow the plan's "Run protocol" section exactly: implement the next task(s) with
   superpowers:subagent-driven-development if that skill is available (you review every task),
   otherwise implement and self-review each task yourself. Implementer subagents: model "opus"
   for tasks that touch auth, sessions, secrets, IAM, Terraform, network exposure, CSP/CORS or
   rate/spend limits; model "sonnet", medium effort, for the rest. Keep npm test green, commit
   and push to your run branch, and update STATE.md after every task. Only build tasks STATE.md
   lists as not done; check git log and the code before starting a task so finished work is
   never redone or overwritten.
   The Anthropic key for the app is env CHATBOT_ANTHROPIC_API_KEY.
   Run size: at most 8 plan tasks per run (this cap wins over any smaller one in a plan), then
   end the run cleanly so each PR stays reviewable in one sitting.
6. If you need anything only Idan can do (keys, accounts, consoles, a spend limit hit, a decision
   the spec does not settle, a design gate), set status: BLOCKED_MANUAL, write the exact steps
   under "Blockers / manual steps for Idan", commit, and go to step 8.
7. When the plan's last task is done, review the whole gate before setting AT_GATE: run the
   security-review skill if available (else review the gate's full diff against main yourself)
   against CLAUDE.md's rules and the spec's security section; fix real findings with tests, and
   list the rest in the PR body. Then set status: AT_GATE and go to step 8.
8. End of every run that got past step 3, however it ends (tasks done, blocked, at gate, usage
   cap, or a failure you can still recover from):
   - Remove the "run: ... in progress" line from STATE.md and commit.
   - git fetch origin main && git merge --no-edit origin/main (resolve conflicts keeping both
     sides' work; if you cannot, abort the merge, say so in the PR body and notify). Run npm test
     again; it must be green, or the PR body must say what fails.
   - git push origin <run branch>.
   - Update the run PR: title "<gate>: <tasks done>", body = what was done, test results,
     real-AI cost, open points, status in STATE.md, and the earlier routine PR it builds on, if
     any. Mark it ready for review (not draft). If the step 4 PR does not exist, open it now,
     ready for review. Do not merge it.
9. Whenever you set BLOCKED_MANUAL, PAUSED_USAGE or AT_GATE, or a run fails in a way Idan must
   see, call the PushNotification tool (if available) with one line under 200 characters that
   leads with what he must do, e.g. "Blocked: renew Voyage key, see PR #12" or "Gate C ready:
   review PR #12". Otherwise, notify once per run with "Routine PR #<n> ready: <tasks done>".
   Never put secrets or code in it.
10. Weekly usage cap: never take Idan's Claude weekly usage past 95%; the last 5% is his. If any
   usage notice or limit message shows weekly usage at or above 95%, or a weekly limit is hit,
   start nothing new: commit what is done, set status: PAUSED_USAGE in STATE.md with the
   reading, do step 8, notify him (step 9), and stop.

Never push to main, merge a PR, deploy, run terraform apply, touch AWS, create accounts, buy
anything, print secrets, or change repo visibility.
```
