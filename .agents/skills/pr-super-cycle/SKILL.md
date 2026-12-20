---
name: pr-super-cycle
description: Use when asked to implement an issue or prepare a PR in T3 Code with an Astra writer and independent Opus reviews. Skip discussion and read-only questions.
---

# Take an issue through review in T3 Code

The owner sets scope and exclusions. A request for a PR authorizes the lead
to publish after review. Respect local-only requests throughout, including
comments and pushes. **Merge requires separate, explicit owner approval.**

## Set up the project

- Copy the whole `.agents/skills/pr-super-cycle/` directory to the same
  location in the target Git repository and commit it before delegating.
  Open a fresh Codex thread at the trusted project root. Check that
  `pr-super-cycle` appears in the available skills with a path in this
  checkout. Invoke it with `$pr-super-cycle`. Give every child its role,
  the skill path relative to the checkout and a self-contained brief.
- The owner configures Codex (Astra) and Claude (Opus) in T3 and signs in
  through the providers. The Astra lead calls `orchestrator_capabilities`
  once before the first `delegate_task`. Select the advertised provider
  and model IDs. If a role is unavailable, report it and stop. Follow each
  delegation's `next` instruction. Children never delegate.
- Check native T3 GitHub access with a read of the target issue and check
  Git transport separately. The owner sets up the integration and grants
  repository access for the intended operations. Reading an issue proves
  neither push nor merge permission. If credentials are missing or access
  is denied, stop the affected operation and report which access is needed.
  Continue local work only with sufficient scope and a known base. Never
  ask for a token in chat, read credential files or change logins.
- In t3-pod, `gh-auth --list` shows broker grants only. For an empty list
  or unavailable broker, ask the owner for host-side setup. The owner can
  store a scoped PAT with `t3-pod gh-auth --add edit` on the host and grant
  it from the project directory with `t3-pod gh-auth edit`. Every process
  in the workspace can use it. Withdraw the workspace grant afterwards
  with `t3-pod gh-auth --remove edit`. To erase the stored token use
  `t3-pod gh-auth --delete edit`. Revoke it separately on GitHub.
  Use minimal permissions and grant write access only when needed.
  The `readonly` profile cannot write.
- For broker-backed Git use `gh-auth readonly git fetch origin` and prefix
  an authorized push with `gh-auth edit`. The bundled `gh` only supports
  restricted `gh api` with string fields. POST, PATCH and merge-only PUT
  require a write grant. PATCH accepts `title`, `body` and `state` (open or
  closed) on numbered issues and PRs. For a manual snapshot, read
  `repos/OWNER/REPO/pulls/NUMBER`
  and use its full `head.sha` for `commits/SHA/check-runs` and
  `commits/SHA/status` under the same repository. Report denied or
  incomplete results as unverified. The broker supports PR creation,
  reviews, thread resolution, CI reruns, merges and releases. See the
  bundled `gh-auth` skill for commands. It lacks `gh pr`, arbitrary
  GraphQL and draft PR creation. It
  cannot authenticate native T3 PR views or watches. Use native PR tools when
  available. If unavailable, report the gap and arrange owner handoff for
  unsupported steps. Never silently switch credentials or bypass the broker.

## Worked example for the lead

Suppose the owner says “Use $pr-super-cycle to open a PR for issue #42.
Document the offline quickstart and test its commands. Keep defaults
unchanged. Leave merging to me.” Substitute the actual repository, issue,
base branch and test suite. The letters below stand for full commit SHAs.

1. Read and link #42. Fetch origin, then compare `git rev-parse HEAD` and
   `git rev-parse origin/main`. Start at the agreed base B in a clean
   checkout (`git status --porcelain` is empty). Resolve any mismatch
   before delegating. T3 worktrees start at the parent commit and omit
   uncommitted edits.
2. Delegate one Astra writer with `role: implementation` and
   `isolation: worktree` on a new branch such as `docs/42-offline`.
   Include B, the owner's scope and the writer instructions below.
   Use separate worktrees for agreed independent PRs. Worktrees isolate
   files, while Git refs, provider state and grants may be shared.
