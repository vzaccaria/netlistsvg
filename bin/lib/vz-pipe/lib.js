let Table = require("easy-table");
const { OPERANDS, MAX_CYCLES, MAX_CELLS, fail, parseProgram, normalizeOptions } = require("./program");

let run = (options, program) => {
  const rows = parseProgram(program);
  options = normalizeOptions(options, rows.length);
  const operations = { add, sub, or, lw, sw, beq, nop, anything };
  const executable = rows.map(row => operations[row.op](...OPERANDS[row.op].map(field => row[field])));
  let sim = simulate({
    hasFw: options.fw,
    hasBranchPrediction: options.branchpred,
    hasBranchOptimization: options.branchopt
  })(executable);
  const cycles = Math.max(sim.table[sim.table.length - 1].n_we + 1, options.maxCycles || 0);
  if (cycles > MAX_CYCLES || cycles * rows.length > MAX_CELLS) fail("pipeline geometry exceeds the bounded rendering grid");
  let ty = `${options.fw ? "FW" : ""} - ${options.branchopt ? "BO" : ""}`;
  let trace = Table.print(sim.table);
  sim.type = ty;
  sim.trace = trace;
  return sim;
};

const { latexArtifact, writeArtifacts } = require("../artifacts");
const fs = require("fs");
const path = require("path");

let _ = require("lodash");

const pipePreamble = fs.readFileSync(
  path.join(__dirname, "..", "..", "preambles", "pipe.tex"),
  "utf8"
);
const pipePackages = ["tikz"];
const pipeTikzLibraries = [
  "shapes.geometric",
  "positioning",
  "calc",
  "matrix"
];

let pipe = ({ n_fe, n_de, n_ee }) => {
  let prologue = _.repeat("-", n_fe);
  let ftch = _.repeat("f", n_de - n_fe - 1) + "F";
  let decode = _.repeat("d", n_ee - n_de - 1) + "D";
  let remaining = "EMW";
  return prologue + ftch + decode + remaining;
};

let wrapper = c => `
\\begin{tikzpicture}
   \\matrix (m) [matrix of nodes,
           row sep=.5mm, 
           column sep=.5mm,
           nodes={minimum width=6mm, minimum height=6mm, anchor=center}]{${c}};
\\end{tikzpicture}
`;

let wrapperc = c => `
\\begin{tikzpicture}
${c}
\\end{tikzpicture}
`;

// Single branch target shared by listings and figures; memory operands use a
// numeric zero offset, which is valid RISC-V assembly.
const LOOP_LABEL = "loop";

let asmCode = (sim, options) => {
  let hwmny = !_.isUndefined(options.asmIns) ? options.asmIns : sim.length;
  return `
\\begin{minted}{asm}
${options.isLoop ? `${LOOP_LABEL}:\n` : ""}${_.join(
    _.map(_.slice(sim, 0, hwmny), i => i.ins),
    "\n"
  )}
\\end{minted}`;
};

let hazardsToTikz = (sim, options) => {
  let insttikz = (i, n) => {
    let pi = 2 + n * 1.5;
    let pj = -1 * n * options.hrowsep;
    let ii = [
      options.noInstructions
        ? ""
        : `\\node at (0, ${pj}) [align=left, text width=25mm] {\\footnotesize\\texttt{${
            i.ins
          }}};`,
      `\\pic (i${n}) at (${pi}, ${pj}) {pipe};`
    ];

    return ii;
  };
  let tikzconflicts = options.conflicts
    ? _.join(_.map(options.conflicts.split(","), dep), "\n")
    : "";
  let result = {
    complete: wrapperc(
      _.join(_.flatten(_.map(sim, insttikz)), "\n") + "\n" + tikzconflicts
    ),
    blank: wrapperc(_.join(_.flatten(_.map(sim, insttikz)), "\n"))
  };
  return result;
};

let insttikz = _.curry((blank, i) => {
  let ii = [`|[text width=25mm]|{\\footnotesize\\texttt{${i.ins}}}`];
  let remaining = _.map(i.pipe, c => {
    if (!blank) {
      if (c === "-") return `|[draw,fill=gray!20]|`;
      else if (c === "f") return `|[draw,color=gray!50]| F`;
      else if (c === "d") return `|[draw,color=gray!50]| D`;
      else return `|[draw]| ${c}`;
    } else {
      return `|[draw]|`;
    }
  });
  return _.join(_.concat(ii, remaining), " & ") + "\\\\\n";
});

let dep = c => {
  let regexp = /(?<type>.)(?<froms>.)(?<fromi>[0-9]+)(?<tos>.)(?<toi>[0-9]+)/;
  let { type, froms, fromi, tos, toi } = c.match(regexp).groups;
  if (type === "d" || type === "c") {
    return `\\draw [-stealth', thick, ${
      type === "d" ? "green" : "red"
    }] (i${fromi}-${froms}) -- (i${toi}-${tos});`;
  } else {
    if (tos === "e") tos = "e.pia";
    return `\\draw [-stealth', thick, blue] (i${fromi}-f${froms}) -- (i${toi}-${tos});`;
  }
};

