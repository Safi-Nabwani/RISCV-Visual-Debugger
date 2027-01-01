'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { stamped, current } = require('../stamp.js');

test('index.html loads the current scripts (if not, run "npm run stamp")', () => {
  assert.match(current(), /'rv\.js': '[0-9a-f]{10}', 'datapath\.js': '[0-9a-f]{10}', 'quiz\.js': '[0-9a-f]{10}', 'app\.js': '[0-9a-f]{10}'/);
  assert.equal(current(), stamped());
});
