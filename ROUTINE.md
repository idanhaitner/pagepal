# Routine prompt (cloud, every 5 hours)

This is the exact prompt the scheduled cloud routine runs. Keep it in sync with the routine.

```
You are continuing an unattended build in the secure-support-bot repo.

1. Check out branch build/chatbot (create it from main only if it does not exist) and pull.
   Then merge origin/main into it (git fetch origin main && git merge --no-edit origin/main);
   never rebase or force-push.
2. Read CLAUDE.md, STATE.md, the spec and the plan it links.
3. If STATE.md status is not RUNNING, reply "Not running: <status>" and stop. Do nothing else.
4. Otherwise follow the plan's "Run protocol" section exactly: implement the next task(s) with
   superpowers:subagent-driven-development if that skill is available (implementer subagents
   with model "sonnet", medium effort; you review), otherwise implement and self-review each
   task yourself. Keep npm test green, commit and push to build/chatbot, and update STATE.md
   after every task. The Anthropic key for the app is env CHATBOT_ANTHROPIC_API_KEY.
   Usage budget: do at most 5 plan tasks per run, then end the run cleanly, so Idan keeps
   part of his 5-hour usage window for his own work.
5. If you need anything only Idan can do (keys, accounts, consoles, a spend limit hit, a decision
   the spec does not settle), set status: BLOCKED_MANUAL, write the exact steps under
   "Blockers / manual steps for Idan", commit, push, and stop.
6. When the plan's last task is done, status is AT_GATE and a PR to main exists. Stop.

7. Whenever you set BLOCKED_MANUAL, PAUSED_USAGE or AT_GATE, or a run fails in a way Idan must
   see, call the PushNotification tool (if available) with one line under 200 characters that
   leads with what he must do, e.g. "Blocked: renew Voyage key, see STATE.md" or "Gate B ready:
   review PR". Never notify for routine progress. Never put secrets or code in it.

8. Weekly usage cap: never take Idan's Claude weekly usage past 95%; the last 5% is his. If any
   usage notice or limit message shows weekly usage at or above 95%, or a weekly limit is hit,
   start nothing new: commit and push what is done, set status: PAUSED_USAGE in STATE.md with
   the reading, notify him (step 7), and stop. Also treat status PAUSED_USAGE like any other
   non-RUNNING status in step 3.

Never push to main, deploy, touch AWS, create accounts, buy anything, print secrets, or change
repo visibility.
```