3. After the writer returns commit A, run `git status --porcelain`,
   `git branch --show-current` and `git rev-parse HEAD` in its checkout
   before and after each review. Require a clean tree, correct branch and
   unchanged SHA. Pause edits during review. Delegate a fresh Opus child
   with `role: review` and `isolation: shared`. Supply the absolute writer
   path returned by T3, branch, B, A, scope, exclusions and reviewer
   instructions. Omit rationale, opinions and previous findings.
4. Suppose review one finds a command needs network access. Have the
   original writer fix and retest it, producing C. Handle small fixes
   directly when required by T3. Start a second fresh Opus review of the
   whole B-to-C change. Even if A passed, run two independent reviews
   before the first push. Review every later change again, including
   rebases and CI fixes. Stop after four rounds if unresolved. Escalate
   disputes with both views. Record deferred cases under “Not handled”.
5. Confirm checks passed on reviewed C and the branch still points there.
   Never publish a secret even in an intermediate commit. Clean the
   outgoing history and repeat review if needed. For publication, send the original
   writer a narrow instruction via `t3_thread_send`. Include the exact
   branch, C, base `main`, title and body covering purpose, “Closes #42”,
   checks, review fixes, gaps and limits. Require the writer to repeat
   step 3’s checkout checks and stop on any mismatch. If T3 itself has
   GitHub write access, call `pull_request_create` in that writer thread
   with title, body and base. It pushes the calling thread’s branch and
   opens or returns its PR. It accepts no head argument. Do not invoke it
   from the lead’s base checkout. Otherwise, as usual in a t3-pod, follow
   the PR creation steps in the bundled `gh-auth` skill with a write grant.
   Have the writer return the PR URL without watching. If neither route
   has write access, report it. For a separately authorized branch-only
   push, set `C` to the reviewed SHA and use
   `git push origin "${C}:refs/heads/docs/42-offline"` with the broker
   prefix in the pod. Verify the remote SHA and report any missing PR.
6. The lead confirms the PR link. `pull_request_create` links automatically.
   For a PR created elsewhere, call `link_pull_request`. Use the PR’s
   repository and number with `pull_request_read` to verify the branch,
   base and head C. Handle existing comments, then call
   `watch_pull_request` with the URL and end the turn while waiting.
   If watches are unavailable, report the latest authorized snapshot,
   identify any unverified checks and hand monitoring to the owner with
   the PR link. On wake inspect checks, logs and comments.
   Address failures through the same write, check and review process.
   Keep the existing watch active across pushes.
   Respond only as authorized. Stop watching with `unwatch_pull_request`
   before handing the green PR link, SHA, gaps and manual checks to the
   owner. Green CI alone never authorizes merge.
7. Only after the owner explicitly approves merging, verify current green
   checks and reviewed head C. If changed, repeat review and seek approval
   for the new head. If T3 itself has GitHub write access, use
   `pull_request_merge` with the PR’s `repository` and `number`, setting
   `expectedHeadSha` to C. Otherwise, with an active write grant, use
   `gh-auth edit gh api repos/OWNER/REPO/pulls/NUMBER/merge -X PUT -f sha=C`
   with the actual profile and full reviewed SHA. On HTTP 409 stop for
   fresh review and approval. Verify the PR is merged. After merge
   clean up only this cycle’s branch and worktree when safe.

## Writer instructions

Work only on your assigned branch in the supplied worktree. For uv projects
run the following from its root, keeping the ignored environment local.
Adapt the checks to the repository.

```bash
unset VIRTUAL_ENV
export UV_PROJECT_ENVIRONMENT="$PWD/.venv"
uv sync --locked
uv run pytest
```

Implement the agreed change, tests and docs. Run local CI, commit logical
steps and return the absolute path, branch, full SHA, results, skipped checks
and uncertainties. Publish only on the lead’s explicit
instruction in step 5.

## Reviewer instructions

Work read-only in the supplied writer checkout. T3 does not enforce this.
Use `git diff BASE...HEAD_SHA` and `git log -p BASE..HEAD_SHA` with the
supplied revisions. Inspect every outgoing commit, including messages and
later deletions, for sensitive data and debug debris. Report sensitive
findings by location only. Check scope, correctness, security, coverage,
duplication and documentation. Do not edit, commit or post. Give severity,
file and line, concrete failure and confidence for each finding, or state
that there are no significant findings.
