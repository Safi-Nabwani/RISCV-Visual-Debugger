'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { stamped, current } = require('../stamp.js');

test('index.html loads the current scripts (if not, run "npm run stamp")', () => {
  assert.match(current(), /src="rv\.js\?v=[0-9a-f]{10}"/);
  assert.equal(current(), stamped());
});
