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
function runSingle(prog) {
  const regs = freshRegs(), mem = new Memory(prog.data), cycles = [];
  let pc = 0, error = null;
  try {
    while (pc < prog.end) {
      if (cycles.length >= LIMIT) throw Error(ENDLESS);
      const i = prog.insts[pc / 4], x = execute(i, regs[i.rs1], regs[i.rs2], mem);
      let wrote = null, stored = null;
      if (isLoad(i)) x.wb = mem.load(i, x.alu);
      if (isStore(i)) stored = mem.store(i, x.alu, x.b);
      if (i.writes) { regs[i.rd] = x.wb; wrote = { reg: i.rd, value: x.wb }; }
      if (x.target !== null) checkTarget(prog, i, x.target);
      cycles.push({ inst: i, x, reg: wrote, mem: stored, out: x.out, signals: signals(i, x) });
      if (x.stop) break;
      pc = x.target ?? pc + 4;
    }
  } catch (e) { error = e.message; }
  return { cycles, regs, mem, error, stats: { cycles: cycles.length, instructions: cycles.length } };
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
const branchOffset = w => (w >> 31 << 12) | (w >>> 7 & 1) << 11 | (w >>> 25 & 63) << 5 | (w >>> 8 & 15) << 1;

function runMulti(prog) {
  const regs = freshRegs(), mem = new Memory(prog.data), rows = [], cycles = [];
  const t = { PC: 0, PCC: 0, IR: null, A: 0, B: 0, ALUOut: 0, MDR: 0 }; // kept between the cycles of one instruction
  let error = null, stop = false;
  try {
    while (t.PC < prog.end && !stop) {
      if (rows.length >= LIMIT) throw Error(ENDLESS);
      const i = prog.insts[t.PC / 4], row = { id: rows.length, inst: i, cells: {}, killedAt: null, x: null };
      rows.push(row);
      for (const state of path(i)) {
        const stage = STATES[state][0], now = { slots: { F: null, D: null, X: null, M: null, W: null }, notes: [], state, signals: stateSignals(state, i), reg: null, mem: null, out: null };
        now.slots[stage] = row.id;
        cycles.push(now);
        row.cells[cycles.length] = stage;
        const write = v => { if (i.writes) { regs[i.rd] = v; now.reg = { reg: i.rd, value: v }; } };
        switch (state) {
          case 0: t.IR = i; t.PCC = t.PC; t.PC += 4; break;
          case 1: t.A = regs[i.rs1]; t.B = regs[i.rs2]; t.ALUOut = t.PCC + branchOffset(i.word) | 0; break;
          case 2: case 6: row.x = execute(i, t.A, t.B, mem); t.ALUOut = row.x.alu; break;
          case 3: t.MDR = row.x.wb = mem.load(i, t.ALUOut); break;
          case 4: write(t.MDR); break;
          case 5: now.mem = mem.store(i, t.ALUOut, t.B); break;
          case 7: case 10: write(t.ALUOut); break;
          case 8: row.x = execute(i, t.A, t.B, mem); if (row.x.taken) { checkTarget(prog, i, t.ALUOut); t.PC = t.ALUOut; } break;
          case 9: row.x = execute(i, t.A, t.B, mem); write(t.PC); checkTarget(prog, i, row.x.target); t.PC = row.x.target; break;
          default: row.x = execute(i, t.A, t.B, mem); now.out = row.x.out; stop = row.x.stop;
        }
        now.temps = { ...t, IR: t.IR.shown };
      }
    }
  } catch (e) { error = e.message; }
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
    const now = { slots: {}, notes: [], reg: null, mem: null, out: null };
    for (const [stage, row] of Object.entries({ F, D, X, M, W })) {
      now.slots[stage] = row ? row.id : null;
      if (row) row.cells[c] = stage;
    }
    cycles.push(now);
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
      if (M && isLoad(M.inst)) M.x.wb = mem.load(M.inst, M.x.alu);
      if (M && isStore(M.inst)) now.mem = mem.store(M.inst, M.x.alu, M.x.b);
      if (p.branchIn === 'M' && M) decide(M);
      // X: forward, compute, decide branches. Skipped if a jump in M is about to throw it away
      if (X && target === null) {
        const operand = (reg, read, second) => {
          if (!reg || !X.inst.uses.includes(reg)) return read;
          const use = useOf(X.inst, second, p), which = second ? 'b' : 'a';
          if (arrives(1, use, false, p) && M && M.inst.writes === reg) {
            if (isLoad(M.inst)) return M.x.alu; // too early: this is still the address
            note('forward', X, `${short(X)} takes ${ABI[reg]} straight from ${short(M)}, which just computed it. It isn't in the register file yet.`,
              { from: M.id, path: 'EX/MEM', rule: `1${which}`, reg });
            return M.x.wb;
          }
          if (arrives(2, use, false, p) && W && W.inst.writes === reg && !(M && M.inst.writes === reg)) {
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

    // Clock edge: everyone moves on
    const early = by !== null && by === D, late = by !== null && by === M;
    W = M;
    M = X;
    if (target !== null) {
      const lost = [late && M, !early && D, F].filter(Boolean); // M is the instruction that was in X
      for (const row of lost) {
        row.killedAt = c + 1; row.cells[c + 1] = 'x'; flushed++;
        stalls -= row.stalls || 0; // it waited, but the jump's lost cycles already cover that
      }
      const names = lost.map(r => r.inst.shown).join(' and '), cost = COST[p.branchIn];
      if (by.x.stop) { if (lost.length) note('flush', by, `The program stops here, so ${names} ${lost.length > 1 ? 'are' : 'is'} thrown away.`); }
      else note('flush', by, (by.x.target === null ? `${short(by)} doesn't jump, but the CPU had guessed that it would. It finds out in ${p.branchIn}. ` : `${short(by)} jumps to ${hex(target)}, and the CPU only acts on it in ${p.branchIn}. `) +
        (lost.length ? `${names} ${lost.length > 1 ? 'were' : 'was'} fetched by mistake and become${lost.length > 1 ? '' : 's'} NOP${lost.length > 1 ? 's' : ''}. ` : '') + `Cost: ${cost} cycle${cost > 1 ? 's' : ''}.`);
      if (!by.x.stop) jumps++;
      if (late) M = null;
      X = early ? D : null;
      D = F = null;
      pc = target;
      future = null; // only wrong values can send a perfect predictor off its path
    } else if (stall) X = null;
    else { X = D; D = F; F = null; }
  }
  return { cycles, rows, regs, mem, error, stats: { cycles: cycles.length, instructions: retired, stalls, flushed, jumps } };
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

const RV = { ABI, DATA, STACK, hex, assemble, encode, runSingle, runMulti, runPipeline, pipeline, COST, nops, withNops, STATES, path, AsmError };
if (typeof module === 'object' && module.exports) module.exports = RV;
else root.RV = RV;
})(typeof self === 'object' ? self : this);