let pipeSimulatorTikz = (sim, options) => {
  let maxClocks = _.max(_.map(sim, i => i.pipe.length));
  if (options.maxCycles)
    maxClocks = maxClocks > options.maxCycles ? maxClocks : options.maxCycles;
  let head = [
    `|[align=right, text width=25mm]|  {\\tiny clock cycle $\\rightarrow$}`
  ];
  head = _.concat(head, _.range(0, maxClocks));
  head = _.join(head, " & ") + "\\\\\n";
  let fixLength = i => {
    i.pipe = _.padEnd(i.pipe, maxClocks, "-");
    return i;
  };
  sim = _.map(sim, fixLength);
  let result = {
    complete: wrapper(head + _.join(_.map(sim, insttikz(false)), "")),
    blank: wrapper(head + _.join(_.map(sim, insttikz(true)), "")),
    maxClocks
  };
  return result;
};

let store = _.curry((name, s1, s2) => {
  return ({ config, ready, table }) => {
    let { hasFw } = config;
    let n_fe = ready[de];
    let n_de = Math.max(ready[ee], n_fe + 1, ready[pc] + 1);
    let rs1 = hasFw ? ready[s1] : ready[s1] + 1;
    let rs2 = hasFw ? ready[s2] : ready[s2] + 1;
    let n_ee = Math.max(ready[me], n_de + 1, rs2, !hasFw ? rs1 : 0);
    let n_me = Math.max(ready[we], n_ee + 1, hasFw ? rs1 : 0);
    let n_we = n_me + 1;
    let n_pc = n_fe + 1;
    let ins = `${name} x${s1}, 0(x${s2})`;
    return prepareNewState(
      { name, d: 0, s1, s2, config, ready, table, ins },
      { n_fe, n_de, n_ee, n_me, n_we, n_pc, n_rdd: 0 }
    );
  };
});

let load = _.curry((name, d, s1) => {
  return ({ config, ready, table }) => {
    let { hasFw } = config;
    let n_fe = ready[de];
    let n_de = Math.max(ready[ee], n_fe + 1, ready[pc] + 1);
    let n_ee = hasFw
      ? Math.max(ready[me], n_de + 1, ready[s1])
      : Math.max(ready[me], n_de + 1, ready[s1] + 1);
    let n_me = Math.max(ready[we], n_ee + 1);
    let n_we = n_me + 1;
    let n_pc = n_fe + 1;
    let n_rdd = n_we;
    let ins = `${name} x${d}, 0(x${s1})`;
    return prepareNewState(
      { name, d, s1, s2: 0, config, ready, table, ins },
      { n_fe, n_de, n_ee, n_me, n_we, n_pc, n_rdd }
    );
  };
});

let other = name => () => {
  return ({ config, ready, table }) => {
    let n_fe = ready[de];
    let n_de = Math.max(ready[ee], n_fe + 1, ready[pc] + 1);
    let n_ee = Math.max(ready[me], n_de + 1);
    let n_me = Math.max(ready[we], n_ee + 1);
    let n_we = n_me + 1;
    let n_pc = n_fe + 1;
    let ins = `${name}`;
    return prepareNewState(
      { name, d: 0, s1: 0, s2: 0, config, ready, table, ins },
      { n_fe, n_de, n_ee, n_me, n_we, n_pc, n_rdd: 0 }
    );
  };
};

let nop = other("nop");

let anything = other("...");

let alu = _.curry((name, d, s1, s2) => {
  return ({ config, ready, table }) => {
    let { hasFw } = config;
    let n_fe = ready[de];
    let n_de = Math.max(ready[ee], n_fe + 1, ready[pc] + 1);
    let n_ee = hasFw
      ? Math.max(ready[me], n_de + 1, ready[s1], ready[s2])
      : Math.max(ready[me], n_de + 1, ready[s1] + 1, ready[s2] + 1);
    let n_me = Math.max(ready[we], n_ee + 1);
    let n_we = n_me + 1;
    let n_pc = n_fe + 1;
    let n_rdd = hasFw ? n_me : n_we;
    let ins = `${name} x${d}, x${s1}, x${s2}`;
    return prepareNewState(
      { name, d, s1, s2, config, ready, table, ins },
      { n_fe, n_de, n_ee, n_me, n_we, n_pc, n_rdd }
    );
  };
});

let branch = _.curry((name, s1, s2) => {
  return ({ config, ready, table }) => {
    let { hasFw } = config;
    let isBranchOpt = config.hasBranchOptimization;
    let n_fe = ready[de];
    let n_de = Math.max(ready[ee], n_fe + 1, ready[pc] + 1);
    let n_ee;
    if (!isBranchOpt) {
      n_ee = hasFw
        ? Math.max(ready[me], n_de + 1, ready[s1], ready[s2])
        : Math.max(ready[me], n_de + 1, ready[s1] + 1, ready[s2] + 1);
    } else {
      n_ee = Math.max(ready[me], n_de + 1, ready[s1] + 1, ready[s2] + 1);
      // regs must be read in the decode stage
    }
    let n_me = Math.max(ready[we], n_ee + 1);
    let n_we = n_me + 1;
    let n_pc = isBranchOpt ? n_ee : n_we;
    let ins = `${name} x${s1}, x${s2}, ${LOOP_LABEL}`;
    return prepareNewState(
      { name, d: 0, s1, s2, config, ready, table, ins },
      { n_fe, n_de, n_ee, n_me, n_we, n_pc, n_rdd: 0 }
    );
  };
});

