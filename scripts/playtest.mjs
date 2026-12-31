#!/usr/bin/env node
// What the playtest tasks run (.config/mise/conf.d/with-godot.toml): it starts one scene of the Godot project in a
// clean state, has scripts/godot/playtest.gd drive it, and records the run.
//
//   node scripts/playtest.mjs <command> --root <folder of project.godot> [-- argument...]
//
// Each run writes .artifacts/godot/runs/<command>/<name>/, which Git ignores: run.json, godot.log, and frame.png when
// the run draws. A scenario is <root>/tests/scenarios/<name>.json, and a reference frame is in <root>/tests/baselines/.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  artifact,
  command,
  extra,
  Failure,
  godot,
  main,
  project,
  repo,
  requireDisplay,
  requireImport,
  start,
  version,
} from "./godot.mjs";

const here = (path) => relative(repo, path) || ".";
const scenarios = join(project, "tests/scenarios");
const baselines = join(project, "tests/baselines");
const FPS = 60; // simulated: a run doesn't wait for the clock, so the same tick is the same moment on every machine
const VIEWPORT = [1280, 720];
const TICKS = 60;
const SHARE = 0.001; // of the pixels
// A fallback for a game that hangs: nothing but its end says that it's done. The fixtures of repo-template take 1 to 4
// seconds (December 2026); GODOT_TIME_LIMIT gives a large scene longer.
const LIMIT = 300;

const options = {
  "if-any": { type: "boolean", default: false }, // for CI: a project without a scenario has nothing to play yet
  json: { type: "boolean", default: false },
  headless: { type: "boolean", default: false },
  seed: { type: "string" },
  ticks: { type: "string" },
  node: { type: "string", default: "." },
  depth: { type: "string", default: "4" },
  properties: { type: "string", default: "" },
};
let flags;
let names;
let given; // the options on the command line, without the defaults
try {
  ({
    values: flags,
    positionals: names,
    tokens: given,
  } = parseArgs({
    args: extra,
    allowPositionals: true,
    options,
    tokens: true,
  }));
  given = given.filter(({ kind }) => kind === "option");
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
const say = flags.json ? console.error : console.log;
const number = (text, what) => {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 0)
    throw new Failure(`${what} is ${text}, and has to be a whole number.`);
  return value;
};

