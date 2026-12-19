import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import explicitButtonType from "../../eslint-local-rules/explicit-button-type.js";

// The repository's general lint backlog is non-blocking. Run this particular
// safety rule as a test so it remains a hard regression gate for new buttons.
const linter = new Linter();
const config: Linter.Config[] = [{
  files: ["**/*.tsx"],
  languageOptions: { parser: tseslint.parser },
  plugins: { local: { rules: { "explicit-button-type": explicitButtonType } } },
  rules: { "local/explicit-button-type": "error" },
}];

function violations(source: string, filename: string) {
  return linter.verify(source, config, { filename }).filter((message) =>
    message.fatal || message.ruleId === "local/explicit-button-type");
}

function* sourceFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory() && entry.name !== "test") yield* sourceFiles(path);
    else if (entry.isFile() && path.endsWith(".tsx")) yield path;
  }
}

describe("native button submission safety", () => {
  it("rejects implicit and invalid types but permits deliberate submits and non-submit actions", () => {
    expect(violations("<button onClick={open}>View</button>", "src/example.tsx")).toHaveLength(1);
    expect(violations('<button type="invalid">View</button>', "src/example.tsx")).toHaveLength(1);
    for (const type of ["button", "submit", "reset"]) {
      expect(violations(`<button type="${type}">Action</button>`, "src/example.tsx")).toHaveLength(0);
    }
    expect(violations("<Button onClick={open}>View</Button>", "src/example.tsx")).toHaveLength(0);
  });

  it("requires an explicit type on native buttons throughout the application", () => {
    const problems: string[] = [];
    for (const filename of sourceFiles("src")) {
      const source = readFileSync(filename, "utf8");
      if (!/<button\b/.test(source)) continue;
      for (const problem of violations(source, filename)) {
        problems.push(`${filename}:${problem.line}: ${problem.message}`);
      }
    }
    expect(problems).toEqual([]);
  // Parses every .tsx file in src: about a second alone, but several times
  // that on a loaded CI runner, so the 5s default is too tight for this scan.
  }, 30_000);
});
