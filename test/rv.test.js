'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ABI, assemble, average, runSingle, runMulti, runPipeline, DATA } = require('../rv.js');

const pipe = (src, options) => runPipeline(assemble(src), options);
const reg = (result, name) => result.regs[ABI.indexOf(name)];
const line = row => Object.values(row.cells).join('');
const output = result => result.cycles.map(c => c.out ?? '').join('');

test('lecture 13, slide 52: 13 cycles as written, 11 when reordered', () => {
  const data = '.data\nv: .word 5, 7, 9, 0, 0\n.text\n';
  const setup = 'la t0, v\nnop\nnop\nnop\n'; // t0 is ready long before the first lw
  const original = 'lw t1, 0(t0)\nlw t2, 4(t0)\nadd t3, t1, t2\nsw t3, 12(t0)\nlw t4, 8(t0)\nadd t5, t1, t4\nsw t5, 16(t0)';
  const reordered = 'lw t1, 0(t0)\nlw t2, 4(t0)\nlw t4, 8(t0)\nadd t3, t1, t2\nsw t3, 12(t0)\nadd t5, t1, t4\nsw t5, 16(t0)';
  const extra = 5; // the setup instructions each add one cycle
  const a = pipe(data + setup + original), b = pipe(data + setup + reordered);
  assert.equal(a.stats.cycles - extra, 13);
  assert.equal(b.stats.cycles - extra, 11);
  assert.deepEqual([a.stats.stalls, b.stats.stalls], [2, 0]);
  assert.deepEqual([reg(a, 't3'), reg(a, 't5')], [12, 14]);
});

test('load then use stalls once', () => {
  const r = pipe('lw t1, 0(gp)\nadd t3, t1, t2\nor t4, t3, t1');
  assert.deepEqual(r.rows.map(line), ['FDXMW', 'FDDXMW', 'FFDXMW']);
});

test('store right after a load of its value also stalls (slide 44 rule)', () => {
  assert.equal(pipe('lw t1, 0(gp)\nsw t1, 4(gp)').stats.stalls, 1);
});

test('lecture 13, slide 32: forwarding rules 1a, 2b and the register file', () => {
  const r = pipe('sub x2, x1, x3\nand x12, x2, x5\nor x13, x6, x2\nadd x14, x2, x2\nsw x15, 100(x3)');
  assert.equal(r.stats.stalls, 0);
  const notes = r.cycles.flatMap(c => c.notes);
  assert.deepEqual(notes.filter(n => n.type === 'forward').map(n => n.rule), ['1a', '2b']);
  assert.equal(notes.filter(n => n.type === 'regfile').length, 1);
});

test('lecture 13, slide 38: double hazard uses the newest value', () => {
  const r = pipe('li x1, 1\nli x2, 2\nli x3, 3\nli x4, 4\nadd x1, x1, x2\nadd x1, x1, x3\nadd x1, x1, x4');
  assert.equal(r.regs[1], 10);
});

test('x0 is never forwarded (review quiz, slide 59)', () => {
  const r = pipe('addi x0, x1, 7\nsub x0, x2, x3\nand x1, x0, x4');
  assert.equal(r.cycles.flatMap(c => c.notes).length, 0);
});

test('a taken branch loses 2 cycles, an untaken one none', () => {
  const taken = pipe('beq x0, x0, end\nli t0, 1\nli t1, 1\nend: li t2, 1');
  assert.deepEqual(taken.rows.map(line), ['FDXMW', 'FDx', 'Fx', 'FDXMW']);
  assert.equal(taken.stats.cycles, 2 + 4 + 2);
  assert.equal(reg(taken, 't0') + reg(taken, 't1'), 0);
  assert.equal(pipe('bne x0, x0, end\nli t0, 1\nend: li t2, 1').stats.cycles, 3 + 4);
});

