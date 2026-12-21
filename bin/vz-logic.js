#!/usr/bin/env node
"use strict";

const exercises = require("./lib/vz-logic/exercises");
const kmap = require("./lib/vz-logic/kmap");
const register = prog => {
  exercises.register(prog);
  kmap.register(prog);
};
module.exports = { register };

if (require.main === module) {
  const prog = require("caporal");
  register(prog);
  prog.parse([process.argv[0], process.argv[1], "logic", ...process.argv.slice(2)]);
}
