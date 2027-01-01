// RISC-V core: assembler, single-cycle CPU and five-stage pipeline (RV32I, plus mul and div).
// Plain script: works in a page as window.RV and in Node through require().
(function (root) {
'use strict';

const ABI = ['zero','ra','sp','gp','tp','t0','t1','t2','s0','s1','a0','a1','a2','a3','a4','a5','a6','a7',
  's2','s3','s4','s5','s6','s7','s8','s9','s10','s11','t3','t4','t5','t6'];
const DATA = 0x10000000, STACK = 0x7ffffff0;
const LIMIT = 5000; // instructions before we call it an endless loop
const REG = new Map([['fp', 8], ...ABI.map((n, i) => [n, i]), ...ABI.map((_, i) => ['x' + i, i])]);
const hex = n => '0x' + (n >>> 0).toString(16).padStart(8, '0');

// op: [format, opcode, funct3, funct7]
const OPS = {
  add:['R',0x33,0,0], sub:['R',0x33,0,32], sll:['R',0x33,1,0], slt:['R',0x33,2,0], sltu:['R',0x33,3,0],
  xor:['R',0x33,4,0], srl:['R',0x33,5,0], sra:['R',0x33,5,32], or:['R',0x33,6,0], and:['R',0x33,7,0],
  mul:['R',0x33,0,1], mulh:['R',0x33,1,1], mulhu:['R',0x33,3,1], div:['R',0x33,4,1], divu:['R',0x33,5,1], rem:['R',0x33,6,1], remu:['R',0x33,7,1],
  addi:['I',0x13,0], slti:['I',0x13,2], sltiu:['I',0x13,3], xori:['I',0x13,4], ori:['I',0x13,6], andi:['I',0x13,7],
  slli:['H',0x13,1,0], srli:['H',0x13,5,0], srai:['H',0x13,5,32],
  lb:['L',0x03,0], lh:['L',0x03,1], lw:['L',0x03,2], lbu:['L',0x03,4], lhu:['L',0x03,5],
  sb:['S',0x23,0], sh:['S',0x23,1], sw:['S',0x23,2],
  beq:['B',0x63,0], bne:['B',0x63,1], blt:['B',0x63,4], bge:['B',0x63,5], bltu:['B',0x63,6], bgeu:['B',0x63,7],
  jal:['J',0x6f], jalr:['L',0x67,0], lui:['U',0x37], auipc:['U',0x17], ecall:['E',0x73],
};
const isLoad = i => i.fmt === 'L' && i.op !== 'jalr';
const isStore = i => i.fmt === 'S';

function encode(i) {
  const [fmt, opc, f3 = 0, f7 = 0] = OPS[i.op], m = i.imm, rd = i.rd << 7, a = i.rs1 << 15, b = i.rs2 << 20, f = f3 << 12;
  switch (fmt) {
    case 'R': return (f7 << 25 | b | a | f | rd | opc) >>> 0;
    case 'I': case 'L': return (m << 20 | a | f | rd | opc) >>> 0;
    case 'H': return (f7 << 25 | m << 20 | a | f | rd | opc) >>> 0;
    case 'S': return ((m >> 5 & 127) << 25 | b | a | f | (m & 31) << 7 | opc) >>> 0;
    case 'B': return ((m >> 12 & 1) << 31 | (m >> 5 & 63) << 25 | b | a | f | (m >> 1 & 15) << 8 | (m >> 11 & 1) << 7 | opc) >>> 0;
    case 'U': return (m << 12 | rd | opc) >>> 0;
    case 'J': return ((m >> 20 & 1) << 31 | (m >> 1 & 1023) << 21 | (m >> 11 & 1) << 20 | (m >> 12 & 255) << 12 | rd | opc) >>> 0;
    default: return opc;
  }
}

// ---------------------------------------------------------------- Assembler
class AsmError extends Error { constructor(line, message) { super(message); this.line = line; } }

const ESC = { n: '\n', t: '\t', '0': '\0', '\\': '\\', '"': '"', "'": "'" };
const unescape = s => s.replace(/\\(.)/g, (_, c) => ESC[c] ?? c);

function assemble(source) {
  const labels = new Map(), text = [], data = [];
  let inText = true, dataAt = DATA;
  const put = (value, size) => { for (let k = 0; k < size; k++) data.push([dataAt++, value >>> (8 * k) & 255]); };
  const fixups = [];

  source.split(/\r?\n/).forEach((raw, n) => {
    const line = n + 1, fail = m => { throw new AsmError(line, m); };
    // Drop comments, but not a # inside quotes
    let code = (raw.match(/^(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'|[^#"'])*/) || [''])[0].trim();
    for (let m; (m = code.match(/^([A-Za-z_.$][\w.$]*)\s*:\s*/)); code = code.slice(m[0].length)) {
      if (labels.has(m[1])) fail(`The label "${m[1]}" is defined twice`);
      labels.set(m[1], inText ? text.length * 4 : dataAt);
    }
    if (!code) return;
    const [, name, rest] = code.match(/^(\S+)\s*(.*)$/), op = name.toLowerCase();

    if (op[0] === '.') {
      const items = rest.split(/[\s,]+/).filter(Boolean);
      if (op === '.text') inText = true;
      else if (op === '.data') inText = false;
      else if (['.globl', '.global', '.section'].includes(op)) return;
      else if (inText) fail(`${op} belongs in the .data part`);
      else if (['.word', '.half', '.byte'].includes(op)) {
        const size = { '.word': 4, '.half': 2, '.byte': 1 }[op];
        for (const item of items) {
          const v = number(item);
          if (v === null) { fixups.push({ at: data.length, item, line }); put(0, size); if (size !== 4) fail(`"${item}" is not a number`); }
          else put(v, size);
        }
      } else if (['.asciiz', '.string', '.ascii'].includes(op)) {
        const m = rest.match(/^"((?:\\.|[^"\\])*)"$/) || fail(`${op} needs text in "quotes"`);
        for (const byte of new TextEncoder().encode(unescape(m[1]))) put(byte, 1);
        if (op !== '.ascii') put(0, 1);
      } else if (op === '.space' || op === '.zero') for (let k = number(rest) ?? fail('.space needs a size'); k > 0; k--) put(0, 1);
      else if (op === '.align') { const a = 2 ** (number(rest) ?? 2); while (dataAt % a) put(0, 1); }
      else fail(`"${name}" is not a directive this tool knows`);
      return;
    }
    if (!inText) fail('Instructions belong in the .text part');
    const args = rest.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/[\s,]+/).filter(Boolean);
    const parts = expand(op, args, fail);
    // li and la can become two instructions; those are shown as what they really are
    for (const [o, ...a] of parts) text.push({ op: o, args: a, line, shown: parts.length > 1 ? null : code.replace(/\s+/g, ' ') });
  });

  const value = (item, line) => {
    const v = number(item);
    if (v !== null) return v;
    const m = item.match(/^([A-Za-z_.$][\w.$]*)([+-]\d+)?$/);
    if (!m || !labels.has(m[1])) throw new AsmError(line, `"${item}" is not a number or a label in this program`);
    return labels.get(m[1]) + Number(m[2] || 0);
  };
  for (const { at, item, line } of fixups) { const v = value(item, line); for (let k = 0; k < 4; k++) data[at + k][1] = v >>> (8 * k) & 255; }

  const insts = text.map((t, n) => build(t, n * 4, value));
  return { insts, data, labels, end: insts.length * 4 };
}

function number(s) {
  const c = /^'((?:\\.|[^'\\]))'$/.exec(s);
  if (c) return unescape(c[1]).charCodeAt(0);
  if (!/^[+-]?(0x[\da-f]+|0b[01]+|\d+)$/i.test(s)) return null;
  return s[0] === '-' ? -Number(s.slice(1)) : Number(s.replace('+', ''));
}