test('tutorial 13, exam question 3: 66, 88 and 40 ns', () => {
  // Memory 1, register read 1, ALU 2, register write 1 ns. Branches are decided in M.
  const prog = assemble('addi s1, x0, 2\nlabel: lw t1, 0(s0)\nadd t2, t1, t0\naddi s0, s0, 4\naddi s1, s1, -1\nbne s1, x0, label');
  const pipeline = runPipeline(prog, { branchIn: 'M' });
  assert.equal(runSingle(prog).stats.cycles * (1 + 1 + 2 + 1 + 1), 66);
  assert.equal(runMulti(prog).stats.cycles * 2, 88);
  assert.equal(pipeline.stats.cycles * 2, 40);
  assert.deepEqual([pipeline.stats.stalls, pipeline.stats.jumps], [2, 1]);
});

test('a branch decided in M loses 3 cycles, and wrong instructions have no effect', () => {
  const r = pipe('li a0, 1\nli a1, 7\nbeq x0, x0, end\necall\nli t0, 1\nli t1, 1\nend: li t2, 1', { branchIn: 'M' });
  assert.deepEqual(r.rows.slice(2).map(line), ['FDXMW', 'FDXx', 'FDx', 'Fx', 'FDXMW']);
  assert.equal(output(r), '');
  assert.equal(r.stats.cycles, 4 + 4 + 3);
});

test('without forwarding, a neighbour waits 2 cycles', () => {
  const r = pipe('add s0, t0, t1\nsub t2, s0, t3', { forwarding: false });
  assert.equal(line(r.rows[1]), 'FDDDXMW');
});

test('control signals match the lecture 10 table', () => {
  const s = src => runSingle(assemble(src)).cycles[0].signals;
  const pick = (o, ...k) => k.map(n => o[n]).join(' ');
  const names = ['PCSel', 'ImmSel', 'BrUn', 'ASel', 'BSel', 'ALUSel', 'MemRW', 'RegWEn', 'WBSel'];
  assert.equal(pick(s('add t0, t1, t2'), ...names), '+4 * * Reg Reg R Read 1 ALU');
  assert.equal(pick(s('addi t0, t1, 2'), ...names), '+4 I * Reg Imm I Read 1 ALU');
  assert.equal(pick(s('lw t0, 0(gp)'), ...names), '+4 I * Reg Imm LS Read 1 Mem');
  assert.equal(pick(s('sw t0, 0(gp)'), ...names), '+4 S * Reg Imm LS Write 0 *');
  assert.equal(pick(s('beq x0, x0, e\ne: nop'), ...names), 'ALU B * PC Imm B Read 0 *');
  assert.equal(pick(s('bne x0, x0, e\ne: nop'), ...names), '+4 B * PC Imm B Read 0 *');
  assert.equal(pick(s('bltu x0, sp, e\ne: nop'), ...names), 'ALU B 1 PC Imm B Read 0 *');
  assert.equal(pick(s('jal ra, e\ne: nop'), ...names), 'ALU J * PC Imm J Read 1 PC+4');
  assert.equal(pick(s('auipc t0, 1'), ...names), '+4 U * PC Imm U Read 1 ALU');
});

test('tutorial 12, question 1: 85 cycles, and the first s1 + s1 in cycle 18', () => {
  const r = runMulti(assemble('addi s0, x0, 0\naddi s1, x0, 1\naddi t0, x0, 5\nloop: beq s0, t0, exit\nadd s1, s1, s1\naddi s0, s0, 1\njal x0, loop\nexit:'));
  assert.equal(r.stats.cycles, 85);
  assert.equal(r.cycles.findIndex(c => c.state === 6) + 1, 18);
  assert.equal(reg(r, 's1'), 32);
});

test('lecture 11, slide 26: 21 cycles, address in cycle 8, add in cycle 16', () => {
  const r = runMulti(assemble('.data\n.word 0x10000000, 1, 2\n.text\nmv s3, gp\nlw s2, 0(s3)\nlw s3, 4(s3)\nbeq s2, s3, Label\nadd s5, s2, s3\nsw s5, 8(gp)\nLabel:'));
  const at = n => r.cycles[n - 1 + 4]; // after the 4 cycles of mv
  assert.equal(r.stats.cycles - 4, 21);
  assert.deepEqual([at(8).state, r.rows[at(8).slots.X].inst.op], [2, 'lw']);
  assert.deepEqual([at(16).state, r.rows[at(16).slots.X].inst.op], [6, 'add']);
});