function scenarioNames() {
  if (!existsSync(scenarios)) return [];
  return readdirSync(scenarios)
    .filter((file) => file.endsWith(".json"))
    .map((file) => basename(file, ".json"))
    .sort();
}
function scenes() {
  const list = spawnSync(
    "git",
    [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      "*.tscn",
      "*.scn",
    ],
    {
      cwd: project,
      encoding: "utf8",
    },
  ).stdout.split("\0");
  return list.filter(
    (file) =>
      file && !file.includes("addons/") && existsSync(join(project, file)),
  );
}
function mainScene() {
  const setting = /^run\/main_scene="(.*)"$/m.exec(
    readFileSync(join(project, "project.godot"), "utf8"),
  )?.[1];
  if (!setting)
    throw new Failure("The project has no main scene. Name a scene.");
  return { name: "main-scene", scene: setting };
}
/** A scenario, or else a scene: by its path, or by its name when only one has it. */
function target(name, kinds = ["scenario", "scene"]) {
  if (name === undefined) return mainScene();
  const file = join(scenarios, `${name}.json`);
  if (kinds.includes("scenario") && scenarioNames().includes(name))
    return { name, ...read(file) };
  if (kinds.includes("scene")) {
    const path = name.replace(/^res:\/\//, "");
    const found = scenes().filter(
      (scene) =>
        scene === path || basename(scene).replace(/\.t?scn$/, "") === name,
    );
    if (found.length === 1)
      return {
        name: found[0].replace(/\.t?scn$/, "").replaceAll("/", "-"),
        scene: `res://${found[0]}`,
        argument: name,
      };
    if (found.length > 1)
      throw new Failure(
        `${name} is one of ${found.join(", ")}. Name its path.`,
      );
  }
  const known = [
    ...(kinds.includes("scenario") ? scenarioNames() : []),
    ...(kinds.includes("scene") ? scenes() : []),
  ];
  throw new Failure(
    `There is no ${kinds.join(" or ")} ${name}. There is: ${known.join(", ") || "none"}.`,
  );
}

/** Reads a scenario and says what is wrong with it, because a misspelled key would otherwise check nothing. */
function read(file) {
  const wrong = (text) => new Failure(`${here(file)}: ${text}`);
  let scenario;
  try {
    scenario = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw wrong(error.message);
  }
  const keys = (object, allowed, where) => {
    for (const key of Object.keys(object))
      if (!allowed.includes(key))
        throw wrong(`${where} has an unknown key \`${key}\``);
  };
  keys(
    scenario,
    ["scene", "seed", "ticks", "viewport", "inputs", "expect", "visual"],
    "the scenario",
  );
  if (typeof scenario.scene !== "string")
    throw wrong("`scene` has to name a scene, such as res://main.tscn");
  if (!Number.isInteger(scenario.ticks) || scenario.ticks < 1)
    throw wrong("`ticks` has to be a whole number above 0");
  const tick = (entry, where) => {
    if (
      !Number.isInteger(entry.tick) ||
      entry.tick < 1 ||
      entry.tick > scenario.ticks
    )
      throw wrong(
        `${where} has to have a \`tick\` from 1 to ${scenario.ticks}`,
      );
  };
  for (const [index, input] of (scenario.inputs ?? []).entries()) {
    const where = `inputs[${index}]`;
    keys(input, ["tick", "press", "release", "strength"], where);
    tick(input, where);
    if ("press" in input === "release" in input)
      throw wrong(`${where} has to have either \`press\` or \`release\``);
  }
  for (const [index, expected] of (scenario.expect ?? []).entries()) {
    const where = `expect[${index}]`;
    keys(
      expected,
      ["tick", "node", "property", "equals", "within", "at_least", "at_most"],
      where,
    );
    tick(expected, where);
    if (
      typeof expected.node !== "string" ||
      typeof expected.property !== "string"
    )
      throw wrong(`${where} has to have a \`node\` and a \`property\``);
    if (!["equals", "at_least", "at_most"].some((key) => key in expected))
      throw wrong(
        `${where} has to have \`equals\`, \`at_least\` or \`at_most\``,
      );
  }
  keys(scenario.visual ?? {}, ["channel", "share"], "visual");
  return scenario;
}

const git = (...args) =>
  spawnSync("git", args, { cwd: repo, encoding: "utf8" }).stdout?.trim() ?? "";

/** A virtual display, for a machine without one. It prints its number when it accepts connections. */
async function display() {
  if (
    process.platform !== "linux" ||
    process.env.DISPLAY ||
    process.env.WAYLAND_DISPLAY
  )
    return undefined;
  const server = start(
    "Xvfb",
    ["-displayfd", "1", "-screen", "0", "1920x1080x24", "-nolisten", "tcp"],
    {
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  const ready = new Promise((done) =>
    server.stdout.once("data", (data) => done(`:${data.toString().trim()}`)),
  );
  const number = await Promise.race([
    ready,
    server.ended.then(() => undefined),
  ]);
  if (!number)
    throw new Failure(
      "There is no display, and Xvfb doesn't start. Run `mise run setup`, which installs it.",
    );
  return { number, stop: () => server.kill() };
}

/** The command that repeats a run: every option that changes it, and the rendering method where it draws. */
function replay(word, seed, draw) {
  const quote = (text) =>
    /^[\w./:,=@%+-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
  const method = draw && process.env.GODOT_RENDERING_METHOD;
  return [
    ...(method ? [`GODOT_RENDERING_METHOD=${quote(method)}`] : []),
    `mise run ${command}`,
    ...(word ? [quote(word)] : []),
    `--seed ${seed}`,
    ...given
      .filter(({ name }) => !["seed", "json", "if-any"].includes(name))
      .map(({ name, value }) =>
        value === undefined ? `--${name}` : `--${name} ${quote(value)}`,
      ),
  ].join(" ");
}

/**
 * Removes what a game saved, but not Godot's shader caches.
 * Context7: /godotengine/godot/4.8-stable, "shader_cache_user_dir" and "pipeline_cache_file_path"
 */
function forgetSaves(folder) {
  for (const entry of readdirSync(folder)) {
    if (!["shader_cache", "vulkan"].includes(entry))
      rmSync(join(folder, entry), { recursive: true, force: true });
  }
}

/**
 * Plays a target and returns the record of the run, which is also in run.json. To measure, it plays twice: the first
 * play fills the shader caches. The second is a new process without the first one's saves, so that it starts like any
 * other run: a pause, a time scale or an autoload's state would otherwise change what it measures.
 */
async function play(goal, { draw = false, measure = false, tree, frame } = {}) {
  requireImport();
  const folder = artifact("runs", command, goal.name);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const [width, height] = goal.viewport ?? VIEWPORT;
  const all = goal.expect ?? [];
  // `--ticks` can end a run before what the scenario expects later.
  const expect = all.filter(
    ({ tick }) =>
      flags.ticks === undefined || tick <= number(flags.ticks, "--ticks"),
  );
  if (command === "playtest" && expect.length === 0)
    throw new Failure(
      `With --ticks ${flags.ticks}, ${goal.name} ends before the first thing that it expects, so it can't fail.`,
    );
  const plan = {
    scene: goal.scene,
    viewport: [width, height],
    seed:
      flags.seed === undefined
        ? (goal.seed ?? 0)
        : number(flags.seed, "--seed"),
    ticks:
      flags.ticks === undefined
        ? (goal.ticks ?? TICKS)
        : number(flags.ticks, "--ticks"),
    inputs: goal.inputs ?? [],
    expect,
    measure,
    result: join(folder, "result.json"),
    ...(tree && { tree }),
    ...(frame && {
      frame: {
        ...frame,
        name: goal.name,
        file: join(folder, "frame.png"),
        difference: join(folder, "difference.png"),
      },
    }),
  };

  const method = process.env.GODOT_RENDERING_METHOD;
  const screen = draw ? await display() : undefined;
  const mode = draw
    ? [
        "--windowed",
        "--resolution",
        `${width}x${height}`,
        "--audio-driver",
        "Dummy",
        "--disable-vsync",
      ]
    : ["--headless"];
  const once = (changes, options) => {
    writeFileSync(
      join(folder, "plan.json"),
      JSON.stringify({ ...plan, ...changes }),
    );
    return godot(
      [
        ...mode,
        ...(draw && method ? ["--rendering-method", method] : []),
        "--fixed-fps",
        `${FPS}`,
      ].concat(
        "--script",
        join(repo, "scripts/godot/playtest.gd"),
        "--",
        join(folder, "plan.json"),
      ),
      {
        state: `${command}-${goal.name}`,
        name: `${command}-${goal.name}`,
        environment: screen ? { DISPLAY: screen.number } : {},
        limit: LIMIT,
        header: draw, // it has the line with the renderer, which homelab-ops' godot-gpu-check reads
        onLine: (text) => {
          if (text) say(text);
        },
        ...options,
      },
    );
  };
  const outcome = () =>
    existsSync(plan.result)
      ? JSON.parse(readFileSync(plan.result, "utf8"))
      : { finished: false, failures: [] };
  let run;
  let result;
  try {
    if (measure) {
      run = await once({ measure: false, expect: [] }, { onLine: () => false });
      result = outcome();
    }
    // A first play that breaks off is the result: the second would only do the same.
    if (!measure || (result.finished && !run.code && !run.signal)) {
      if (measure) {
        forgetSaves(result.user_folder);
        rmSync(plan.result);
      }
      run = await once({}, { keep: measure });
      result = outcome();
    }
  } finally {
    screen?.stop();
  }
  copyFileSync(run.log, join(folder, "godot.log"));

  const failures = [...result.failures];
  if (run.expired)
    failures.push({
      message: `the game ran longer than ${run.limit} seconds and was stopped`,
    });
  else if (!result.finished)
    failures.push({
      message: `the game ended before tick ${plan.ticks}`,
      tick: result.ticks,
    });
  else if (run.code || run.signal)
    failures.push({
      message: `Godot ended with ${run.signal ?? `exit code ${run.code}`}`,
    });
  for (const lines of run.errors) failures.push({ message: lines.join("\n") });

  const word =
    goal.argument ?? (goal.name === "main-scene" ? undefined : goal.name);
  const passed = failures.length === 0;
  const record = {
    task: command,
    ...(word && { target: word }),
    passed,
    failures,
    scene: goal.scene,
    seed: plan.seed,
    ticks: result.ticks ?? 0,
    inputs: plan.inputs,
    ...(expect.length < all.length && {
      unchecked_expectations: all.length - expect.length,
    }),
    viewport: result.viewport ?? [width, height],
    renderer: result.renderer ?? { name: draw ? "none" : "headless" },
    commit: git("rev-parse", "HEAD"),
    uncommitted_changes: git("status", "--porcelain") !== "",
    tools: { godot: version(), node: process.versions.node },
    replay: replay(word, plan.seed, draw),
    ...(result.tree && { tree: result.tree, truncated: result.truncated }),
    ...(result.measurements && { measurements: result.measurements }),
    ...(result.comparison && { comparison: result.comparison }),
    ...(result.baseline && { baseline: here(result.baseline) }),
    artifacts: ["run.json", "godot.log", "frame.png", "difference.png"]
      .filter((file) => file === "run.json" || existsSync(join(folder, file)))
      .map((file) => here(join(folder, file))),
  };
  rmSync(join(folder, "plan.json"));
  rmSync(plan.result, { force: true });
  writeFileSync(
    join(folder, "run.json"),
    `${JSON.stringify(record, null, 2)}\n`,
  );
  return record;
}

const show = (value) =>
  typeof value === "string" ? value : JSON.stringify(value);
/** What a person or an agent needs first: the outcome, each failure and where the rest is. */
function summary(record) {
  const what = record.target ?? record.scene;
  const renderer = record.renderer.adapter
    ? `${record.renderer.name} on ${record.renderer.adapter}${record.renderer.software ? ", in software" : ""}`
    : record.renderer.name;
  say(
    `${record.passed ? "ok   " : "FAIL "} ${what}: ${record.ticks} ticks, seed ${record.seed}, ${renderer}`,
  );
  if (record.unchecked_expectations)
    say(
      `      ${record.unchecked_expectations} of its expectations come after --ticks ${flags.ticks}, and weren't checked`,
    );
  for (const failure of record.failures.slice(0, 5)) {
    if (failure.expect) {
      const { node, property, tick, ...wanted } = failure.expect;
      say(`      ${node}:${property} at tick ${tick}`);
      if (failure.message) say(`        ${failure.message}`);
      const words = {
        equals: "",
        within: "within ",
        at_least: "at least ",
        at_most: "at most ",
      };
      const text = Object.entries(wanted)
        .filter(([key]) => key in words)
        .map(([key, value]) => words[key] + show(value))
        .join(", ");
      say(`        expected: ${text}`);
      if ("actual" in failure) say(`        actual:   ${show(failure.actual)}`);
    } else {
      say(`      ${failure.message.replaceAll("\n", "\n      ")}`);
      if (failure.expected)
        say(
          `        expected: ${failure.expected}\n        actual:   ${failure.actual}`,
        );
    }
  }
  if (record.failures.length > 5)
    say(`      and ${record.failures.length - 5} more failures, in run.json`);
  if (!record.passed) say(`      replay:    ${record.replay}`);
  say(`      artifacts: ${record.artifacts.join(" ")}`);
}
function finish(records) {
  if (flags.json)
    console.log(
      JSON.stringify(records.length === 1 ? records[0] : records, null, 2),
    );
  const failed = records.filter((record) => !record.passed);
  if (failed.length > 0) process.exitCode = 1;
}

/** Opens a scene for a person. With --headless or --ticks, plays it without a window and ends; without, needs a display. */
async function scene() {
  if (names.length !== 1)
    throw new Failure(`Name one scene: ${scenes().join(", ")}`);
  const goal = target(names[0], ["scene"]);
  if (flags.headless || flags.ticks !== undefined) {
    const record = await play(goal);
    summary(record);
    return finish([record]);
  }
  requireDisplay("Add --headless to run the scene without one.");
  requireImport();
  const run = await godot([goal.scene], {
    state: `scene-${goal.name}`,
    name: `scene-${goal.name}`,
    onLine: (text) => Boolean(console.log(text)),
    limit: 0,
  });
  if (run.code || run.signal || run.errors.length > 0) {
    throw new Failure(
      `${goal.scene} ${run.errors.length > 0 ? `reported:\n${run.errors[0].join("\n")}` : `ended with ${run.signal ?? run.code}`}\nThe log is ${here(run.log)}.`,
    );
  }
}

async function playtest() {
  const chosen = names.length > 0 ? names : scenarioNames();
  if (chosen.length === 0) {
    const text = `There are no scenarios: add ${here(join(scenarios, "<name>.json"))}.`;
    if (!flags["if-any"]) throw new Failure(text);
    return say(text);
  }
  const records = [];
  for (const name of chosen) {
    const goal = target(name, ["scenario"]);
    if (!goal.expect?.length)
      throw new Failure(
        `${here(join(scenarios, `${name}.json`))}: \`expect\` is empty, so it can't fail.`,
      );
    records.push(await play(goal));
    summary(records.at(-1));
  }
  finish(records);
}

async function inspect() {
  const properties = flags.properties
    .split(",")
    .map((text) => text.trim())
    .filter(Boolean);
  const record = await play(target(names[0]), {
    tree: {
      node: flags.node,
      depth: number(flags.depth, "--depth"),
      properties,
    },
  });
  if (!flags.json && record.tree) {
    const print = (node, indent) => {
      const values = Object.entries(node.properties ?? {})
        .map(([key, value]) => ` ${key}=${show(value)}`)
        .join("");
      console.log(
        `${indent}${node.name} (${node.type})${node.script ? ` ${node.script}` : ""}${values}`,
      );
      for (const child of node.children ?? []) print(child, `${indent}  `);
      if (node.hidden_children)
        console.log(`${indent}  … ${node.hidden_children} more`);
    };
    print(record.tree, "");
  }
  summary(record);
  finish([record]);
}

async function screenshot() {
  if (flags.headless)
    throw new Failure(
      "A headless Godot draws nothing. Leave --headless out: this task brings its own display.",
    );
  const record = await play(target(names[0]), { draw: true, frame: {} });
  summary(record);
  finish([record]);
}

/** The targets with a `visual` in their scenario, or those named. */
async function visual() {
  if (flags.headless)
    throw new Failure(
      "A headless Godot draws nothing, so there is nothing to compare.",
    );
  const chosen =
    names.length > 0
      ? names
      : scenarioNames().filter(
          (name) => read(join(scenarios, `${name}.json`)).visual,
        );
  if (chosen.length === 0)
    throw new Failure(
      'No scenario has a `visual`. Add `"visual": {}` to one, or name a scene.',
    );
  const records = [];
  for (const name of chosen) {
    const goal = target(name);
    records.push(
      await play(goal, {
        draw: true,
        frame: { share: SHARE, ...goal.visual, baselines },
      }),
    );
    summary(records.at(-1));
    if (!records.at(-1).passed && records.at(-1).baseline) {
      say(`      reference: ${records.at(-1).baseline}`);
      say(
        `      Look at the frame. If it's right, run \`mise run visual:approve ${name}\`.`,
      );
    }
  }
  finish(records);
}

/** Makes the frame of the last `visual` run the reference: what was looked at, not a new one. */
function approve() {
  if (process.env.GITHUB_ACTIONS)
    throw new Failure("A person approves a reference, not CI.");
  if (names.length === 0) throw new Failure("Name what you approve.");
  for (const name of names) {
    const folder = join(
      repo,
      ".artifacts/godot/runs/visual",
      target(name).name,
    );
    const file = join(folder, "run.json");
    const record = existsSync(file)
      ? JSON.parse(readFileSync(file, "utf8"))
      : {};
    if (!record.baseline)
      throw new Failure(
        `There is no frame of ${name}. Run \`mise run visual ${name}\` and look at it first.`,
      );
    // Only what the comparison itself found: a frame of a broken game is no reference.
    if (
      record.failures.some(
        ({ message }) =>
          message !== "no reference" &&
          message !== "the frame differs from its reference",
      )
    )
      throw new Failure(
        `The last run of ${name} failed for another reason. Fix that first.`,
      );
    const place = resolve(repo, record.baseline);
    mkdirSync(dirname(place), { recursive: true });
    writeFileSync(join(baselines, ".gdignore"), ""); // Godot neither imports nor exports what is in here
    copyFileSync(join(folder, "frame.png"), place);
    say(`Approved ${record.baseline}. Commit it.`);
  }
}

async function bench() {
  const record = await play(target(names[0]), {
    draw: !flags.headless,
    measure: true,
  });
  summary(record);
  const { measurements } = record;
  if (measurements && !flags.json) {
    const { frame_ms: ms } = measurements;
    const mb = (bytes) => `${(bytes / 2 ** 20).toFixed(1)} MB`;
    console.log(
      `      frames:    ${measurements.frames}, median ${ms.median} ms, p95 ${ms.p95} ms, p99 ${ms.p99} ms, max ${ms.max} ms`,
    );
    console.log(
      `      memory:    ${mb(measurements.memory_bytes)}, peak ${mb(measurements.memory_peak_bytes)}, video ${mb(measurements.video_memory_bytes)}`,
    );
    console.log(
      `      objects:   ${measurements.objects}, ${measurements.nodes} nodes, ${measurements.orphan_nodes} orphans, ${measurements.draw_calls} draw calls`,
    );
  }
  finish([record]);
}

const commands = {
  scene,
  playtest,
  inspect,
  screenshot,
  visual,
  approve,
  bench,
};
await main(
  commands,
  "node scripts/playtest.mjs <command> --root <folder> [-- argument...]",
);
