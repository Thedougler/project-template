#!/usr/bin/env node
// What the Godot tasks run (.config/mise/conf.d/with-godot.toml): Godot itself, with a check of what it prints, because
// it exits with 0 after most errors.
//
//   node scripts/godot.mjs <command> --root <folder of project.godot> [-- argument...]
//
// Everything it writes goes in two ignored folders: Godot's own .godot/, and .artifacts/godot/, which has
//   logs/     what each command printed
//   state/    Godot's settings, caches and user:// folders, so that two worktrees share none
//   export/   the release builds, a folder for each platform
//   bin/      the pinned Godot, for VS Code: a script that gives it this checkout's state, and in C# a link, because a
//             debugger starts the program itself (.vscode/launch.json has the state)
// Context7: /godotengine/godot-docs, "command line tutorial"
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync,
  appendFileSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import {
  basename,
  delimiter,
  dirname,
  join,
  relative,
  resolve,
} from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { crc32, inflateRawSync } from "node:zlib";

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const engine = join(repo, "scripts/godot"); // the GDScript that runs inside Godot
const artifacts = join(repo, ".artifacts/godot");
const mac = process.platform === "darwin";

/** A failure whose message says all there is to say. */
export class Failure extends Error {}

const line = process.argv.slice(2);
const separator = line.indexOf("--");
export const extra = separator < 0 ? [] : line.splice(separator).slice(1);
export const command = line.shift();
const rootFlag = line.indexOf("--root");
const root = rootFlag < 0 ? "." : line.splice(rootFlag, 2)[1];
extra.unshift(...line); // what mise appends to a task's command
export const project = resolve(repo, root);
const here = (path) => relative(repo, path) || ".";

/** An ignored folder of this checkout, whatever the project's .gitignore says. */
export function artifact(...path) {
  const folder = join(artifacts, ...path);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(repo, ".artifacts/.gitignore"), "*\n");
  return folder;
}

const files = (...patterns) =>
  spawnSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...patterns,
    ],
    {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 2 ** 30,
    },
  )
    .stdout.split("\0")
    .filter((file) => file && existsSync(join(repo, file)));

const csproj = () =>
  existsSync(project)
    ? readdirSync(project).find((name) => name.endsWith(".csproj"))
    : undefined;
const dotnet = csproj() !== undefined;

// Processes

const children = new Set();
// Godot forks helpers that keep its command line, and gives a game a session of its own. All of them inherit this
// variable, also those that lose their parent, and all hold the pipe of startGodot() until they end.
const mark = `GODOT_TASK=${randomUUID()}`;
const pipes = new Set();
/** Godot and everything that it started: the command line of each process, by its ID. */
function family() {
  const found = new Map();
  for (const child of children)
    if (child.isGodot && child.pid)
      found.set(child.pid, child.spawnargs.join(" "));
  // With each process's environment, which a zombie no longer has. macOS hides that of its own programs, such as
  // /bin/sh, so a child of what is found counts too.
  const list = spawnSync(
    "ps",
    [mac ? "-AEww" : "axeww", "-o", "pid=,ppid=,args="],
    { encoding: "utf8", maxBuffer: 2 ** 30 },
  );
  const rows = [...(list.stdout ?? "").matchAll(/^ *(\d+) +(\d+) (.*)$/gm)];
  for (let size = -1; size < found.size; ) {
    size = found.size;
    for (const [, pid, parent, text] of rows) {
      if (
        !found.has(Number(pid)) &&
        (text.includes(mark) || found.has(Number(parent)))
      )
        found.set(Number(pid), text);
    }
  }
  return found;
}
/** Ends Godot and everything that it started, and returns when all of it is gone. */
async function stopGodot(signal = "SIGTERM") {
  const told = new Set();
  for (;;) {
    const running = family();
    if (running.size === 0 && pipes.size === 0) return;
    for (const [pid, text] of running) {
      const id = `${pid} ${text}`; // a fork that becomes another program can lose the signal
      if (!told.has(id)) kill(pid, signal);
      told.add(id);
    }
    // The pipe's end says that all are gone. Nothing says that one has forked another meanwhile, so this looks again.
    await Promise.race([delay(50), ...pipes]);
  }
}
function kill(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch {
    // It ended by itself.
  }
}
let stopping = false;
for (const [signal, number] of Object.entries({
  SIGHUP: 1,
  SIGINT: 2,
  SIGTERM: 15,
})) {
  // Ends after what it started, so that whoever waits for it finds the ports and files free.
  process.on(signal, async () => {
    stopping = true;
    const others = [...children].filter((child) => !child.isGodot);
    for (const child of others) kill(child.pid, "SIGTERM");
    await Promise.all([stopGodot(), ...others.map((child) => child.gone)]);
    process.exit(128 + number);
  });
}
export function start(file, args, options) {
  const child = spawn(file, args, options);
  children.add(child);
  child.gone = new Promise((done) => {
    child.once("error", (error) => done({ code: 127, error }));
    child.once("exit", (code, signal) => done({ code: code ?? 1, signal }));
  });
  child.ended = child.gone.then((result) => {
    children.delete(child);
    // The command itself is ending: what it would do next no longer counts.
    return stopping ? new Promise(() => {}) : result;
  });
  return child;
}
/**
 * Starts Godot, or what starts it, so that stopGodot() finds all of it.
 * Context7: /nodejs/node, "child_process options.stdio, an extra pipe"
 */