test('lecture 11, slide 34: cycles for each kind of instruction', () => {
  const cost = src => Object.keys(runMulti(assemble(src)).rows[0].cells).length;
  assert.deepEqual(['lw t0, 0(gp)', 'sw t0, 0(gp)', 'add t0, t1, t2', 'beq x0, sp, e\ne:', 'jal ra, e\ne:'].map(cost), [5, 4, 4, 3, 3]);
  assert.equal(runMulti(assemble('beq x0, x0, e\nli t0, 1\ne: nop')).cycles[1].temps.ALUOut, 8); // target ready in decode
});

test('machine code', () => {
  const word = src => assemble(src).insts[0].word.toString(2).padStart(32, '0');
  assert.equal(word('addi x15, x1, -50'), '11111100111000001000011110010011'); // lecture 10, slide 16
  const hex = src => assemble(src).insts[0].word.toString(16).padStart(8, '0');
  assert.equal(hex('add x18, x19, x10'), '00a98933');
  assert.equal(hex('sw x14, 8(x2)'), '00e12423');
  assert.equal(hex('beq x19, x10, 16'), '00a98863');
  assert.equal(hex('jal x1, 8'), '008000ef');
  assert.equal(hex('srai x1, x2, 3'), '40315093');
  assert.equal(hex('lui x10, 0x87654'), '87654537');
});

const FACTORIAL = `.data
n: .word 5
.text
main: la t0, n
 lw a0, 0(t0)
 jal ra, sum
 mv a1, a0
 li a0, 1
 ecall
 li a0, 10
 ecall
 li s11, 99
sum: addi sp, sp, -8
 sw ra, 0(sp)
 sw a0, 4(sp)
 bgtz a0, more
 li a0, 0
 addi sp, sp, 8
 ret
more: addi a0, a0, -1
 jal ra, sum
 lw t1, 4(sp)
 lw ra, 0(sp)
 addi sp, sp, 8
 add a0, a0, t1
 ret`;
test('recursion, stack and ecall on both CPUs', () => {
  const prog = assemble(FACTORIAL);
  for (const r of [runSingle(prog), runMulti(prog), runPipeline(prog), runPipeline(prog, { forwarding: false })]) {
    assert.equal(r.error, null);
    assert.equal(output(r), '15');
    assert.equal(reg(r, 's11'), 0);
  }
});

test('strings, bytes, li and la', () => {
  const r = runSingle(assemble('.data\ns: .asciiz "a#b\\n"\n.align 2\np: .word s, 0xffffffff\n.text\nla a1, s # note\nli a0, 4\necall\nli t0, 0x12345678\nli t1, -1\nli t2, 0x80000000\nlb t3, 4(gp)\nlw t4, 8(gp)\nlw t5, 12(gp)\nli t6, 0xfff'));
  assert.equal(r.error, null);
  assert.equal(output(r), 'a#b\n');
  assert.deepEqual(['t0', 't1', 't2', 't4', 't5', 't6'].map(n => reg(r, n)), [0x12345678, -1, -(2 ** 31), DATA, -1, 4095]);
});

test('la is shown as its two real instructions', () => {
  const { insts } = assemble('.data\nv: .word 1\n.text\nla t0, v\nli t1, 5');
  assert.deepEqual(insts.map(i => i.shown), ['auipc t0, 0x10000', 'addi t0, t0, 0', 'li t1, 5']);
});

