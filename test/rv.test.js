'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { ABI, assemble, runSingle, runMulti, runPipeline, DATA } = require('../rv.js');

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
    ['beq t0, t1, nowhere', /not a number or a label/, 1], ['mul t0, t1, t2', /RV32I/, 1], ['frob t0', /not an instruction/, 1],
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