function startGodot(file, args, env, stdio) {
  const [name, value] = mark.split("=");
  const child = start(file, args, {
    cwd: repo,
    env: { ...env, [name]: value },
    stdio: [...stdio, "pipe"],
  });
  child.isGodot = true;
  const pipe = child.stdio[3];
  const closed = new Promise((done) => {
    pipe.once("close", () => {
      pipes.delete(closed);
      done();
    });
  });
  pipes.add(closed);
  pipe.resume();
  pipe.unref(); // what a person opened from the editor can go on after it
  return child;
}
const toStderr = { stdio: ["ignore", 2, 2] };
// .NET writes the commit into every assembly, so each commit would compile all of them again, and change what
// `declarations` reads. Every command that compiles needs the same setting, or they undo each other's work.
// Context7: /dotnet/docs, "IncludeSourceRevisionInInformationalVersion"
const build = { IncludeSourceRevisionInInformationalVersion: "false" };
/** A command whose own output is the message. */
async function run(file, args, options = {}) {
  const { code, error } = await start(file, args, {
    cwd: repo,
    stdio: "inherit",
    env: { ...process.env, ...build },
    ...options,
  }).ended;
  if (error) throw new Failure(`${file}: ${error.message}`);
  if (code !== 0) throw new Failure(`\`${[file, ...args].join(" ")}\` failed.`);
}

// Godot

function onPath(name) {
  for (const folder of (process.env.PATH ?? "").split(delimiter)) {
    const file = join(folder, name);
    try {
      accessSync(file, constants.X_OK);
      return file;
    } catch {
      // The next folder.
    }
  }
  throw new Failure(`${name} isn't installed. Run \`mise run setup\`.`);
}

let versionText;
/** Such as 4.8.stable.mono.official.6b1d9928d. */
export function version() {
  versionText ??= spawnSync(onPath("godot"), ["--version"], {
    encoding: "utf8",
  }).stdout.trim();
  return versionText;
}

/** Godot rewrites a project of another minor version when it opens it, so nothing opens one unasked. */
function checkVersion() {
  const file = join(project, "project.godot");
  if (!existsSync(file)) {
    throw new Failure(
      `${here(file)} doesn't exist. Answer \`godot_root\` with the folder that has project.godot.`,
    );
  }
  const features =
    /^config\/features=PackedStringArray\((.*)\)/m.exec(
      readFileSync(file, "utf8"),
    )?.[1] ?? "";
  const wants = /"(\d+\.\d+)"/.exec(features)?.[1];
  const has = /^\d+\.\d+/.exec(version())?.[0];
  if (wants && wants !== has) {
    throw new Failure(
      `${here(file)} is for Godot ${wants}, and this repository pins ${has}. To pin its version, run\n` +
        `  mise exec pipx:copier -- copier update --defaults --data godot_version=${wants}-stable\n` +
        `with the newest patch of ${wants}. To move the project to ${has}, change "${wants}" to "${has}" in config/features.`,
    );
  }
  const variant = version().includes(".mono.");
  if (dotnet !== variant) {
    throw new Failure(
      dotnet
        ? `${here(project)}/${csproj()} needs Godot's .NET build. Answer \`godot\` with dotnet.`
        : `This is Godot's .NET build, and ${here(project)} has no .csproj. Answer \`godot\` with gdscript, or create the C# solution.`,
    );
  }
}

const userData = () =>
  mac
    ? join(homedir(), "Library/Application Support")
    : process.env.XDG_DATA_HOME || join(homedir(), ".local/share");
const userConfig = () =>
  mac ? userData() : process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
const godotFolder = mac ? "Godot" : "godot";
const templates = () =>
  join(
    userData(),
    godotFolder,
    "export_templates",
    version().split(".official")[0],
  );

/**
 * The variables that give Godot folders of its own. `editor` keeps them, for the editor and what works like it. Any
 * other name starts empty, so that no run sees another's saves, unless the caller asks to `keep` what is there.
 */
function stateFolders(name, keep = false) {
  const home = join(artifacts, "state", name);
  if (name !== "editor" && !keep)
    rmSync(home, { recursive: true, force: true });
  const data = mac
    ? join(home, "Library/Application Support")
    : join(home, "data");
  const config = mac ? data : join(home, "config");
  if (!existsSync(home)) {
    artifact("state", name);
    mkdirSync(join(data, godotFolder), { recursive: true });
    mkdirSync(join(config, godotFolder), { recursive: true });
    if (name === "editor") {
      // A person's own theme, shortcuts and external editor.
      const settings = join(userConfig(), godotFolder);
      for (const file of existsSync(settings) ? readdirSync(settings) : []) {
        if (/^editor_settings-.*\.tres$/.test(file))
          copyFileSync(join(settings, file), join(config, godotFolder, file));
      }
    }
    symlinkSync(
      dirname(templates()),
      join(data, godotFolder, "export_templates"),
    );
  }
  if (!mac) {
    return {
      XDG_DATA_HOME: data,
      XDG_CONFIG_HOME: config,
      XDG_CACHE_HOME: join(home, "cache"),
    };
  }
  // Godot on macOS follows HOME alone, and .NET keeps its packages there too.
  const real = homedir();
  return {
    HOME: home,
    DOTNET_CLI_HOME: process.env.DOTNET_CLI_HOME ?? real,
    NUGET_PACKAGES: process.env.NUGET_PACKAGES ?? join(real, ".nuget/packages"),
  };
}