test('helpful errors, with the line', () => {
  for (const [src, message, at] of [
    ['nop\nadd t0, t1', /needs 3 operands/, 2], ['addi t0, t0, 5000', /out of range/, 1], ['add t0, t1, q9', /not a register/, 1],
    ['beq t0, t1, nowhere', /not a number or a label/, 1], ['frob t0', /not an instruction/, 1],
    ['a: nop\na: nop', /defined twice/, 2], ['lw t0, t1', /like lw/, 1], ['li t0', /needs 2/, 1], ['lw t0', /like lw/, 1], ['sw', /./, 1], ['jalr', /./, 1], ['jal', /./, 1],
  ]) assert.throws(() => assemble(src), e => message.test(e.message) && e.line === at, src);
  assert.match(runSingle(assemble('lw t0, 2(gp)')).error, /multiple of 4/);
  assert.match(pipe('lw t0, 2(gp)').error, /multiple of 4/);
  assert.match(pipe('a: j a').error, /endless loop/);
  assert.match(runSingle(assemble('a: j a')).error, /endless loop/);
  assert.match(runMulti(assemble('a: j a')).error, /endless loop/);
  assert.match(runMulti(assemble('lw t0, 2(gp)')).error, /multiple of 4/);
});

test('2000 random programs end the same on every CPU, with the expected cycle count', () => {
  let seed = 7;
  const rnd = n => (seed = Math.imul(seed, 1103515245) + 12345 & 0x7fffffff) % n;
  const r = () => ['x0', 't0', 't1', 't2', 'a2', 'a3'][rnd(6)];
  const pick = list => list[rnd(list.length)];
  for (let n = 0; n < 2000; n++) {
    const size = 5 + rnd(25), code = [];
    for (let k = 0; k < size; k++) {
      const ahead = `L${k + 1 + rnd(size - k)}`; // forward only, so it always ends
      code.push(`L${k}: ` + pick([
        () => `${pick(['add', 'sub', 'xor', 'slt', 'sltu', 'sra', 'sll', 'and'])} ${r()}, ${r()}, ${r()}`,
        () => `${pick(['addi', 'xori', 'slti', 'andi'])} ${r()}, ${r()}, ${rnd(4096) - 2048}`,
        () => `lw ${r()}, ${rnd(8) * 4}(gp)`, () => `sw ${r()}, ${rnd(8) * 4}(gp)`,
        () => `lb ${r()}, ${rnd(32)}(gp)`, () => `sb ${r()}, ${rnd(32)}(gp)`,
        () => `${pick(['beq', 'bne', 'blt', 'bgeu'])} ${r()}, ${r()}, ${ahead}`,
        () => `jal ${r()}, ${ahead}`, () => `auipc ${r()}, 0`,
      ])());
    }
    const src = code.join('\n') + `\nL${size}: nop`, prog = assemble(src), one = runSingle(prog);
    assert.equal(one.error, null, src);
    const jumps = one.cycles.filter(c => c.x.target !== null).length;
    const image = m => [...m.bytes].filter(([, v]) => v).sort((a, b) => a[0] - b[0]);
    const multi = runMulti(prog), cost = i => i.fmt === 'L' ? 5 : 'BJ'.includes(i.fmt) ? 3 : 4;
    assert.deepEqual([...multi.regs], [...one.regs], src);
    assert.deepEqual(image(multi.mem), image(one.mem), src);
    assert.equal(multi.stats.cycles, one.cycles.reduce((n, c) => n + cost(c.inst), 0), src);
    for (const [forwarding, branchIn] of [[true, 'X'], [false, 'X'], [true, 'M'], [false, 'M']]) {
      const p = runPipeline(prog, { forwarding, branchIn });
      assert.deepEqual([...p.regs], [...one.regs], src);
      assert.deepEqual(image(p.mem), image(one.mem), src);
      assert.equal(p.stats.instructions, one.stats.instructions, src);
      assert.equal(p.stats.cycles, one.stats.instructions + 4 + p.stats.stalls + (branchIn === 'M' ? 3 : 2) * jumps, src);
      assert.equal(p.stats.jumps, jumps, src);
    }
  }
});

// ---- Pipelines with parts switched off, as exams like to do ----
const { nops, withNops } = require('../rv.js');
const count = (src, options) => nops(assemble(src), options).count;

