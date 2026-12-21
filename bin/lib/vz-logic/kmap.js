"use strict";

// Karnaugh maps of 2 to 4 variables for the notes, drawn with the karnaugh-map
// LaTeX package (as the minimization maps of vz-quine). Rows take the first
// floor(n/2) variables and columns the others; a cell is numbered by its
// minterm (first variable most significant), which is the package numbering.
// Implicants are cubes over {0,1,-} in variable order and keep their order, so
// the package colours (red, green, yellow, cyan, blue, magenta...) stay those
// the text refers to.

const path = require("path");
const fs = require("fs");
const { latexArtifact, writeArtifacts, addCompileOptions } = require("../artifacts");

const GRAY = { 1: [0, 1], 2: [0, 1, 3, 2] };
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

function fail(message) { throw new Error(`kmap: ${message}`); }

function layout(n) {
  const rowBits = Math.floor(n / 2);
  const colBits = n - rowBits;
  return { rowBits, colBits, rows: GRAY[rowBits], cols: GRAY[colBits] };
}

/**
 * Validated map: variables (2-4 identifiers), table over 0/1/x (don't care) and
 * "." (blank cell), cells "values" or "indices" (cell numbers instead of
 * values), implicants as cubes. A cube may span blank cells but never a 0.
 */
function kmapSpec(options) {
  if (!options || typeof options !== "object" || Array.isArray(options)) fail("spec must be a mapping");
  for (const key of Object.keys(options)) {
    if (!["kind", "variables", "table", "cells", "implicants"].includes(key)) fail(`unknown option ${key}`);
  }
  const variables = options.variables;
  if (!Array.isArray(variables) || variables.length < 2 || variables.length > 4) fail("variables must list 2 to 4 names");
  if (new Set(variables).size !== variables.length || !variables.every(name => typeof name === "string" && IDENTIFIER.test(name))) {
    fail("variables must be distinct identifiers");
  }
  const size = 2 ** variables.length;
  const cells = options.cells === undefined ? "values" : options.cells;
  if (cells !== "values" && cells !== "indices") fail("cells must be values or indices");
  const table = options.table === undefined && cells === "indices" ? ".".repeat(size) : options.table;
  if (typeof table !== "string" || !/^[01x.]+$/.test(table)) fail("table must be a quoted string over 0, 1, x and .");
  if (table.length !== size) fail(`table must contain exactly ${size} entries for ${variables.length} variables`);
  const implicants = options.implicants === undefined ? [] : options.implicants;
  if (!Array.isArray(implicants)) fail("implicants must be a list of cubes");
  const cube = new RegExp(`^[01-]{${variables.length}}$`);
  implicants.forEach((term, index) => {
    if (typeof term !== "string" || !cube.test(term)) fail(`implicants[${index}] must be a cube of ${variables.length} characters over 0, 1 and -`);
    if (implicants.indexOf(term) !== index) fail(`duplicate implicant ${term}`);
    const zero = cubeCells(term).find(cell => table[cell] === "0");
    if (zero !== undefined) fail(`implicant ${term} covers cell ${zero}, which is 0`);
  });
  return { variables: variables.slice(), table, cells, implicants: implicants.slice() };
}

function cubeCells(cube) {
  let cells = [0];
  for (const bit of cube) {
    cells = cells.flatMap(cell => bit === "-" ? [cell * 2, cell * 2 + 1] : [cell * 2 + Number(bit)]);
  }
  return cells;
}

/** Runs of consecutive positions along one axis whose Gray code matches `pattern`. */
function runs(codes, pattern) {
  const positions = codes.map((code, position) => [code, position])
    .filter(([code]) => [...pattern].every((bit, index) =>
      bit === "-" || ((code >> (pattern.length - index - 1)) & 1) === Number(bit)))
    .map(([, position]) => position);
  const result = [];
  for (const position of positions) {
    const last = result[result.length - 1];
    if (last && last[1] === position - 1) last[1] = position;
    else result.push([position, position]);
  }
  return result;
}

function implicantLatex(cube, n) {
  const { rowBits, colBits, rows, cols } = layout(n);
  const cell = (row, col) => (rows[row] << colBits) | cols[col];
  const rowRuns = runs(rows, cube.slice(0, rowBits));
  const colRuns = runs(cols, cube.slice(rowBits));
  if (rowRuns.length === 2 && colRuns.length === 2) return "\\implicantcorner";
  const args = cells => cells.map(value => `{${value}}`).join("");
  if (colRuns.length === 2) {
    const [[r0, r1]] = rowRuns;
    const [left, right] = colRuns;
    return `\\implicantedge${args([cell(r0, left[0]), cell(r1, left[1]), cell(r0, right[0]), cell(r1, right[1])])}`;
  }
  if (rowRuns.length === 2) {
    const [[c0, c1]] = colRuns;
    const [top, bottom] = rowRuns;
    return `\\implicantedge${args([cell(top[0], c0), cell(top[1], c1), cell(bottom[0], c0), cell(bottom[1], c1)])}`;
  }
  const [[r0, r1]] = rowRuns;
  const [[c0, c1]] = colRuns;
  return `\\implicant${args([cell(r0, c0), cell(r1, c1)])}`;
}

function kmapLatex(spec) {
  const n = spec.variables.length;
  const { rowBits, rows, cols } = layout(n);
  const label = names => `$${names.join("")}$`;
  const terms = Array.from(spec.table, (value, index) =>
    spec.cells === "indices" ? String(index) : value === "x" ? "-" : value === "." ? "" : value);
  return [
    `\\begin{karnaugh-map}[${cols.length}][${rows.length}][1][${label(spec.variables.slice(rowBits))}][${label(spec.variables.slice(0, rowBits))}]`,
    `  \\manualterms{${terms.join(",")}}`,
    ...spec.implicants.map(cube => `  ${implicantLatex(cube, n)}`),
    "\\end{karnaugh-map}"
  ].join("\n");
}

function kmapArtifact(spec) {
  return latexArtifact(kmapLatex(spec), "karnaugh map", "standalone", "pdflatex",
    "--usepackage karnaugh-map -r varwidth", ["karnaugh-map", "tikz", "amsmath"]);
}

function register(prog) {
  addCompileOptions(prog.command("logic combinational kmap", "Draw a Karnaugh map with chosen implicants")
    .argument("<spec>", "JSON map spec: variables, table (0/1/x/.), cells (values|indices), implicants (cubes)")
    .option("-s, --save <prefix>", "Write <prefix>-karnaugh-map.tex (or .pdf with --compile)", undefined, undefined, true))
    .action((args, options) => {
      const spec = kmapSpec(JSON.parse(fs.readFileSync(path.resolve(args.spec), "utf8")));
      return writeArtifacts([kmapArtifact(spec)], options);
    });
}

module.exports = { kmapSpec, kmapLatex, cubeCells, register };
