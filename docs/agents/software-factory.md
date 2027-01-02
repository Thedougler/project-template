# Issues, pull requests and the software factory

This guide is for an interactive session. A software factory run is unattended and follows its prompt instead: the factory claims, pushes and labels for it.

An issue gets done in one of two ways, and both end in the same pull request, CI and merge gate:

- **In an interactive session:** the default for whatever Nick asks you to do.
- **By the software factory:** automated runs that triage and resolve issues, then review and fix their pull requests. They are optional, and Nick switches each one on per project. Label every issue as if all of them were on, so either way can pick it up.

## Claim an issue

Claim it before you start, so no factory run starts on it too: give it the label `in-progress`, and remove `needs-triage`, `needs-info`, `ready-for-agent` and `ready-for-human`. [The issue tracker's page](issue-tracker.md) has the commands for labels.

When you stop without a pull request, give it back the label for what it needs next. After 3 days without activity or an open pull request, a claim goes back to `needs-triage`.

## File an issue

Give an issue exactly one state label when you open it. The queues read only that label: with just `bug` or `enhancement`, the issue waits forever.

| State | Use it when |
|---|---|
| `in-progress` | You do the work now. It saves a triage run. |
| `ready-for-agent` | An agent could finish it from the text alone: what should happen, where, and how to tell that it's done. |
| `needs-triage` | It still needs investigation. |
| `needs-info` | Only Nick can answer what is open. Ask it in the issue. |
| `ready-for-human` | It needs Nick's hands or his accounts. |
| `umbrella` | It only groups sub-issues. It closes with the last one, once its own acceptance criteria are ticked. |
| `wontfix` | It won't be done. |

Add each of these labels that applies:

- `blocks-merging`: a check fails on the default branch, which blocks every pull request. The factory takes it first, and then the oldest issue.
- `docs-only`: changes only documentation or agent instructions. The factory then doesn't write tests for the issue.

Leave the next labels off a new issue. The command `label-issues` sets them, and Nick corrects them. An issue keeps its state and its place in the queue whichever of them it has:

- `p0`, `p1`, `p2` or `p3`: the effort that the issue needs from an agent.
  - `p0`: xhigh. Architecture, planning or a design that other work builds on, with subtle judgement calls.
  - `p1`: high. Needs judgement, but other work doesn't build on it as much. Most complex issues are here.
  - `p2`: medium. Challenging, but well specified and scoped.
  - `p3`: low. Mechanical, easy and unambiguous.
- `too-big`: more than one agent session can finish. The skill `to-tickets` says how to split it.
- `stale`: no activity for 14 days, so it may be out of date.

Write the body in the sections of the matching form in `.github/ISSUE_TEMPLATE/`, each field's label as a `###` heading. On Forgejo, `forge issue create --template "<form>"` prints them. On GitHub, read the file itself, because `gh` doesn't offer the forms. A project without one uses [the account's](https://github.com/Thedougler/.github/tree/main/.github/ISSUE_TEMPLATE). The agent that resolves the issue starts from this text alone:

- **Benefits** is one line that starts with `Benefits:`, followed by one sentence: what the people who use the product gain, without how it works. The skill `choosing-next-issue` ranks the issue by this line, and reads little else of it.
- **Acceptance criteria** are a checklist. Each is one behavior that a command, a request or a screen can show to pass or fail: "When the file is empty, `export` exits 0 and writes only the header", not "handles empty files".
- **Report what you observed**, with the exact command and output. Mark a suspected cause as one.
- **Say what is out of scope**, and which decisions are already made.

Write one issue per pull request, and put small related changes in one. To set an order, make one block the other, as [the issue tracker's page](issue-tracker.md) says. A blocked issue waits until its blockers close.

## Deliver the change

1. Spare CI: every push starts a run of it. Before you push, run the narrow checks that cover your change locally, and fix what they find. Put related changes in one pull request. Commit each step, but push only when the whole batch is finished.
2. Open the pull request with `Closes #<n>` in its body. Title it as a [Conventional Commit](https://www.conventionalcommits.org), such as `fix: …`: in a repository with `release-please-config.json`, `fix` releases a patch version, `feat` a minor one and `feat!` a breaking change. Keep it a draft while you still push: every push to a ready one pays for another review.

   Fill in every part of `.github/pull_request_template.md`, or [the account's](https://github.com/Thedougler/.github/blob/main/.github/pull_request_template.md), also where the skill `pr` has other sections. Delete **Scope** or **Tradeoffs** when it has nothing to say. Under **Verification**, each acceptance criterion has its own entry, with what you ran on the last commit and the result you saw. List every test or check you loosened, and what you didn't verify. A criterion without evidence is a review finding. After a later push, correct what the body no longer describes.
3. Mark it ready for review when it's finished. Review starts once CI is green, and the merge gate then merges it within a minute. Leave the merge to the gate.
4. Follow it with one background watch, `ci-events --pr <n> --until live`, and work on something else meanwhile. The skill `ci-events` says what to do about each line.

A review that requests changes turns the pull request into a draft. If its status comment shows a fix run, leave the branch to that run. Otherwise answer every finding, by a fix or a reply, in one push. The pull request becomes ready by itself once a review passes.

A subagent doesn't see this guide. Put the rules it needs in its brief, and end the brief at the pushed pull request: the watch and the live check are yours.