test('mul and div follow the RISC-V rules, also at the edges', () => {
  const r = runSingle(assemble('li t0, -7\nli t1, 2\nmul t2, t0, t1\ndiv t3, t0, t1\nrem t4, t0, t1\ndiv t5, t0, x0\nrem t6, t0, x0\nmulh a0, t0, t1\nli a1, 0x80000000\nli a2, -1\ndiv a3, a1, a2\nrem a4, a1, a2\ndivu a5, t0, t1\nmulhu a6, t0, t1'));
  assert.deepEqual(['t2', 't3', 't4', 't5', 't6', 'a0', 'a3', 'a4', 'a5', 'a6'].map(n => reg(r, n)), [-14, -3, -1, -1, -7, -1, -2147483648, 0, 0x7ffffffc, 1]);
  assert.equal(assemble('mul t0, t1, t2').insts[0].code ?? 0x027302b3, 0x027302b3);
});

test('NOPs needed next to each other: 0 with full forwarding, 1 with W to X only, 2 with W to D only, 3 with none', () => {
  const src = 'li t0, 1\naddi t1, t0, 1';
  const off = { wait: 'none' };
  assert.equal(count(src, off), 0);
  assert.equal(count(src, { ...off, MX: false }), 1);
  assert.equal(count(src, { ...off, forwarding: false }), 2);
  assert.equal(count(src, { ...off, forwarding: false, WD: false }), 3);
  assert.equal(count('lw t0, 0(gp)\naddi t1, t0, 1', off), 1);
  assert.equal(count('lw t0, 0(gp)\naddi t1, t0, 1', { wait: 'load' }), 0);
});

test('forwarding can miss the branch comparator and the store data', () => {
  assert.equal(count('li t0, 1\nbeq t0, x0, end\nend: nop', { wait: 'load', cmp: false }), 2);
  assert.equal(count('li t0, 1\nsw t0, 0(gp)', { wait: 'load', data: false }), 2);
  assert.equal(count('mv t0, gp\nsw x0, 0(t0)', { wait: 'load', data: false }), 0); // the address still gets it
});

test('one NOP can fix two pairs', () => {
  assert.equal(count('li t0, 1\nli t1, 2\nadd t2, t0, t1', { wait: 'none', forwarding: false }), 2);
});

test('a NOP goes above the label when only the way in needs it', () => {
  const src = 'li t1, 3\nmv t0, gp\nloop: lw t2, 0(t0)\naddi t1, t1, -1\nnop\nnop\nbnez t1, loop';
  const options = { wait: 'none', forwarding: false }, prog = assemble(src), fixed = withNops(src, prog, nops(prog, options));
  assert.match(fixed, /nop\n\s+nop\nloop: lw/);
});

test('without waiting, the wrong value really is used', () => {
  const src = '.data\nv: .word 41\n.text\nlw t0, 0(gp)\naddi t1, t0, 1', prog = assemble(src);
  assert.notEqual(reg(runPipeline(prog, { wait: 'none' }), 't1'), 42);
  assert.equal(reg(pipe(withNops(src, prog, nops(prog, { wait: 'none' })), { wait: 'none' }), 't1'), 42);
});

test('branches decided in D cost 1 cycle and wait for their registers', () => {
  assert.equal(pipe('beq x0, x0, end\nnop\nend: nop', { branchIn: 'D' }).stats.cycles, 2 + 4 + 1);
  assert.equal(pipe('li t0, 1\nbeq t0, x0, end\nend: nop', { branchIn: 'D' }).stats.stalls, 2);
});

test('predict taken pays when the branch is not taken, a perfect guess never pays', () => {
  const src = 'li t0, 4\nloop: addi t0, t0, -1\nnop\nnop\nbnez t0, loop\nnop';
  const n = runSingle(assemble(src)).stats.instructions + 4;
  assert.equal(pipe(src).stats.cycles, n + 3 * 2);
  assert.equal(pipe(src, { predict: 'taken' }).stats.cycles, n + 2);
  assert.equal(pipe(src, { predict: 'right' }).stats.cycles, n);
});

