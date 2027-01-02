#!/usr/bin/env node
// Keeps the agent skills that don't fit this repository out of omp's skill list. omp's model role `judge` scores each
// skill against the repository, and the ones that score too low go to `disabledExtensions` in .omp/config.yml.
// .omp/hooks/pre/skills.js runs it before the first prompt.
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs, promisify } from "node:util";

const HELP = `Usage: scripts/hide-skills.mjs [--context <tokens>] [--dry-run] [--timeout <seconds>]

Hides the agent skills that don't fit this repository from omp, in .omp/config.yml. Each line it writes there ends with
"# hide-skills", and it changes no other line.

omp's model role "judge" scores each skill from 0 to 1. It reads the manifests (such as package.json), the README,
AGENTS.md, the file types and the folders. The scores are kept in the Git folder. The judge is asked again about
a new skill, and about all of them when a manifest changes more than its numbers.

A skill of the repository itself stays, and so does one that its instruction files tell agents to read:
skill://<name>, "the skill \`<name>\`", "the \`<name>\` skill", \`<name>\` in a table's column "Skills", or a name in
"autoloadSkills" of an agent definition. These are its instruction files, apart from those that Git ignores:
  - AGENTS.md and .omp/RULES.md, also in a subfolder
  - every Markdown file in .omp/agents/, .agents/skills/, .omp/skills/ and docs/agents/
The skills in ALWAYS in this script stay in every repository: find-skills, the engineering skills of mattpocock/skills
and those that work with them. To keep more of them in this repository, list them in .omp/keep-skills.txt, one name on
each line. A # starts a comment.
The judge isn't asked about any skill that stays. Every other one has a value from 0 to 1, from two signals:
  - use in this repository, by omp's session files: 1 for each time that an agent read the skill or that you called it
    with /skill:<name>, at most 2. It halves every 3 weeks.
  - the judge's score, for what the use leaves open. Right after a use the value is 1, whatever the score.
A skill is hidden when its value is below the limit, and comes back after a new use. The limits:
  - below 50,000 tokens at a session's start, which omp needs without any skill, nothing changes
  - 0.8 in a repository that has 10 skills in use. With less history, from 0.2 at 50,000 tokens to 0.8 at 80,000
  - 0.95 above 80,000 tokens
  - 0.2 in the first 14 days of a skill that was installed later

Options:
  --context <tokens>   What a session starts with now (default: 50000).
  --dry-run            Print the change without making it.
  --timeout <seconds>  Stop without a change after this long (default: 5).
  -h, --help           Show this help.

Prints one line of JSON when the list changes, and nothing otherwise. Exits 0, or 2 on an error. Does nothing in CI.

Examples:
  scripts/hide-skills.mjs --dry-run      {"hidden":["ansible"],"returned":[]}
  scripts/hide-skills.mjs --context 70000
`;

const CONFIG = ".omp/config.yml";
// The project's own list. The template doesn't deliver it, so that an update can't conflict with it.
const KEEP = ".omp/keep-skills.txt";
const MARK = " # hide-skills";
const ABOUT = `# Skills that this repository doesn't use. To get one back, delete its line and use the skill.${MARK}`;
const HEADER = `disabledExtensions:${MARK}`;
const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_MS = 14 * DAY_MS;
// How fast a use fades, how much many uses count together, and how far back the first run reads.
const HALF_LIFE_MS = 21 * DAY_MS;
const MOST_USE = 2;
const HISTORY_MS = 2 * HALF_LIFE_MS;
// As many used skills as it takes for a missing one to mean something.
const HISTORY = 10;
const UNRELATED = 0.2;
const EVERYDAY = 0.8;
const ESSENTIAL = 0.95;
// Tokens at a session's start: omp's own 40,000 to 50,000 (measured 2027-01-01), and where a start is far too large.
const SMALL = 50_000;
const LARGE = 80_000;
// How far above the limit a hidden skill has to score to return, so that close scores on two machines don't undo each other.
const RETURN_MARGIN = 0.1;
// TypeSafe's Jev answers at most 32 questions in a request (omp://models.md).
const QUESTIONS = 30;
const MANIFEST =
  /(^|\/)(package\.json|pyproject\.toml|requirements[^/]*\.txt|Cargo\.toml|go\.mod|Gemfile|composer\.json|project\.godot|flake\.nix|Dockerfile|(docker-)?compose\.ya?ml|mise\.toml|Chart\.yaml|[^/]+\.csproj)$/;
