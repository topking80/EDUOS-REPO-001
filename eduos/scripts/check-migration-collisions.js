import { execFileSync } from "node:child_process";

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function migrations(commit) {
  const entries = git("ls-tree", "-rz", "--full-tree", commit, "--", "eduos/db").split("\0");
  const byPath = new Map();
  for (const entry of entries) {
    const [object, path] = entry.split("\t", 2);
    const match = path?.match(/^(eduos\/db\/(?:master-control\/)?)(\d{3})_[a-z0-9_]+\.sql$/);
    if (match) byPath.set(path, { key: match[1] + match[2], object });
  }
  return byPath;
}

function inspect(target) {
  const base = git("rev-parse", "--verify", "--end-of-options", target + "^{commit}").trim();
  const head = git("rev-parse", "--verify", "HEAD^{commit}").trim();
  const ancestor = migrations(git("merge-base", head, base).trim());
  const branch = migrations(head);
  const comparison = migrations(base);
  const problems = new Set();
  let additions = 0;
  for (const [path, entry] of branch) {
    if (ancestor.has(path)) continue;
    additions++;
    for (const tree of [branch, comparison]) {
      for (const [other, candidate] of tree) {
        if (entry.key !== candidate.key) continue;
        if (path !== other) {
          problems.add([path, other].sort().join(" conflicts with "));
        } else if (entry.object !== candidate.object) {
          problems.add(path + " was added independently with different contents");
        }
      }
    }
  }
  return { base, additions, problems };
}

try {
  if (process.argv.length > 3) throw new Error("Pass at most one comparison ref.");
  const { base, additions, problems } = inspect(process.argv[2] ?? "origin/main");
  if (problems.size) {
    for (const problem of problems) console.error(problem);
    console.error("Coordinate with the other PR before changing any migration number. Never renumber an already-applied migration.");
    process.exitCode = 1;
  } else {
    console.log(`No migration number collision against ${base.slice(0, 12)} (${additions} branch additions).`);
  }
} catch (error) {
  console.error("Cannot check migration collisions. Verify both refs and their shared history.");
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 2;
}