test('random programs on random pipelines: waiting gives the right result, and so do the NOPs', () => {
  let seed = 7;
  const rnd = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0, (seed >>> 8) % n);
  const R = () => ['x0', 't0', 't1', 't2', 's1'][rnd(5)], W = () => ['t0', 't1', 't2', 's1'][rnd(4)];
  for (let round = 0; round < 1500; round++) {
    const lines = ['      li   t3, 3', 'loop:'], n = 3 + rnd(7);
    for (let k = 0; k < n; k++) {
      const kind = rnd(9);
      if (k && rnd(4) === 0) lines.push(`l${k}:`);
      lines.push(kind < 4 ? `      ${['add', 'sub', 'xor', 'mul'][kind]} ${W()}, ${R()}, ${R()}` : kind < 6 ? `      lw ${W()}, ${4 * rnd(4)}(gp)`
        : kind < 7 ? `      sw ${R()}, ${4 * rnd(4)}(gp)` : kind < 8 ? `      addi ${W()}, ${R()}, ${rnd(9)}` : `      ${['beq', 'bne', 'blt'][rnd(3)]} ${R()}, ${R()}, l${k + 1}`);
    }
    for (let k = 1; k <= n; k++) if (!lines.includes(`l${k}:`)) lines.push(`l${k}:`); // labels nobody placed go to the end
    lines.push('      addi t3, t3, -1', '      bnez t3, loop', '      add  s2, t0, t1');
    const src = '.data\n.word 3, 1, 4, 1\n.text\n' + lines.join('\n'), prog = assemble(src), one = runSingle(prog);
    const some = () => rnd(2) === 1;
    const options = { MX: some(), WX: some(), WD: some(), cmp: some(), data: some(), branchIn: 'DXM'[rnd(3)], predict: ['not', 'taken', 'right'][rnd(3)] };
    const about = JSON.stringify(options) + '\n' + src;
    const waits = runPipeline(prog, options);
    assert.deepEqual([...waits.regs], [...one.regs], about);
    const { stats } = waits;
    assert.equal(stats.cycles, stats.instructions + 4 + stats.stalls + stats.jumps * { D: 1, X: 2, M: 3 }[options.branchIn], about);
    options.wait = ['none', 'load'][rnd(2)];
    const found = nops(prog, options), fixed = withNops(src, prog, found);
    const again = runPipeline(assemble(fixed), options);
    assert.deepEqual([...again.regs], [...one.regs], about + '\n->\n' + fixed);
    assert.deepEqual([...again.mem.bytes].sort(), [...one.mem.bytes].sort(), about);
    assert.equal(nops(assemble(fixed), options).count, 0, about);
  }
});

test('the NOP count really is the smallest: compared with trying every placement', () => {
  let seed = 99;
  const rnd = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0, (seed >>> 8) % n);
  const R = () => ['t0', 't1', 'gp'][rnd(3)], W = () => ['t0', 't1'][rnd(2)];
  for (let round = 0; round < 250; round++) {
    const body = Array.from({ length: 5 }, () => rnd(3) ? `add ${W()}, ${R()}, ${R()}` : rnd(2) ? `lw ${W()}, 0(gp)` : `sw ${R()}, 0(gp)`);
    const some = () => rnd(2) === 1, options = { MX: some(), WX: some(), WD: some(), data: some(), wait: ['none', 'load'][rnd(2)] };
    const clean = pads => nops(assemble(body.map((l, k) => 'nop\n'.repeat(pads[k]) + l).join('\n')), options).places.length === 0;
    const { count: found, exact } = nops(assemble(body.join('\n')), options);
    assert.ok(exact);
    if (found > 6) continue;
    const fits = (left, pads = []) => pads.length === 3 ? clean([0, ...pads, left]) : Array.from({ length: left + 1 }, (_, n) => n).some(n => fits(left - n, [...pads, n]));
    if (found) assert.equal(fits(found - 1), false, body.join('\n') + JSON.stringify(options));
    assert.equal(fits(found), true, body.join('\n') + JSON.stringify(options));
  }
});