const stateEnvironment = (name, keep) => ({
  ...process.env,
  ...stateFolders(name, keep),
});

// Every kind of error Godot prints: ERROR, SCRIPT ERROR, USER ERROR, SHADER ERROR.
const isError = (text) => /^(?:[A-Z]+ )*ERROR: /.test(text);
const isProgress = (text) =>
  /^\[ *(?:\d+%|DONE) *\] /.test(text) || text === "";

// A fallback for a Godot that hangs, such as in an endless loop: nothing but its exit says that it's done. Importing the
// fixtures of repo-template takes 10 seconds (December 2026), and a large project's first import many minutes.
const patience = 1800;

/**
 * Runs Godot to its end. Returns its exit code or signal, and each error with the lines that belong to it. `onLine` sees
 * every line first, and shows it by returning true. `limit` is in seconds; 0 is for a game that a person ends.
 */
export async function godot(
  args,
  {
    state = "editor",
    keep,
    name = command,
    onLine,
    environment = {},
    limit = patience,
    header = false,
  } = {},
) {
  if (limit) limit = Number(process.env.GODOT_TIME_LIMIT || limit);
  const log = join(artifact("logs"), `${name}.log`);
  writeFileSync(log, "");
  const errors = [];
  let open = false;
  let rest = "";
  const read = (text) => {
    appendFileSync(log, `${text}\n`);
    if (isError(text)) {
      errors.push([text]);
      open = true;
    } else if (open && /^\s+\S/.test(text)) errors.at(-1).push(text);
    else open = false;
    if (onLine ? onLine(text, errors) : !isProgress(text)) console.log(text);
  };
  // One pipe for both of Godot's streams, so that each error stays behind what led to it.
  const child = startGodot(
    "/bin/sh",
    [
      "-c",
      'exec "$@" 2>&1',
      "sh",
      onPath("godot"),
      ...(header ? [] : ["--no-header"]),
      "--path",
      project,
      ...args,
    ],
    { ...stateEnvironment(state, keep), ...environment },
    ["ignore", "pipe", "inherit"],
  );
  let stopped;
  const timer =
    limit &&
    setTimeout(() => {
      stopped = stopGodot("SIGKILL");
    }, limit * 1000);
  child.stdout.setEncoding("utf8");
  for await (const chunk of child.stdout) {
    const lines = (rest + chunk).split(/\r?\n/);
    rest = lines.pop();
    for (const text of lines) read(stripVTControlCharacters(text));
  }
  if (rest) read(rest);
  const { code, signal } = await child.ended;
  clearTimeout(timer);
  await stopped;
  return { code, signal, errors, expired: stopped !== undefined, limit, log };
}

/** Fails on what Godot reported, whatever its exit code is. */
function verify({ code, signal, errors, expired, limit, log }, what) {
  if (!code && !signal && !expired && errors.length === 0) return;
  const reason = expired
    ? `ran longer than ${limit} seconds and was stopped; GODOT_TIME_LIMIT sets another limit.`
    : errors.length > 0
      ? `reported ${errors.length === 1 ? "an error:" : `${errors.length} errors, the first of them:`}\n${errors[0].join("\n")}`
      : `ended with ${signal ?? `exit code ${code}`}.`;
  throw new Failure(`${what} ${reason}\nThe log is ${here(log)}.`);
}

// Setup

