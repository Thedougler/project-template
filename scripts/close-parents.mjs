#!/usr/bin/env node
// Closes a parent issue once every issue that it depends on is closed and its acceptance criteria are met
// (docs/agents/issue-tracker.md, "Make an issue part of a parent"). .forgejo/workflows/close-parents.yml runs it when an
// issue closes, which can finish its parents, and when a parent is edited, which can tick its last criterion.
// The parent has the label `umbrella`. Any other issue only waits for its dependencies and has work of its own.
import { readFileSync } from "node:fs";

const {
  FORGEJO_API_URL,
  FORGEJO_REPOSITORY,
  FORGEJO_TOKEN,
  FORGEJO_EVENT_PATH,
} = process.env;

const api = async (path, method = "GET", body = undefined) => {
  const response = await fetch(
    `${FORGEJO_API_URL}/repos/${FORGEJO_REPOSITORY}/issues/${path}`,
    {
      method,
      headers: {
        authorization: `token ${FORGEJO_TOKEN}`,
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
    },
  );
  if (!response.ok)
    throw new Error(
      `${method} issues/${path}: ${response.status} ${await response.text()}`,
    );
  return response.json();
};

const list = async (path) => {
  const all = [];
  for (let page = 1; ; page++) {
    const found = await api(`${path}?limit=50&page=${page}`);
    if (found.length === 0) return all;
    all.push(...found);
  }
};

// Every box of the issue counts, whatever its heading: projects also write "Checks before closing" or "Work tracked".
// Criteria that are no checklist count as unmet, because nothing shows that someone checked them.
const unmet = (issue) => {
  const text = issue
    .replaceAll("\r", "")
    .replace(/^ *(`{3,}|~{3,}).*\n[\s\S]*?^ *\1.*$/gm, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const left = [
    ...text.matchAll(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[ \][ \t]+(.+)$/gm),
  ].map(([, criterion]) => criterion);
  for (const heading of text.matchAll(
    /^(#+) +(.*(?:acceptance|criteria|done when|definition of done).*)$/gim,
  )) {
    const [line, { length: level }, title] = heading;
    const rest = text.slice(heading.index + line.length);
    const next = rest.search(new RegExp(`^#{1,${level}} `, "m"));
    const section = (next < 0 ? rest : rest.slice(0, next))
      .replace(/^#+ .*$/gm, "")
      .trim();
    // An issue form writes _No response_ for a field that was left empty.
    if (
      section &&
      section !== "_No response_" &&
      !/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[[ x]\]/im.test(section)
    ) {
      left.push(
        `"${title}" has no boxes to tick: write each criterion as \`- [ ] …\``,
      );
    }
  }
  return left;
};

const settle = async (number, tell) => {
  const issue = await api(number);
  if (
    issue.state !== "open" ||
    !issue.labels.some(({ name }) => name === "umbrella")
  )
    return;
  const children = await list(`${number}/dependencies`);
  if (children.length === 0 || children.some(({ state }) => state === "open")) {
    return console.log(`#${number} has open children, or none.`);
  }
  const left = unmet(issue.body);
  if (left.length > 0) {
    console.log(`#${number} has ${left.length} unmet criteria.`);
    if (!tell) return;
    const body = `Every issue that this one depends on is closed. It closes by itself once these are checked and ticked:\n\n${left.map((one) => `- ${one}`).join("\n")}`;
    return api(`${number}/comments`, "POST", { body });
  }
  await api(number, "PATCH", { state: "closed" });
  console.log(`Closed #${number}.`);
  await settleParents(number);
};

// Forgejo starts no workflow for what a job's own token does, so a parent that closes here takes its own parents along.
// The token writes to this repository alone.
const settleParents = async (number) => {
  for (const parent of await list(`${number}/blocks`)) {
    if (parent.repository.full_name === FORGEJO_REPOSITORY)
      await settle(parent.number, true);
  }
};

const { action, issue } = JSON.parse(readFileSync(FORGEJO_EVENT_PATH, "utf8"));
await (action === "closed"
  ? settleParents(issue.number)
  : settle(issue.number, false));
