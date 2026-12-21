"use strict";

/* global describe, it */
const { expect } = require("chai");
const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { kmapSpec, kmapLatex } = require("./kmap");
const { generateModel } = require("./model");

const commands = latex => latex.split("\n").filter(line => line.includes("\\implicant")).map(line => line.trim());

describe("Karnaugh maps for the notes", () => {
  it("draws implicants inside the map, across the left/right and top/bottom edges and at the corners", () => {
    const latex = kmapLatex(kmapSpec({ variables: ["a", "b", "c", "d"], table: ".".repeat(16),
      implicants: ["00-0", "-010", "101-", "0-0-", "-0-1", "-0-0"] }));
    expect(latex.split("\n")[0]).to.equal("\\begin{karnaugh-map}[4][4][1][$cd$][$ab$]");
    expect(commands(latex)).to.deep.equal([
      "\\implicantedge{0}{0}{2}{2}",
      "\\implicantedge{2}{2}{10}{10}",
      "\\implicant{11}{10}",
      "\\implicant{0}{5}",
      "\\implicantedge{1}{3}{9}{11}",
      "\\implicantcorner"
    ]);
  });

  it("lays out three and two variables with rows on the first variables", () => {
    const three = kmapLatex(kmapSpec({ variables: ["a", "b", "c"], table: "x1xxxxx0", implicants: ["-0-", "0--", "--0"] }));
    expect(three.split("\n")[0]).to.equal("\\begin{karnaugh-map}[4][2][1][$bc$][$a$]");
    expect(three).to.include("\\manualterms{-,1,-,-,-,-,-,0}");
    expect(commands(three)).to.deep.equal(["\\implicant{0}{5}", "\\implicant{0}{2}", "\\implicantedge{0}{4}{2}{6}"]);
    const two = kmapLatex(kmapSpec({ variables: ["a", "b"], table: "01.0" }));
    expect(two).to.include("[2][2][1][$b$][$a$]").and.include("\\manualterms{0,1,,0}");
  });

  it("numbers the cells instead of showing values", () => {
    expect(kmapLatex(kmapSpec({ variables: ["a", "b"], cells: "indices" }))).to.include("\\manualterms{0,1,2,3}");
  });

  it("refuses implicants over a 0 and malformed cubes", () => {
    expect(() => kmapSpec({ variables: ["a", "b"], table: "0110", implicants: ["0-"] })).to.throw(/covers cell 0, which is 0/);
    expect(() => kmapSpec({ variables: ["a", "b"], table: "0110", implicants: ["1"] })).to.throw(/cube of 2 characters/);
    expect(() => kmapSpec({ variables: ["a", "b", "c", "d", "e"], table: "0" })).to.throw(/2 to 4/);
    expect(() => generateModel({ kind: "kmap", variables: ["a", "b"], table: "011" })).to.throw(/exactly 4 entries/);
  });

  it("writes the LaTeX through vzpac logic combinational kmap", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "vzpac-kmap-"));
    try {
      fs.writeFileSync(path.join(directory, "kmap.json"), JSON.stringify({ variables: ["a", "b"], table: "0110", implicants: ["01"] }));
      execFileSync(process.execPath, [path.join(__dirname, "../../vzpac.js"), "logic", "combinational", "kmap", "kmap.json", "-s", "out"],
        { cwd: directory, stdio: "pipe" });
      expect(fs.readFileSync(path.join(directory, "out-karnaugh-map.tex"), "utf8")).to.include("\\implicant{1}{1}");
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