function expand(op, a, fail) {
  const need = n => a.length === n || fail(`${op} needs ${n} operand${n === 1 ? '' : 's'}, but this has ${a.length}`);
  const branch0 = { beqz: 'beq', bnez: 'bne', bltz: 'blt', bgez: 'bge' }, swapped0 = { bgtz: 'blt', blez: 'bge' };
  const swapped = { bgt: 'blt', ble: 'bge', bgtu: 'bltu', bleu: 'bgeu' };
  if (branch0[op]) { need(2); return [[branch0[op], a[0], 'x0', a[1]]]; }
  if (swapped0[op]) { need(2); return [[swapped0[op], 'x0', a[0], a[1]]]; }
  if (swapped[op]) { need(3); return [[swapped[op], a[1], a[0], a[2]]]; }
  switch (op) {
    case 'nop': need(0); return [['addi', 'x0', 'x0', '0']];
    case 'mv': need(2); return [['addi', a[0], a[1], '0']];
    case 'not': need(2); return [['xori', a[0], a[1], '-1']];
    case 'neg': need(2); return [['sub', a[0], 'x0', a[1]]];
    case 'seqz': need(2); return [['sltiu', a[0], a[1], '1']];
    case 'snez': need(2); return [['sltu', a[0], 'x0', a[1]]];
    case 'sltz': need(2); return [['slt', a[0], a[1], 'x0']];
    case 'sgtz': need(2); return [['slt', a[0], 'x0', a[1]]];
    case 'j': need(1); return [['jal', 'x0', a[0]]];
    case 'call': need(1); return [['jal', 'ra', a[0]]];
    case 'jr': need(1); return [['jalr', 'x0', a[0], '0']];
    case 'ret': need(0); return [['jalr', 'x0', 'ra', '0']];
    case 'jal': return a.length === 1 ? [['jal', 'ra', a[0]]] : (need(2), [['jal', ...a]]);
    case 'jalr': return a.length === 1 ? [['jalr', 'ra', a[0], '0']] : [['jalr', ...a]];
    case 'la': need(2); return [['auipc', a[0], '%hi:' + a[1]], ['addi', a[0], a[0], '%lo:' + a[1]]];
    case 'li': {
      need(2);
      const v = number(a[1]);
      if (v === null) fail(`li needs a number. For a label, use la`);
      if (v < -(2 ** 31) || v >= 2 ** 32) fail(`${a[1]} does not fit in 32 bits`);
      const s = v | 0, lo = s << 20 >> 20, hi = (s - lo) >>> 12 & 0xfffff;
      if (s >= -2048 && s < 2048) return [['addi', a[0], 'x0', String(s)]];
      return lo ? [['lui', a[0], String(hi)], ['addi', a[0], a[0], String(lo)]] : [['lui', a[0], String(hi)]];
    }
  }
  if (!OPS[op]) fail(`"${op}" is not an instruction this tool knows`);
  return [[op, ...a]];
}

function build({ op, args, line, shown }, addr, value) {
  const fail = m => { throw new AsmError(line, m); };
  const [fmt] = OPS[op], reg = s => REG.get((s ?? '').toLowerCase()) ?? fail(s ? `"${s}" is not a register` : `${op} is missing a register`);
  const need = n => args.length === n || fail(`${op} needs ${n} operand${n === 1 ? '' : 's'}, but this has ${args.length}`);
  const imm = (s, lo, hi) => {
    if (s === undefined) fail(`${op} is missing a number`);
    const v = value(s, line);
    if (v < lo || v > hi) fail(`${s} is out of range for ${op} (${lo} to ${hi})`);
    return v;
  };
  const i = { op, fmt, rd: 0, rs1: 0, rs2: 0, imm: 0, uses: [], addr, line, shown };
  const target = s => {
    const v = /^[+-]?\d/.test(s ?? '') ? value(s, line) : value(s ?? '', line) - addr;
    if (v % 2) fail('A jump must land on an instruction');
    return v;
  };
  const offset = rest => { // "4(sp)", "(sp)" or "sp 4"
    const p = rest.indexOf('(');
    if (p < 0) { if (op !== 'jalr' || rest.length !== 2) fail(`Write the address like ${op} t0, 4(sp)`); return [rest[1], rest[0]]; }
    if (rest[p + 2] !== ')' || rest.length !== p + 3 || p > 1) fail(`Write the address like ${op} t0, 4(sp)`);
    return [p ? rest[0] : '0', rest[p + 1]];
  };
  switch (fmt) {
    case 'R': need(3); i.rd = reg(args[0]); i.rs1 = reg(args[1]); i.rs2 = reg(args[2]); i.uses = [i.rs1, i.rs2]; break;
    case 'I': {
      need(3); i.rd = reg(args[0]); i.rs1 = reg(args[1]); i.uses = [i.rs1];
      if (args[2].startsWith('%lo:')) { const v = value(args[2].slice(4), line) - (addr - 4); i.imm = v << 20 >> 20; }
      else i.imm = imm(args[2], -2048, 2047);
      break;
    }
    case 'H': need(3); i.rd = reg(args[0]); i.rs1 = reg(args[1]); i.imm = imm(args[2], 0, 31); i.uses = [i.rs1]; break;
    case 'L': { i.rd = reg(args[0]); const [o, b] = offset(args.slice(1)); i.imm = imm(o, -2048, 2047); i.rs1 = reg(b); i.uses = [i.rs1]; break; }
    case 'S': { i.rs2 = reg(args[0]); const [o, b] = offset(args.slice(1)); i.imm = imm(o, -2048, 2047); i.rs1 = reg(b); i.uses = [i.rs1, i.rs2]; break; }
    case 'B': need(3); i.rs1 = reg(args[0]); i.rs2 = reg(args[1]); i.imm = target(args[2]); i.uses = [i.rs1, i.rs2];
      if (i.imm < -4096 || i.imm > 4094) fail('That label is too far away for a branch'); break;
    case 'J': need(2); i.rd = reg(args[0]); i.imm = target(args[1]); break;
    case 'U': {
      need(2); i.rd = reg(args[0]);
      if (args[1].startsWith('%hi:')) { const v = value(args[1].slice(4), line) - addr; i.imm = (v - (v << 20 >> 20)) >>> 12 & 0xfffff; }
      else i.imm = imm(args[1], 0, 0xfffff);
      break;
    }
    default: need(0); i.rs1 = 10; i.rs2 = 11; i.uses = [10, 11]; // ecall reads a0 and a1
  }
  i.writes = 'RIHLJU'.includes(fmt) ? i.rd : 0; // 0 = writes nothing (x0 is never written)
  i.text = disassemble(i);
  i.shown ??= i.text;
  i.word = encode(i);
  return i;
}

function disassemble(i) {
  const d = ABI[i.rd], a = ABI[i.rs1], b = ABI[i.rs2];
  switch (i.fmt) {
    case 'R': return `${i.op} ${d}, ${a}, ${b}`;
    case 'I': case 'H': return `${i.op} ${d}, ${a}, ${i.imm}`;
    case 'L': return `${i.op} ${d}, ${i.imm}(${a})`;
    case 'S': return `${i.op} ${b}, ${i.imm}(${a})`;
    case 'B': return `${i.op} ${a}, ${b}, ${i.addr + i.imm}`;
    case 'J': return `jal ${d}, ${i.addr + i.imm}`;
    case 'U': return `${i.op} ${d}, 0x${i.imm.toString(16)}`;
    default: return 'ecall';
  }
}

// ---------------------------------------------------------------- Shared parts
function alu(op, a, b) {
  switch (op) {
    case 'sub': return a - b | 0;
    case 'sll': case 'slli': return a << (b & 31);
    case 'srl': case 'srli': return a >>> (b & 31) | 0;
    case 'sra': case 'srai': return a >> (b & 31);
    case 'slt': case 'slti': return a < b ? 1 : 0;
    case 'sltu': case 'sltiu': return a >>> 0 < b >>> 0 ? 1 : 0;
    case 'xor': case 'xori': return a ^ b;
    case 'or': case 'ori': return a | b;
    case 'and': case 'andi': return a & b;
    case 'mul': return Math.imul(a, b);
    case 'mulh': return Number(BigInt(a) * BigInt(b) >> 32n);
    case 'mulhu': return Number(BigInt(a >>> 0) * BigInt(b >>> 0) >> 32n) | 0;
    // Dividing by zero does not fail in RISC-V: it gives -1, and the remainder is the first number
    case 'div': return b ? a / b | 0 : -1;
    case 'divu': return b ? (a >>> 0) / (b >>> 0) | 0 : -1;
    case 'rem': return b ? a % b | 0 : a;
    case 'remu': return b ? (a >>> 0) % (b >>> 0) | 0 : a;
    case 'lui': return b;
    default: return a + b | 0;
  }
}
function taken(op, a, b) {
  switch (op) {
    case 'beq': return a === b;
    case 'bne': return a !== b;
    case 'blt': return a < b;
    case 'bge': return a >= b;
    case 'bltu': return a >>> 0 < b >>> 0;
    default: return a >>> 0 >= b >>> 0;
  }
}
const SIZE = { lb: 1, lbu: 1, sb: 1, lh: 2, lhu: 2, sh: 2, lw: 4, sw: 4 };
class Memory {
  constructor(data) { this.bytes = new Map(data); }
  check(i, at) {
    const size = SIZE[i.op];
    if (at % size) throw Error(`${i.shown}: address ${hex(at)} is not a multiple of ${size}`);
  }
  load(i, at) {
    at >>>= 0; this.check(i, at);
    let v = 0;
    for (let k = 0; k < SIZE[i.op]; k++) v |= (this.bytes.get(at + k) || 0) << 8 * k;
    return i.op === 'lb' ? v << 24 >> 24 : i.op === 'lh' ? v << 16 >> 16 : v | 0;
  }
  store(i, at, v) {
    at >>>= 0; this.check(i, at);
    const size = SIZE[i.op];
    for (let k = 0; k < size; k++) this.bytes.set(at + k, v >>> 8 * k & 255);
    return { at, size, value: size === 4 ? v | 0 : v & (2 ** (8 * size) - 1) };
  }
  text(at) { let s = [], b; while ((b = this.bytes.get(at++ >>> 0)) && s.length < 2000) s.push(b); return new TextDecoder().decode(new Uint8Array(s)); }
}
const freshRegs = () => { const r = new Int32Array(32); r[2] = STACK; r[3] = DATA; return r; };

