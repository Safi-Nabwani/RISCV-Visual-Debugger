// Puts a fingerprint of each script in index.html, and the page checks it before
// running them. So an old script never runs with a newer page. Run "npm run stamp" after a change.
'use strict';
const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const file = name => join(__dirname, name);
const text = name => readFileSync(file(name), 'utf8').replace(/\r\n/g, '\n');
const stamped = () => text('index.html').replace(/'((?:rv|datapath|quiz|app)\.js)': '[0-9a-f]*'/g,
  (_, name) => `'${name}': '${createHash('sha256').update(text(name)).digest('hex').slice(0, 10)}'`);

module.exports = { stamped, current: () => text('index.html') };
if (require.main === module) writeFileSync(file('index.html'), stamped());