const ABOUT_REPOSITORY = /^(README|AGENTS)\.md$/;
// The files that instruct agents, whose word on a skill counts.
const INSTRUCTIONS =
  /(^|\/)(AGENTS|\.omp\/RULES)\.md$|^(\.omp\/agents|\.agents\/skills|\.omp\/skills|docs\/agents)\/.+\.md$/;
// What is useful in every repository: find-skills, and Nick's way of working, which is the skills of mattpocock/skills
// that omp lists, those that they call (grilling, implement), and riff-with-me, which runs on them.
const ALWAYS = [
  "code-review",
  "codebase-design",
  "diagnosing-bugs",
  "domain-modeling",
  "find-skills",
  "grilling",
  "implement",
  "perfect-docs",
  "pr",
  "prototype",
  "research",
  "resolving-merge-conflicts",
  "riff-with-me",
  "tdd",
  "triage",
  "wizard",
  "writing-for-agents",
];

const exec = promisify(execFile);
const run = async (command, args, cwd) =>
  (await exec(command, args, { cwd, maxBuffer: 64 * 1024 * 1024 })).stdout;

/**
 * The skills that omp would list in a folder, apart from those of the repository itself. One of the user's with the same
 * name as one of those is left out too: an entry for it would hide both.
 */
async function listed(cwd) {
  const { skills } = JSON.parse(
    await run("omp", ["skill", "list", "--json"], cwd),
  );
  const isOwn = ({ source }) => source.endsWith(":project");
  const own = new Set(skills.filter(isOwn).map(({ name }) => basename(name)));
  return skills.filter(
    (skill) => !isOwn(skill) && !own.has(basename(skill.name)),
  );
}

/** Every skill of the user, also those that this repository hides. */
async function installed() {
  const empty = mkdtempSync(join(tmpdir(), "hide-skills-"));
  try {
    return await listed(empty);
  } finally {
    rmdirSync(empty);
  }
}

/** What the judge reads about the repository, and a fingerprint of its manifests. */
async function repository(root) {
  const files = (await run("git", ["ls-files"], root))
    .split("\n")
    .filter((file) => file && existsSync(join(root, file)));
  const count = (names, most) => {
    const counts = {};
    for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
    return Object.fromEntries(
      Object.entries(counts)
        .sort(([, a], [, b]) => b - a)
        .slice(0, most),
    );
  };
  const manifests = files
    .filter((file) => MANIFEST.test(file))
    .sort((a, b) => a.split("/").length - b.split("/").length)
    .slice(0, 8);
  const read = (file) => readFileSync(join(root, file), "utf8");
  // Without the numbers, so that a new version of a dependency asks nothing.
  const print = createHash("sha256").update(
    manifests.map((file) => read(file).replace(/\d+/g, "")).join("\0"),
  );
  return {
    print: print.digest("hex"),
    state: {
      name: basename(root),
      "file types": count(
        files.map((file) => /\.[^./]+$/.exec(file)?.[0] ?? basename(file)),
        25,
      ),
      folders: count(
        files
          .filter((file) => file.includes("/"))
          .map((file) => dirname(file).split("/").slice(0, 2).join("/")),
        40,
      ),
      files: Object.fromEntries(
        [
          ...files.filter((file) => ABOUT_REPOSITORY.test(file)),
          ...manifests,
        ].map((file) => [file, read(file).slice(0, 4000)]),
      ),
    },
  };
}