// What the ALU step does with real operand values; used by both CPUs
function execute(i, a, b, mem) {
  const r = { a, b, alu: 0, wb: null, target: null, taken: null, out: null, stop: false };
  const imm = i.fmt === 'U' ? i.imm << 12 : i.imm;
  if (i.fmt === 'E') {
    if (a === 1) r.out = String(b);
    else if (a === 4) r.out = mem.text(b);
    else if (a === 11) r.out = String.fromCharCode(b & 255);
    else if (a === 10 || a === 17) r.stop = true;
    else throw Error(`ecall ${a} is not supported. Use a0 = 1 (print a number), 4 (print text), 11 (print a character) or 10 (stop)`);
    return r;
  }
  const first = 'BJ'.includes(i.fmt) || i.op === 'auipc' ? i.addr : a;
  r.alu = alu(i.fmt === 'R' || i.fmt === 'I' || i.fmt === 'H' || i.op === 'lui' ? i.op : 'add', first, i.fmt === 'R' ? b : imm);
  if (i.fmt === 'B') { r.taken = taken(i.op, a, b); if (r.taken) r.target = r.alu; }
  else if (i.fmt === 'J') { r.target = r.alu; r.wb = i.addr + 4; }
  else if (i.op === 'jalr') { r.target = r.alu & ~1; r.wb = i.addr + 4; }
  else if (!isLoad(i) && !isStore(i)) r.wb = r.alu;
  return r;
}
function checkTarget(prog, i, target) {
  if (target % 4 || target < 0 || target > prog.end) throw Error(`${i.shown}: jumps to ${hex(target)}, which is outside the program`);
}
const ENDLESS = `Stopped after ${LIMIT} instructions. Is there an endless loop?`;

// ---------------------------------------------------------------- Single cycle
// The datapath, wire by wire, so that any part of it can be broken. A fault is one of
//   'cut:<wire>'             the wire is missing, so whatever it feeds reads 0
//   'sig:<signal>:<value>'   a control signal is stuck
//   or a name from FAULTS
const WIRES = {
  pc4_pc: 'PC + 4 to the PC', alu_pc: 'ALU result to the PC', pc_add: 'PC to the +4 adder', pc_imem: 'PC to IMEM', pc_a: 'PC to the ALU',
  i_d: 'inst[11:7] to AddrD', i_a: 'inst[19:15] to AddrA', i_b: 'inst[24:20] to AddrB', i_imm: 'inst[31:7] to ImmGen',
  rs1_a: 'first register to the ALU', rs1_cmp: 'first register to the comparator', rs2_b: 'second register to the ALU', rs2_cmp: 'second register to the comparator', rs2_mem: 'second register to DMEM',
  imm_b: 'constant to the ALU', alu_mem: 'ALU result to DMEM', alu_wb: 'ALU result to the WB mux', mem_wb: 'DMEM to the WB mux', pc4_wb: 'PC + 4 to the WB mux', wb_d: 'WB mux to the registers',
};
const STUCK = { PCSel: ['+4', 'ALU'], RegWEn: ['0', '1'], ImmSel: ['I', 'S', 'B', 'U', 'J'], BrUn: ['0', '1'], BrEq: ['0', '1'], BrLT: ['0', '1'], BSel: ['Reg', 'Imm'], ASel: ['Reg', 'PC'], ALUSel: ['add'], MemRW: ['Read', 'Write'], WBSel: ['Mem', 'ALU', 'PC+4'] };
const FAULTS = {
  nosign: 'ImmGen fills with zeros instead of the sign bit',
  alu0: 'Bit 0 of the ALU result is always 0',
  swapimm: 'PC and the constant are swapped at the ALU muxes',
  swapbits: 'Bits 0, 1 and bits 2, 3 are swapped at both ALU inputs',
  swaprs: 'inst[19:15] and inst[24:20] are swapped',
  inst0: 'inst[11:7] is always 0',
};

function immGen(type, word, sign) {
  const w = word | 0, bits = (v, n) => sign ? v << 32 - n >> 32 - n : v & 2 ** n - 1;
  switch (type) {
    case 'S': return bits((w >>> 25) << 5 | w >>> 7 & 31, 12);
    case 'B': return bits((w >>> 31) << 12 | (w >>> 7 & 1) << 11 | (w >>> 25 & 63) << 5 | (w >>> 8 & 15) << 1, 13);
    case 'J': return bits((w >>> 31) << 20 | (w >>> 12 & 255) << 12 | (w >>> 20 & 1) << 11 | (w >>> 21 & 1023) << 1, 21);
    case 'U': return w & ~4095;
    default: return bits(w >>> 20, 12);
  }
}

// One instruction through the whole datapath. Changes nothing: it reports what would be written.
function datapath(i, regs, mem, pc, fault = '') {
  const wire = (name, v) => fault === 'cut:' + name ? 0 : v;
  const [, stuck, at] = fault.startsWith('sig:') ? fault.split(':') : [];
  let word = encode(i);
  if (fault === 'inst0') word &= ~(31 << 7);
  if (fault === 'swaprs') word = word & ~(1023 << 15) | (word >>> 20 & 31) << 15 | (word >>> 15 & 31) << 20;
  const rd = wire('i_d', word >>> 7 & 31), A = regs[wire('i_a', word >>> 15 & 31)], B = regs[wire('i_b', word >>> 20 & 31)];

  const load = isLoad(i), jump = i.fmt === 'J' || i.op === 'jalr';
  const c = { // * in the lecture's table = no effect on a healthy CPU. A real control unit still sends something
    ImmSel: 'SBJU'.includes(i.fmt) ? i.fmt : 'I', RegWEn: 'SBE'.includes(i.fmt) ? '0' : '1', BrUn: i.op === 'bltu' || i.op === 'bgeu' ? '1' : '0',
    ASel: 'BJ'.includes(i.fmt) || i.op === 'auipc' ? 'PC' : 'Reg', BSel: i.fmt === 'R' ? 'Reg' : 'Imm', ALUSel: 'RIH'.includes(i.fmt) || i.op === 'lui' ? i.op : 'add',
    MemRW: isStore(i) ? 'Write' : 'Read', WBSel: load ? 'Mem' : jump ? 'PC+4' : 'ALU',
  };
  if (stuck in c) c[stuck] = at;
  const x = wire('rs1_cmp', A), y = wire('rs2_cmp', B);
  c.BrEq = x === y ? '1' : '0';
  c.BrLT = taken(c.BrUn === '1' ? 'bltu' : 'blt', x, y) ? '1' : '0';
  if (stuck === 'BrEq' || stuck === 'BrLT') c[stuck] = at;
  const jumps = { beq: c.BrEq === '1', bne: c.BrEq === '0', blt: c.BrLT === '1', bltu: c.BrLT === '1', bge: c.BrLT === '0', bgeu: c.BrLT === '0' }[i.op] ?? jump;
  c.PCSel = stuck === 'PCSel' ? at : jumps ? 'ALU' : '+4';

  let imm = immGen(c.ImmSel, wire('i_imm', word), fault !== 'nosign');
  if (i.fmt === 'H' && c.ImmSel === 'I') imm &= 31; // shifts only look at 5 bits
  const pc4 = wire('pc_add', pc) + 4;
  let one = c.ASel === 'PC' ? wire('pc_a', pc) : wire('rs1_a', A), two = c.BSel === 'Imm' ? wire('imm_b', imm) : wire('rs2_b', B);
  if (fault === 'swapimm') { if (c.ASel === 'PC') one = imm; if (c.BSel === 'Imm') two = pc; }
  if (fault === 'swapbits') [one, two] = [one, two].map(v => v & ~15 | (v & 3) << 2 | v >>> 2 & 3);
  let out = alu(c.ALUSel, one, two);
  if (fault === 'alu0') out &= ~1;

  const where = wire('alu_mem', out), own = load || isStore(i), spot = own ? i : { op: 'lw', shown: i.shown }, addr = own ? where : where & ~3;
  let read = null, error = null;
  try {
    if (load || (c.WBSel === 'Mem' && c.RegWEn === '1')) read = mem.load(load ? i : spot, addr);
    if (c.MemRW === 'Write') mem.check(isStore(i) ? i : { op: 'sw', shown: i.shown }, addr);
  } catch (e) { error = e.message; }
  const wb = c.WBSel === 'Mem' ? wire('mem_wb', read ?? 0) : c.WBSel === 'ALU' ? wire('alu_wb', out) : wire('pc4_wb', pc4);
  const back = wire('wb_d', wb), next = c.PCSel === 'ALU' ? wire('alu_pc', out) & ~1 : wire('pc4_pc', pc4);
  return {
    error, signals: c, nets: { pc, pc4, A, B, x, y, imm, one, two, out, read, wb, next },
    write: c.RegWEn === '1' && rd ? { reg: rd, value: back } : null,
    store: c.MemRW === 'Write' ? { inst: isStore(i) ? i : { op: 'sw', shown: i.shown }, at: addr, value: wire('rs2_mem', B) } : null,
    next,
  };
}

