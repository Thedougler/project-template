# New project

Made from `Thedougler/repo-template`. CI runs this project's checks on Nick's self-hosted runners.

## Start a project

1. [Add a private repository](https://github.com/Thedougler/homelab-ops/blob/main/docs/services/forgejo.md#add-a-repository) on
   Forgejo, which comes with its labels, its runners and the protection of `main`. Clone it, and copy the template into it:

   ```sh
   mise exec pipx:copier -- copier copy https://git.nickdavenock.pro/Thedougler/repo-template.git .
   ```

   For a project on GitHub, answer `github` to the question `forge`. [Forgejo or GitHub](#forgejo-or-github) says when.
   The `private` question defaults to yes. For a public repository, add `--data private=false`: yes adds
   [an internal URL](#mcp-servers). The project also [joins the software factory](#join-the-factory). To keep it
   out, add `--data factory=false`.
2. Pin the tools in `mise.toml`, write each check as a task named `ci:<name>`, with every file it reads in `sources`, and
   extend [the standard tasks](#the-standard-tasks).
   Put each file where [the standard layout](#the-standard-layout) has it.
3. Declare everything else the project needs, such as system packages, a browser or its own setup steps, as
   [Setup](#setup) describes. Add editor extensions and services as in [Extend the workspace](#extend-the-workspace).
4. Replace this section, and `AGENTS.md`'s overview: say who the user is, what they do and what they observe when it has
   worked. Describe the project in `GLOSSARY.md`, and add its terms there as they settle.

An existing project joins the same way. Its `README.md`, `GLOSSARY.md`, `mise.toml`, `Dockerfile` and `.gitignore` stay
as they are. Copier asks before it replaces any other file. Review those changes and put back whatever suits the project
better than the template's version, such as `AGENTS.md`'s project sections. Then delete from its `mise.toml` the tasks
that `.config/mise/conf.d/template.toml` now provides, and keep those that you want to replace the template's.

A project with its own CI, tasks and `AGENTS.md` can take the [agent guide](#agent-guide) and the hook that hides
unused skills in omp, and still follow their updates. Copy with `--data scope=guides`, then import the guide in its `AGENTS.md` with the line
`@docs/agents/software-factory.md`.

## Forgejo or GitHub

The question `forge` decides where the project's repository lives. The default is `forgejo` for a new project. One
that already follows the template keeps its workflows: it defaults to `github` until it has a `.forgejo/` folder.

Answer `github` when the project:

- is public
- needs its workflows to build an app image or publish its dev container
- is in a repository on GitHub that stays there

| | `forgejo` | `github` |
|---|---|---|
| CI | `.forgejo/workflows/ci.yml` runs [the checks a change touches](#what-ci-runs), on the runner `linux` | `ci.yml` in `.github/workflows/` runs [the same](#what-ci-runs) |
| Images | none. homelab-ops' [`image-builds`](https://github.com/Thedougler/homelab-ops/blob/main/docs/services/image-automation.md#images-on-forgejo) builds an app's image | `devcontainer.yml`, and with the answer `image`, `image.yml` |
| [Releases](#releases) | a version tag, a release and a changelog. An image has only its `main-*` tags | the same, and the version as a tag on the project's image |
| Issues for agents | [`forge`](docs/agents/issue-tracker.md), Forgejo's counterpart of `gh` | `gh` |
| [Parent issues](#parent-issues) | `.forgejo/workflows/close-parents.yml` closes them | the software factory closes them |

Both have the issue forms, the pull request template and Renovate's config in `.github/`, where Forgejo reads them too.
The rest of this page describes a project on GitHub where the two differ.

On Forgejo, a check that needs Docker, Windows or macOS gets a workflow of its own beside `ci.yml`, with
`runs-on: docker`, `windows` or `macos`. Name the workflow `ci` too, so that a pull request waits for it, and give it a
`concurrency` group of its own. homelab-ops'
[Forgejo page](https://github.com/Thedougler/homelab-ops/blob/main/docs/services/forgejo.md#actions) describes the runners.

The template itself is on Forgejo alone: `https://git.nickdavenock.pro/Thedougler/repo-template.git`. A project whose
`.copier-answers.yml` names the old copy on GitHub doesn't get new versions until you change `_src_path` there to this
address.

When a project moves from GitHub to Forgejo, this command swaps its workflows and its agent docs:

```sh
mise exec pipx:copier -- copier update --defaults --data forge=forgejo
```

## Code style

A new project has one code style, which its editors, formatters and linters share:

| Files | Indentation | Line length | Formatter and linter | Names |
|---|---|---|---|---|
| All, in `.editorconfig` | 2 spaces, UTF-8, LF, a final newline, no trailing spaces | | your editor | |
| Shell scripts | 2 spaces, and the branches of a `case` indented, as in [Google's style](https://google.github.io/styleguide/shellguide.html) | | shfmt and shellcheck | |
| Python | 4 spaces | 88 | Ruff | [PEP 8](https://peps.python.org/pep-0008/#naming-conventions) |
| JavaScript and TypeScript | 2 spaces | 80 | Biome | `camelCase`, `PascalCase` for classes and types |
| GDScript | tabs | 100 | gdformat and gdlint | [Godot's style guide](https://docs.godotengine.org/en/stable/tutorials/scripting/gdscript/gdscript_styleguide.html) |
| C# | 4 spaces | | `dotnet format` | .NET's: `PascalCase`, `_camelCase` for private fields, `I` before an interface |

The linters check the names. A property can also be in `snake_case`, because an API or a file format decides its name.
Go files and Makefiles use tabs, which `.editorconfig` sets.

- **Fix everything a tool can** with `mise run fmt`. [The commit hook](#git-hooks) formats the shell scripts that you
  commit.
- **To change the style**, edit `.editorconfig`, `ruff.toml` or `biome.json`. They belong to the project. An update never
  changes them. Biome and `dotnet format` read the indentation from `.editorconfig`. For shell scripts, change the options
  of shfmt in `ci:shell-format` and `fmt:shell`.
- **When a linter reports something**, fix the code, also when it was there before. Add an exception only when the linter is
  wrong about correct code, for that one line and with the reason beside it. `AGENTS.md` tells agents the same.
- **To find what is wrong in older scripts**, run `mise run lint`, which reads every file. CI reads only the scripts that a
  change touches, so the update that brings `ci:shell-format` can merge before you fix them.

Agents read the style of their project in `docs/agents/code-style.md`, which lists only the languages that it has answers
for.

[The setup](#setup) installs every formatter and linter here, with Vale's styles. It runs when a session of omp or Claude
Code starts or resumes, so a new linter that an update brings is there without a command. A second setup doesn't change anything.
In a worktree that you create during a session, run `mise run setup` yourself.

## Linters and formatters

The template reads the project's own files and proposes these answers. `.copier-answers.yml` records them. Copier doesn't
change the tasks and tools of a project that already has a `mise.toml`: every answer below starts empty or at `project`.

| Copier answer | Found from | What it adds |
|---|---|---|
| `python_checks`, `web_checks` | whether there is a `mise.toml`, and a `pyproject.toml`, `requirements*.txt` or `package.json` up to three folders down | the checks of each language, and their `fmt:` tasks |
| `toolchain` | version files, `packageManager` and lockfiles | the runtime and package managers, in `.config/mise/conf.d/toolchain.toml` |
| `package_roots` | lockfiles up to three folders down | the setup of each package, in `.config/mise/config.setup.toml` |
| `godot`, `godot_root` | a `project.godot` up to three folders down | [the Godot profile](#godot), in `.config/mise/conf.d/with-godot.toml` |

A project without any of those files starts with the answers `ruff` and `biome`, so its first file is already checked. One
that has a manifest gets `installed`: `ci:python` runs Ruff and Black, and `ci:web` runs ESLint, Biome and Prettier. Each
runs in every package whose manifest names it, at the version its lockfile holds. One formatter works at a time. Black
goes before Ruff, and Prettier before Biome. Prettier also checks `.svelte`, `.vue` and `.astro` files when it supports
them itself or through a plugin. Ruff formats Python files and notebooks, not the Python in Markdown. A project
that declares none of them runs none, and any other language works as before through the `ci:<name>` tasks in
`mise.toml`.

These answers come with a config and a pinned version of the tool:

| Answer | Starts with |
|---|---|
| `python_checks=ruff` | Ruff lint, names, import order and formatting, with `ruff.toml` |
| `python_checks=black` | Black with its defaults |
| `web_checks=biome` | Biome lint, names, import order and formatting for JavaScript and TypeScript, with `biome.json` |
| `web_checks=eslint` | ESLint for JavaScript, with `eslint.config.mjs` |

```sh
mise exec pipx:copier -- copier copy --data python_checks=black --data web_checks=eslint https://git.nickdavenock.pro/Thedougler/repo-template.git .
```

A starter never replaces a config the project has. Once the project declares the tool itself, change the answer to
`installed`. An update keeps the recorded answers. To change one, or to add a package below the root, name it:

```sh
mise exec pipx:copier -- copier update --defaults --data python_checks=installed
mise exec pipx:copier -- copier update --defaults --data 'package_roots=[{dir: apps/web, tool: npm}]'
```

## Godot

A Godot 4 game gets its editor, checks, tests and Linux export from the template, through the same tasks in CI, in a
workspace and on your machine. There is a profile for GDScript and one for C#.

Copier suggests a profile when it finds exactly one `project.godot` outside `addons/`. A `.csproj` beside that file
means C#. To choose yourself, give the answers:

| Answer | Values |
|---|---|
| `godot` | `gdscript`, `dotnet` for C#, or `none` |
| `godot_root` | the folder of `project.godot`, such as `game`, or `.` for the root |
| `godot_version` | the exact version, such as `4.8-stable`. Its minor version has to be the one in `project.godot`; the tasks stop before they open the project when it isn't |
| `dotnet_sdk` | for C#: `global.json` to follow that file, or a version |
| `godot_playtests` | `true` for [playtests](#godot-playtests); `false` by default |

**To add the profile to a project that has its own `mise.toml`**, run this command, with `dotnet` for C#:

```sh
mise exec pipx:copier -- copier update --defaults --data godot=gdscript
```

The command adds files, a section to `AGENTS.md`, a row to `docs/agents/code-style.md`, and an editor extension to the dev container. Your export presets, editor settings, tools and services stay as
they are. A task in your `mise.toml` wins over the profile's task of the same name, so delete yours to use the profile's.
Your own `build` has to go: `godot:import` writes the same files, and `ci` can run both at once.

| `mise run` | GDScript | C# |
|---|---|---|
| `build` | imports the resources | compiles the C#, then imports the resources when more than C# code changed |
| `lint`, `fmt` | gdlint and gdformat | `dotnet format` |
| `test` | loads every file, then runs each function `test_*` in `tests/**/test_*.gd` of the game | runs every .NET test project, without Godot |
| `smoke` | loads every script, scene and resource, then starts the main scene, without a display | the same |
| `export:release [platform]` | exports a release build for `linux`, `windows` or `macos` to `.artifacts/godot/export/<platform>/` | the same |
| `dev`, `editor` | opens the game or the editor | the same |

Godot exits with 0 after most errors, such as a script that doesn't parse or a resource that is missing. These tasks read
its output and fail on each error. A GDScript test fails when an `assert` in it fails or Godot reports an error. You
don't have to install a test framework:

```gdscript
extends RefCounted


func test_adds_points() -> void:
	assert(Points.new().add(2) == 2)
```

- **Part of the tests:** `mise run test` accepts a folder or a file. In GDScript, it also accepts one test, such as
  `game/tests/test_points.gd::test_adds_points`.
- **Files:** commit the `.uid` and `.import` files that Godot writes. Its caches, logs and builds go in `.godot/` and
  `.artifacts/`, which Git ignores.
- **Export:** without a name, the task exports for the system that it runs on. It uses your preset for that platform. The
  template adds presets only when the project has no `export_presets.cfg`. A build for macOS needs
  `textures/vram_compression/import_etc2_astc=true` in `project.godot`. Replace `com.example.game` in its preset with your own identifier. The builds aren't signed by a developer, so Windows
  and macOS warn the player. CI exports for Linux alone.
- **Export templates:** setup downloads the one for Linux, 30 MB instead of 1.3 GB. The first export for another platform
  downloads that platform's.
- **Version:** when the project has a `.release-please-manifest.json`, an export has the released version in the environment
  variable `GAME_VERSION`. A `.csproj` can read it as `$(GAME_VERSION)`.
- **Worktrees:** two can run the game or the editor at once. Each has its own ports, and its own settings and saves, also in VS Code.
- **Git LFS:** when a `.gitattributes` has `filter=lfs`, setup configures Git LFS and downloads the files. You don't have to
  install it. In CI, it signs in with the runner's own token, on Forgejo and on GitHub. A push uploads the files, and stops
  when it can't.
- **Code navigation and debugging:** `mise run lsp` is a language server and `mise run dap` a debug adapter, both on
  stdin and stdout. omp starts them when an agent needs them (`.omp/lsp.json`, `.omp/dap.json`), and VS Code has a launch
  configuration. They don't need a display. C# uses csharp-ls and netcoredbg, because Microsoft licenses its own debugger for
  its own editors alone.

**To move to another Godot version**, change it yourself. Neither Renovate nor a template update does, because a new minor
version of Godot rewrites the files of a project that it opens. Run
`copier update --defaults --data godot_version=<version>` as in the preceding command, set the new minor version in
`config/features` in `project.godot`, then run `mise run build` and commit what it changed. In C#, change `Godot.NET.Sdk`
in the `.csproj` too.

### Godot playtests

With the answer `godot_playtests=true`, an agent or a person can reproduce a bug in a running scene, inspect the scene and
attach evidence that someone else can rerun. The scenarios, and what they expect, are files of the project.

| `mise run` | Does |
|---|---|
| `scene <name>` | Opens a scene with empty saves. With `--headless`, plays it without a window and ends |
| `playtest [scenario]` | Plays the scenarios, or the one you name, and checks what each expects. `test` and CI run it too |
| `inspect [name]` | Prints the nodes of a scene or scenario. `--node`, `--depth`, `--properties position,text` and `--ticks` choose what, and when |
| `screenshot [name]` | Saves a frame |
| `visual [name]` | Compares a frame with its approved reference |
| `visual:approve <name>` | Makes the frame of the last `visual` run the reference |
| `bench [name]` | Plays a scene or scenario once to fill the shader caches, then again from a fresh start to measure frame times, memory, object counts and draw calls. It has no limit to pass |

Without a name, `inspect`, `screenshot` and `bench` take the main scene. `test` and CI pass while there is no scenario yet, and
say so. `--seed` and `--ticks` change a run, and `mise run --quiet <task> --json` prints its record alone.

A scenario is a file such as `tests/scenarios/jump.json` in the folder of the game:

```json
{
  "scene": "res://scenes/level.tscn",
  "seed": 7,
  "ticks": 90,
  "inputs": [
    { "tick": 10, "press": "jump" },
    { "tick": 14, "release": "jump" }
  ],
  "expect": [
    { "tick": 30, "node": "Player", "property": "position:y", "at_most": 250 },
    { "tick": 90, "node": "Hud/Score", "property": "text", "equals": "1" }
  ],
  "visual": {}
}
```

- **Ticks** are physics ticks. Godot simulates 60 of them for each second without waiting for the clock. An input arrives
  at the same moment in every run. `ticks` is where the run ends. With `--ticks`, `playtest` fails when the run ends
  before the first expectation. When it ends before some of them, it checks the rest and says how many it left out.
- **Inputs** are actions of the project's input map.
- **Expectations** read a property of a node after a tick, in GDScript and in C#. A path that starts with `/root` reaches
  an autoload. Use `equals`, with `within` for a tolerance, or `at_least` and `at_most`. A vector is a list of numbers.
- **The seed** sets Godot's own random numbers. A generator that the game makes itself, such as C#'s `System.Random`,
  needs a seed from the game.
- **The viewport** is 1280 by 720 unless `viewport` gives another size, such as `[640, 360]`.

Each run starts with empty saves and writes `run.json`, `godot.log` and any frames to
`.artifacts/godot/runs/<task>/<name>/`. The record has the scenario, seed, inputs, ticks, commit, tool versions, renderer
and the command that repeats the run. For a failure, the output shows the property, the expected value and the actual value.

`screenshot`, `visual` and `bench` draw. Without a display they start a virtual one, where Mesa draws in software.
`GODOT_RENDERING_METHOD` picks another rendering method. `visual` fails when more than 0.1% of the pixels differ by more
than 2 of 255 in a channel. To change that for a scenario, use `"visual": {"share": 0.01, "channel": 8}`. A reference is for
one renderer and one size, in `tests/baselines/`, so a frame drawn in software is never compared with one from a GPU. CI leaves
out `visual` and `bench`, because its runners don't have a fixed renderer.

The template leaves out a server for live inspection. In December 2026, Godot MCP Bridge 1.1.0 worked with both builds,
but any program on the machine can run commands through its port, without a password. It also changes `project.godot`
each time the editor opens, and its scripts end up in exports.

## Make the template your own

The copied files belong to the project, and its needs come first. Change, replace or delete any of them. Nothing has to
stay the same as the template, and [updates](#template-updates) keep your edits. They keep your deletions too, apart from
[files that are copied once](#keep-a-deleted-file-out).

The table shows where each file comes from. Updates bring changes to the files on the left, and leave those on the right
alone:

| Comes with the template | Written by the project |
|---|---|
| [The standard tasks](#the-standard-tasks), and the workflow, shell, Markdown, prose, secret and task checks (`.config/mise/conf.d/template.toml`), and [`./r`](#short-results), which shortens their output (`r`, `.config/mise/config.r.toml`) | Tools, checks, `setup:project`, and what it adds to the standard tasks, in `mise.toml` |
| [The linter and formatter tasks](#linters-and-formatters), CI, the image build, [the Git hooks](#git-hooks), the dev container check, [the issue and pull request templates](#issue-and-pull-request-templates) and Renovate's config (`.github/`, and `.forgejo/` for [CI on Forgejo](#forgejo-or-github)) | `README.md`, `GLOSSARY.md`, [its list of accepted words](#documentation-checks), and `AGENTS.md`'s overview, commands and own checks |
| [How releases are made](#releases) (`release-please-config.json`), in a private project | Its version (`.release-please-manifest.json`) and `CHANGELOG.md`, which release-please writes |
| The dev container, `scripts/`, and [what Paseo runs](#paseo-worktrees) (`paseo.json`, `.worktreeinclude`), apart from [a project's additions](#extend-the-workspace) | `.gitignore`, which starts with the usual caches, build outputs and `.env` files, and [which documents it shares](#share-the-projects-documents), in `.github/knowledge.toml` |
| `AGENTS.md`'s opening paragraph and its sections from "The standard tasks" on, `docs/agents/`, `CLAUDE.md`, and the session-start hooks of Claude Code and omp, which [switch to the latest `main` and run setup](#setup), [update your agent skills](#agent-skill-updates), [hide the skills that don't fit](#setup) in omp and report [a conflicted template update](#template-updates) | Its code and other docs |
| omp's agents `skill-writer`, which writes the text agents read, `red-phase`, which writes the failing tests first, and `researcher`, which looks facts up on the web (`.omp/agents/`), their settings (`.omp/config.yml`), and the skills `agent-design`, `red-phase` and `project-directory`, which says which of Nick's projects an issue belongs in (`.agents/skills/`) | Its own agents and skills, beside them |
| In a private project, [the MCP servers](#mcp-servers) of omp and Claude Code (`.mcp.json`) | Its own servers, above them |

Agents use the skills of pstack in every project, with the models of
[the shared omp config](#change-the-omp-config-and-rules-for-every-agent). The project itself adds:

- **A verify skill,** `.agents/skills/verify-<app>/`, with which an agent starts the real app and drives it as a user does: a
  game through its [playtests](#godot-playtests), a website through a browser. `AGENTS.md` has agents make it before the
  first change that a user can see. To make it now, run `/skill:create-verification-skill` in omp.
- **Other models or agents,** if the project needs them. `.omp/config.yml` changes the model of a role or an agent for this
  project alone, and its comments have an example.

Other files can depend on what you change, such as the name of a standard task. Update them in the same change. An
improvement that would help other projects too can also go in `Thedougler/repo-template`, but the project doesn't have to
wait for it.

## Template updates

`.copier-answers.yml` records the template version the project follows. When the template has a new release, Renovate
opens a pull request that merges its changes into the project's files. The project's own edits are kept, and so are
[most deletions](#keep-a-deleted-file-out). If both changed the same lines, the pull request holds conflict markers and
its CI fails until they are resolved.

The next agent you start in the project resolves them. When omp or Claude Code starts on your machine,
`scripts/template-conflicts.sh` looks at the pull request's branch. If it holds conflict markers, the agent is told which
files, and how to fix them in a separate worktree, before it does what you asked. Your own checkout stays as it is.
Otherwise you see nothing. The resolved pull request then merges by itself.

To update by hand:

```sh
mise exec pipx:copier -- copier update --defaults
```

### Keep a deleted file out

An update doesn't bring back an ordinary file that you deleted, even when the template changed it since. A file that the
template copies once does come back, because Copier adds it wherever it is missing. `_skip_if_exists` in
the template's [`copier.yml`](https://git.nickdavenock.pro/Thedougler/repo-template/src/branch/main/copier.yml) lists
these files.

To keep one out, change the answer that brings it. Where no answer does, keep the file with as little in it as is valid,
because an update never touches a copied-once file that exists:

| Copied once | To keep it out |
|---|---|
| `ruff.toml` | the answer `python_checks`: `installed` or `project` |
| `biome.json`, `eslint.config.mjs` | the answer `web_checks`: `installed` or `project` |
| `Dockerfile` | the answer `image`: `false` |
| `.omp/lsp.json`, `.omp/dap.json`, `.vscode/*.json`, `export_presets.cfg` | the answer `godot`: `none`, which removes the whole [Godot profile](#godot). In a project that keeps the profile, leave `{}` in the JSON file |
| `README.md`, `GLOSSARY.md`, `.gitignore`, `.editorconfig`, [the list of accepted words](#documentation-checks) | no answer: leave the file empty |

This command removes `ruff.toml` and the starter's tasks, and later updates leave them out:

```sh
mise exec pipx:copier -- copier update --defaults --data python_checks=project
```

## What CI runs

On Forgejo, `ci.yml` runs the checks that `scripts/ci-plan.sh` picks. On GitHub, it starts out calling a reusable workflow,
[project-ci](https://github.com/Thedougler/.github/blob/main/.github/workflows/project-ci.yml). When the project needs different
CI, edit the first, or replace that call with jobs of its own. Both do the least work that proves a change:

- **No workflow for text alone.** [The Git hooks](#git-hooks) check it, hook scripts included. Changes confined to
  Markdown, `docs/`, skills, `LICENSE`, agent settings or editor settings skip CI. The image build skips them too. Only
  Markdown in a folder such as `src/` still starts it, because an image can contain that.
- **Only the checks the change touches.** A check runs when a file in its `sources` changed. Python's tests run for changed
  Python, TypeScript's for changed TypeScript and Godot's for a changed game, when each has
  [a task of its own](#define-the-tests).
  [The standard layout](#the-standard-layout) keeps documents and agent files away from the checks of the code.
- **An edit to the mise config** runs a check when it changes the check's task, or a tool, variable or task that it
  depends on. A comment runs none, and neither does a change to `[env]`, `[settings]`, `[bootstrap.packages]` or the workflow.
  A new version of a tool of the template's runs only the checks that name it in `enable_tools`.
- **Only the tools those checks need.** A check that lists its tools in `enable_tools` gets those alone. If one
  of the checks has no list, CI installs all of them.
- **Only the system packages those checks need**, when [every one of them lists its packages](#limit-the-system-packages-of-a-check).
- **A bigger runner only for the checks that need one**, on Forgejo. [The check names it](#give-a-check-a-bigger-runner).
- **Only the changed files** for the shell, Markdown, prose and secret checks. After a new version of the tool or
  its config, they read every file, except [the prose check](#documentation-checks) and
  [the format of shell scripts](#code-style).
- **Nothing twice.** CI compares with commits that already passed, which differ between
  [Forgejo](#the-commits-that-forgejo-compares-with) and [GitHub](#the-commits-that-github-compares-with). On `main`, it
  keeps changes left unchecked by failed runs. A manual run checks everything.
- **The newest commit only.** A newer push cancels the older check run, on `main` too. The newer run checks every change
  since the last green one, so a cancelled commit has no result of its own. An image build on `main` that has started
  finishes, and the newest commit replaces a build that still waits.

### The commits that Forgejo compares with

A check stays out when nothing it reads or runs with changed since one of these commits:

| Run | Compares with |
|---|---|
| Pull request | the commit where its branch left `main`, and its own newest earlier commit that passed |
| Push to `main` | the newest earlier commit of `main` that passed, and the head of the pull request it merges, if that passed |

So a release, or a merge whose pull request was behind `main` by only a release, runs none of the slow checks again. Every
check runs when the last 20 commits of `main` have no green run, and when Forgejo's API doesn't answer. The **Plan** step logs the commits, and the reason each check runs.

### The commits that GitHub compares with

Each push to a pull request compares the merge commit with the one that last passed on the same base. Without that
commit, CI compares with the base. A push to `main` compares with the last green one of its 100 newest runs, or
runs every check without one. It runs nothing when the pull request already checked the same tree. Each run's summary says which checks ran and why, and which stayed out because only
files outside the code changed.

For checks that need another runner, pass a task pattern such as `router:*` in `plan-only`. The job selects those
tasks without running them. In a dependent job, use `contains(fromJSON(needs.ci.outputs.selected), 'router:build')`
to request a runner only when the task has work.

To use another platform, add a second job that calls it with `runs-on`:

| Platform | `runs-on` |
|---|---|
| Linux (default) | `'["self-hosted","linux","x64"]'` |
| Windows | the label in homelab-ops' `docs/services/runner-dispatch.md` |
| macOS | `'["self-hosted","macOS"]'` |

For more about the runners, see homelab-ops' `docs/services/runner-dispatch.md`.

## The standard layout

A project starts with a place for each kind of file. The check `ci:layout` fails when a file is elsewhere, and names the
place. When another layout suits the project better, change `scripts/check-layout.sh` to match it.

| Kind | Place | Format |
|---|---|---|
| Documents | `docs/`; decisions in `docs/adr/` | Markdown. `README.md`, `AGENTS.md` and `CLAUDE.md` can be in any folder. Other names in capitals, such as `GLOSSARY.md`, go in the root |
| Skills for agents | `.agents/skills/<name>/` | [Agent Skills](https://agentskills.io/specification): a `SKILL.md`. A repository that publishes skills has those in `skills/<name>/` |
| omp's and Claude Code's own files | `.omp/`, `.claude/`; [MCP servers](#mcp-servers) for both in `.mcp.json` | |
| Code | `src/`, or `packages/<name>/` for several packages | A folder with its own manifest, such as `go.mod`, `package.json`, `project.godot` or `*.csproj`, is a package too, under any name. Go's packages stay where Go has them, and so does the GDScript and C# of a `project.godot` in the root. What is in an `addons/` folder can stay as it is |
| Files a platform serves or installs | the folder the platform fixes: `public/`, `static/`, `assets/`, `web/`, OpenWrt's `htdocs/`, `ucode/` and `root/` | |
| Tests | `tests/`; slow end-to-end tests in `tests/e2e/` | Go's tests and a package's unit tests stay beside the code they test |
| Scripts, for CI too | `scripts/`, apart from [`r`](#short-results) in the root | |
| Tasks and tools | `mise.toml`, `.config/mise/` | |

CI relies on it. A source that starts with a wildcard, such as `**/*.ts`, covers the code but stops at the files that
hold none: `docs/`, `.agents/`, `.claude/`, `.omp/`, `.mcp.json`, `.github/`, `.devcontainer/` and every `.md`. To check
those too, name them: `docs/**`, or `**/*.md`. The image build leaves out the same files, and `tests/`.

To keep slow tests out of most changes, give them their own check, such as `ci:e2e`, whose `sources` are the code they
run and `tests/e2e/**`. A test runner with test impact analysis, which runs only the tests a change affects, finds the
commit to compare with in `CI_BASE`. With Vitest, that is `vitest run ${CI_BASE:+--changed "$CI_BASE"}`. `CI_BASE` is
empty when a check has to run in full. That happens in a run of everything, and after a change to the check's own task,
tools or setup. The other checks of that run still get the commit, so a new version of a tool doesn't have
[the prose check](#documentation-checks) read every document. A lockfile changes every test too, so add yours to Vitest's
defaults in `test.forceRerunTriggers`:
`[...configDefaults.forceRerunTriggers, "**/package-lock.json"]`.

## The standard tasks

A project starts with these tasks, and everything calls them by name: people, agents, CI, image builds, the Git hooks
and the software factory. Change what they do to suit the project.

| `mise run` | Does | To extend it, in `mise.toml` |
|---|---|---|
| `setup` | Installs [everything the project needs](#setup), then runs `build` | `setup:project`, `setup:system` |
| `build` | Builds the project; does nothing until you or [the Godot profile](#godot) define it | a `build` task with `run`, `sources` and `outputs`, so that a second build does nothing |
| `lint` | The shared checks and your `ci:lint`, `ci:types` and `ci:format` | another check: `lint` with `depends` |
| `test` | Your tests, or [part of them](#run-part-of-the-checks); fails until you [define them](#define-the-tests) | `ci:test`, which a new project's `test` calls |
| `fmt` | Fixes the formatting | a task named `fmt:<name>` |
| `ci` | Every check | a task named `ci:<name>` |
| `dev` | Runs the project for development | a `dev` task, where there is something to run |

In `mise.toml`, a task of the same name with only `depends` adds to the template's, and one with `run` replaces it. That
includes the checks: to change a rule of `ci:tasks`, edit `scripts/check-tasks.sh`.

The check `ci:tasks` fails when:

- A standard task is missing, or `ci:test` still has [the reminder that older projects started with](#define-the-tests).
- A workflow or a `Dockerfile` spells out a build, test or install command instead of calling a task. When it has to,
  such as for a compiler that only that image has, give the reason in the line above: `# direct: <reason>`. An image's
  own system packages don't need one.
- A check has no `sources`: it would run on every change.
- `build` has no `sources` or no `outputs`. The setup and the tests run it, so it has to do nothing when nothing changed.
- A task outside `setup` installs something.
- `vars.system_packages` of a task has a package that isn't in `[bootstrap.packages]`.
- Something has no version: `latest`, `npx --yes` without a version, or a script piped from the web into a shell. System
  packages are the exception: they come at the version of the image, which is pinned.
- An image is on a registry that the homelab's runners don't cache. Every job would pull it from the internet. The
  variable `CI_CACHED_REGISTRIES` on the runner lists the cached registries; on a machine without it, the check skips
  this rule. The runner also points mise, npm, uv, pip, Go, and apt at its caches. A project configures none of them.

### Short results

`./r` runs the same tasks and prints only what you act on, so that an agent doesn't have to read a build log:

| Command | Does |
|---|---|
| `./r` | every check, as `mise run ci` |
| `./r setup` | [the setup](#setup), also where mise is missing |
| `./r test [target]`, `./r lint`, `./r build`, `./r fmt` | that task. Only `fmt` rewrites your sources |
| `./r ci:<name>` | one check. `test:<name>` and `fmt:<name>` work too |
| `./r log <task> [page]` | 20 lines of the task's last log |

When everything passes, you get one line, such as `ok ci: 12 passed, 2 skipped`. It counts tasks. After a failure, you get
the task with its exit status and at most five lines that say why. The last line is the command for more detail:

```text
failed ci:test: exit 1
  packages/cart/tests/test_cart.py:5: AssertionError
  more: ./r log ci:test 2
not run: ci:lint ci
```

| Result | Means |
|---|---|
| `failed` | the task ran and found a problem |
| `timed out` | the task still ran at the time limit, so mise stopped it. The lines are the last ones it printed |
| `blocked` | the task couldn't start, such as when a tool is missing, so nothing was verified |
| `skipped` | nothing that the task reads changed since it last passed, or it isn't for this machine |
| `not run` | mise stopped after the failure, as `mise run` does. Run `./r` again after the fix |

- **The result comes from mise**, never from the text of the output. `./r` returns the exit status of the task.
- **`./r` ignores the filters of a Git hook and of CI**, `CHECK_STAGED` and `CI_BASE`, so it always checks every file.
- **A run ends after 10 minutes**, with everything that it started, so that an agent never waits on a hung command. When your
  checks take longer, change `task.timeout` in `.config/mise/config.r.toml`. `MISE_TASK_TIMEOUT=30m ./r` sets another limit
  for one run. mise can't stop a task with `raw = true`.
- **mise keeps the logs** outside the project, in a file that only you can read. There is one for each task and checkout, of
  at most 4 MiB, and the next run replaces it.
- **Secrets show as `[redacted]`**, in the output and in the logs. This covers the values of at least four characters in
  the variables that `redactions` names in `.config/mise/config.r.toml`, such as `*TOKEN` and `*PASSWORD`. Add the name of
  any other secret there. mise doesn't hide a secret that a task reads from a file or a server.
- **To debug a task**, use `mise run <task>`, which prints everything as before.

A project that already has a file or folder named `r` keeps it. Copier then answers `false` to `r_command` and reports the
collision. Without `./r`, the project's `AGENTS.md` has the `mise run` commands. To get `./r` later, rename yours, then run
`copier update --defaults --data r_command=true` as in [Template updates](#template-updates).

### Give a check a bigger runner

On Forgejo, the job `ci` runs the checks on the label `linux`, which asks for one CPU. When a check needs more, put
the label of another runner in the task's `vars.runner`:

```toml
[tasks."ci:playtest"]
vars = { runner = "godot" }
sources = ["game/**"]
run = "node scripts/playtest.mjs"
```

When a run includes such a check, the job `heavy` runs all its checks on that runner, where they share one checkout and one
build. A run without one stays on `linux` and doesn't wait for the bigger runner. CI fails when the checks it
picked set two different runners. The checks of the [Godot profile](#godot) that start Godot or .NET set `godot`. On
GitHub, this setting does nothing.

### Define the tests

`mise run test` passes when your tests pass, or when the project says that it has none. A new project does neither yet:

| The project | `mise.toml` has | `mise run test` |
|---|---|---|
| has no tests yet | the `ci:test` that it started with | fails, and says where to define them. The setup, the build and the other checks work |
| has tests | [your test command](#run-part-of-the-checks) in `ci:test` | runs them, and fails with the exit status of the test tool |
| has only documents | checks of the documents, as in the following example | runs those checks, and says that application tests don't apply |
| has nothing to check | a `test` that only prints the reason, and no `ci:test` | prints the reason |

`ci:test` fails in CI in the same way, so a new project's `main` is red until you choose.

A project with only documents can check their links. Replace everything in `mise.toml` from `[tools]` on:

```toml
[tools]
lychee = "0.24.2"

[tasks.test]
description = "The links in the documents, or only in a folder or file. There are no application tests"
usage = 'arg "[target]" help="Check only this folder or file, such as docs/guide.md"'
depends = ["ci:links {% if usage.target %}{{ usage.target | quote }}{% endif %}"]
run = 'echo "Application tests: not applicable, because this project has only documents"'

[tasks."ci:links"]
description = "Each link in the documents leads to a file that exists"
usage = 'arg "[target]" help="Check only this folder or file, such as docs/guide.md"'
sources = ["docs/**"]
enable_tools = ["lychee"]
vars = { system_packages = "" }
run = 'lychee --offline --no-progress "./${usage_target:-docs}"'
```

- **Each language has its own test task,** whose `sources` name its files:

  ```toml
  [tasks.test]
  depends = ["ci:test-python", "ci:test-web"]

  [tasks."ci:test-python"]
  sources = ["**/*.py", "pyproject.toml", "uv.lock"]
  run = "uv run --frozen pytest -q"

  [tasks."ci:test-web"]
  sources = ["**/*.ts", "**/*.svelte", "package.json", "pnpm-lock.yaml"]
  run = 'pnpm exec vitest run ${CI_BASE:+--changed "$CI_BASE"}'
  ```

  With `src/**` instead, a change to either one runs both. Add the other files that the tests read, such as their data.
- **An empty run has to fail.** pytest and Vitest fail when they don't find a test, so leave Vitest's `passWithNoTests` off.
  For a tool that passes, such as `node --test` with a pattern that doesn't match, have the task fail.
- **A failed run isn't always a failed test.** When a tool is missing, the setup fails or a run reaches its time limit,
  the task fails too, but no assertion did. Fix the cause before you call it a bug in the code.
- **An older project keeps its `mise.toml`** when the template updates. If its `ci:test` only prints the old reminder,
  `ci:tasks` fails until you replace that `run` with your test command, or use one of the other rows of the table. A
  `test` with `run = "true"` still counts as having nothing to check.

### Limit the system packages of a check

CI installs every package in `[bootstrap.packages]` before a check, unless the check lists the ones that it needs. Put
them in the task's `vars.system_packages`, separated by spaces, or use `""` for none:

```toml
[bootstrap.packages]
"apt:libpq-dev" = "latest"

[tasks."setup:deps"]
vars = { system_packages = "apt:libpq-dev" }

[tasks."ci:test"]
vars = { system_packages = "" }
sources = ["src/**", "tests/**"]
depends = ["setup:deps"]
run = "uv run --frozen pytest -q"
```

- **Add the list to every task that the check runs**, including those in its `depends` and `run`. If a list is missing, CI
  installs every package. The shared checks have theirs. Add one to `setup:deps` yourself, because the packages it needs
  depend on your project.
- **A package with a version of its own**, such as `"apt:curl" = "8.5.0-2ubuntu10"`, makes CI install every package for the
  checks that list it. When mise installs only some packages, it ignores that version.
- **`mise run setup` installs all of them**, whatever is in the lists.

### Run part of the checks

These commands are the same in a checkout, a Coder workspace and a Paseo worktree. They need `mise` on `PATH`, which a
Coder workspace has. On your own machine, when `scripts/setup.sh` installed mise, add `~/.local/bin` to `PATH` in your
shell's startup file. Then restart Paseo, so that its agents have it too:

| To | Run |
|---|---|
| see the tasks, and what one accepts | `mise tasks`, then `mise run test --help` |
| test one package, folder, file or test | `mise run test packages/cart` |
| run two checks at once | `mise run ci:test packages/cart ::: ci:ruff`; what both need first runs once |
| run one command with the project's tools | `mise exec -- uv run pytest -vv packages/cart` |
| run every check | `mise run ci` |

A new project's `test` hands its target to `ci:test`, and `ci:test` hands it to your test tool. This change sets that up for
pytest:

```diff
--- a/mise.toml
+++ b/mise.toml
@@ -12,3 +12,4 @@
 # node = "24.22.3"
 # go = "1.27.5"
+uv = "0.14.0"
 
@@ -21,5 +22,11 @@
 
+[tasks."setup:deps"]
+enable_tools = ["uv"]
+
 [tasks."ci:test"]
-description = "Replace with this project's tests"
-sources = ["src/**", "tests/**"]
-run = 'echo "No tests are defined, so nothing was verified. Define ci:test in mise.toml, or say there that the project has none: https://git.nickdavenock.pro/Thedougler/repo-template#define-the-tests" >&2; false'
+description = "The tests, with pytest"
+usage = 'arg "[target]" help="Run only this package, folder, file or test, such as packages/cart"'
+sources = ["packages/**", "conftest.py", "pyproject.toml", "uv.lock"]
+enable_tools = ["uv"]
+depends = ["setup:deps"]
+run = 'uv run --frozen pytest -q ${usage_target:+"./$usage_target"}'
```

- **Quote the target** as in the example. A name with spaces then arrives as one argument, and the `./` makes the tool read
  an option such as `--version` as a file that doesn't exist.
- **Check what the tool does without a match.** A typo in the target must not look like a pass, so
  [an empty run has to fail](#define-the-tests).
- **Only a task with `usage` checks its arguments.** `mise run ci packages/cart` runs every check, because mise drops
  the arguments of a task that only has `depends`. A project from before this section adds `usage` and the longer `depends`
  from the template's
  [`mise.toml.jinja`](https://git.nickdavenock.pro/Thedougler/repo-template/src/branch/main/mise.toml.jinja) to its
  own `test`.

To see more of a failure, run the tool itself on the test that the output names, such as
`mise exec -- uv run pytest -vv --showlocals packages/cart/tests/test_cart.py`.

## Setup

`mise run setup` takes a fresh checkout to ready: afterwards every check runs, and nobody installs anything by hand. It
is idempotent, so you can run it again at any time. Where mise isn't installed, `scripts/setup.sh` installs it first.
The task installs, in this order:

1. The system packages in `mise.toml`'s `[bootstrap.packages]`.
2. The tools `mise.toml` pins.
3. `setup:system`: the system packages that a tool lists itself, such as a browser's libraries.
4. `setup:deps`: the dependencies of [each package below the root](#linters-and-formatters), and of whatever lockfile or
   manifest is in the root: npm, pnpm, Yarn, Bun, uv, Poetry, pip, Go, Cargo, .NET, Bundler, Composer and Git submodules
   (`mise.setup.toml`).
5. `setup:vale`: the Vale styles for [the prose check](#documentation-checks).
6. `setup:fgj`: the login of [`fgj`](docs/agents/issue-tracker.md#connect), which is git's own for this project's server.
7. `setup:skills`: the agent skills, [Nick's](https://git.nickdavenock.pro/Thedougler/skills-src),
   [Matt Pocock's](https://github.com/mattpocock/skills), those for
   [game development](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) in Godot and on the web, and the two
   others that `skill-writer` loads, `cli-for-agents`
   from [Cursor](https://github.com/cursor/plugins) and `find-docs` from
   [Context7](https://github.com/upstash/context7), for your user, when they are missing, and the commands that Nick's skills
   bring, such as `ci-events` and `forge`, in `~/.local/bin`. Where omp is installed, it also gets [Vale's plugin](#vale-in-omp). They
   [update themselves](#agent-skill-updates) after that.
8. `setup:hooks`: [the Git hooks](#git-hooks).
9. `setup:project`: the project's own steps.

Then it runs `build`, so that the first test finds the project built. With `CI=true`, as in CI and the software
factory's runs, `setup:skills` and `setup:hooks` do nothing. omp sets `CI=true` in its agents' shells
too, and there `setup:hooks` still installs the hooks.

It runs by itself when the [dev container](#dev-container) starts, before each factory run's agent, and
when a new session of Claude Code or omp starts (`.claude/settings.json`, `.omp/hooks/pre/session-start.js`). On Nick's
agent hosts it also runs before omp starts in a checkout, and in each new clone and Git worktree.

Before setup, the session-start hook runs `scripts/sync-main.sh`, which switches to `main` and fast-forwards it to
`origin/main`. It leaves the checkout on its commit in CI, in a Claude Code cloud session, in a linked worktree, on a
detached HEAD, with uncommitted changes or untracked files, or when the remote doesn't answer in 15 seconds. A resumed session stays on its branch
and runs setup there.

A new omp session then runs `scripts/hide-skills.mjs`, before the agent gets its list of skills. It hides the skills that
the repository doesn't use, under `disabledExtensions` in `.omp/config.yml`. A skill that the
project's instructions tell agents to read stays. They are each `AGENTS.md` and `.omp/RULES.md`, and the Markdown files in
`.omp/agents/`, `.agents/skills/`, `.omp/skills/` and `docs/agents/`. Name the skill as `skill://<name>` or "the skill
`<name>`". In a table, a column with the heading "Skills" does the same for each name in it, and so does `autoloadSkills`
in an agent definition. `find-skills` and the skills for planning and engineering, such as `grilling` and
`domain-modeling`, stay in every project: `ALWAYS` in the script lists them. To keep more skills in your project, create
`.omp/keep-skills.txt` with one name on each line, which template updates leave alone.

A skill that was just used here stays too.
That signal fades over the weeks, and omp's judge model decides more and more. The agent sees which skills were hidden,
and brings back those that its task needs. A hidden skill has no `/skill:<name>` command either: to get one back, delete
its line and use the skill.

`scripts/hide-skills.mjs --help` has the details. To turn it off, delete the script.

| To add | Edit |
|---|---|
| A tool | `[tools]` in `mise.toml`. Node.js is there for the shared checks; a project that uses it pins its own version |
| A system package | `[bootstrap.packages]` in `mise.toml`, such as `"apt:libpq-dev" = "latest"` |
| System packages that a tool lists | a task named `setup:system` in `mise.toml` |
| A browser, a model, a database migration or another step | a task named `setup:project` in `mise.toml` |
| Dependencies in a subdirectory | the Copier answer `package_roots`, or an entry in `mise.setup.toml` for another package manager |
| Generated code | an entry in `mise.setup.toml` |
| An environment variable that the project can't work without | `[env]` in `mise.toml`, such as `API_URL = { required = "Ask Nick for the address" }` |

Make each step idempotent, and quick when there is nothing to do.

Without a `required` variable, every mise command fails, in CI too, and shows its name and your text. Say there who has the
value, and never write a secret into the file. See
[mise's required variables](https://mise.jdx.dev/environments/#required-variables).

### Agent skill updates

When you start omp or Claude Code in a project, `scripts/update-skills.sh` updates your agent skills in the background,
at most once an hour. You see nothing, and the session doesn't wait. It updates every skill in `~/.agents/skills` that the
[skills CLI](https://github.com/vercel-labs/skills) installed, from any source. From Nick's own repositories,
[`Thedougler/skills-src`](https://git.nickdavenock.pro/Thedougler/skills-src) and
[`Thedougler/factory`](https://git.nickdavenock.pro/Thedougler/factory), it also adds new skills and removes those that are
gone. It updates [Vale's plugin](#vale-in-omp) in omp too. New skills show up in your next session.

A skill in one of Nick's repositories brings a command with an executable file, `scripts/<command>.ts`. Setup and each update
link it into `~/.local/bin`, and remove the link when the file is gone.

- **To see what the last update did**, read `~/.agents/.update.log`. It has the security warnings of
  [skills.sh](https://skills.sh) too: a skill with a warning is still updated.
- **To update now**, run `mise run setup:skills --update`.
- **What it leaves alone:** a project's own skills, which change by pull request. It also does nothing in CI and in the
  software factory's runs.

An update overwrites a change you made to an installed skill. Make the change in the skill's own repository.

### Vale in omp

`mise run setup` installs [Vale's plugin](https://github.com/vale-cli/agent-tools) in omp for your user, and
`.omp/extensions/vale.js` adds the parts of it that omp doesn't load from a Claude Code plugin:

- **Commands:** `/vale:onboard`, `/vale:doctor`, `/vale:fix` and one for each of its other skills.
- **Hooks** run Vale on each file the agent edits and, at the end of a turn, on the files that changed another way. Where
  `.vale.ini` has a `[COMMIT_EDITMSG]` section, they check commit messages too. The agent gets the errors to fix.

omp loads the plugin's skills and its MCP server itself. Its skill `triage` takes that name in omp, so Matt Pocock's is
`/skill:agents/triage` there. In Claude Code, install the plugin with `/plugin`.

## Dev container

`.devcontainer/` defines the environment this project is developed in. A [Coder](https://coder.nickdavenock.pro)
workspace builds it at its start, the factory's `implement` runs work in the same workspace, and VS Code's Dev Containers
extension opens it on your own machine. It has Git, mise, `fgj`, and every tool and system package `mise.toml` declares,
so people, agents and CI use the same versions.

Its image has the same Ubuntu release as CI's runner, so that both install the same version of each system package. The
check `ci:ubuntu` compares the two on the runner, and fails when they differ.

| To add | Edit |
|---|---|
| A tool, a system package or another dependency | `mise.toml`, as [Setup](#setup) describes |
| A VS Code extension, from [Open VSX](https://open-vsx.org) | `customizations.vscode.extensions` in `.devcontainer/devcontainer.json`, above the comment ([example](#extend-the-workspace)) |

A pull request that changes what these files, `mise.toml` or a lockfile install builds the image, runs `mise run setup` in it,
then runs it again with no network (`devcontainer.yml`). It fails when the project needs something it doesn't declare.
Once merged, the same workflow pushes the image as `ghcr.io/<owner>/<repository>-devcontainer`, and the software
factory's runs start from it.

When its container is created, which in Coder is at every start, the workspace pulls `main` and runs `mise run setup`
(`postCreateCommand`). A branch with commits of its own stays as it is. To get a merged change into a workspace, restart
it. When the change is to `.devcontainer/` or to what the image installs, pull it before you restart, because the image is
built from the checkout as it was. Only `/workspaces` outlasts a restart. For more about the workspaces, see homelab-ops'
`docs/services/coder.md`.

## Paseo worktrees

[Paseo](https://paseo.sh) can start an agent in a Git worktree of its own. In each new worktree, `paseo.json` has Paseo run
[the project's setup](#setup), `scripts/setup.sh`. `.worktreeinclude` names the ignored files that Paseo first copies there
from your checkout: `.env` and `.env.*`. A new project has none and needs none.

The app's **Scripts** menu has `setup`, `build`, `lint`, `test`, `fmt` and `ci`. They find the mise that `scripts/setup.sh`
installed in `~/.local/bin`, also when your shell doesn't have it on `PATH`.

Paseo runs the setup only in a worktree that it creates. In a checkout that you clone or open in Paseo, run the script
`setup` once. Nick's agent hosts do that by themselves.

## Extend the workspace

A new project doesn't have a language, a database, a service or a `dev` task until you add one. Your additions stay through
[template updates](#template-updates):

| File | Comes with the template | Usual additions |
|---|---|---|
| `mise.toml` | nothing after the first copy | tools, system packages, tasks and setup steps |
| `.devcontainer/devcontainer.json` | the image, the user, the setup command and the extensions below the comment | extensions above the comment |
| `.devcontainer/Dockerfile`, `scripts/setup.sh` | all of it | what `mise.toml` can't declare: tools and packages go there, so that CI has them too |
| `paseo.json` | the worktree setup and the six standard scripts | its services and scripts, above `setup` |
| `.worktreeinclude` | `.env` and `.env.*` | the other ignored files that a worktree needs |
| `.mcp.json` | [the servers Nick uses everywhere](#mcp-servers) | its own servers, above `context7` |

You can change the template's lines too. Additions in these places avoid most conflicts with an update.

This change adds a development server for the files in `docs/`, the tool that it runs, and an editor extension:

```diff
--- a/mise.toml
+++ b/mise.toml
@@ -11,2 +11,3 @@
 [tools]
+"npm:http-server" = "14.1.1"
 # node = "24.22.3"
@@ -14,2 +15,5 @@
 
+[tasks.dev]
+run = "http-server docs -a 127.0.0.1"
+
 [tasks.test]
--- a/.devcontainer/devcontainer.json
+++ b/.devcontainer/devcontainer.json
@@ -20,3 +20,4 @@
       "extensions": [
+        "DavidAnson.vscode-markdownlint",
         // From Open VSX. Every Coder workspace has the language-agnostic ones already. This project's own go above this
         // comment, so that a template update can change the ones below without a conflict.
--- a/paseo.json
+++ b/paseo.json
@@ -5,3 +5,7 @@
   "scripts": {
+    "dev": {
+      "type": "service",
+      "command": "PATH=$HOME/.local/bin:$PATH mise run dev -- --port $PASEO_PORT"
+    },
     "setup": {
       "command": "scripts/setup.sh"
```

Paseo picks a free port for `$PASEO_PORT`, so each worktree can run its own server.

An update merges the template's changes around these lines. When the template and the project changed the same line, such
as the command of `test`, the update keeps both between conflict markers, and CI fails until
[someone chooses](#template-updates).

## Agent guide

`AGENTS.md` imports [`docs/agents/software-factory.md`](docs/agents/software-factory.md), so omp and Claude Code read it at
the start of each session. It is the path from an issue to a live change, with or without the software factory. The
factory's own runs leave it out.

## Issue and pull request templates

People and agents write to the same templates, so that an agent can start from an issue's text alone and a reviewer can
check a pull request against it:

| Template | Asks for |
|---|---|
| Bug report (`.github/ISSUE_TEMPLATE/1-bug-report.yml`) | the benefit to users in one sentence, what happened, what you expected, steps to reproduce, and acceptance criteria |
| Feature request (`.github/ISSUE_TEMPLATE/2-feature-request.yml`) | the benefit to users in one sentence, the problem, the desired outcome, and acceptance criteria |
| Pull request (`.github/pull_request_template.md`) | the reason and the change, what it could break and how to undo it. Then a result for each acceptance criterion, with the checks loosened and what nobody verified |

GitHub and Forgejo don't submit a form while a required field is empty. They don't check what an agent sends with `gh`
or the API, and `forge` checks a form only with `--template`. That is why
[`docs/agents/software-factory.md`](docs/agents/software-factory.md) tells agents to use the same sections. A review
treats a criterion without evidence as a finding. You can still open a blank issue.

A repository on GitHub without its own templates gets these from the public
[Thedougler/.github](https://github.com/Thedougler/.github). [Publish a change there](#change-ci-for-every-project) by hand.

## Parent issues

On Forgejo, a parent is an issue with the label `umbrella` that depends on each of its children.
`.forgejo/workflows/close-parents.yml` closes it when both of these are true:

- Every issue that it depends on is closed.
- Every checkbox in its body is ticked. A section such as **Acceptance criteria** or **Done when** needs checkboxes: the
  workflow doesn't close a parent that has only plain text or bullets there.

The workflow runs when an issue closes and when a parent is edited. If the last child closes while criteria are unmet, it
comments on the parent with what is left. Tick those boxes, and the parent closes. A parent that closes this way can close
its own parent too.

An issue without the label never closes this way, because it only waits for the issues that it depends on. The workflow
can't write to another repository, so a parent whose last child is in one closes at its next edit.

To turn this off in a project, delete the workflow. Template updates keep it deleted.

## MCP servers

In a private project, `.mcp.json` gives omp and Claude Code these servers:

| Server | Gives agents | Signs in with |
|---|---|---|
| `context7` | current documentation and source code of libraries | `CONTEXT7_API_KEY`; without it, a lower request limit |
| `huggingface` | the Hugging Face Hub | your browser, once |
| `cloudflare` | your Cloudflare account, zones and DNS, read-only | your browser, once |
| `grafana` | the homelab's dashboards, metrics, logs, traces and alerts, read-only | `~/.config/homelab/grafana.env` |
| `flux-operator-mcp` | the homelab's cluster and Flux, read-only | `~/.config/homelab/homelab-k3s.yaml` |

- **Sign in** with `/mcp reauth <name>` in omp, or `/mcp` in Claude Code. Claude Code also asks you to approve the
  project's servers the first time.
- **Nothing to install:** where mise is on `PATH`, it installs the Grafana and Flux servers at their first start, at the
  version in `.mcp.json`. Elsewhere, they run from `PATH`.
- **When a server can't connect**, such as away from the homelab, the session starts as usual and lacks only its tools.
- **Your own omp settings win:** a server of the same name in `~/.omp/agent/mcp.json` or `.omp/mcp.json` replaces the one
  here. Claude Code uses the project's instead of one that you added for your user.

Home Assistant's server isn't in the file, because its URL is its only credential. Add it to your user's settings, as
homelab-ops' [`docs/services/ha-mcp.md`](https://github.com/Thedougler/homelab-ops/blob/main/docs/services/ha-mcp.md)
describes.

The file has an internal URL, so `--data private=false` leaves it out of a public project. To add it to a private project
that answered no:

```sh
mise exec pipx:copier -- copier update --defaults --data private=true
```

## Share the project's documents

Every project comes with `.github/knowledge.toml`, which lists the documents that go into Hindsight, where you can search
them and omp's `reflect` reads them. For a project on Forgejo there is nothing to turn on: within an hour of the first
push to the default branch, the
[knowledge sync](https://git.nickdavenock.pro/Thedougler/homelab-ops/src/branch/main/docs/services/hindsight.md#knowledge-sync)
in homelab-ops finds the file and adds the documents.

The list starts with the README, the glossary and everything in `docs/` that Hindsight can read: text, PDF, Office and
HTML files. The sync leaves out the others, such as images.
To share other files, edit the list. To stop sharing, delete the file. Updates don't bring it back.

## Change CI for every project

To change CI for one project, edit the workflows in that project. To change what every project starts with, edit
`Thedougler/repo-template`:

- **For projects on Forgejo**, in `.forgejo/workflows/ci.yml` and `scripts/ci-plan.sh`. Each project gets the change with
  its next [template update](#template-updates). The part of the script between the `The selection` comments is in
  `project-ci.yml` too, so change both.
- **For projects on GitHub**, in `.github/workflows/project-ci.yml`. The pull request's `ci / test` tests it. After the
  merge, run this command in a checkout of the template:

  ```sh
  mise run publish:github
  ```

  With your `gh` login, it publishes what is on `main` to the public
  [Thedougler/.github](https://github.com/Thedougler/.github), which every project on GitHub calls at `@main`. All of them use it
  from their next run. To undo it, revert the pull request and run the command again.

The command also publishes the issue forms and the pull request template. No workflow does this, because a pull request
could change that workflow and take its login.

## Test the template

The template's own tests are the tasks `test:*` and `e2e:*` in `.config/mise/conf.d/repo-template*.toml`, which projects
don't get. Each lists every file that it reads as `sources`, and a pull request runs only those that it touches. To run
one yourself, name it, such as `mise run test:layout`. The `e2e:*` tasks set up whole projects and need Linux or Docker.

They run in `.forgejo/workflows/`, in files that projects don't get either:

| Workflow | Runs | On the runner |
|---|---|---|
| `shared.yml` | the `test:*` tasks, all in one job | `linux` |
| `e2e.yml` | each `e2e:*` task in a job of its own | `docker` for `e2e:workspace-*`, `linux` for the others |

To add a test, add its task there with its `sources`. `ci:triggers` fails when a new file is in no task's `sources`.

## Change the omp config and rules for every agent

`shared/omp/` is the one source of what every omp of Nick's starts with. Change a setting in omp on the Mac, or edit the
file here by pull request: both reach everyone in the table.

- `config.yml` has the settings that aren't tied to one environment. URLs, credentials, absolute paths and the Mac's
  own browser and desktop settings stay out. CI reads the file with omp (`shared/check-omp-config.sh`) and refuses a
  value omp doesn't accept, a role or an agent that doesn't exist, a missing role, a credential, a URL or a path. A new
  agent of Nick's goes in the script's list first.
- `agents/` has an agent for each main domain of Nick's work: `3d-modeler`, `game-developer`, `marketer` and
  `web-developer`. Each starts with a router skill, a short list of the skill to open for each kind of task. A project's own agent of
  the same name in `.omp/agents/` replaces one. To change one, edit it here: the sync overwrites the copies in
  `~/.omp/agent/agents/`.
- `RULES.md` has the rules for every project, such as caching by default, the documentation style and mandatory
  [Context7](https://context7.com) lookups. The Mac's own `RULES.md` includes them too.

| Who loads them | When a merged change arrives |
|---|---|
| The software factory's automated runs (`config.yml`; `agent.sh` states the Context7 rule) | the next run |
| Nick's Mac (`config.yml`, `agents/`) | within 5 minutes while it's awake |
| The agents VMs | within 5 minutes |
| Coder workspaces (everything) | within 5 minutes |

A setting changed on the Mac opens a pull request from `omp-config/<machine>`, which merges when its checks pass. If
the Mac and a merged pull request change the same setting, the Mac's value is used. For how that works and what to do when
a change is refused, see homelab-ops'
[omp config sync](https://github.com/Thedougler/homelab-ops/blob/main/docs/services/omp-config-sync.md).

The factory adds only what an unattended run needs, such as its compaction thresholds and fallback models, in
homelab-ops' [`omp.yml`](https://github.com/Thedougler/homelab-ops/blob/main/clusters/homelab/platform/factory/omp.yml).

## Software factory services

The software factory in homelab-ops ([`docs/services/factory.md`](https://github.com/Thedougler/homelab-ops/blob/main/docs/services/factory.md))
gives a repository on GitHub the following. You don't have to set anything up here. A project on Forgejo gets the same, except for
the [images](#forgejo-or-github) and the dev container.

- **CI.** `ci.yml` runs the checks a change touches, on every pull request and every push to `main`, in a one-job pod
  on the homelab cluster.
- **Images.** In a project that answered yes to the image question, `image.yml` builds, smoke-tests and pushes a root `Dockerfile`'s image when a
  change can affect it; once homelab-ops runs it, Flux delivers each new release (below).
- **Agent docs.** Agents start at `AGENTS.md`, which imports [the agent guide](#agent-guide) and points at
  `docs/agents/` for the issue tracker, the triage labels and the domain docs.
- **Labels and settings.** homelab-ops' OpenTofu `github` root sets up the triage labels, issues and squash merges in a
  new repository.
- **Issue forms and PR template.** New issues open from the bug report and feature request forms, labelled
  `needs-triage`, and pull requests start from the PR template (`Why`, `What changed`, `Blast Radius`, `Verification`, `Closes #<n>`). See
  [Issue and pull request templates](#issue-and-pull-request-templates).
- **Dependency updates.** Renovate opens a pull request for each update. The rules that every project shares are the global
  configuration of the homelab's Renovate, homelab-ops'
  [`.github/renovate-shared.json5`](https://github.com/Thedougler/homelab-ops/blob/main/.github/renovate-shared.json5).
  The project's `.github/renovate.json5` has only its own rules and extends nothing.
- **Merging.** The merge gate squash-merges every ready pull request whose workflow runs are green on its head, within
  a minute. A draft waits.
- **Triage.** An issue labelled `needs-triage` gets an automated read-only triage: a comment with the findings, and
  the outcome and category labels.
- **`implement`** (off until it is switched on for this repository in Home Assistant's **Software factory** dashboard).
  An issue labelled `ready-for-agent` gets a red-phase run, whose subagents commit failing tests on
  `factory/implement-<n>`, then a green-phase run in this repository's Coder workspace, which makes them and the local
  checks pass. The factory then opens the pull request with `Closes #<n>`, a draft when the change goes through a one-way
  door, and review and the merge gate take it from there.

### Join the factory

A new project joins the factory by itself, within a minute or two of its first push to the default branch. To keep a
project out, answer no to the question `factory` when you create it with Copier. To take it out later, select the × on its
card in the dashboard.

The answer adds a project once. After that, you add and remove it in Home Assistant's **Software factory** dashboard. A
project that you removed there stays out, also after a template update.

## Git hooks

Git hooks check each commit and push on your machine, before CI does (`lefthook.yml`). `mise run setup` installs the
hooks, and so does each omp or Claude Code session you start in the project. In CI and in the software factory's runs,
there are none.

| At | Job | Does |
|---|---|---|
| a commit | `secrets` | refuses a password, token or key, with gitleaks |
| | `conflicts` | refuses a file with conflict markers |
| | `shell-format` | formats the shell scripts with shfmt and adds the fix to the commit |
| | `shell` | runs shellcheck on the scripts |
| | `workflows` | runs actionlint and zizmor on all workflows when a YAML file in `.github/` or `.forgejo/` changed |
| | `markdown` | fixes the formatting and adds the fix to the commit; refuses what it can't fix |
| | `prose` | refuses [prose with an error](#documentation-checks) in `README.md` and `docs/` |
| a push | `lint` | runs every check of `mise run lint` that the pushed commits touch |

At a commit, every job but `workflows` reads only the staged files. A merge commit runs `secrets` and `conflicts` alone.

- **To commit past one job**, name it: `LEFTHOOK_EXCLUDE=prose git commit`. The push still checks the file.
- **To add a job for this project alone**, such as the formatter of its language, add it to `lefthook.yml`. Keep it under a second, and
  leave anything slower to the push or to CI.

## Documentation checks

The checks `ci:markdown` and `ci:prose` read the documentation. CI and [the Git hooks](#git-hooks) read only the files that
changed, and `mise run lint` reads all of them. Like the other checks of files, it includes a new file that Git doesn't
track yet, and leaves out those that `.gitignore` lists and those that you deleted.

| Check | Reads | Finds | To fix |
|---|---|---|---|
| `ci:markdown` | every `.md` file | Markdown syntax and structure, with [markdownlint](https://github.com/DavidAnson/markdownlint) | run `mise run fmt:markdown`, then correct by hand what it leaves |
| `ci:prose` | `README.md` and the Markdown in `docs/` | departures from [Google's style guide](https://developers.google.com/style) and AI writing patterns, with [Vale](https://vale.sh) and the styles [Google](https://github.com/vale-cli/Google) and [ai-tells](https://github.com/tbhb/vale-ai-tells). The dictionary [TechTerms](https://github.com/jdkato/techterms) supplies technical words | change the wording; don't exempt the file |

In `ci:prose`, an error fails the check. A warning or a suggestion is advice. After a template update brings new rules, a
file has to meet them the next time you change it.

- **To accept a word that Vale doesn't know**, such as a product's name, add it on its own line to
  `.vale/styles/config/vocabularies/Project/accept.txt`. Vale then reports other capitalizations of it as errors, unless
  the line starts with `(?i)`. Template updates leave that file alone and bring changes to the list beside it, in `Shared/`.
- **To accept a term that `ai-tells.FigurativeFires` reports**, add it to that same file. Rules with `nonword: true`, which
  most of ai-tells has, ignore the vocabulary.
- **To change a rule**, edit `.vale.ini`, and give the reason in a comment above the rule. New releases of the styles and
  the dictionary arrive with template updates. To have Renovate update them in the project instead, delete the rule for
  `.vale.ini` in `.github/renovate.json5`.

Vale also checks agent files, such as `AGENTS.md` and skills, but only in your editor and omp. It uses ai-tells and
[Prompts](https://github.com/jdkato/prompts), which reports what makes instructions hard to follow, such as a skill's
description that doesn't say when to use the skill.

## Releases

A private project releases by itself, by [Semantic Versioning](https://semver.org). You don't have to add a workflow,
a secret or a command. A job in homelab-ops
([Releases](https://github.com/Thedougler/homelab-ops/blob/main/docs/services/factory.md#releases)) runs
[release-please](https://github.com/googleapis/release-please) on every private repository that has
`release-please-config.json` and `.release-please-manifest.json`:

1. After a merge to `main`, it opens or updates one release pull request, with the next version and `CHANGELOG.md`.
2. The merge gate merges that pull request. CI ignores the version and the changelog. When the release also
   [writes the version into another file](#write-the-version-into-your-files), the gate waits for the checks.
3. The job makes the Git tag and the release. On GitHub, it also adds the version as a tag to the project's published image.

On Forgejo, `release-please-config.json` needs the line `"changelog-host": "https://git.nickdavenock.pro",`, which the template
adds. The job refuses to release without it, because the changelog would link to github.com.

### Title a pull request

The title becomes the commit on `main`, and its type sets the next version. Write it as a
[Conventional Commit](https://www.conventionalcommits.org), such as `feat(search): filter by date`:

| Title | Next version after 1.4.2 | After 0.4.2 |
|---|---|---|
| `fix: …`, `perf: …` or `revert: …` | 1.4.3 | 0.4.3 |
| `feat: …` | 1.5.0 | 0.5.0 |
| `feat!: …`, or `!` after any other type, for a breaking change | 2.0.0 | 0.5.0 |
| `chore: …`, `docs: …`, `ci: …`, `test: …`, `refactor: …`, `build: …` or `style: …` | no release | no release |

A title without a type doesn't start a release, and the changelog leaves it out.

### Choose the version

- **The first version** is 0.1.0. To start at another, change `initial-version` in `release-please-config.json` before the
  first release.
- **A project that already has tags** names the newest in `.release-please-manifest.json`, without a `v`, such as
  `{ ".": "1.4.2" }`. Do this before you merge the template update that brings the two files.
- **To set the next version yourself**, such as 1.0.0, add `"release-as": "1.0.0"` to the config. Remove it after that
  release.
- **For tags such as `v1.4.2`**, set `include-v-in-tag` to `true`.

Updates keep your edits to the config and never change the manifest. An existing project that needs other settings from
its first release adds both files before the template update that brings them. That one update then has a conflict in the
config: keep your lines.

### Write the version into your files

If a file in the project contains its version, set it up in `release-please-config.json`, so that the release pull request
updates it:

| File | Setting |
|---|---|
| `package.json` and `package-lock.json` | `"release-type": "node"` |
| `pyproject.toml` | `"release-type": "python"` |
| `uv.lock` | with the type `python`, the entry below in `extra-files` |
| `Makefile`, or any other text file | its path in `extra-files`, and the two comments below around the line in the file |

```json
"packages": {
  ".": {
    "extra-files": [
      { "type": "toml", "path": "uv.lock", "jsonpath": "$.package[?(@.name.value=='my-project')].version" },
      "Makefile"
    ]
  }
}
```

```make
# x-release-please-start-version
PKG_VERSION:=0.1.0
# x-release-please-end
```

release-please writes JSON and `CHANGELOG.md` in its own style. The template's Markdown check skips the changelog. When the
project has its own formatter check that reads JSON, add `release-please-config.json` and `.release-please-manifest.json`
to that formatter's ignore list.

### Releases of the template itself

This repository releases the same way, with its own config. Projects receive its documents and tools as well as its code,
and every type except `ci` and `test` starts a release here. Use those two for a change to files that projects don't
receive. A change to only `shared/` starts none under any title. release-please can exclude folders but not single
files, so a change to only `README.md`, `shared.yml`, `e2e.yml` or `project-ci.yml` under another type makes a release that
brings projects nothing new.

## Deploy to the homelab

`image.yml` builds the root `Dockerfile` when a change can affect it and pushes it to `ghcr.io/thedougler/<repository name, lowercased>`. To get an image running on the homelab:

1. **Turn the image build on:** `mise exec pipx:copier -- copier update --defaults --data image=true`. It adds `image.yml` and, when you have none, a `Dockerfile` to start from. Keep its `smoke` stage. The build runs the `smoke` stage first and pushes only if its `RUN` steps pass, so they are the test.
2. **Ask for the deployment:** `mise exec pipx:copier -- copier update --defaults --data deploy=true`. After the next
   release on `main`, homelab-ops files one issue in its own repository with the release tag and digest. Later releases
   and reruns file no other. Leave it out for a library, a CLI or an image that runs elsewhere.
3. **Settle that issue** in a homelab-ops pull request. Add the ResourceSet input in
   `clusters/homelab/image-automation/first-party-images.yaml`: `- name: <project>` and
   `image: ghcr.io/thedougler/<project>`. Then add the Deployment with the marker on its image line, under a yamllint
   waiver for the long line:

   ```yaml
   # yamllint disable-line rule:line-length
   image: ghcr.io/thedougler/<project>:<tag>@sha256:<digest> # {"$imagepolicy": "flux-system:<project>"}
   ```

### Choose what starts an image build

By default, every change starts a build, except one to only documents, agent files, tests or the config of the checks. When
few files go into the image, name them in the Copier answer `image_paths`:

```sh
mise exec pipx:copier -- copier update --defaults --data 'image_paths=[Dockerfile, "src/**", "!src/**/*_test.go"]'
```

- **The list is GitHub's own [`paths` filter](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore).**
  `!` leaves files out, and of the patterns that match a file, the last one decides. A change to `image.yml` itself always
  starts a build.
- **An update keeps your list,** because it's in `.copier-answers.yml`. To return to the default, answer `[]`.
- **If you edited the list in `image.yml`,** move it to the answer and take the template's version of the file. An edited
  list conflicts with every update that changes the default.

### Release tags

Every run pushes `sha-<12 hex>`. A push to main (or a dispatch on main) also pushes the immutable release tag `main-<12 hex>-<commit unix time>`, which Flux picks up by the timestamp and delivers through a pull request to homelab-ops. Only the release tag is delivered.
For rollback and pinning, see homelab-ops' `runbooks/image-automation.md`. For all the onboarding steps, see "Onboarding a project" in homelab-ops' `docs/services/image-automation.md`.