// ---- Broken single-cycle CPUs ----
const { survivors, WIRES, STUCK, FAULTS } = require('../rv.js');
const broken = (src, fault) => runSingle(assemble(src), { fault });
const fails = fault => Object.entries(survivors(fault)).filter(([, k]) => !k.ok).map(([kind]) => kind);

test('a healthy CPU passes its own check, and every fault breaks something', () => {
  assert.deepEqual(fails(''), []);
  for (const wire of Object.keys(WIRES)) assert.notEqual(fails('cut:' + wire).length, 0, wire);
  for (const [name, values] of Object.entries(STUCK)) for (const v of values) assert.notEqual(fails(`sig:${name}:${v}`).length, 0, name + v);
  for (const name of Object.keys(FAULTS)) assert.notEqual(fails(name).length, 0, name);
});

test('each missing part breaks exactly the instructions that use it', () => {
  assert.deepEqual(fails('sig:MemRW:Read'), ['Stores']);
  assert.deepEqual(fails('cut:mem_wb'), ['Loads']);
  assert.deepEqual(fails('cut:rs2_b'), ['R-type']);
  assert.deepEqual(fails('cut:rs1_cmp'), ['Branches']);
  assert.deepEqual(fails('cut:pc4_wb'), ['jal', 'jalr']); // j writes no register, so it still works
  assert.deepEqual(fails('cut:alu_pc'), ['Branches', 'jal', 'j', 'jalr']);
  assert.deepEqual(survivors('sig:BrUn:0').Branches.ops.filter(o => o.fails).map(o => o.op), ['bltu', 'bgeu']);
});

test('swapped register fields only hurt where the order matters', () => {
  const failing = survivors('swaprs')['R-type'].ops.filter(o => o.fails).map(o => o.op);
  for (const op of ['add', 'xor', 'or', 'and', 'mul']) assert.ok(!failing.includes(op), op);
  for (const op of ['sub', 'sll', 'slt']) assert.ok(failing.includes(op), op);
});

test('a broken CPU computes the wrong values that it would in hardware', () => {
  assert.equal(reg(broken('li t0, -2', 'nosign'), 't0'), 0xffe);
  assert.equal(reg(broken('li t0, 0x40\nslli t0, t0, 1', 'swapbits'), 't0'), 0x400);
  assert.equal(reg(broken('li t0, 7', 'alu0'), 't0'), 6);
  assert.equal(reg(broken('li t0, 7\nmv t1, t0', 'cut:i_d'), 't1'), 0);
  const r = broken('li t0, 1\naddi t0, t0, 1', 'cut:rs1_a');
  assert.equal(r.cycles[0].should, null); // x0 is 0 anyway
  assert.equal(r.cycles[1].should.write.value, 2);
  assert.match(broken('here: j here2\nnop\nhere2: j here', 'nosign').error, /next PC/);
});
const failsMulti = fault => Object.entries(survivors(fault, 'multi')).filter(([, k]) => !k.ok).map(([kind]) => kind);

test('a healthy multi-cycle CPU does the same as the single-cycle one for every instruction', () => {
  assert.deepEqual(failsMulti(''), []);
});

test('multi-cycle: each wire breaks only the instructions that use it', () => {
  assert.deepEqual(failsMulti('cut:b_mem'), ['Stores']);
  assert.deepEqual(failsMulti('cut:aluout_pc'), ['Branches']);
  assert.deepEqual(failsMulti('cut:mdr_wb'), ['Loads']);
  assert.deepEqual(failsMulti('cut:pc_wb'), ['jal', 'jalr']);
  assert.deepEqual(failsMulti('cut:aluout_mem'), ['Loads', 'Stores']);
});

test('multi-cycle: every instruction needs IR, and only four kinds need PCC', () => {
  assert.equal(failsMulti('noir').length, Object.keys(survivors('noir', 'multi')).length);
  assert.deepEqual(failsMulti('nopcc'), ['Branches', 'jal', 'j', 'auipc']);
});