// What an instruction leaves behind, to compare two CPUs
const effects = (d, regs) => d.error ? 'error' : [d.write && d.write.value !== regs[d.write.reg] ? d.write.reg + '=' + d.write.value : '', d.store ? `${d.store.inst.op} ${d.store.at >>> 0}=${d.store.value}` : '', d.next].join('|');

function runSingle(prog, { fault = '' } = {}) {
  const regs = freshRegs(), mem = new Memory(prog.data), cycles = [];
  let pc = 0, error = null;
  while (pc < prog.end) {
    if (cycles.length >= LIMIT) { error = ENDLESS; break; }
    const i = prog.insts[(fault === 'cut:pc_imem' ? 0 : pc) / 4];
    const c = { inst: i, x: null, reg: null, mem: null, out: null, signals: null, nets: null, should: null };
    try {
      if (i.fmt === 'E') {
        c.x = execute(i, regs[i.rs1], regs[i.rs2], mem);
        Object.assign(c, { out: c.x.out, signals: signals(i, c.x), nets: { pc, pc4: pc + 4 } });
        cycles.push(c);
        if (c.x.stop) break;
        pc += 4;
        continue;
      }
      const d = datapath(i, regs, mem, pc, fault), { nets: n } = d;
      const target = d.signals.PCSel === 'ALU' ? d.next : null;
      c.x = { a: n.A, b: n.B, alu: n.out, wb: d.write?.value ?? n.wb, target, taken: target !== null, out: null, stop: false };
      c.nets = n;
      if (fault) {
        c.signals = d.signals;
        const good = datapath(prog.insts[pc / 4], regs, mem, pc);
        if (effects(good, regs) !== effects(d, regs)) c.should = good;
        c.did = d;
      } else { c.signals = signals(i, c.x); c.real = d.signals; }
      if (d.error) { if (fault) cycles.push(c); throw Error(d.error); }
      if (target !== null && !fault) checkTarget(prog, i, target);
      if (d.store) c.mem = mem.store(d.store.inst, d.store.at, d.store.value);
      if (d.write) { regs[d.write.reg] = d.write.value; c.reg = d.write; }
      cycles.push(c);
      pc = d.next;
      if (fault && (pc % 4 || pc < 0 || pc > prog.end)) throw Error(`The next PC is ${hex(pc)}, where there is no instruction`);
    } catch (e) { error = e.message; break; }
  }
  return { cycles, regs, mem, error, stats: { cycles: cycles.length, instructions: cycles.length } };
}

// Which instructions still work with this fault? Each one runs many times with random values,
// on the broken CPU and on a healthy one, and both must leave the same result.
// The same question for the multi-cycle CPU: run one instruction and report it like datapath() does
function oneMulti(fetch, regs, mem, pc, fault, good) {
  const now = regs.slice(), t = { PC: pc, PCC: 0, IR: fetch(0), A: 0, B: 0, ALUOut: 0, MDR: 0 };
  const end = microRun(fetch, now, mem, t, fault, () => {}, () => null);
  const reg = now.findIndex((v, r) => v !== (good.write && good.write.reg === r ? good.write.value : regs[r]));
  return { error: end.error, write: reg < 0 ? good.write : now[reg] !== regs[reg] ? { reg, value: now[reg] } : null, store: end.stores.at(-1) || null, next: t.PC };
}
const KINDS = { 'R-type': i => i[0] === 'R', 'I-type': i => 'IH'.includes(i[0]), Loads: (i, op) => i[0] === 'L' && op !== 'jalr', Stores: i => i[0] === 'S', Branches: i => i[0] === 'B', jal: (i, op) => op === 'jal', j: (i, op) => op === 'jal', jalr: (i, op) => op === 'jalr', lui: (i, op) => op === 'lui', auipc: (i, op) => op === 'auipc' };
function survivors(fault, cpu = 'single') {
  let seed = 11;
  const rnd = n => (seed = Math.imul(seed, 1103515245) + 12345 >>> 0, (seed >>> 8) % n);
  const pick = list => list[rnd(list.length)], kinds = {};
  const mem = new Memory(Array.from({ length: 2048 }, (_, a) => [DATA + a, a * 37 + 11 & 255])); // datapath() never writes to it
  for (const [kind, is] of Object.entries(KINDS)) {
    const ops = Object.keys(OPS).filter(op => is(OPS[op], op)).map(op => {
      const [fmt] = OPS[op];
      let fails = 0, example = null;
      const N = 80;
      for (let k = 0; k < N; k++) {
        const regs = new Int32Array(32).map((_, r) => r ? pick([rnd(9), rnd(200) - 100, rnd(2 ** 24) * 256 | 0]) : 0);
        const i = { op, fmt, rd: kind === 'j' ? 0 : 5 + rnd(3), rs1: 8 + rnd(3), rs2: 11 + rnd(3), imm: 0, uses: [], writes: 0, addr: 0 };
        if (rnd(3) === 0) regs[i.rs2] = regs[i.rs1];
        const size = SIZE[op] || 1, wide = { B: 12, J: 20 }[fmt];
        i.imm = fmt === 'H' ? rnd(32) : fmt === 'U' ? rnd(2 ** 20) : wide ? (rnd(60) - 30) * 4 || 8 : (rnd(120) - 60) * size;
        if (SIZE[op]) regs[i.rs1] = DATA + 1024 + rnd(64) * size;
        const pc = 400 + 4 * rnd(200), r = n => ABI[n];
        i.shown = fmt === 'R' ? `${op} ${r(i.rd)}, ${r(i.rs1)}, ${r(i.rs2)}` : fmt === 'S' ? `${op} ${r(i.rs2)}, ${i.imm}(${r(i.rs1)})` : fmt === 'L' ? `${op} ${r(i.rd)}, ${i.imm}(${r(i.rs1)})`
          : fmt === 'B' ? `${op} ${r(i.rs1)}, ${r(i.rs2)}, ${i.imm}` : 'JU'.includes(fmt) ? `${op} ${r(i.rd)}, ${i.imm}` : `${op} ${r(i.rd)}, ${r(i.rs1)}, ${i.imm}`;
        const other = { op: 'addi', fmt: 'I', rd: 0, rs1: 0, rs2: 0, imm: 0, shown: 'nop' }, good = datapath(i, regs, mem, pc);
        const bad = cpu === 'multi' ? oneMulti(at => at === pc ? i : other, regs, mem, pc, fault, good) : datapath(fault === 'cut:pc_imem' ? other : i, regs, mem, pc, fault);
        if (effects(good, regs) === effects(bad, regs)) continue;
        fails++;
        const weight = Math.abs(regs[i.rs1]) + Math.abs(regs[i.rs2]) + Math.abs(i.imm); // small numbers explain best
        if (!example || weight < example.weight) example = { weight, inst: i, a: regs[i.rs1], b: regs[i.rs2], good, did: bad, pc };
      }
      return { op, fails, always: fails === N, example };
    });
    kinds[kind] = { ok: ops.every(o => !o.fails), ops };
  }
  return kinds;
}

