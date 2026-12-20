---
name: dexter-pr-cycle
description: Use for Dexter PR cycles, including pre-merge testing of an existing Dexter PR. Extends pr-super-cycle with live Chrome and microphone trials and rollback. Skip planning and read-only status questions.
---

# Dexter PR cycle

Read [pr-super-cycle](../pr-super-cycle/SKILL.md) and follow it for development,
reviews, publication, checks and merge. Insert the local trial after its green
CI handoff and before merge. For an existing PR, verify its reviewed head and
checks and resume at the applicable step. Respect narrower requests such as
testing only. Leave the shared skill unchanged.

## Prepare the trial

- Record the PR URL, full reviewed head SHA and baseline branch and SHA.
  Check the live installation path, Chrome extension directory and native
  host registration. Identify whether the change affects runtime behaviour.
  For a documentation-only change, validate the changed instructions or links
  locally and explain why a microphone trial would add no coverage.
- Run the relevant checks in the reviewed checkout. For speech routing, try
  representative input with `uv run dexter simulate` before using the mic.
  Simulation cannot verify Chrome focus, clicks, audio or actual submission.
- Plan recovery before stopping the listener. Tell Giles when voice control
  will pause and give a keyboard or mouse recovery route. Arrange the timing
  with him if he is actively dictating. Preserve drafts, cancel pending sends
  and record any settings you will change, especially automatic sending.

## Run the reviewed version

1. Use the usual unpacked extension path where possible. Dexter derives its
   Chrome extension ID from that path and registers one native host. Installing
   from a second worktree can displace the working registration.
2. Check the live checkout for local edits and concurrent use. Preserve all
   work. Never force a switch, clean the tree or stash someone else's edits.
   When safe, stop Dexter and use `git switch --detach <reviewed-sha>` in
   the live checkout. This leaves the writer branch in its own worktree.
   Verify HEAD and the runtime files. Run `uv sync --locked` there. Re-run
   `uv run dexter install` only if registration needs updating. If the checkout
   cannot be switched safely, arrange an isolated trial or report the blocker.
3. Reload Dexter's unpacked extension at `chrome://extensions`, return to T3
   and restart the listener. The toolbar toggle alone leaves old JavaScript
   loaded. Verify the running host path, extension path and badge version.
   Ask Giles for any Chrome-only interaction unavailable to the agent.
4. Start with manual sending in a disposable conversation. Verify wake,
   dictation, “Wait” and “Discard draft”. Give Giles a short, PR-specific
   spoken checklist with expected results. Include an ordinary coding prompt
   and an ambiguous or cancelled command. For navigation, try a busy thread,
   check the actual destination and verify no draft was sent inadvertently.
   Exercise automatic sending only with an intentional harmless test message.
   Record optional model or hardware coverage separately.

## Close the loop

Report what actually ran, the SHA, results, omissions and rollback state.
Wait for Giles's hands-on feedback before recommending merge. Keep the trial
available while he tests. If startup fails, the test fails or Giles requests
rollback, restore the baseline promptly. Stop the listener, check for new
edits, switch back to the recorded branch (verify its SHA) or original
detached commit, sync locked dependencies, restore registration and settings
as needed, reload Chrome and verify wake and dictation. If the branch moved,
use the recorded commit for recovery without resetting the branch.

Send fixes through the shared review and CI cycle. Repeat the relevant trial
on the new head. A passing trial does not authorize merging. Require explicit
merge approval and recheck the tested SHA under the shared skill. After merge,
return the live checkout to updated main safely, restore normal settings,
reload and smoke-test before removing any checkout the installation uses.
