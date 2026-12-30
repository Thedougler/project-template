# Issue tracker: Forgejo

Issues, specs and pull requests for this repo live on its Forgejo server. Use [`fgj`](https://codeberg.org/romaintb/fgj) for all operations: it has the commands and flags of `gh`, and `mise run setup` installs it. Where a skill says "ticket", it means a Forgejo issue. `gh` works with GitHub alone: don't use it for this repo, which can have an old copy there.

## Connect

In a checkout, `fgj` finds the server and the repo by the `origin` remote, and signs in with the login that git has for that server. `mise run setup` sees to both, on your machine, in a workspace and in a dev container. Run each command as it is: the login comes by itself.

`fgj api <path>` reaches what has no command of its own. Unlike `gh`, it doesn't fill in `{owner}/{repo}`, so write out the name of the repo. The server describes every operation at `/swagger.v1.json`.

## Conventions

- **Create an issue**: `fgj issue create -t "..." -F body.md -l <label>`, or `-F -` for a body from standard input. Write the sections of the matching form in `.github/ISSUE_TEMPLATE/` yourself, because `fgj` doesn't apply the forms.
- **Read an issue**: `fgj issue view <n> --json number,title,state,body,labels,comments`.
- **List issues**: `fgj issue list --json number,title,labels --jq '.[] | {number, title, labels: [.labels[].name]}'`. Narrow the list with `-l <label>` and `-s <state>`. It has at most 30 entries: `-L 0` gets all.
- **Add or remove labels**: `fgj issue edit <n> --add-label <label> --remove-label <label>`.
- **Claim**: `fgj issue edit <n> --add-label in-progress --remove-label needs-triage,needs-info,ready-for-agent,ready-for-human`.
- **Labels**: every repo of `Thedougler` has the organization's labels, which homelab-ops keeps in `infrastructure/_shared/labels.yaml`. `fgj api --paginate orgs/Thedougler/labels --jq '.[].name'` lists them, and `fgj label list` lists the repo's own. For a label that only this repo needs: `fgj label create <name> -c ededed`.
- **Make an issue part of a parent**: there are no sub-issues on Forgejo. Give the parent the label `umbrella` and make it depend on each child: `fgj api repos/<owner>/<repo>/issues/<parent>/dependencies -f owner=<owner> -f repo=<repo> -F index=<child>`. Put `Part of #<parent>` at the top of the child's body.
- **Finish a parent**: `.forgejo/workflows/close-parents.yml` closes it once all its children are closed and every box in its body is ticked. If boxes are still open when the last child closes, a comment lists them. Check each one before you tick it in the body with `fgj issue edit <parent> -F body.md`. The last tick closes the parent. Write its acceptance criteria as `- [ ]` boxes, because a list without boxes keeps it open. Leave out "every child is closed", which always applies. A parent in another repo than its last child waits for its next edit.
- **Blocking**: use issue dependencies. `fgj api repos/<owner>/<repo>/issues/<child>/dependencies -f owner=<owner> -f repo=<repo> -F index=<blocker>` makes the child wait for the blocker.
- **Count open blockers**: `fgj api repos/<owner>/<repo>/issues/<n>/dependencies --jq '[.[] | select(.state == "open")] | length'`. An issue is unblocked at 0.
- **Comment on an issue**: `fgj issue comment <n> -F comment.md`.
- **Close**: `fgj issue close <n> -c "<explanation>"`.

File issues only into the user's own repo. Never file into `mattpocock/skills` (the repo these skills come from) unless the user owns it.

## Pull requests

- **Open one**: push the branch, then `fgj pr create -t "feat: ..." -F body.md`. Fill in `.github/pull_request_template.md` for the body.
- **Draft**: add `-d` to `fgj pr create`. `fgj pr ready <n>` marks it ready, and `fgj pr ready <n> --undo` makes it a draft again.
- **Read one**: `fgj pr view <n> --json title,state,body,comments,reviews`, and `fgj pr diff <n>` for its diff.
- **Follow one**: `ci-events --pr <n> --until live`, as the skill `ci-events` says.
- **See its CI**: `fgj pr checks <n>`. A change to text alone doesn't start CI, so it has no checks. `ci-events` also says why a job failed. The server's API has no logs, so `fgj run view --log` can't show them.
- **Merge**: leave it to the merge gate, which merges a ready pull request about a minute after its CI is green. `fgj pr view <n> --json state --jq .state` says whether it has. When the gate is down, merge it yourself: `fgj pr merge <n> --squash --match-head-commit "$(git rev-parse HEAD)"`.
- **Close its issue**: put `Closes #<n>` in the body. Forgejo itself closes nothing: the software factory does once the change is live.

## Triage of external pull requests

**Triage external PRs: no.** _(Set to `yes` if this repo treats external PRs as feature requests. `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues. List them with `fgj pr list`. Comments, labels and closing work as for an issue, because Forgejo shares one number space across issues and PRs: `issues/<n>` of a PR has a `pull_request` field that isn't null.

## "Publish to the issue tracker" in a skill

Create a Forgejo issue.

## "Fetch the relevant ticket" in a skill

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is one issue with **child** issues as tickets.

- **Map**: an issue labelled `wayfinder:map`. Its body has the Notes / Decisions-so-far / Fog sections. It depends on each of its children.
- **Child ticket**: an issue that the map depends on, with `Part of #<map>` at the top of its body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions.
- **Frontier query**: of the open children without an assignee and with 0 open blockers, the one with the lowest number.
- **Claim**: `fgj issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: comment with the answer and close the issue. Then add a context pointer (gist + link) under the map's `## Decisions so far` heading.