// Control signals, named and valued as in the lecture 10 truth table. * = doesn't matter
function signals(i, x) {
  const s = { PCSel: x.target === null ? '+4' : 'ALU', ImmSel: '*', RegWEn: '1', BrUn: '*', BrEq: '*', BrLT: '*', ASel: 'Reg', BSel: 'Imm', ALUSel: '', MemRW: 'Read', WBSel: 'ALU' };
  switch (i.fmt) {
    case 'R': s.BSel = 'Reg'; s.ALUSel = 'R'; break;
    case 'I': case 'H': s.ImmSel = 'I'; s.ALUSel = 'I'; break;
    case 'L': s.ImmSel = 'I'; if (i.op === 'jalr') { s.ALUSel = 'I'; s.WBSel = 'PC+4'; } else { s.ALUSel = 'LS'; s.WBSel = 'Mem'; } break;
    case 'S': Object.assign(s, { ImmSel: 'S', ALUSel: 'LS', MemRW: 'Write', RegWEn: '0', WBSel: '*' }); break;
    case 'B': {
      Object.assign(s, { ImmSel: 'B', ASel: 'PC', ALUSel: 'B', RegWEn: '0', WBSel: '*' });
      if (i.op === 'beq' || i.op === 'bne') s.BrEq = x.a === x.b ? '1' : '0';
      else { const u = i.op.endsWith('u'); s.BrUn = u ? '1' : '0'; s.BrLT = taken(u ? 'bltu' : 'blt', x.a, x.b) ? '1' : '0'; }
      break;
    }
    case 'J': Object.assign(s, { ImmSel: 'J', ASel: 'PC', ALUSel: 'J', WBSel: 'PC+4' }); break;
    case 'U': Object.assign(s, { ImmSel: 'U', ALUSel: 'U', ASel: i.op === 'lui' ? '*' : 'PC' }); break;
    default: Object.assign(s, { RegWEn: '0', ASel: '*', BSel: '*', ALUSel: '*', WBSel: '*' });
  }
  return s;
}

// ---------------------------------------------------------------- Multi-cycle
// States 0 to 9 are the lecture's controller. State 10 finishes instructions with a
// constant, as in the tutorial. 11 is ours, for ecall.
const STATES = {
  0: ['F', 'Fetch'], 1: ['D', 'Decode'], 2: ['X', 'Address or constant'], 3: ['M', 'Read memory'], 4: ['W', 'Write loaded value'],
  5: ['M', 'Write memory'], 6: ['X', 'Two registers'], 7: ['W', 'Write result'], 8: ['X', 'Branch'], 9: ['X', 'Jump'],
  10: ['W', 'Write result'], 11: ['X', 'System call'],
};
function path(i) {
  if (i.fmt === 'R') return [0, 1, 6, 7];
  if (isLoad(i)) return [0, 1, 2, 3, 4];
  if (isStore(i)) return [0, 1, 2, 5];
  if (i.fmt === 'B') return [0, 1, 8];
  if (i.fmt === 'J' || i.op === 'jalr') return [0, 1, 9];
  if (i.fmt === 'E') return [0, 1, 11];
  return [0, 1, 2, 10];
}
// Only the signals that matter in each state, as in the lecture's state diagram
function stateSignals(state, i) {
  switch (state) {
    case 0: return { PCCen: 1, IRwrite: 1, ASel: 'PC', BSel: 4, ALUSel: 'Fetch', PCSource: 'ALU', PCwrite: 1 };
    case 1: return { ImmSel: 'B', ASel: 'PCC', BSel: 'Imm', ALUSel: 'Dec' };
    case 2: return { ImmSel: i.fmt === 'S' || i.fmt === 'U' ? i.fmt : 'I', ASel: i.op === 'auipc' ? 'PCC' : i.op === 'lui' ? '*' : 'Reg', BSel: 'Imm',
      ALUSel: 'LS'.includes(i.fmt) || i.op === 'addi' ? 'LS' : i.fmt === 'U' ? 'U' : 'I' };
    case 3: return { MemRW: 'Read', MDRwrite: 1 };
    case 4: return { WBSel: 'MDR', RegWEn: 1 };
    case 5: return { MemRW: 'Write' };
    case 6: return { ASel: 'Reg', BSel: 'Reg', ALUSel: 'R' };
    case 7: case 10: return { RegWEn: 1, WBSel: 'ALUOut' };
    case 8: return { ASel: 'Reg', BSel: 'Reg', ALUSel: 'B', PCSource: 'ALUOut', PCwrCond: 1 };
    case 9: return { ImmSel: i.fmt === 'J' ? 'J' : 'I', ASel: i.fmt === 'J' ? 'PCC' : 'Reg', BSel: 'Imm', ALUSel: 'J', PCSource: 'ALU', PCwrite: 1, RegWEn: 1, WBSel: 'PC' };
    default: return {};
  }
}
// The multi-cycle datapath can be broken too, with its own wires and signals
const M_WIRES = {
  pc_imem: 'PC to IMEM', pc_pcc: 'PC to PCC', pc_a: 'PC to the ALU', pc_wb: 'PC to the registers', pcc_a: 'PCC to the ALU',
  ir_d: 'IR[11:7] to AddrD', ir_a: 'IR[19:15] to AddrA', ir_b: 'IR[24:20] to AddrB', ir_imm: 'IR[31:7] to ImmGen',
  a_a: 'A to the ALU', b_b: 'B to the ALU', b_mem: 'B to DMEM', imm_b: 'constant to the ALU',
  alu_out: 'ALU result to ALUOut', alu_pc: 'ALU result to the PC', aluout_pc: 'ALUOut to the PC', aluout_wb: 'ALUOut to the registers', aluout_mem: 'ALUOut to DMEM',
  mem_mdr: 'DMEM to MDR', mdr_wb: 'MDR to the registers', wb_d: 'WB mux to DataD',
};
const M_STUCK = { PCSource: ['ALUOut', 'ALU'], PCwrite: ['0', '1'], PCwrCond: ['0'], PCCen: ['0', '1'], IRwrite: ['0'], WBSel: ['ALUOut', 'MDR', 'PC'], RegWEn: ['0', '1'], ImmSel: ['I', 'S', 'B', 'U', 'J'], ASel: ['Reg', 'PC', 'PCC'], BSel: ['Reg', '4', 'Imm'], ALUSel: ['add'], MemRW: ['Read', 'Write'], MDRwrite: ['0'] };
const M_FAULTS = {
  noir: 'IR is missing, so its input goes straight to its output',
  nopcc: 'PCC is missing, so its input goes straight to its output',
  swaprs: 'IR[19:15] and IR[24:20] are swapped',
  inst0: 'IR[11:7] is always 0',
  nosign: FAULTS.nosign,
  alu0: FAULTS.alu0,
};
const BREAK = { single: { wires: WIRES, stuck: STUCK, faults: FAULTS }, multi: { wires: M_WIRES, stuck: M_STUCK, faults: M_FAULTS } };

// What a control unit really sends in each state, including the signals that don't matter there
function allSignals(state, i, stuck, at) {
  const c = { PCSource: 'ALU', PCwrite: 0, PCwrCond: 0, PCCen: 0, IRwrite: 0, WBSel: 'ALUOut', RegWEn: 0, ImmSel: 'I', ASel: 'Reg', BSel: 'Reg', ALUSel: 'add', MemRW: 'Read', MDRwrite: 0, ...stateSignals(state, i) };
  if (c.ASel === '*') c.ASel = 'Reg';
  for (const k in c) c[k] = String(c[k]);
  if (stuck in c) c[stuck] = at;
  return c;
}