/** The score of each skill. omp's gateway has the user's credentials: omp://auth-broker-gateway.md, "stdio". */
async function judge(state, skills) {
  const omp = spawn("omp", ["auth-gateway", "stdio"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  process.on("exit", () => omp.kill()); // it can stay up after its input ends
  const { promise: failed, reject } = Promise.withResolvers();
  omp.on("error", reject);
  omp.stdin.on("error", reject);
  const answered = (async () => {
    const scores = {};
    let open = 0;
    for (let first = 0; first < skills.length; first += QUESTIONS) {
      const questions = Object.fromEntries(
        skills
          .slice(first, first + QUESTIONS)
          .map(({ name, description }, index) => [
            `skill${first + index}`,
            {
              type: "noul",
              instructions: `Is this skill for the everyday work of agents in \`repository\`? ${name}: ${(description ?? "").slice(0, 500)}`,
              criteria: {
                // "Could it be useful here?" scores nearly every skill above 0.9.
                true: "Agents here would load it in a normal week, because the repository's own technology, files or way of working calls for it",
                false:
                  "It fits only a rare task, another technology or product, or work that this repository shows no sign of",
              },
            },
          ]),
      );
      const body = {
        model: "@judge",
        state: { repository: state },
        questions,
      };
      omp.stdin.write(
        `${JSON.stringify({ id: ++open, path: "/v1/systemone", body })}\n`,
      );
    }
    for await (const line of createInterface({ input: omp.stdout })) {
      const { id, status, body } = JSON.parse(line);
      if (!id) continue;
      if (status !== 200) throw new Error(`the judge failed: ${line}`);
      for (const [key, { noul }] of Object.entries(body.answers)) {
        scores[skills[Number(key.slice("skill".length))].name] = noul;
      }
      if (--open === 0) return scores;
    }
    throw new Error("omp auth-gateway ended without an answer");
  })();
  return Promise.race([answered, failed]);
}

// What omp's session files have where an agent read a skill, and where the user called one with /skill:<name>.
const READ = '","args":{"path":"skill://';
const CALLED =
  '"customType":"skill-prompt","content":"[IMPORTANT: User invoked the \\"';
const DATE = "2027-01-01T00:00:00.000Z".length;

/** When the use at this place in a session file was: a read has its date just before it, and a call at the end of its line. */
function usedAt(content, use, at) {
  if (use === READ) return content.toString("utf8", at - DATE, at);
  const end = content.indexOf("\n", at);
  const key = '"timestamp":"';
  const date = content.lastIndexOf(key, end < 0 ? undefined : end) + key.length;
  return content.toString("utf8", date, date + DATE);
}

const faded = (ms) => 0.5 ** (ms / HALF_LIFE_MS);

/** Adds the uses between two times in this repository or a worktree of it, by the files of omp's sessions. */
async function addUses(uses, root, since, now) {
  const sessions = join(
    process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".omp/agent"),
    "sessions",
  );
  if (!existsSync(sessions)) return;
  // omp names a folder after the working directory: relative to the home folder, or between two dashes.
  const flat = (path) => path.replace(/^\//, "").replaceAll("/", "-");
  const own = root.startsWith(`${homedir()}/`)
    ? `-${flat(root.slice(homedir().length))}`
    : `--${flat(root)}--`;
  const files = readdirSync(sessions)
    .filter(
      (name) =>
        name === own || name.startsWith(`-worktrees-${basename(root)}-`),
    )
    .flatMap((name) =>
      readdirSync(join(sessions, name), { recursive: true })
        .filter((file) => file.endsWith(".jsonl"))
        .map((file) => join(sessions, name, file)),
    )
    .filter((file) => statSync(file).mtimeMs > since);
  for (const file of files) {
    const content = await readFile(file);
    for (const use of [READ, CALLED]) {
      let at = content.indexOf(use);
      while (at >= 0) {
        const start = at + use.length;
        const [name] = /^[\w.-]*/.exec(
          content.toString("utf8", start, start + 80),
        );
        const time = Date.parse(usedAt(content, use, at));
        if (time > since && time <= now)
          uses[name] = Math.min(
            (uses[name] ?? 0) + faded(now - time),
            MOST_USE,
          );
        at = content.indexOf(use, start);
      }
    }
  }
}

/** The skills that an agent definition preloads: a list in one of YAML's two forms, or names between commas (omp://task-agent-discovery.md). */
function preloaded(text) {
  const [, frontmatter = ""] = /^---\n(.*?)\n---/s.exec(text) ?? [];
  const [, value = ""] =
    /^autoloadSkills:(.*(?:\n(?:[ \t]|- |\]).*)*)/m.exec(frontmatter) ?? [];
  return value.replace(/(^|\s)#.*/g, "").match(/\w[\w.-]*/g) ?? [];
}

/** The skills that the repository's instructions tell agents to read. A name in backticks alone can be anything, such as a workflow. */
async function named(root) {
  const files = await run(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    root,
  );
  const names = new Set();
  const addQuoted = (text) => {
    for (const [, name] of text.matchAll(/`([\w.-]+)`/g)) names.add(name);
  };
  const list = "`[\\w.-]+`(?:(?:,|,?\\s+(?:and|or))\\s+`[\\w.-]+`)*";
  const mention = new RegExp(
    `\\bskills?:?\\s+(${list})|(${list})\\s+skills?\\b`,
    "gi",
  );
  for (const file of files.split("\0")) {
    if (!INSTRUCTIONS.test(file) || !existsSync(join(root, file))) continue;
    const text = readFileSync(join(root, file), "utf8");
    if (file.startsWith(".omp/agents/"))
      for (const name of preloaded(text)) names.add(name);
    for (const [, name] of text.matchAll(/skill:\/\/([\w-]+(?:\.[\w-]+)*)/g))
      names.add(name);
    for (const [, after, before] of text.matchAll(mention))
      addQuoted(after ?? before);
    let column = -1;
    let inTable = false;
    for (const line of text.split("\n")) {
      const row = line.trim();
      if (!row.startsWith("|")) {
        inTable = false;
        continue;
      }
      const cells = row.split(/(?<!\\)\|/);
      if (!inTable)
        column = cells.findIndex((cell) => /^skills?$/i.test(cell.trim()));
      else if (column >= 0) addQuoted(cells[column] ?? "");
      inTable = true;
    }
  }
  return names;
}

/** The skills that the project lists in KEEP. */
function keptByProject(root) {
  const file = join(root, KEEP);
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").replace(/#.*/g, "").match(/\S+/g) ?? [];
}

const hiddenIn = (text) =>
  [...text.matchAll(/^\s*- skill:(\S+) # hide-skills$/gm)].map(
    ([, name]) => name,
  );

/** The config with exactly these skills hidden by this script, and every other line as it was. */
function withHidden(text, names) {
  const lines = text.split("\n").filter((line) => !line.endsWith(MARK));
  const items = (indent) =>
    names.map((name) => `${indent}- skill:${name}${MARK}`);
  if (names.length === 0) return lines.join("\n");
  const own = lines.findIndex((line) => line.startsWith("disabledExtensions:"));
  if (own >= 0) {
    if (!/^disabledExtensions:\s*(#.*)?$/.test(lines[own]))
      throw new Error(
        `write disabledExtensions in ${CONFIG} with one entry per line`,
      );
    const indent = /^(\s*)- /.exec(lines[own + 1] ?? "")?.[1] ?? "  ";
    lines.splice(own + 1, 0, ...items(indent));
    return lines.join("\n");
  }
  const before = lines.join("\n").trimEnd();
  return `${[...(before ? [before] : []), ABOUT, HEADER, ...items("  ")].join("\n")}\n`;
}

async function hide({ context, dryRun }) {
  const root = (await run("git", ["rev-parse", "--show-toplevel"])).trim();
  const git = resolve(
    root,
    (await run("git", ["rev-parse", "--git-common-dir"], root)).trim(),
  );
  const config = join(root, CONFIG);
  const text = existsSync(config) ? readFileSync(config, "utf8") : "";
  const hidden = new Set(hiddenIn(text));
  const kept = new Set([
    ...ALWAYS,
    ...keptByProject(root),
    ...(await named(root)),
  ]);
  const save = (added, returned) => {
    if (added.length + returned.length === 0) return;
    const names = [...hidden, ...added]
      .filter((name) => !returned.includes(name))
      .sort();
    const updated = withHidden(text, names);
    if (!dryRun) {
      writeFileSync(`${config}.new`, updated);
      renameSync(`${config}.new`, config);
    }
    console.log(JSON.stringify({ hidden: added, returned }));
  };

  const [here, everywhere, { print, state }] = await Promise.all([
    listed(root),
    installed(),
    repository(root),
  ]);
  const known = [
    ...here.filter((skill) => !skill.hide),
    ...everywhere.filter(({ name }) => hidden.has(name)),
  ];
  const skills = known.filter(({ name }) => !kept.has(name));

  // As if nothing were hidden, so that hiding skills doesn't lower the limit that hid them. About 4 characters a token.
  const tokens =
    context +
    everywhere
      .filter(({ name }) => hidden.has(name))
      .reduce(
        (sum, { name, description }) =>
          sum + (name.length + (description ?? "").length) / 4,
        0,
      );
  if (tokens < SMALL)
    return save([], [...hidden].filter((name) => kept.has(name)).sort());

  const memory = join(git, "hide-skills.json");
  const saved = existsSync(memory)
    ? JSON.parse(readFileSync(memory, "utf8"))
    : {};
  const scores = saved.print === print ? saved.scores : {};
  const unknown = skills.filter(({ name }) => !(name in scores));
  // When each skill first appeared here, also one that stays, which isn't new once it no longer has to. The first run
  // can't tell, so it takes them all for old.
  const seen = { ...saved.seen };
  for (const { name } of known) seen[name] ??= saved.seen ? Date.now() : 0;
  const now = Date.now();
  const scanned = saved.scanned ?? now - HISTORY_MS;
  const uses = Object.fromEntries(
    Object.entries(saved.uses ?? {}).map(([name, use]) => [
      name,
      use * faded(now - scanned),
    ]),
  );
  await addUses(uses, dirname(git), scanned, now);
  if (unknown.length > 0) Object.assign(scores, await judge(state, unknown));
  writeFileSync(
    memory,
    JSON.stringify({ print, scores, seen, uses, scanned: now }),
  );

  const everyday = tokens > LARGE ? ESSENTIAL : EVERYDAY;
  const bySize =
    tokens > LARGE
      ? ESSENTIAL
      : UNRELATED +
        ((EVERYDAY - UNRELATED) * (tokens - SMALL)) / (LARGE - SMALL);

  const inUse = Object.values(uses).filter((use) => use >= 0.5).length;
  // A use counts in full, and what has faded of it leaves room for the judge's score.
  const value = (name) =>
    1 - (1 - scores[name]) * (1 - Math.min(uses[name] ?? 0, 1));
  const limit = (name) => {
    if (now - seen[name] < GRACE_MS) return UNRELATED;
    return inUse >= HISTORY ? everyday : bySize;
  };
  const added = skills
    .map(({ name }) => name)
    .filter((name) => !hidden.has(name) && value(name) < limit(name))
    .sort();
  // Only the instructions, a new use or another manifest bring a skill back: a start's size differs a little each time.
  const changed = saved.print !== undefined && saved.print !== print;
  const returned = [...hidden]
    .filter((name) => {
      if (kept.has(name)) return true;
      const usedAgain = (uses[name] ?? 0) > (saved.uses?.[name] ?? 0);
      const enough = Math.min(limit(name) + RETURN_MARGIN, 1);
      return usedAgain
        ? value(name) >= limit(name)
        : changed && value(name) >= enough;
    })
    .sort();
  save(added, returned);
}

function fail(message) {
  console.error(`hide-skills: ${message}`);
  process.exit(2);
}

function options() {
  try {
    const { values } = parseArgs({
      options: {
        context: { type: "string", default: "50000" },
        "dry-run": { type: "boolean", default: false },
        timeout: { type: "string", default: "5" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    if (!(Number(values.context) >= 0))
      throw new Error(
        "--context takes a number of tokens, such as --context 70000",
      );
    if (!(Number(values.timeout) > 0))
      throw new Error(
        "--timeout takes a number of seconds, such as --timeout 10",
      );
    return {
      context: Number(values.context),
      dryRun: values["dry-run"],
      timeout: Number(values.timeout),
      help: values.help,
    };
  } catch (error) {
    return fail(`${error.message}\nSee scripts/hide-skills.mjs --help.`);
  }
}

const given = options();
if (given.help) process.stdout.write(HELP);
// omp sets CI in its agents' shells too, and OMPCODE only there.
else if (process.env.CI !== "true" || process.env.OMPCODE) {
  setTimeout(
    fail,
    given.timeout * 1000,
    `stopped after ${given.timeout} seconds, while it waited for omp to list or judge the skills. Nothing changed.`,
  ).unref();
  await hide(given).catch((error) => fail(error.message));
  process.exit();
}
