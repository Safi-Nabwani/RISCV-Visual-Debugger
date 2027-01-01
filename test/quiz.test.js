'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const QUIZ = require('../quiz.js');
const { assemble, runMulti, runPipeline, nops, withNops, runSingle } = require('../rv.js');

const many = (topic, n = 60) => Array.from({ length: n }, (_, k) => QUIZ.make(topic, k * 7919 + 1));

test('the same number gives the same question', () => {
  for (const topic of Object.keys(QUIZ.TOPICS)) assert.deepEqual(QUIZ.make(topic, 12345), QUIZ.make(topic, 12345));
  assert.ok(new Set(Array.from({ length: 40 }, (_, k) => QUIZ.make('all', k * 31 + 1).topic)).size === Object.keys(QUIZ.TOPICS).length);
});

test('cycle questions: the sum in the explanation is the answer', () => {
  for (const q of many('cycles')) {
    const run = q.show.cpu === 'multi' ? runMulti(assemble(q.code)) : runPipeline(assemble(q.code), q.show.pl);
    assert.equal(run.error, null);
    assert.equal(run.cycles.length, q.answer);
    const sum = q.why.at(-1).split(' = ')[0].split(' + ').reduce((a, part) => a + part.split(' × ').map(x => parseInt(x, 10)).reduce((x, y) => x * y), 0);
    assert.equal(sum, q.answer);
  }
});

test('NOP questions: with the NOPs the code works, and without them it does not wait for a value', () => {
  for (const q of many('nops', 40)) {
    const prog = assemble(q.code), need = nops(prog, q.show.pl), fixed = assemble(withNops(q.code, prog, need));
    assert.equal(need.count, q.answer);
    assert.ok(runPipeline(prog, q.show.pl).cycles.some(c => c.notes.some(n => n.type === 'stale')));
    assert.deepEqual([...runPipeline(fixed, q.show.pl).regs], [...runSingle(prog).regs]);
  }
});

test('broken CPU questions always have something right and something wrong', () => {
  for (const q of many('broken', 25)) {
    const right = q.options.filter(o => o.right).length;
    assert.ok(right > 0 && right < q.options.length);
    assert.ok(QUIZ.check(q, q.options.flatMap((o, k) => o.right ? [k] : [])));
    assert.ok(!QUIZ.check(q, [0, 1, 2, 3, 4].slice(0, q.options.length)));
  }
});

test('time and assembly questions accept their own answer and no other', () => {
  for (const q of [...many('time'), ...many('value', 40)]) {
    assert.ok(QUIZ.check(q, q.answer) && QUIZ.check(q, Math.round(q.answer * 100) / 100));
    assert.ok(!QUIZ.check(q, q.answer + .1));
  }
});