// One instruction, from fetch until the controller returns to state 0. `t` holds PC and the temporary
// registers, `each` is called with every cycle, and `store` does the memory writes.
function microRun(fetch, regs, mem, t, fault, each, store) {
  const wire = (name, v) => fault === 'cut:' + name ? 0 : v;
  const [, stuck, at] = fault.startsWith('sig:') ? fault.split(':') : [];
  let state = 0, x = null, error = null;
  const stores = [];
  for (let n = 0; n < 8; n++) {
    const fetched = state === 0 || fault === 'noir' ? fetch(wire('pc_imem', t.PC)) : null, before = { ...t };
    if (fault === 'noir') t.IR = fetched;
    const i = (state === 0 && fetched) || t.IR;
    if (!i) { error = 'There is no instruction in IR'; break; }
    const c = allSignals(state, i, stuck, at), alive = [0, 1, 2, 6, 8, 9].includes(state);
    let word = i.fmt === 'E' ? 0x73 : encode(i);
    if (fault === 'inst0') word &= ~(31 << 7);
    if (fault === 'swaprs') word = word & ~(1023 << 15) | (word >>> 20 & 31) << 15 | (word >>> 15 & 31) << 20;
    let imm = immGen(c.ImmSel, wire('ir_imm', word), fault !== 'nosign');
    if (i.fmt === 'H' && c.ImmSel === 'I') imm &= 31;
    const PCC = fault === 'nopcc' ? t.PC : t.PCC;
    const one = c.ASel === 'PC' ? wire('pc_a', t.PC) : c.ASel === 'PCC' ? wire('pcc_a', PCC) : wire('a_a', t.A);
    const two = c.BSel === 'Imm' ? wire('imm_b', imm) : c.BSel === '4' ? 4 : wire('b_b', t.B);
    const own = state === 6 || (state === 2 && ('IH'.includes(i.fmt) || i.op === 'lui'));
    let out = state === 8 ? one - two | 0 : alu(own && c.ALUSel !== 'add' ? i.op : 'add', one, two);
    if (fault === 'alu0') out &= ~1;
    const yes = state === 8 && taken(i.op, one, two);
    const now = { state, inst: i, signals: stateSignals(state, i), real: c, nets: { imm, one, two, out: alive ? out : null, yes, PCC }, before, reg: null, mem: null, out: null, wrotePC: false };
    const PC = t.PC, where = wire('aluout_mem', t.ALUOut);
    try {
      if (state === 11) { x = execute(i, t.A, t.B, mem); now.out = x.out; }
      if (c.MemRW === 'Write') {
        const as = isStore(i) ? i : { op: 'sw', shown: i.shown };
        mem.check(as, isStore(i) ? where : where & ~3);
        const put = { inst: as, at: isStore(i) ? where : where & ~3, value: wire('b_mem', t.B) };
        stores.push(put);
        now.mem = store(put);
      }
      if (c.MDRwrite === '1') t.MDR = wire('mem_mdr', isLoad(i) ? mem.load(i, where) : 0);
    } catch (e) { error = e.message; }
    if (state === 0 && c.IRwrite === '1') t.IR = i;
    if (state === 1) [t.A, t.B] = i.fmt === 'E' ? [regs[i.rs1], regs[i.rs2]] : [regs[wire('ir_a', word >>> 15 & 31)], regs[wire('ir_b', word >>> 20 & 31)]];
    if (c.PCCen === '1') t.PCC = wire('pc_pcc', PC);
    if (c.RegWEn === '1') {
      const v = wire('wb_d', c.WBSel === 'MDR' ? wire('mdr_wb', t.MDR) : c.WBSel === 'PC' ? wire('pc_wb', PC) : wire('aluout_wb', t.ALUOut)), rd = wire('ir_d', word >>> 7 & 31);
      now.nets.wb = v;
      if (rd) { regs[rd] = v; now.reg = { reg: rd, value: v }; }
    }
    if (c.PCwrite === '1' || (c.PCwrCond === '1' && yes)) {
      t.PC = c.PCSource === 'ALU' ? wire('alu_pc', out) & (i.op === 'jalr' ? ~1 : -1) : wire('aluout_pc', t.ALUOut);
      now.wrotePC = true;
    }
    if ([1, 2, 6].includes(state)) t.ALUOut = wire('alu_out', out);
    now.temps = { ...t, PCC: fault === 'nopcc' ? t.PC : t.PCC };
    each(now, i, x);
    if (error || (x && x.stop)) break;
    const way = path(i);
    state = way[way.indexOf(state) + 1] ?? 0;
    if (state === 0) break;
  }
  return { error, stores, stop: !!(x && x.stop) };
}

function runMulti(prog, { fault = '' } = {}) {
  const regs = freshRegs(), mem = new Memory(prog.data), rows = [], cycles = [];
  const t = { PC: 0, PCC: 0, IR: null, A: 0, B: 0, ALUOut: 0, MDR: 0 }; // kept between the cycles of one instruction
  const show = v => ({ ...v, IR: v.IR ? v.IR.shown : '' });
  let error = null;
  while (t.PC < prog.end) {
    if (rows.length >= LIMIT) { error = ENDLESS; break; }
    const pc = t.PC, inst = prog.insts[pc / 4], row = { id: rows.length, inst, cells: {}, killedAt: null, x: null };
    const old = fault ? regs.slice() : regs, good = fault && inst.fmt !== 'E' ? datapath(inst, old, mem, pc) : null;
    rows.push(row);
    const end = microRun(at => prog.insts[at / 4], regs, mem, t, fault, (now, i) => {
      const { state, nets: n } = now, stage = STATES[state][0];
      now.slots = { F: null, D: null, X: null, M: null, W: null, [stage]: row.id };
      now.notes = [];
      now.before = show(now.before);
      now.temps = show(now.temps);
      if ([2, 6, 8, 9].includes(state)) row.x = { a: +now.before.A, b: +now.before.B, alu: n.out, wb: null, target: now.wrotePC ? t.PC : null, taken: state === 8 ? n.yes : null, out: null, stop: false };
      if (state === 11) row.x = { a: +now.before.A, b: +now.before.B, out: now.out, stop: [10, 17].includes(+now.before.A) };
      if (state === 3) row.x.wb = t.MDR;
      if (now.reg && row.x) row.x.wb = now.reg.value;
      cycles.push(now);
      row.cells[cycles.length] = stage;
    }, put => mem.store(put.inst, put.at, put.value));
    if (good) {
      // Compare what the whole instruction left behind with a healthy CPU
      const reg = regs.findIndex((v, r) => v !== (good.write && good.write.reg === r ? good.write.value : old[r]));
      const did = { error: end.error, write: reg >= 0 && regs[reg] !== old[reg] ? { reg, value: regs[reg] } : reg >= 0 ? null : good.write, store: end.stores.at(-1) || null, next: t.PC };
      const last = cycles.at(-1);
      if (reg >= 0 || effects({ ...did, write: null }, old) !== effects({ ...good, write: null }, old)) Object.assign(last, { should: good, did });
      last.inst = inst;
      last.ends = true;
    }
    if (end.error) { error = end.error; break; }
    if (end.stop) break;
    if (t.PC % 4 || t.PC < 0 || t.PC > prog.end) {
      if (!fault) { try { checkTarget(prog, inst, t.PC); } catch (e) { error = e.message; } } else error = `The next PC is ${hex(t.PC)}, where there is no instruction`;
      break;
    }
  }
  return { cycles, rows, regs, mem, error, stats: { cycles: cycles.length, instructions: rows.length } };
}

// ---------------------------------------------------------------- Pipeline
// Exams change what the pipeline can do, so every part has its own switch:
//   MX, WX, WD   values can go from M to X, from W to X, and from W to D (through the register file)
//   cmp, data    forwarding also reaches the branch comparator, and the value that a store writes
//   wait         the hazard unit holds instructions back: 'all' hazards, only after a 'load', or 'none'
//   branchIn     the stage that decides jumps: D, X or M
//   predict      what fetch assumes about a branch: 'not' taken, 'taken', or always 'right'
function pipeline({ forwarding = true, ...rest } = {}) {
  return { MX: forwarding, WX: forwarding, WD: true, cmp: true, data: true, wait: 'all', branchIn: 'X', predict: 'not', ...rest };
}
const COST = { D: 1, X: 2, M: 3 }; // cycles lost when the CPU fetched the wrong way
const isJump = i => i.fmt === 'B' || i.fmt === 'J' || i.op === 'jalr';

// Where an instruction uses a register it reads: in D ('early'), in the comparator, as store data, or in the ALU
function useOf(i, second, p) {
  if (p.branchIn === 'D' && isJump(i)) return 'early';
  return i.fmt === 'B' ? 'cmp' : i.fmt === 'S' && second ? 'data' : 'alu';
}
// Every register the instruction needs, and how it uses it
function needs(i, p) {
  const list = [];
  if (i.rs1 && i.uses.includes(i.rs1)) list.push({ reg: i.rs1, use: useOf(i, false, p) });
  if (i.rs2 && i.uses.includes(i.rs2) && 'RSBE'.includes(i.fmt)) list.push({ reg: i.rs2, use: useOf(i, true, p) });
  return list;
}
// Can a value arrive in time when its writer is `gap` cycles ahead of its reader?
function arrives(gap, use, fromLoad, p) {
  if (gap > 3) return true;
  if (gap === 3) return p.WD;
  if (use === 'early' || (use === 'cmp' && !p.cmp) || (use === 'data' && !p.data)) return false;
  return gap === 2 ? p.WX : p.MX && !fromLoad;
}