let prepareNewState = (
  { name, d, s1, s2, config, ready, table, ins },
  { n_fe, n_de, n_ee, n_me, n_we, n_pc, n_rdd }
) => {
  let rdy = _.clone(ready);
  rdy[d] = n_rdd;
  rdy[fe] = n_fe;
  rdy[de] = n_de;
  rdy[ee] = n_ee;
  rdy[me] = n_me;
  rdy[we] = n_we;
  rdy[pc] = n_pc;
  // x0 is always ready
  rdy[0] = 0;
  let tbl = _.clone(table);
  tbl.push({
    ins,
    n_fe,
    n_de,
    n_ee,
    n_me,
    n_we,
    src1: ready[s1],
    src2: ready[s2],
    dest: rdy[d],
    n_pc,
    s1,
    s2,
    d,
    pipe: pipe({ n_fe, n_de, n_ee, n_me, n_we })
  });
  let nextState = {
    ready: rdy,
    table: tbl,
    config
  };
  return nextState;
};

// pc ready
const pc = 32;
// stage entry time bookkeeping, e.g. ready[fe] = ready to enter fetch
const fe = 33;
const de = 34;
const ee = 35;
const me = 36;
const we = 37;

let simulate = config => {
  let ready = _.range(0, 38, 0);
  ready[fe] = -1;
  ready[de] = 0;
  ready[ee] = 1;
  ready[me] = 2;
  ready[we] = 3;
  ready[pc] = 0;
  let initialState = {
    ready,
    table: [],
    config
  };

  let run = program => {
    return _.reduce(program, (s, i) => i(s), initialState);
  };
  return run;
};

let add = alu("add");
let sub = alu("sub");
let or = alu("or");
let lw = load("lw");
let sw = store("sw");
let beq = branch("beq");

let assembleArtifacts = (options, state) => {
  options = normalizeOptions(options, state.table.length);
  const sim = _.cloneDeep(state);
  let desc = (() => {
    switch ("" + options.branchopt + ";" + options.fw) {
      case "true;true":
        return "con forwarding e con ottimizzazione del branch";
      case "undefined;true":
        return "con forwarding ma senza ottimizzazione del branch";
      case "true;undefined":
        return "senza forwarding ma con ottimizzazione del branch";
      case "undefined;undefined":
        return "senza forwarding e senza ottimizzazione del branch";
    }
  })();
  let ps = pipeSimulatorTikz(sim.table, options);
  let hz = hazardsToTikz(sim.table, options);
  let results = {
    state: sim,
    table: _.join(_.map(sim.table, "pipe"), "\n"),
    latex: [
      latexArtifact(
        ps.complete,
        "pipe sim complete",
        "standalone",
        "pdflatex",
        "-r varwidth",
        pipePackages,
        pipeTikzLibraries,
        pipePreamble
      ),
      latexArtifact(
        ps.blank,
        "pipe sim blank",
        "standalone",
        "pdflatex",
        "-r varwidth",
        pipePackages,
        pipeTikzLibraries,
        pipePreamble
      ),
      latexArtifact(
        hz.complete,
        "pipe hazards complete",
        "standalone",
        "pdflatex",
        `-r varwidth -i ${__dirname}/../../preambles/pipe.tex`,
        pipePackages,
        pipeTikzLibraries,
        pipePreamble
      ),
      latexArtifact(
        hz.blank,
        "pipe hazards blank",
        "standalone",
        "pdflatex",
        `-r varwidth -i ${__dirname}/../../preambles/pipe.tex`,
        pipePackages,
        pipeTikzLibraries,
        pipePreamble
      ),
      latexArtifact(
        asmCode(sim.table, options),
        "asm code",
        "standalone",
        "pdflatex",
        "--usepackage minted -r varwidth",
        ["minted"]
      ),
      latexArtifact(
        desc,
        "description",
        "standalone",
        "pdflatex",
        "-r varwidth",
        pipePackages,
        pipeTikzLibraries
      )
    ]
  };
  return results;
};

// Pure generation is shared by the CLI and declarative exercise model.
let generateArtifacts = (options, program) => assembleArtifacts(options, run(options, program));

let saveIt = async (options, sim) => {
  const results = assembleArtifacts(options, sim);
  if (!options.save) console.log(JSON.stringify(results, 0, 4));
  else await writeArtifacts(results.latex, options);
  return results;
};

let runAndSave = async (options, program) => {
  const sim = run(options, program);
  if (options.debug) {
    console.log(sim.type);
    console.log(sim.trace);
  }
  return saveIt(options, sim);
};

module.exports = { run, generateArtifacts, runAndSave, saveIt, LOOP_LABEL };