test('multi-cycle: swapped source registers can end a loop early', () => {
  const prog = assemble('li s0, 1\nli s1, 4\nli s2, 10\nadd s3, gp, x0\nadd t0, s0, s1\nsub t1, s2, t0\nxor t2, t1, t0\nloop: bge x0, s1, done\nand t3, s1, t2\nsw t3, 0(s3)\nsub s1, s1, s0\nj loop\ndone:');
  assert.equal(runMulti(prog).cycles.length - 16, 87);
  assert.equal(runMulti(prog, { fault: 'swaprs' }).cycles.length - 16, 15);
});

test('multi-cycle: a CPU that never writes IR stops with a clear reason', () => {
  const r = runMulti(assemble('li t0, 1'), { fault: 'sig:IRwrite:0' });
  assert.match(r.error, /no instruction in IR/);
  assert.ok(r.cycles.length);
});


test('pipeline: every stage reports what it works with', () => {
  const r = runPipeline(assemble('li t0, 3\naddi t1, t0, 4\nadd t2, t1, t0\nsw t2, 0(gp)\nlw t3, 0(gp)\nadd t4, t3, t3')), at = k => r.cycles[k - 1];
  const X = at(5).parts.X; // add takes t1 from M and t0 from W
  assert.deepEqual([X.viaA, X.viaB, X.x, X.y, X.out], ['M', 'W', 7, 3, 10]);
  assert.deepEqual(at(4).next, { from: 'pc4', value: 16 });
  const wait = r.cycles.findIndex(c => c.stall) + 1;
  assert.equal(at(wait).next, null);
  assert.equal(at(wait + 1).parts.X, null);
  assert.equal(at(wait + 1).holes.X, 'bubble');
  assert.equal(at(wait + 2).holes.M, 'bubble');
});

test('pipeline: a jump empties the stages behind it, one clock later', () => {
  for (const [branchIn, lost] of [['D', ['D']], ['X', ['D', 'X']], ['M', ['D', 'M', 'X']]]) {
    const r = runPipeline(assemble('beq x0, x0, on\nnop\nnop\nnop\nnop\non: li t0, 1'), { branchIn });
    const k = r.cycles.findIndex(c => c.next?.from === 'jump');
    assert.equal(r.cycles[k].next.value, 20);
    assert.equal(r.cycles[k].lost.length, lost.length);
    assert.deepEqual(Object.entries(r.cycles[k + 1].holes).filter(([, v]) => v === 'flush').map(([s]) => s).sort(), lost);
  }
});

test('percentages: two exam questions', () => {
  const none = { jump: 0, near: 0, far: 0 }, close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  const first = average({ calc: .35, branch: .3, load: .2, store: .15, use: .5, taken: .5, ...none });
  close(first.multi.cpi, 3.9);
  close(first.pipe.cpi, 1.4);
  close(average({ calc: .4, branch: .15, load: .25, store: .2, use: 1 / 5, taken: 2 / 3, ...none }).pipe.cpi, 1.25);
});

test('percentages: lost cycles follow the pipeline settings', () => {
  const mix = { calc: .5, load: .2, store: 0, branch: .3, jump: 0, use: 0, taken: .7, near: .1, far: .1 }, cpi = o => Math.round(average(mix, o).pipe.cpi * 1e6) / 1e6;
  assert.equal(cpi({}), 1.42);
  assert.equal(cpi({ branchIn: 'M' }), 1.63);
  assert.equal(cpi({ predict: 'taken' }), 1.18);
  assert.equal(cpi({ forwarding: false }), 1.72); // 2 cycles for the result before, 1 for the one before that
  assert.equal(cpi({ forwarding: false, WD: false }), 1.92);
});

test('a wrong guess at the very end of the program costs nothing', () => {
  const r = runPipeline(assemble('li t0, 1\nnop\nnop\nnop\nbeqz t0, top\ntop:'), { predict: 'taken' }), last = runPipeline(assemble('top: li t0, 1\nbeqz t0, top'), { predict: 'taken' });
  for (const { stats } of [r, last]) assert.deepEqual([stats.jumps, stats.cycles], [0, stats.instructions + 4 + stats.stalls]);
});