function runPipeline(prog, options) {
  const p = pipeline(options), regs = freshRegs(), mem = new Memory(prog.data), rows = [], cycles = [];
  let F = null, D = null, X = null, M = null, W = null, pc = 0, stopped = false, error = null;
  let stalls = 0, flushed = 0, retired = 0, jumps = 0;
  let future = p.predict === 'right' ? runSingle(prog).cycles : null; // a perfect predictor knows the path
  const short = r => r.inst.shown.split(' ')[0];
  let holes = {}; // why a stage has no instruction: a 'bubble' from waiting, or one that was 'flushed'

  while (true) {
    if (!F && !stopped && prog.insts[pc / 4] && pc < prog.end) {
      F = { id: rows.length, inst: prog.insts[pc / 4], cells: {}, killedAt: null, a: 0, b: 0, x: null, guess: null };
      const i = F.inst;
      if (future) F.guess = future[rows.length]?.x.target ?? null;
      else if (p.predict === 'taken' && 'BJ'.includes(i.fmt)) F.guess = i.addr + i.imm;
      rows.push(F);
      pc = F.guess ?? pc + 4;
    }
    if (!F && !D && !X && !M && !W) break;
    if (retired >= LIMIT) { error = ENDLESS; break; }
    const c = cycles.length + 1;
    // parts: what each stage has and makes in this cycle. next: what goes into the PC, and from where
    const now = { slots: {}, notes: [], reg: null, mem: null, out: null, parts: {}, holes, next: null, stall: false, lost: [] };
    for (const [stage, row] of Object.entries({ F, D, X, M, W })) {
      now.slots[stage] = row ? row.id : null;
      now.parts[stage] = row ? { inst: row.inst, signals: row.inst && stage !== 'F' && stage !== 'D' ? signals(row.inst, stage === 'X' ? {} : row.x) : null } : null;
      if (row) row.cells[c] = stage;
    }
    cycles.push(now);
    if (M) Object.assign(now.parts.M, { alu: M.x.alu, b: M.x.b });
    if (W) now.parts.W.wb = W.inst.writes ? W.x.wb : null;
    if (X) Object.assign(now.parts.X, { A: X.a, B: X.b, viaA: 'Reg', viaB: 'Reg', done: false });
    const note = (type, row, text, more) => now.notes.push({ type, row: row.id, text, ...more });

    let target = null, by = null, stall = false;
    // The jump is known now. Was the right instruction fetched after it?
    const decide = row => {
      if (!isJump(row.inst)) return;
      const to = row.x.target;
      if (to !== null) checkTarget(prog, row.inst, to);
      if (to !== row.guess) { by = row; target = to ?? row.inst.addr + 4; }
    };
    const save = () => { if (W && W.inst.writes) { regs[W.inst.rd] = W.x.wb; now.reg = { reg: W.inst.rd, value: W.x.wb }; } };
    try {
      if (W) retired++;
      if (p.WD) save(); // the register file is written in the first half of the cycle
      // M: data memory
      if (M && isLoad(M.inst)) M.x.wb = now.parts.M.read = mem.load(M.inst, M.x.alu);
      if (M && isStore(M.inst)) now.mem = mem.store(M.inst, M.x.alu, M.x.b);
      if (p.branchIn === 'M' && M) decide(M);
      // X: forward, compute, decide branches. Skipped if a jump in M is about to throw it away
      if (X && target === null) {
        const operand = (reg, read, second) => {
          if (!reg || !X.inst.uses.includes(reg)) return read;
          const use = useOf(X.inst, second, p), which = second ? 'b' : 'a', via = second ? 'viaB' : 'viaA';
          if (arrives(1, use, false, p) && M && M.inst.writes === reg) {
            now.parts.X[via] = 'M';
            if (isLoad(M.inst)) return M.x.alu; // too early: this is still the address
            note('forward', X, `${short(X)} takes ${ABI[reg]} straight from ${short(M)}, which just computed it. It isn't in the register file yet.`,
              { from: M.id, path: 'EX/MEM', rule: `1${which}`, reg });
            return M.x.wb;
          }
          if (arrives(2, use, false, p) && W && W.inst.writes === reg && !(M && M.inst.writes === reg)) {
            now.parts.X[via] = 'W';
            note('forward', X, `${short(X)} takes ${ABI[reg]} from ${short(W)}, which is only now writing it back. ${short(X)} read its registers a cycle too early.`,
              { from: W.id, path: 'MEM/WB', rule: `2${which}`, reg });
            return W.x.wb;
          }
          return read;
        };
        X.a = operand(X.inst.rs1, X.a, false);
        X.b = 'RSBE'.includes(X.inst.fmt) ? operand(X.inst.rs2, X.b, true) : X.b;
        X.x = execute(X.inst, X.a, X.b, mem);
        now.out = X.x.out;
        const i = X.inst;
        Object.assign(now.parts.X, { done: true, signals: signals(i, X.x), x: X.a, y: X.b, imm: 'RE'.includes(i.fmt) ? null : i.fmt === 'U' ? i.imm << 12 : i.imm, out: i.fmt === 'E' ? null : X.x.alu });
        if (X.x.stop) { stopped = true; by = X; target = prog.end; }
        if (p.branchIn === 'X') decide(X);
      }
      // D: read registers, or wait for a value
      if (D) {
        const writer = reg => [X, M, W].findIndex(r => r && r.inst.writes === reg); // the newest one
        const late = target === null ? needs(D.inst, p).map(n => ({ ...n, gap: writer(n.reg) + 1 }))
          .filter(n => n.gap && !arrives(n.gap, n.use, isLoad([X, M, W][n.gap - 1].inst), p)) : [];
        const waits = p.wait === 'all' ? late[0] : p.wait === 'load' && X && isLoad(X.inst) ? late.find(n => n.gap === 1) : null;
        if (waits) {
          stall = true;
          stalls++;
          D.stalls = (D.stalls || 0) + 1;
          const from = [X, M, W][waits.gap - 1], load = isLoad(from.inst), reg = ABI[waits.reg];
          note('stall', D, waits.use === 'early' ? `${short(D)} compares its registers already in D, so it waits until ${short(from)} has written ${reg}.`
            : load && waits.gap === 1 && p.WX ? `${short(D)} needs ${reg}, but ${short(from)} only gets it from memory in M. Forwarding can't send a value back in time, so ${short(D)} waits 1 cycle.`
            : `${short(D)} needs ${reg}, but ${short(from)} hasn't written it back yet and no forwarding path brings it here. ${short(D)} waits in D.`,
            { from: from.id, reg: waits.reg });
        } else {
          D.a = regs[D.inst.rs1];
          D.b = regs[D.inst.rs2];
          for (const n of late) {
            const from = [X, M, W][n.gap - 1];
            note('stale', D, `${short(D)} needs the ${ABI[n.reg]} that ${short(from)} is still working on. No path brings it in time and this CPU doesn't wait, so ${short(D)} uses a wrong value. A NOP between them fixes it.`, { from: from.id, reg: n.reg });
          }
          const r = p.WD && W && D.inst.uses.find(r => r && r === W.inst.writes);
          if (r && target === null) note('regfile', D, `${short(D)} reads ${ABI[r]} in the same cycle that ${short(W)} writes it. The register file passes the new value through.`, { from: W.id, reg: r });
          if (p.branchIn === 'D' && target === null && isJump(D.inst)) { D.x = execute(D.inst, D.a, D.b, mem); decide(D); }
        }
      }
      if (!p.WD) save();
    } catch (e) { error = e.message; break; }

    if (M) now.parts.M.wb = M.inst.writes ? M.x.wb : null;
    // Clock edge: everyone moves on
    const early = by !== null && by === D, late = by !== null && by === M;
    now.stall = stall;
    now.next = target !== null ? { from: by.x.stop ? 'stop' : 'jump', value: target } : stall || !F ? null : { from: F.guess === null ? 'pc4' : 'guess', value: pc };
    holes = { W: holes.M, M: holes.X };
    W = M;
    M = X;
    if (target !== null) {
      const lost = [late && M, !early && D, F].filter(Boolean); // M is the instruction that was in X
      now.lost = lost.map(r => r.id);
      if (late && M) holes.M = 'flush';
      if (!early && D) holes.X = 'flush';
      if (F) holes.D = 'flush';
      for (const row of lost) {
        row.killedAt = c + 1; row.cells[c + 1] = 'x'; flushed++;
        stalls -= row.stalls || 0; // it waited, but the jump's lost cycles already cover that
      }
      const names = lost.map(r => r.inst.shown).join(' and '), cost = COST[p.branchIn];
      if (by.x.stop) { if (lost.length) note('flush', by, `The program stops here, so ${names} ${lost.length > 1 ? 'are' : 'is'} thrown away.`); }
      else note('flush', by, (by.x.target === null ? `${short(by)} doesn't jump, but the CPU had guessed that it would. It finds out in ${p.branchIn}. ` : `${short(by)} jumps to ${hex(target)}, and the CPU only acts on it in ${p.branchIn}. `) +
        (lost.length ? `${names} ${lost.length > 1 ? 'were' : 'was'} fetched by mistake and become${lost.length > 1 ? '' : 's'} NOP${lost.length > 1 ? 's' : ''}. ` : '') + (target < prog.end ? `Cost: ${cost} cycle${cost > 1 ? 's' : ''}.` : 'The program ends here, so no cycle is lost.'));
      if (!by.x.stop && target < prog.end) jumps++; // with nothing left to fetch, no cycle is lost
      if (late) M = null;
      X = early ? D : null;
      D = F = null;
      pc = target;
      future = null; // only wrong values can send a perfect predictor off its path
    } else if (stall) { X = null; holes.X = 'bubble'; }
    else { X = D; D = F; F = null; }
  }
  return { cycles, rows, regs, mem, error, stats: { cycles: cycles.length, instructions: retired, stalls, flushed, jumps } };
}