/** Git LFS, where the project keeps files in it. */
async function lfs() {
  const [tool] = extra;
  const attributes = files(".gitattributes", "*/.gitattributes");
  if (
    !attributes.some((file) =>
      /^[^#\n]*\bfilter=lfs\b/m.test(readFileSync(join(repo, file), "utf8")),
    )
  )
    return;
  // Through mise, because a bare `git-lfs` is missing in a shell without mise's PATH: a checkout would fail there.
  // `--no-config` works in a worktree that mise doesn't trust yet.
  // Context7: /jdx/mise, "exec"
  const bin = ["mise", "--no-config", "exec", tool, "--", "git-lfs"];
  const git = (...args) =>
    spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  if (git("rev-parse", "--git-dir").status !== 0) return; // an image build has no repository
  const [scope] = git(
    "config",
    "--show-scope",
    "filter.lfs.process",
  ).stdout.split("\t");
  // A person's own `git lfs install` is in their global config. It brings its own hooks, and its git-lfs is on the PATH.
  // A filter in this repository's config comes from a setup, and one that names a bare `git-lfs` stops every Git command.
  // Context7: /git/git, "config --show-scope"
  if (!["global", "system"].includes(scope)) {
    git(
      "config",
      "--local",
      "filter.lfs.clean",
      `${bin.join(" ")} clean -- %f`,
    );
    git(
      "config",
      "--local",
      "filter.lfs.smudge",
      `${bin.join(" ")} smudge -- %f`,
    );
    git(
      "config",
      "--local",
      "filter.lfs.process",
      `${bin.join(" ")} filter-process`,
    );
    git("config", "--local", "filter.lfs.required", "true");
    const folder = git(
      "rev-parse",
      "--path-format=absolute",
      "--git-path",
      "hooks",
    ).stdout.trim();
    for (const hook of [
      "pre-push",
      "post-checkout",
      "post-commit",
      "post-merge",
    ])
      lfsHook(join(folder, hook), hook, bin);
  }
  if (pointers().length === 0) return;
  // CI's checkout keeps no login, and the runner gives each step a token for its own server. GH_TOKEN is GitHub's alone.
  // The shell reads the token, so that no process shows it.
  // Context7: /git/git, "gitcredentials custom helpers"
  const { GITHUB_SERVER_URL, GITHUB_TOKEN, GH_TOKEN } = process.env;
  const [server, token] =
    GITHUB_SERVER_URL && GITHUB_TOKEN
      ? [new URL(GITHUB_SERVER_URL).origin, "GITHUB_TOKEN"]
      : ["https://github.com", GH_TOKEN && "GH_TOKEN"];
  const helper = `credential.${server}.helper=`;
  const login = token
    ? [
        "-c",
        helper,
        "-c",
        `${helper}!f() { echo username=x-access-token; echo "password=$${token}"; }; f`,
      ]
    : [];
  const prompt = process.stdin.isTTY ? {} : { GIT_TERMINAL_PROMPT: "0" };
  // The repository's other files, such as art for its documents, are the project's own to download.
  // Context7: /git-lfs/git-lfs, "git-lfs-pull include and exclude"
  const only = ["--include", root === "." ? "" : `${root}/**`, "--exclude", ""];
  const pull = start(
    bin[0],
    [
      ...bin.slice(1, 5),
      "git",
      ...login,
      "-c",
      "lfs.transfer.maxretries=1",
      "lfs",
      "pull",
      ...only,
    ],
    {
      cwd: repo,
      env: { ...process.env, ...prompt },
      ...toStderr,
    },
  );
  if ((await pull.ended).code !== 0)
    console.error("Git LFS can't download the project's files here.");
}
/**
 * One of Git LFS's own hooks. Git LFS writes them the first time that it runs, and those fail without a `git-lfs` on the
 * PATH: a push stops. It leaves a hook that is there. In lefthook's pre-push, scripts/pre-push/lfs.sh does the same.
 * Context7: /git-lfs/git-lfs, "hooks install"
 */
function lfsHook(file, hook, bin) {
  const text = `#!/bin/sh\n# From scripts/godot.mjs: Git LFS, at the version that the project pins.\nexec ${bin.join(" ")} ${hook} "$@"\n`;
  const old = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (old === text || old.includes("lefthook")) return;
  if (
    old &&
    !old.includes("command -v git-lfs") &&
    !old.includes("# From scripts/godot.mjs")
  ) {
    console.error(
      `${file} is your own. Add this line to it:\n  ${bin.join(" ")} ${hook} "$@"`,
    );
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, { mode: 0o755 });
}
/** The files of the Godot project that Git LFS hasn't downloaded, or only those among them that Godot imports. */
function pointers({ imported = false } = {}) {
  const all = files(root);
  const ignored = imported
    ? all
        .filter((file) => basename(file) === ".gdignore")
        .map((file) => join(dirname(file), "/"))
    : [];
  return all.filter((file) => {
    if (ignored.some((folder) => file.startsWith(folder))) return false;
    const path = join(repo, file);
    const info = statSync(path); // a submodule or a linked folder is one path here
    if (!info.isFile() || info.size > 1024) return false;
    return readFileSync(path, "utf8").startsWith(
      "version https://git-lfs.github.com/spec/",
    );
  });
}

/** What each platform's release build needs: the `platform` of its preset, its export template and the end of its file name. */
const platforms = {
  linux: {
    label: "Linux x86_64",
    preset: /^Linux(\/X11)?$/,
    template: "linux_release.x86_64",
    ending: "x86_64",
  },
  windows: {
    label: "Windows x86_64",
    preset: /^Windows Desktop$/,
    template: "windows_release_x86_64.exe",
    ending: "exe",
  },
  macos: {
    label: "macOS",
    preset: /^macOS$/,
    template: "macos.zip",
    ending: "zip",
  }, // both architectures, debug and release
};
/** The platform that the command names, or this machine's. */
function platformName() {
  const name =
    extra[0] ??
    { darwin: "macos", win32: "windows" }[process.platform] ??
    "linux";
  if (!Object.hasOwn(platforms, name))
    throw new Failure(
      `There is no platform ${name}. Name one of: ${Object.keys(platforms).join(", ")}.`,
    );
  return name;
}

/**
 * Gets the export templates that aren't there yet, from the archive of every platform's (1.3 GB). It's a zip, so three
 * small reads find the files, and one for each gets it: 30 MB for Linux, 37 for Windows and 119 for macOS. The archive's
 * own checksum of a file covers its download.
 * PKWARE's APPNOTE.TXT, 4.3.7, 4.3.12 and 4.3.16, has the layouts.
 */
async function getTemplates(...names) {
  const missing = new Set(
    names.filter((name) => !existsSync(join(templates(), name))),
  );
  if (missing.size === 0) return;
  const [, number, status, variant] =
    /^([\d.]+)\.([a-z]+\d*)(?:\.(mono))?/.exec(version());
  const archive = `Godot_v${number}-${status}_${variant ? "mono_" : ""}export_templates.tpz`;
  let url = `https://github.com/godotengine/godot/releases/download/${number}-${status}/${archive}`;
  // The runners' download cache, which mise's own downloads use too.
  for (const [from, to] of Object.entries(
    JSON.parse(process.env.MISE_URL_REPLACEMENTS || "{}"),
  )) {
    const next = from.startsWith("regex:")
      ? url.replace(new RegExp(from.slice(6)), to)
      : url.replace(from, to);
    if (next !== url) {
      url = next;
      break;
    }
  }
  const head = await fetch(url, { method: "HEAD" });
  if (!head.ok) throw new Failure(`${url}: ${head.status} ${head.statusText}`);
  const size = Number(head.headers.get("content-length"));
  const read = async (from, length) => {
    const to = Math.min(from + length, size) - 1;
    const response = await fetch(url, {
      headers: { range: `bytes=${from}-${to}` },
    });
    if (response.status !== 206)
      throw new Failure(
        `${url}: ${response.status} for bytes ${from} to ${to}`,
      );
    return Buffer.from(await response.arrayBuffer());
  };
  const tail = await read(Math.max(0, size - 65557), 65557);
  const end = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  const directory = await read(
    tail.readUInt32LE(end + 16),
    tail.readUInt32LE(end + 12),
  );
  for (let at = 0; at < directory.length && missing.size > 0; ) {
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map(
      (offset) => directory.readUInt16LE(at + offset),
    );
    const name = directory
      .toString("utf8", at + 46, at + 46 + nameLength)
      .replace("templates/", "");
    if (missing.delete(name)) {
      const [sum, packed, offset] = [16, 20, 42].map((field) =>
        directory.readUInt32LE(at + field),
      );
      const local = await read(offset, 30);
      const data = await read(
        offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28),
        packed,
      );
      const template =
        directory.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data);
      if (crc32(template) !== sum)
        throw new Failure(`${archive}: the checksum of ${name} is wrong`);
      mkdirSync(templates(), { recursive: true });
      // Whole or not at all, because every worktree reads it.
      const file = join(templates(), name);
      writeFileSync(`${file}.${process.pid}`, template);
      chmodSync(`${file}.${process.pid}`, 0o755);
      renameSync(`${file}.${process.pid}`, file);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  if (missing.size > 0)
    throw new Failure(`${archive} has no ${[...missing].join(", ")}`);
}

const solutions = () => files("*.sln", "*.slnx");
const testProjects = () =>
  files("*.csproj").filter((file) =>
    /IsTestProject>\s*true|Microsoft\.NET\.Test\.Sdk|Microsoft\.Testing\.|xunit|nunit|MSTest|TUnit/i.test(
      readFileSync(join(repo, file), "utf8"),
    ),
  );

/** The solutions that have the project. */
const solutionsWith = (file) =>
  solutions().filter((solution) =>
    readFileSync(join(repo, solution), "utf8")
      .replaceAll("\\", "/")
      .includes(`"${relative(dirname(solution), file)}"`),
  );
/** Each solution, and the Godot project and the test projects that no solution has. */
const everyProject = () => [
  ...solutions(),
  ...new Set(
    [here(join(project, csproj())), ...testProjects()].filter(
      (file) => solutionsWith(file).length === 0,
    ),
  ),
];

/** The NuGet packages of the whole repository. */
async function restore() {
  ignoreCaches();
  for (const file of everyProject())
    await run("dotnet", ["restore", file], toStderr);
}

// Checks

/** Compiles the C# of the game. It reports on stderr: a task that needs it can print JSON. */
async function compile() {
  if (!dotnet) return; // The import says what is missing.
  ignoreCaches();
  await run(
    "dotnet",
    [
      "build",
      here(join(project, csproj())),
      "--no-restore",
      "--nologo",
      "-v",
      "quiet",
    ],
    toStderr,
  );
  writeFileSync(join(project, ".godot/compile.stamp"), "");
}

/**
 * What an import depends on, by file: a new import is needed when one of these differs. Of a C# file, Godot records the
 * path and any global class, so an edit inside one alone needs none.
 */
function importInputs() {
  const inputs = new Map([
    ["godot", version()],
    ["scripts/godot.mjs", state(fileURLToPath(import.meta.url))],
  ]);
  const code = [];
  let plugin = false; // an editor plugin in C# runs in the import, and can do anything there
  const seen = new Set();
  const walk = (folder) => {
    const real = realpathSync(folder);
    if (seen.has(real)) {
      inputs.set(here(folder), "link"); // what is in it is there under its other name
      return;
    }
    seen.add(real);
    const names = readdirSync(folder).sort();
    if (names.includes(".gdignore")) {
      inputs.set(join(here(folder), ".gdignore"), "");
      return;
    }
    for (const name of names) {
      // What the task's `sources` leave out too. Godot doesn't look at a name with a dot in front.
      if (
        name.startsWith(".") ||
        name.endsWith(".md") ||
        name === "bin" ||
        name === "obj"
      )
        continue;
      const path = join(folder, name);
      const info = statSync(path, { throwIfNoEntry: false });
      if (info?.isDirectory()) walk(path);
      else if (info && name.endsWith(".cs")) {
        code.push(path);
        inputs.set(here(path), "");
      } else if (info) {
        inputs.set(here(path), state(path, info));
        plugin ||=
          name === "plugin.cfg" &&
          /^script=".*\.cs"/m.test(readFileSync(path, "utf8"));
      }
    }
  };
  walk(project);
  if (plugin)
    for (const file of allCode(code)) inputs.set(here(file), state(file));
  else if (
    code.some((file) => readFileSync(file, "utf8").includes("GlobalClass"))
  ) {
    for (const [path, value] of declarations(code)) inputs.set(path, value);
  }
  return inputs;
}
const state = (path, info = statSync(path)) => `${info.size} ${info.mtimeMs}`;
const allCode = (code) =>
  new Set([...code, ...files("*.cs").map((file) => join(repo, file))]);
/**
 * What the C# declares: Godot records the name, base and icon of a global class, and any of them can come from another
 * file. The compiler writes the declarations, without the methods' code, to a reference assembly of each project. Where
 * that is missing, every edit counts.
 * Context7: /dotnet/roslyn, "reference assemblies refout"
 */
function declarations(code) {
  const game = here(join(project, csproj()));
  const tests = testProjects();
  const found = new Map();
  for (const file of new Set([
    game,
    ...files("*.csproj").filter((name) => !tests.includes(name)),
  ])) {
    const folder =
      file === game
        ? join(project, ".godot/mono/temp/obj/Debug")
        : join(repo, dirname(file), "obj/Debug");
    const assemblies = existsSync(folder)
      ? readdirSync(folder, { recursive: true }).filter((name) =>
          /(^|[\\/])ref[\\/][^\\/]+\.dll$/.test(name),
        )
      : [];
    if (assemblies.length === 0)
      return [...allCode(code)].map((path) => [here(path), state(path)]);
    for (const name of assemblies) {
      const path = join(folder, name);
      found.set(
        here(path),
        createHash("sha256").update(readFileSync(path)).digest("hex"),
      );
    }
  }
  return found;
}
const record = (inputs) =>
  [...inputs]
    .map(([path, value]) => `${path}\t${value}\n`)
    .sort()
    .join("");

/** Imports every resource. It reports on stderr, like `compile`. */
async function importProject() {
  console.log = console.error;
  checkVersion();
  ignoreCaches();
  linkGodot();
  // The stamp says that the last import finished, and in C# what it read.
  const stamp = join(project, ".godot/import.stamp");
  const last = existsSync(stamp) ? readFileSync(stamp, "utf8") : "";
  rmSync(stamp, { force: true });
  const inputs = dotnet ? importInputs() : new Map();
  if (dotnet && last === record(inputs)) {
    writeFileSync(stamp, last);
    console.error("Nothing that Godot imports changed.");
    return;
  }
  const missing = pointers({ imported: true });
  if (missing.length > 0) {
    console.error(
      `Not imported: ${missing.length} files are Git LFS pointers, such as ${missing[0]}. Run \`mise run setup:lfs\`.`,
    );
    return;
  }
  let result = await godot(["--headless", "--import"]);
  // The .NET build of 4.8 sometimes aborts while it shuts down, with the import done: 1 of 14 runs on 2026-12-25. A
  // second import then finds nothing to do, and shows whether the first one was complete.
  if (result.signal || result.code === 134)
    result = await godot(["--headless", "--import"]);
  verify(result, "The import");
  if (dotnet) {
    // Godot wrote these itself. Any other file that changed meanwhile keeps its old state, and is imported next time.
    const own = (path) => /\.(import|uid)$/.test(path);
    for (const path of inputs.keys()) if (own(path)) inputs.delete(path);
    for (const [path, value] of importInputs())
      if (own(path)) inputs.set(path, value);
  }
  writeFileSync(stamp, record(inputs));
}
/** Godot's folder holds its caches, the compiled C# and the export credentials, whatever the .gitignore says. */
function ignoreCaches() {
  mkdirSync(join(project, ".godot"), { recursive: true });
  writeFileSync(join(project, ".godot/.gitignore"), "*\n");
}
function linkGodot() {
  const file = join(artifact("bin"), "godot");
  rmSync(file, { force: true });
  if (dotnet) {
    symlinkSync(onPath("godot"), file);
    if (mac) {
      // Godot looks for its .NET assemblies from the path it was started with, and macOS leaves the link in that path.
      const assemblies = join(dirname(file), "GodotSharp");
      rmSync(assemblies, { force: true });
      symlinkSync(
        join(dirname(onPath("godot")), "../Resources/GodotSharp"),
        assemblies,
      );
    }
    return;
  }
  const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  const state = Object.entries(stateFolders("editor")).map(
    ([name, value]) => `export ${name}=${quote(value)}\n`,
  );
  writeFileSync(
    file,
    `#!/bin/sh\n${state.join("")}exec ${quote(onPath("godot"))} "$@"\n`,
    { mode: 0o755 },
  );
}
export function requireImport() {
  if (existsSync(join(project, ".godot/import.stamp"))) return;
  throw new Failure(
    "The project isn't imported. Run `mise run build`, and see why it didn't finish.",
  );
}

/** Runs a script of scripts/godot/, which prints `##<what>` before each step. Returns the steps that passed and failed. */
async function steps(script, ...args) {
  requireImport();
  const passed = [];
  const failed = [];
  let step;
  let seen = 0;
  const close = (errors) => {
    if (!step) return;
    if (errors.length > seen) {
      failed.push(step);
      console.log(`FAIL  ${step}`);
      for (const error of errors.slice(seen))
        console.log(`      ${error.join("\n      ")}`);
    } else {
      passed.push(step);
      if (step.includes("::")) console.log(`ok    ${step}`);
    }
    seen = errors.length;
    step = undefined;
  };
  const result = await godot(
    ["--headless", "--script", join(engine, script), "--", ...args],
    {
      state: command,
      onLine: (text, errors) => {
        if (!text.startsWith("##"))
          return (
            !isError(text) &&
            !/^\s+(at:|\[\d+\]|GDScript backtrace|C# backtrace)/.test(text)
          );
        close(errors);
        step = text.slice(2);
        return false;
      },
    },
  );
  close(result.errors);
  return { result, passed, failed };
}

/** Every script, scene and resource of the project loads, with what it refers to. */
async function load() {
  const { result, passed, failed } = await steps("load.gd");
  if (failed.length > 0)
    throw new Failure(
      `${failed.length} of ${passed.length + failed.length} files don't load.`,
    );
  verify(result, "Loading the project");
  console.log(`${passed.length} files load.`);
}

/** All tests, or those of a folder, a file or, in GDScript, a function: `<file>::<function>`. */
async function test() {
  const [target] = extra;
  const [path, name] = target?.split("::") ?? [];
  if (target && !existsSync(join(repo, path)))
    throw new Failure(`${path} doesn't exist.`);
  const inside = (file, folder) =>
    file === folder || folder === "." || file.startsWith(`${folder}/`);
  if (!dotnet) {
    const place = target && relative(project, join(repo, path));
    const { result, passed, failed } = await steps(
      "test.gd",
      ...(target ? [`res://${place}`, name ?? ""] : []),
    );
    if (failed.length > 0) throw new Failure(`Failed: ${failed.join(", ")}`);
    verify(result, "The test run");
    const tests = passed.filter((step) => step.includes("::"));
    if (tests.length === 0 && target)
      throw new Failure(`There is no test in ${target}.`);
    if (tests.length === 0) {
      throw new Failure(
        `There are no tests: add ${join(root, "tests/test_<name>.gd")} with a function \`test_<what>\`.`,
      );
    }
    console.log(
      `${tests.length} ${tests.length === 1 ? "test" : "tests"} passed.`,
    );
    return;
  }
  if (name)
    throw new Failure(
      "Name a folder or a test project. For one test, run `mise exec -- dotnet test` with your runner's filter.",
    );
  const chosen = target && here(join(repo, path));
  const projects = testProjects().filter(
    (file) =>
      !target || inside(dirname(file), chosen) || inside(chosen, dirname(file)),
  );
  if (projects.length === 0 && target)
    throw new Failure(`There is no test project in ${target}.`);
  if (projects.length === 0)
    throw new Failure(
      "There are no tests: add a .NET test project, such as `dotnet new xunit3`.",
    );
  // Each in its own folder and without a path, which both of .NET's test runners understand. setup:deps restored
  // them, unless somebody deleted what that left.
  // Context7: /dotnet/docs, "dotnet test --no-restore"
  for (const file of projects) {
    const cwd = join(repo, dirname(file));
    await run(
      "dotnet",
      [
        "test",
        ...(existsSync(join(cwd, "obj/project.assets.json"))
          ? ["--no-restore"]
          : []),
      ],
      { cwd },
    );
  }
}

/** The main scene starts. `--quit` ends Godot after its first frame, which comes after every `_ready`. */
async function smoke() {
  requireImport();
  verify(
    await godot(["--headless", "--quit"], { state: "smoke" }),
    "The main scene",
  );
  console.log("The main scene starts.");
}

/**
 * Exports a build. Godot can crash after that, while it quits: .NET collects garbage then, and frees an object that Godot
 * has already let go of, so Godot 4.8 aborts in its C# module. The build is complete by then, so such a crash doesn't count.
 * Every other error does, whenever it comes. The crash is of the family of https://github.com/godotengine/godot/issues/89188.
 */
async function exportBuild(preset, file, environment) {
  let saved = Infinity; // the number of errors before the build was saved
  const onLine = (text, errors) => {
    if (text === "[ DONE ] savepack") saved = errors.length;
    return !isProgress(text);
  };
  const result = await godot(["--headless", "--export-release", preset, file], {
    environment,
    onLine,
  });
  const late = result.errors.slice(saved);
  const inModule = (error) =>
    error.some((text) => text.includes("(modules/mono/csharp_script.cpp:"));
  if (late.length === 0 || !late.every(inModule)) return result;
  console.log(
    "Godot crashed while it quit. The build was complete by then, so the export counts.",
  );
  return {
    ...result,
    code: 0,
    signal: null,
    errors: result.errors.slice(0, saved),
  };
}

/** A release build of one platform, with the project's own preset. Linux and macOS can each export for all three. */
async function exportRelease() {
  checkVersion();
  requireImport();
  const platform = platformName();
  const { label, preset, template, ending } = platforms[platform];
  const presets = join(project, "export_presets.cfg");
  const text = existsSync(presets) ? readFileSync(presets, "utf8") : "";
  const found = text
    .split(/^\[preset\.\d+\]$/m)
    .slice(1)
    .map((block) => ({
      name: /^name="(.*)"$/m.exec(block)?.[1],
      fits:
        preset.test(/^platform="(.*)"$/m.exec(block)?.[1]) &&
        (platform === "macos" ||
          !/^binary_format\/architecture="(?!x86_64")/m.test(block)),
      runnable: /^runnable=true$/m.test(block),
    }))
    .filter((candidate) => candidate.fits)
    .sort((a, b) => Number(b.runnable) - Number(a.runnable))[0];
  if (!found)
    throw new Failure(
      `${here(presets)} has no preset for ${label}. Add one in the editor, in Project > Export.`,
    );
  await getTemplates(template);
  rmSync(join(artifacts, "export", platform), { recursive: true, force: true });
  const name =
    /^config\/name="(.*)"$/m.exec(
      readFileSync(join(project, "project.godot"), "utf8"),
    )?.[1] ?? "game";
  const file = join(
    artifact("export", platform),
    `${name.replaceAll(/[^\w-]+/g, "-").toLowerCase() || "game"}.${ending}`,
  );
  // release-please writes this file for each release. No check has it in its `sources`: every release would run them all.
  const manifest = join(repo, ".release-please-manifest.json");
  const version =
    existsSync(manifest) && JSON.parse(readFileSync(manifest, "utf8"))["."];
  // MSBuild has each variable of the environment as a property, so a .csproj can read this one.
  // Context7: /dotnet/docs, "environment variables MSBuild properties"
  const environment = version ? { GAME_VERSION: version } : {};
  verify(await exportBuild(found.name, file, environment), "The export");
  if (!existsSync(file)) throw new Failure(`Godot wrote no ${here(file)}.`);
  console.log(
    `Exported ${here(file)} with the preset ${found.name}${version ? `, version ${version}` : ""}.`,
  );
}

/** `dotnet format` over the project's own C#. */
async function format() {
  for (const file of everyProject()) {
    await run("dotnet", [
      "format",
      file,
      "--no-restore",
      "--exclude",
      join(root, "addons/"),
      ...extra,
    ]);
  }
}

// The game, the editor, and what editors and debuggers talk to

export function requireDisplay(instead) {
  if (mac || process.env.DISPLAY || process.env.WAYLAND_DISPLAY) return;
  throw new Failure(
    `\`mise run ${command}\` opens a window, and there is no display here. ${instead}`,
  );
}
async function freePort() {
  const server = net.createServer();
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}
async function open(args) {
  requireDisplay("`mise run smoke` needs none.");
  requireImport();
  const inherit = ["inherit", "inherit", "inherit"];
  const child = startGodot(
    onPath("godot"),
    ["--path", project, ...args, ...extra],
    stateEnvironment("editor"),
    inherit,
  );
  const { code } = await child.ended;
  process.exitCode = code;
}
async function editor() {
  const [lsp, dap, debug] = [
    await freePort(),
    await freePort(),
    await freePort(),
  ];
  console.log(
    `Language server: 127.0.0.1:${lsp}. Debug adapter: 127.0.0.1:${dap}.`,
  );
  await open(["--editor", ...ports(lsp, dap, debug)]);
}
const ports = (lsp, dap, debug) => [
  "--lsp-port",
  `${lsp}`,
  "--dap-port",
  `${dap}`,
  "--debug-server",
  `tcp://127.0.0.1:${debug}`,
];

/** This process's stdin and stdout carry the protocol, so nothing else may print there. */
async function serve(kind) {
  console.log = console.error;
  if (!existsSync(join(project, ".godot/import.stamp"))) {
    // From a fresh checkout. What the task prints would end up in the protocol.
    await run("mise", ["run", "build"], toStderr);
  }
  if (dotnet) {
    // csharp-ls loads the only solution that it finds, which can be the one without the game. Of those with it, the
    // largest has the most to navigate.
    const [solution] = solutionsWith(here(join(project, csproj()))).sort(
      (a, b) => statSync(join(repo, b)).size - statSync(join(repo, a)).size,
    );
    const [file, ...args] =
      kind === "dap"
        ? ["netcoredbg", "--interpreter=vscode"]
        : ["csharp-ls", ...(solution ? ["--solution", solution] : [])];
    const child = startGodot(onPath(file), args, stateEnvironment("editor"), [
      "inherit",
      "inherit",
      "inherit",
    ]);
    process.exitCode = (await child.ended).code;
    return;
  }
  // The language server and the debug adapter are in the editor, which needs no display for them.
  const [lsp, dap, debug] = [
    await freePort(),
    await freePort(),
    await freePort(),
  ];
  const args = [
    "--headless",
    "--path",
    project,
    "--editor",
    ...ports(lsp, dap, debug),
  ];
  const child = startGodot(onPath("godot"), args, stateEnvironment("editor"), [
    "ignore",
    2,
    2,
  ]);
  let running = true;
  child.ended.then(() => {
    running = false;
  });
  // Godot doesn't say when it listens, so this asks until it does or has ended.
  let socket;
  while (running && !socket) {
    socket = await new Promise((done) => {
      const attempt = net.connect(kind === "lsp" ? lsp : dap, "127.0.0.1");
      attempt.once("connect", () => done(attempt));
      attempt.once("error", () => setTimeout(done, 100));
    });
  }
  if (!socket) throw new Failure("Godot's editor ended before it listened.");
  process.stdin.pipe(socket);
  socket.pipe(process.stdout);
  await Promise.race([
    child.ended,
    ...[process.stdin, socket].flatMap((stream) =>
      ["end", "close", "error"].map(
        (event) => new Promise((done) => stream.once(event, done)),
      ),
    ),
  ]);
  await stopGodot();
  await child.ended;
  process.exit();
}

const commands = {
  lfs,
  restore,
  compile,
  import: importProject,
  templates: () => getTemplates(platforms[platformName()].template),
  load,
  test,
  smoke,
  export: exportRelease,
  format,
  dev: () => open([]),
  editor,
  lsp: () => serve("lsp"),
  dap: () => serve("dap"),
};

/** Runs the command of this process. A failure that the user can act on is its message alone. */
export async function main(known, usage) {
  try {
    if (!Object.hasOwn(known, command))
      throw new Failure(
        `usage: ${usage.replace("<command>", Object.keys(known).join("|"))}`,
      );
    await known[command]();
  } catch (error) {
    if (!(error instanceof Failure)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
// scripts/playtest.mjs imports this file.
if (import.meta.main)
  await main(commands, "node scripts/godot.mjs <command> --root <folder>");
