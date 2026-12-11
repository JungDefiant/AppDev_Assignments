/* check-syntax.js — compiles the entire inline <script> from index.html to catch syntax errors.
   Run:  node check-syntax.js   (from the CloudCostOptimizer folder) */
'use strict';
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]);
if (scripts.length !== 1) { console.error('FAIL: expected exactly 1 inline script, found ' + scripts.length); process.exit(1); }
try {
  new Function(scripts[0]);           // compile-only — no execution (no DOM in Node)
  console.log('SYNTAX OK — inline script (' + scripts[0].length + ' chars) compiled cleanly');
} catch (e) {
  console.error('SYNTAX FAIL: ' + e.message);
  process.exit(1);
}