// ---------------------------------------------------------------- A program known only by percentages
// Exams often give no code, only how common each kind of instruction is. Every share is a fraction of 1:
//   calc, load, store, branch, jump   of all instructions
//   use, taken                        of the loads, how many are used right away; of the branches, how many jump
//   near, far                         of all instructions, how many need the result of the one before, or of the one before that
// Returns the average number of cycles per instruction, as a list of terms to add up.
function average(mix, options) {
  const p = pipeline(options), wait = (gap, load) => { let d = 0; while (!arrives(gap + d, 'alu', load, p)) d++; return d; };
  const wrong = { not: mix.taken, taken: 1 - mix.taken, right: 0 }[p.predict], lost = COST[p.branchIn];
  const multi = Object.entries({ calc: 4, load: 5, store: 4, branch: 3, jump: 3 }).map(([kind, cost]) => ({ kind, shares: [mix[kind]], cost }));
  const pipe = [
    { kind: 'use', shares: [mix.load, mix.use], cost: wait(1, true) },
    { kind: 'near', shares: [mix.near], cost: wait(1, false) },
    { kind: 'far', shares: [mix.far], cost: wait(2, false) },
    { kind: 'branch', shares: [mix.branch, wrong], cost: lost },
    { kind: 'jump', shares: [mix.jump], cost: p.predict === 'not' ? lost : 0 },
  ];
  const sum = list => list.reduce((a, { shares, cost }) => a + shares.reduce((x, y) => x * y, cost), 0), used = list => list.filter(r => r.cost && r.shares.every(Boolean));
  return { multi: { terms: used(multi), cpi: sum(multi) }, pipe: { terms: used(pipe), cpi: 1 + sum(pipe), costs: Object.fromEntries(pipe.map(r => [r.kind, r.cost])) } };
}

// ---------------------------------------------------------------- How many NOPs does the code need?
// Follows the path the program really takes and finds the fewest NOPs, as written in the code,
// that let every value arrive in time on this pipeline.
function nops(prog, options) {
  const p = pipeline(options), trace = runSingle(prog).cycles, rules = new Map();
  if (p.wait === 'all') return { count: 0, exact: true, places: [] };
  const step = trace.map((c, k) => {
    if (!k) return null;
    const { inst: was, x } = trace[k - 1], jumped = x.target !== null;
    const wrong = !isJump(was) || p.predict === 'right' ? false : p.predict === 'taken' && was.op !== 'jalr' ? !jumped : jumped;
    const held = p.wait === 'load' && isLoad(was) && was.writes && needs(c.inst, p).some(n => n.reg === was.writes);
    return { at: c.inst.addr / 4, jumped, lost: wrong ? COST[p.branchIn] : 0, held };
  });
  trace.forEach(({ inst }, k) => {
    for (const n of needs(inst, p)) for (let w = k - 1; w >= Math.max(0, k - 3); w--) if (trace[w].inst.writes === n.reg) {
      const steps = step.slice(w + 1, k + 1), load = isLoad(trace[w].inst);
      const key = JSON.stringify([steps, n.use, load, n.reg]);
      if (!rules.has(key)) rules.set(key, { steps, use: n.use, load, reg: n.reg, from: trace[w].inst, to: inst });
      break;
    }
  });
  const all = [...rules.values()];
  // extra: NOPs in front of each instruction. above: those that sit above the label, so a jump skips them
  const gap = (r, extra, above) => r.steps.reduce((t, st) => {
    const n = st.jumped && above?.has(st.at) ? 0 : extra.get(st.at) || 0;
    return t + 1 + n + st.lost + (st.held && !n ? 1 : 0);
  }, 0);
  const broken = (extra, above) => all.filter(r => !arrives(gap(r, extra, above), r.use, r.load, p));
  const plus = (extra, at, n = 1) => new Map(extra).set(at, (extra.get(at) || 0) + n);
  const missing = (r, extra) => { let d = 1; const g = gap(r, extra); while (!arrives(g + d, r.use, r.load, p)) d++; return d; };

  // A quick answer first: fix each broken pair right in front of its reader
  let best = new Map(), bad;
  while ((bad = broken(best)).length) best = plus(best, bad[0].steps.at(-1).at);
  const size = m => [...m.values()].reduce((a, b) => a + b, 0);
  // Then look for a smaller one. Any smaller answer adds a NOP somewhere inside each broken pair
  let looks = 0, exact = true;
  const seen = new Set();
  const search = extra => {
    if (looks++ > 60000) { exact = false; return; }
    const id = [...extra].filter(([, n]) => n).sort((a, b) => a[0] - b[0]).join(';');
    if (seen.has(id)) return;
    seen.add(id);
    const bad = broken(extra);
    if (!bad.length) { if (size(extra) < size(best)) best = extra; return; }
    // Pairs that share no gap each need their own NOPs
    let least = 0;
    const used = new Set();
    for (const r of bad) {
      if (r.steps.some(st => used.has(st.at))) continue;
      r.steps.forEach(st => used.add(st.at));
      const often = Math.max(...r.steps.map(st => r.steps.filter(o => o.at === st.at).length)); // a short loop passes a NOP more than once
      least += Math.ceil(missing(r, extra) / often);
    }
    if (size(extra) + least >= size(best)) return;
    const r = bad.reduce((a, b) => b.steps.length < a.steps.length ? b : a);
    for (const at of new Set(r.steps.map(st => st.at).reverse())) search(plus(extra, at));
  };
  search(new Map());

  const above = new Set();
  for (const at of best.keys()) if (step.some(st => st && st.at === at && st.jumped)) { above.add(at); if (broken(best, above).length) above.delete(at); }
  const places = [...best].filter(([, n]) => n).sort((a, b) => a[0] - b[0]).map(([at, n]) => {
    const without = new Map(best); without.delete(at);
    const why = broken(without, above).find(r => r.steps.some(st => st.at === at));
    return { at, n, above: above.has(at), reg: why?.reg, from: why?.from, to: why?.to };
  });
  return { count: size(best), exact, places };
}

// The same code with those NOPs written in. Returns null if a place can't be written in the source
function withNops(src, prog, { places }) {
  const lines = src.split('\n'), first = new Map();
  prog.insts.forEach((i, k) => { if (!first.has(i.line)) first.set(i.line, k); });
  const label = /^\s*[A-Za-z_.$][\w.$]*\s*:/;
  const code = l => l.replace(/#.*|\/\/.*/, '').trim();
  for (const { at, n, above } of [...places].reverse()) {
    const { line } = prog.insts[at], pad = Array(n).fill('      nop');
    let row = line - 1;
    if (first.get(line) !== at) { // inside la or li, which are really two instructions
      const [hi, lo] = [prog.insts[at - 1], prog.insts[at]];
      const value = (hi.op === 'auipc' ? hi.addr : 0) + (hi.imm << 12) + lo.imm | 0;
      if (first.get(line) !== at - 1 || !'auipc lui'.includes(hi.op) || lo.op !== 'addi' || (hi.op === 'auipc' && value < DATA)) return null;
      const upper = value + 0x800 >>> 12 & 0xfffff, head = lines[row].match(label)?.[0] ?? '     ', rd = ABI[hi.rd];
      lines.splice(row, 1, `${head} lui  ${rd}, 0x${upper.toString(16)}  # ${code(lines[row].replace(label, ''))}`, ...pad, `      addi ${rd}, ${rd}, ${value << 20 >> 20}`);
      continue;
    }
    const inline = lines[row].match(label);
    if (above) {
      if (!inline) while (row > 0 && !(label.test(lines[row]) && code(lines[row]).endsWith(':'))) row--;
      lines.splice(row, 0, ...pad);
    } else if (inline) lines.splice(row, 1, `${inline[0]} nop`, ...pad.slice(1), '     ' + lines[row].slice(inline[0].length));
    else lines.splice(row, 0, ...pad);
  }
  return lines.join('\n');
}

const RV = { ABI, DATA, STACK, hex, assemble, encode, runSingle, runMulti, runPipeline, pipeline, COST, average, nops, withNops, WIRES, STUCK, FAULTS, BREAK, survivors, STATES, path, AsmError };
if (typeof module === 'object' && module.exports) module.exports = RV;
else root.RV = RV;
})(typeof self === 'object' ? self : this);
