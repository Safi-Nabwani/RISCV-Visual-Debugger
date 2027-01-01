'use strict';
{
const { ABI, DATA, assemble, runSingle, runMulti, runPipeline, pipeline, COST, average, nops, withNops, BREAK, survivors, STATES, path, hex } = RV;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const NAMES = { F: 'F fetch', D: 'D decode', X: 'X execute', M: 'M memory', W: 'W write back' };

const EXAMPLES = [
  ['Load, then use', 4, `# add needs t2 before lw has it.
.data
nums: .word 5, 7
.text
      lw   t1, 0(gp)
      lw   t2, 4(gp)
      add  t3, t1, t2
      sw   t3, 8(gp)`],
  ['Forwarding', 4, `# Each instruction needs the one before it.
      li   t0, 3
      addi t1, t0, 4
      add  t2, t1, t0
      sub  t3, t2, t1`],
  ['A taken branch', 5, `# The CPU fetches two wrong instructions
# before it learns that beq jumps.
      li   t0, 1
      li   t1, 1
      beq  t0, t1, same
      li   t2, 111
      li   t3, 222
same: li   t4, 333`],
  ['Two stalls to remove', 8, `# D = A + B,  E = A + C.  Takes 13 cycles.
# Move one line and it takes 11. Which one?
.data
A: .word 5, 7, 9
.text
      lw   t1, 0(gp)
      lw   t2, 4(gp)
      add  t3, t1, t2
      sw   t3, 12(gp)
      lw   t4, 8(gp)
      add  t5, t1, t4
      sw   t5, 16(gp)`],
  ['Sum an array', 1, `.data
arr:  .word 4, 8, 15, 16, 23, 42
.text
      la   t0, arr
      li   t1, 6          # how many are left
      li   a1, 0          # the sum
loop: lw   t2, 0(t0)
      add  a1, a1, t2
      addi t0, t0, 4
      addi t1, t1, -1
      bnez t1, loop
      li   a0, 1          # print a1
      ecall
      li   a0, 10         # stop
      ecall`],
  ['Function with a stack', 1, `# sum(n) = n + sum(n - 1)
.text
      li   a0, 4
      call sum
      mv   a1, a0
      li   a0, 1          # print a1
      ecall
      li   a0, 10         # stop
      ecall

sum:  addi sp, sp, -8
      sw   ra, 0(sp)
      sw   a0, 4(sp)
      bnez a0, more
      addi sp, sp, 8
      ret
more: addi a0, a0, -1
      call sum
      lw   t1, 4(sp)
      lw   ra, 0(sp)
      addi sp, sp, 8
      add  a0, a0, t1
      ret`],
  ['Exam style: compare times', 1, `# Given: memory 1 ns, register read 1, ALU 2,
# register write 1. Branches are decided in M.
# How long does it take on each CPU?
.data
nums: .word 3, 5, 7
.text
      li   t0, 3          # how many are left
      mv   t1, gp
loop: lw   t2, 0(t1)
      add  t3, t3, t2
      addi t1, t1, 4
      addi t0, t0, -1
      bnez t0, loop`, { fetch: 1, read: 1, alu: 2, mem: 1, write: 1, unit: 'ns' }, { branchIn: 'M' }],
  ['Exam style: how many NOPs?', 1, `# This CPU has full forwarding but no hazard
# unit, so it never waits by itself.
# How many NOPs does the code need, and where?
.data
nums: .word 6, 2, 9
.text
      li   t0, 3          # how many are left
      mv   t1, gp
loop: lw   t2, 0(t1)
      sub  t3, t2, t0
      sw   t3, 0(t1)
      addi t1, t1, 4
      addi t0, t0, -1
      bnez t0, loop`, null, { wait: 'none' }],
  ['Exam style: a broken CPU', 1, `# 3 + 2 + 1, but on a broken CPU: ImmGen fills
# with zeros instead of copying the sign bit.
# Which lines go wrong?
.text
      li   t0, 3          # the next number
      li   t1, 0          # the sum
loop: add  t1, t1, t0
      addi t0, t0, -1
      bnez t0, loop`, null, null, 'nosign'],
];
// What "My program" starts with, until the reader writes something
const BLANK = `# Write your program here.
.text
      li   t0, 2
      li   t1, 3
      add  t2, t0, t1`;
// What a timing question gives you. These are the lecture's numbers
const GIVEN = { fetch: 200, read: 100, alu: 200, mem: 200, write: 100, unit: 'ps' };
const STEPS = ['fetch', 'read', 'alu', 'mem', 'write'];
// A question without code. Kept as typed, because "1/3" is allowed too
const MIX = { on: false, calc: '35', load: '20', store: '15', branch: '30', jump: '0', use: '50', taken: '50', near: '0', far: '0', n: '' };
const QUIZ0 = { open: false, topic: 'all', seed: 0, done: false, tried: false, right: 0, total: 0 }; // practice mode
const DIRECT = { on: false, single: '6', multi: '4', pipe: '4' }; // cycle times, when the question gives them
const COURSE = pipeline(); // the pipeline as the lecture builds it
const PRESETS = { course: {}, nounit: { wait: 'none' }, nofwd: { forwarding: false }, bare: { forwarding: false, wait: 'none' } };

let s = { src: EXAMPLES[0][2], cpu: 'pipe', pl: { ...COURSE }, faults: { single: '', multi: '' }, view: { single: 'path', multi: 'path', pipe: 'grid' }, at: 4, hex: false, all: false, more: false, why: false, given: { ...GIVEN }, mix: { ...MIX }, direct: { ...DIRECT }, quiz: { ...QUIZ0 }, kept: null, own: '', older: '' };
let ended = false;
let pick = null; // the stage the reader chose to look inside, until the clock moves
let prog = null, one = null, sick = null, multi = null, sickMulti = null, pipe = null, need = null, before = null, timer = null, wait = null;
const run = () => ({ single: sick || one, multi: sickMulti || multi, pipe })[s.cpu];
const fault = () => s.faults[s.cpu] || '';
const staged = () => s.cpu !== 'single'; // instructions take several cycles
// Addresses stay in hex even in decimal mode, where they would mean nothing
const isAddress = v => (v >= DATA && v < DATA + 65536) || (v > RV.STACK - 65536 && v <= RV.STACK);
const num = v => s.hex || isAddress(v) ? hex(v) : String(v | 0);

function compile() {
  stop();
  try {
    prog = assemble(s.src);
    one = runSingle(prog);
    sick = s.faults.single ? runSingle(prog, { fault: s.faults.single }) : null;
    multi = runMulti(prog);
    sickMulti = s.faults.multi ? runMulti(prog, { fault: s.faults.multi }) : null;
    pipe = runPipeline(prog, s.pl);
    need = nops(prog, s.pl);
    $('err').textContent = prog.insts.length ? '' : 'Write an instruction to start.';
    $('err').dataset.line = '';
  } catch (e) {
    if (!(e instanceof RV.AsmError)) throw e;
    prog = null;
    $('err').textContent = `Line ${e.line}: ${e.message}`;
    $('err').dataset.line = e.line;
  }
  draw();
}
const total = () => prog ? Math.max(1, run().cycles.length) : 1;
function go(at, stage = null) {
  pick = stage;
  s.at = Math.min(total(), Math.max(1, at));
  if (s.at === total()) stop();
  draw();
  store();
}
function stop() { clearInterval(timer); timer = null; $('play').textContent = 'Play'; }
function store() { try { localStorage.setItem('riscv-debugger', JSON.stringify(s)); } catch { /* not saved */ } }

const SIGN = { mul: '×', mulh: '× (upper half)', mulhu: '× (upper half, unsigned)', div: '÷', divu: '÷ (unsigned)', rem: 'mod', remu: 'mod (unsigned)', add: '+', sub: '−', and: '&', or: '|', xor: '^', sll: '<<', srl: '>>>', sra: '>>', slt: '<', sltu: '< (unsigned)' };

// ---- What each stage is doing, in words, with the real numbers ----
function doing(stage, i, x, stalled) {
  const r = n => ABI[n];
  switch (stage) {
    case 'F': return stalled ? 'Fetched again: D is still busy' : `Fetches from address ${i.addr}`;
    case 'D': {
      if (stalled) return 'Waits here';
      const reads = [...new Set(i.uses)].map(r);
      return reads.length ? `Reads ${reads.join(' and ')}` : 'Reads no registers';
    }
    case 'X':
      if (!x) return 'Fetched by mistake. It will be thrown away';
      if (i.fmt === 'E') return x.stop ? 'Stops the program' : 'Prints';
      if (i.fmt === 'B') return `Compares ${num(x.a)} and ${num(x.b)}: ${x.taken ? 'jump' : 'no jump'}`;
      if (i.fmt === 'J' || i.op === 'jalr') return x.target === null ? 'Should jump, but does not' : `Jumps to ${x.target}`;
      if (i.fmt === 'L' || i.fmt === 'S') return `Address ${num(x.a)} + ${i.imm} = ${num(x.alu)}`;
      if (i.op === 'lui') return `Result ${num(x.alu)}`;
      if (i.op === 'auipc') return `PC + upper number = ${num(x.alu)}`;
      return `${num(x.a)} ${SIGN[i.op.replace(/i(u?)$/, '$1')]} ${num(i.fmt === 'R' ? x.b : i.imm)} = ${num(x.alu)}`;
    case 'M':
      if (i.fmt === 'L' && i.op !== 'jalr') return `Loads ${num(x.wb)}`;
      if (i.fmt === 'S') return `Stores ${num(x.b)}`;
      return 'Nothing to do';
    default: return i.writes ? `${r(i.writes)} = ${num(x.wb)}` : 'Nothing to write';
  }
}

// On a broken CPU, say what the ALU really got
function doingBroken(stage, c) {
  const { inst: i, nets: n, signals: g } = c;
  if (stage === 'F' || stage === 'D') return null;
  if (stage === 'X' && n && n.out !== null && i.fmt !== 'E') return `The ALU gets ${num(n.one)} and ${num(n.two)}, and gives ${num(n.out)}`;
  if (stage === 'M') return c.mem ? `Stores ${num(c.mem.value)} at ${hex(c.mem.at)}` : c.state === 3 ? `Loads ${num(c.temps.MDR)}` : g.WBSel === 'Mem' && n && n.read !== null ? `Loads ${num(n.read)}` : 'Nothing to do';
  if (stage === 'W') return c.reg ? `${ABI[c.reg.reg]} = ${num(c.reg.value)}` : 'Nothing is written';
  return null;
}
// Which instruction is in a stage right now
function inStage(stage) {
  const c = run().cycles[s.at - 1];
  if (!staged()) return { inst: c.inst, x: c.x, id: s.at - 1 };
  const row = run().rows[c.slots[stage]];
  if (!row) return null;
  const stalled = stage === 'D' ? c.notes.some(n => n.type === 'stall') : stage === 'F' && row.cells[s.at - 1] === 'F';
  return { inst: row.inst, x: row.x, id: row.id, stalled };
}
// The chosen stage, or X, where the work happens, or the next best one
const chosen = () => [pick, 'X', 'D', 'F', 'M', 'W'].find(k => k && inStage(k));

function drawLook() {
  const now = chosen();
  $('pick').innerHTML = Object.keys(NAMES).map(k => `<button class="st ${k}" data-k="${k}" aria-label="${NAMES[k]}" aria-pressed="${k === now}"${inStage(k) ? '' : ' disabled'}>${k}</button>`).join('');
  const { inst, x, stalled } = inStage(now);
  $('said').innerHTML = `<b>${esc(inst.shown)}</b> <span class="dim">in ${NAMES[now].slice(2)}</span><br>${esc((fault() && doingBroken(now, run().cycles[s.at - 1])) || doing(now, inst, x, stalled))}`;
}

// One short sentence per event. The full story is under Details.
function brief(n) {
  const name = id => pipe.rows[id].inst.shown.split(' ')[0], me = name(n.row), it = n.from === undefined ? '' : name(n.from), reg = ABI[n.reg];
  if (n.type === 'stall') return `${me} waits 1 cycle: ${it} doesn't have ${reg} ready yet.`;
  if (n.type === 'forward') return `${me} gets ${reg} straight from ${it}.`;
  if (n.type === 'regfile') return `${me} reads ${reg} just as ${it} writes it.`;
  if (n.type === 'stale') return `${me} uses a wrong ${reg}: ${it} hasn't delivered it yet, and this CPU doesn't wait.`;
  if (pipe.rows[n.row].x.stop) return 'The program stops here.';
  const lost = pipe.rows.filter(r => r.killedAt === s.at + 1).length;
  const cost = COST[s.pl.branchIn];
  return `${me} ${pipe.rows[n.row].x.target === null ? 'does not jump, but the CPU guessed that it would' : 'jumps'}, so ${lost ? `${lost} wrong instruction${lost > 1 ? 's are' : ' is'} thrown away` : run().cycles[s.at - 1].next.value < prog.end ? `${cost} cycle${cost > 1 ? 's are' : ' is'} lost` : 'the program ends'}.`;
}
// ---- Multi-cycle: the controller's state, in words and as a diagram ----
function stateStory(c) {
  const id = Object.values(c.slots).find(v => v !== null), { inst: i, x } = run().rows[id];
  const me = i.shown.split(' ')[0], done = c.state === path(i).at(-1) ? ` Done after ${path(i).length} cycles.` : '', rd = ABI[i.rd], to = i.writes ? rd : 'nowhere, since x0 stays 0';
  switch (c.state) {
    case 0: return `Fetch ${me} and move the PC forward by 4.`;
    case 1: return i.fmt === 'B' ? 'Read both registers and prepare the jump address.' : i.uses.length ? `Read the registers for ${me}.` : `Work out what ${me} is. It reads no registers.`;
    case 2: return i.fmt === 'L' || i.fmt === 'S' ? 'The ALU works out the memory address.' : 'The ALU works with the constant.';
    case 3: return 'Read that address from memory.';
    case 4: return `Write the loaded value to ${to}.${done}`;
    case 5: return `Write ${ABI[i.rs2]} to memory.${done}`;
    case 6: return 'The ALU works on the two registers.';
    case 7: case 10: return `Write the result to ${to}.${done}`;
    case 8: return `${x?.taken ? 'The condition is true, so jump.' : 'The condition is false, so carry on.'}${done}`;
    case 9: return `Jump${i.writes ? ` and save the return address in ${rd}` : ''}.${done}`;
    default: return `A system call.${done}`;
  }
}
// Node positions follow the usual textbook drawing of this state machine
const AT = { 0: [110, 34], 1: [270, 34], 2: [95, 140], 6: [240, 140], 8: [325, 140], 9: [402, 140], 3: [34, 245], 5: [105, 245], 10: [175, 245], 7: [240, 245], 4: [34, 335] };
const EDGES = [[0, 1], [1, 2], [1, 6], [1, 8], [1, 9], [2, 3], [2, 5], [2, 10], [6, 7], [3, 4]];
function drawStates(c) {
  const id = Object.values(c.slots).find(v => v !== null), way = path(run().rows[id].inst), lit = (a, b) => way.indexOf(b) === way.indexOf(a) + 1 && way.includes(a);
  if (c.state === 11) return '<p class="dim">ecall is not part of the lecture\'s state machine. Here it takes 3 cycles.</p>';
  const edges = EDGES.map(([a, b]) => {
    const [x1, y1] = AT[a], [x2, y2] = AT[b], d = Math.hypot(x2 - x1, y2 - y1), r = 23;
    return `<path d="M${x1 + (x2 - x1) * r / d} ${y1 + (y2 - y1) * r / d}L${x2 - (x2 - x1) * (r + 3) / d} ${y2 - (y2 - y1) * (r + 3) / d}" class="${lit(a, b) ? 'lit' : ''}" marker-end="url(#tip${lit(a, b) ? 'L' : ''})"/>`;
  }).join('');
  const names = [[172, 80, 'memory, constant', 'end'], [246, 114, 'R-type', 'end'], [310, 106, 'branch', 'start'], [352, 80, 'jump', 'start'], [58, 196, 'load', 'end'], [97, 212, 'store', 'end'], [144, 190, 'constant', 'start']];
  const nodes = Object.entries(AT).map(([n, [x, y]]) => `<g class="${+n === c.state ? 'now' : way.includes(+n) ? 'way' : ''}" style="--k:var(--${STATES[n][0]})"><circle cx="${x}" cy="${y}" r="21"/><text x="${x}" y="${y + 6}">${n}</text></g>`).join('');
  return `<svg viewBox="0 0 432 364" role="img" aria-label="State machine. Now in state ${c.state}, ${STATES[c.state][1]}."><defs>${['', 'L'].map(k => `<marker id="tip${k}" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" class="tip${k}"/></marker>`).join('')}</defs>${edges}${names.map(([x, y, t, a]) => `<text x="${x}" y="${y}" class="e" text-anchor="${a}">${t}</text>`).join('')}${nodes}</svg><p><b>State ${c.state}: ${STATES[c.state][1]}.</b> <span class="dim">After the last state, the controller returns to 0.</span></p>`;
}
const list = rows => `<dl>${rows.map(([k, v, why, hot]) => `<div class="${hot ? 'hot' : ''}"><dt>${k} <b>${esc(v)}</b></dt><dd>${esc(why)}</dd></div>`).join('')}</dl>`;
const MEANING = {
  PCSel: { '+4': 'carry on with the next instruction', ALU: 'jump to the address from the ALU' },
  ImmSel: { I: 'read the constant as in addi and lw', S: 'read the constant as in sw', B: 'read the constant as a branch distance', J: 'read the constant as a jump distance', U: 'read the constant as the upper 20 bits' },
  RegWEn: { 1: 'write a register', 0: 'do not write a register' },
  BrUn: { 1: 'compare as unsigned', 0: 'compare as signed' },
  BrEq: { 1: 'the two values are equal', 0: 'the two values differ' },
  BrLT: { 1: 'the first value is smaller', 0: 'the first value is not smaller' },
  ASel: { Reg: 'first ALU input: a register', PC: 'first ALU input: the PC', PCC: 'first ALU input: this instruction\'s address' },
  BSel: { Reg: 'second ALU input: a register', Imm: 'second ALU input: the constant', 4: 'second ALU input: the number 4' },
  ALUSel: { R: 'do the operation the instruction asks for', I: 'do the operation the instruction asks for', LS: 'add', B: 'work for a branch', J: 'add', U: 'work with the upper constant', Fetch: 'add', Dec: 'add' },
  MemRW: { Read: 'memory is not written', Write: 'write to memory' },
  WBSel: { ALU: 'the register gets the ALU result', Mem: 'the register gets the loaded value', 'PC+4': 'the register gets the return address', ALUOut: 'the register gets ALUOut', MDR: 'the register gets MDR', PC: 'the register gets the return address' },
  PCSource: { ALU: 'the new PC comes straight from the ALU', ALUOut: 'the new PC comes from ALUOut' },
  PCCen: { 1: 'keep this instruction\'s address in PCC' }, IRwrite: { 1: 'keep the instruction in IR' }, PCwrite: { 1: 'update the PC' },
  PCwrCond: { 1: 'update the PC only if the condition is true' }, MDRwrite: { 1: 'keep the loaded value in MDR' },
};
const meaning = (k, v) => v === '*' ? 'does not matter here' : k === 'MemRW' && v === 'Read' && s.cpu === 'multi' ? 'read from memory' : MEANING[k]?.[v] ?? '';
function drawTemps() {
  const c = run().cycles[s.at - 1], now = c.temps, old = c.before;
  if (!now) return '';
  const i = run().rows[Object.values(c.slots).find(v => v !== null)].inst, fresh = c.state === 0;
  const why = {
    PC: 'address of the next instruction to fetch', PCC: 'address of the current instruction', IR: 'the current instruction',
    A: fresh ? 'left over from the last instruction' : i.uses.length && i.fmt !== 'U' ? `value of ${ABI[i.rs1]}` : 'not used by this instruction',
    B: fresh ? 'left over from the last instruction' : 'RSBE'.includes(i.fmt) ? `value of ${ABI[i.rs2]}` : 'not used by this instruction',
    ALUOut: fresh ? 'left over from the last instruction' : c.state === 1 ? (i.fmt === 'B' ? 'address to jump to, if the condition is true' : 'a jump address, in case this were a branch. Not used here')
      : 'LS'.includes(i.fmt) && i.op !== 'jalr' ? 'memory address' : i.fmt === 'B' ? 'address to jump to' : 'result of the ALU',
    MDR: i.fmt === 'L' && c.state >= 3 && c.state <= 4 ? 'the value just loaded' : 'the last loaded value. Not used here',
  };
  return '<h3>Temporary registers</h3><p class="dim">Values the CPU keeps from one cycle to the next. Marked ones changed in this cycle.</p>' +
    list(Object.entries(now).map(([k, v]) => [k, typeof v === 'string' ? v : num(v), why[k], v !== old[k]]));
}

// An instruction that will be thrown away may read whatever it likes
const real = notes => notes.filter(n => n.type !== 'stale' || !pipe.rows[n.row].killedAt);
function drawNotes() {
  const c = run().cycles[s.at - 1], notes = real(c.notes || []);
  const lines = [...new Set(notes.map(brief))].map(t => `<p>${esc(t)}</p>`);
  if (run().error && s.at === total()) lines.push(`<p>Stopped. ${esc(run().error)}</p>`);
  if (s.cpu === 'single' && sick && c) lines.unshift(`<p>${esc(mistake(c) || `${c.inst.shown.split(' ')[0]} still works here.`)}</p>`);
  if (s.cpu === 'multi') {
    if (fault() && c.ends) lines.unshift(`<p>${esc(mistake(c) || `${c.inst.shown.split(' ')[0]} still works here.`)}</p>`);
    lines.unshift(`<p${fault() && c.ends ? ' class="quiet"' : ''}>${esc(stateStory(c))}</p>`);
  }
  $('notes').innerHTML = lines.join('') || `<p class="quiet">${s.cpu === 'pipe' ? 'Everything flows. No waiting in this cycle.' : quietly(c)}</p>`;
  $('why').hidden = !notes.length;
  $('more').hidden = s.cpu === 'pipe';
  $('more').className = 'band' + (s.cpu === 'single' ? ' one' : '');
  $('more').querySelector('summary').textContent = s.cpu === 'multi' ? 'Inside the CPU: controller and temporary registers' : 'Inside the CPU: control signals';
  $('fsm').innerHTML = s.cpu === 'multi' ? drawStates(c) : '';
  $('temps').innerHTML = s.cpu === 'multi' ? drawTemps() : '';
  $('full').innerHTML = notes.map(n => `<p>${esc(n.text)}${n.path ? ` <span class="dim">(${n.path}, rule ${n.rule})</span>` : ''}</p>`).join('');
  $('sig').innerHTML = s.cpu === 'pipe' ? '' : '<h3>Control signals</h3><p class="dim">What the controller switches on in this cycle.</p>' + list(Object.entries(c.signals).map(([k, v]) => [k, v, meaning(k, String(v))]));
}

// ---- Single-cycle: the datapath, and breaking it ----
const quietly = ({ inst: i, reg, mem, x }) => {
  const me = i.shown.split(' ')[0];
  return i.fmt === 'E' ? `${me} is a system call. It does not use the datapath.` : i.fmt === 'B' ? `${me} compares ${ABI[i.rs1]} and ${ABI[i.rs2]}, and ${x.taken ? `jumps to ${x.target}` : 'carries on'}.`
    : mem ? `${me} stores ${num(mem.value)} in memory.` : `${me} ${reg ? `writes ${num(reg.value)} to ${ABI[reg.reg]}` : 'writes no register'}${x.target === null ? '' : ` and jumps to ${x.target}`}.`;
};
const faultName = (f, cpu = s.cpu) => f.startsWith('cut:') ? `Cut wire: ${BREAK[cpu].wires[f.slice(4)]}` : f.startsWith('sig:') ? `${f.split(':')[1]} is stuck at ${f.split(':')[2]}` : BREAK[cpu].faults[f];
// How an instruction went wrong, compared with a healthy CPU
function mistake({ inst, should: good, did }) {
  if (!good) return '';
  const me = inst.shown.split(' ')[0], out = [], w = did.write, g = good.write;
  if (did.error) return `${me} fails: ${did.error.replace(/^[^:]*: /, '')}.`;
  if (g && (!w || w.reg !== g.reg)) out.push(`${ABI[g.reg]} should become ${num(g.value)}, but is not written`);
  if (w && (!g || w.reg !== g.reg)) out.push(`${ABI[w.reg]} is overwritten with ${num(w.value)} by mistake`);
  if (w && g && w.reg === g.reg && w.value !== g.value) out.push(`${ABI[g.reg]} becomes ${num(w.value)} instead of ${num(g.value)}`);
  const a = did.store, b = good.store;
  if (b && !a) out.push(`${num(b.value)} is not stored`);
  else if (a && !b) out.push(`memory at ${hex(a.at)} is overwritten by mistake`);
  else if (a && b && a.at !== b.at) out.push(`it stores at ${hex(a.at)} instead of ${hex(b.at)}`);
  else if (a && b && a.value !== b.value) out.push(`it stores ${num(a.value)} instead of ${num(b.value)}`);
  if (did.next !== good.next) out.push(`the next PC is ${did.next} instead of ${good.next}`);
  return out.length ? `${me} goes wrong: ${out.join(', and ')}.` : '';
}
let pictured = {}; // the cycle that the datapath shows, and what is lit in it
function drawPath() {
  const here = s.cpu !== 'pipe', path = s.view[s.cpu] === 'path';
  for (const b of $('view').children) b.setAttribute('aria-pressed', b.dataset.v === s.view[s.cpu]);
  $('title').textContent = path ? 'Datapath' : 'Timeline';
  $('path').hidden = !path;
  $('tip').hidden = !path || !!fault(); // the fault takes its place, so nothing jumps
  $('tip').textContent = here ? 'Click a wire or a control signal to break it.' : 'Click a purple forwarding path to remove it, or to add it back.';
  $('grid').hidden = path;
  $('hurt').hidden = !(here && fault());
  $('break').hidden = !here;
  $('break').open = s.broken;
  if (path) {
    const scene = [s.cpu, s.at, s.src].join('|');
    const { svg, shown } = drawDatapath(s.cpu, run().cycles[s.at - 1], { num, fault: fault(), options: s.pl, was: scene === pictured.scene ? pictured.shown : null });
    $('path').innerHTML = svg;
    pictured = { scene, shown };
  }
  if (!here) return;
  $('hurt').firstElementChild.innerHTML = `<b>Broken CPU.</b> ${esc(faultName(fault() || 'nosign'))}.`;
  drawBroken();
}
let known = null;
// One case where a broken CPU and a healthy one disagree
function instance(e) {
  const i = e.inst, given = [...new Set(['RIHLSB'.includes(i.fmt) ? `${ABI[i.rs1]} = ${num(e.a)}` : '', 'RSB'.includes(i.fmt) ? `${ABI[i.rs2]} = ${num(e.b)}` : '', 'BJ'.includes(i.fmt) || i.op === 'auipc' || i.op === 'jalr' ? `PC = ${e.pc}` : ''])].filter(Boolean).join(', ');
  return `<code>${esc(i.shown)}</code>${given ? ` <span class="dim">with ${given}</span>` : ''}<br>${esc(mistake({ inst: i, should: e.good, did: e.did }).replace(/^\S+ goes wrong: /, '').replace(/^(it|the|memory)\b/, w => w[0].toUpperCase() + w.slice(1)))}`;
}
let listed = '';
function drawBroken() {
  const f = fault(), { faults, wires, stuck } = BREAK[s.cpu];
  if (listed !== s.cpu) {
    listed = s.cpu;
    $('fault').innerHTML = '<option value="">None, it works</option>' + [
      ['Faults like in exams', Object.entries(faults)],
      ['Cut a wire', Object.entries(wires).map(([k, v]) => ['cut:' + k, v[0].toUpperCase() + v.slice(1)])],
      ['A control signal is stuck', Object.entries(stuck).flatMap(([k, list]) => list.map(v => [`sig:${k}:${v}`, `${k} = ${v}`]))],
    ].map(([g, list]) => `<optgroup label="${g}">${list.map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join('')}</optgroup>`).join('');
  }
  $('fault').value = f;
  if (!f) { $('alive').innerHTML = '<p class="dim">Pick a fault first. Every instruction is then tried many times on the broken CPU and on a healthy one.</p>'; $('proof').innerHTML = ''; known = null; return; }
  if (known === s.cpu + f || !s.broken) return;
  known = s.cpu + f;
  const kinds = Object.entries(survivors(f, s.cpu)), bad = kinds.filter(([, k]) => !k.ok), good = kinds.filter(([, k]) => k.ok);
  const some = k => k.ops.every(o => o.fails) ? '' : ` <span class="dim">only ${k.ops.filter(o => o.fails).map(o => o.op).join(', ')}</span>`;
  $('alive').innerHTML = `<h3>Can go wrong</h3><ul class="bad">${bad.map(([n, k]) => `<li><b>${n}</b>${some(k)}</li>`).join('') || '<li>Nothing</li>'}</ul><h3>Still work</h3><p class="ok">${good.map(([n]) => `<span>${n}</span>`).join('') || 'None of them'}</p>`;
  $('proof').innerHTML = '<h3>For example</h3><ul>' + bad.slice(0, 5).map(([, k]) => {
    const e = k.ops.map(o => o.example).filter(Boolean).sort((a, b) => a.weight - b.weight)[0];
    return `<li>${instance(e)}</li>`;
  }).join('') + '</ul>';
}
function setFault(f) { s.faults[s.cpu] = f; compile(); store(); }

// ---- The timeline: instructions down, clock cycles across ----
let drawn = {}; // the cycle that the timeline shows, and its arrows
function drawGrid() {
  const grid = $('grid');
  if (grid.hidden) return;
  const wide = grid.clientWidth || 600, phone = wide < 520;
  const name = phone ? 118 : 190, col = staged() ? (phone ? 34 : 50) : (phone ? 62 : 104), pad = phone ? 11 : 15, H = 42;
  const look = staged() ? inStage(chosen()).id : -1;
  const cols = Math.max(4, Math.floor((wide - 2 * pad - name) / col)), ROWS = Math.min(phone ? 6 : 8, Math.max(4, staged() ? run().rows.length : run().cycles.length));
  const from = Math.max(1, Math.min(s.at - Math.ceil(cols * .75), total() - cols + 1)), to = from + cols - 1;
  let rows;
  if (staged()) {
    rows = run().rows.filter(r => { const k = Object.keys(r.cells).map(Number); return k[0] <= s.at && k[k.length - 1] >= from; }).slice(-ROWS);
  } else rows = run().cycles.map((c, n) => ({ id: n, inst: c.inst, wrong: !!c.should, cells: { [n + 1]: 'all' } })).slice(Math.max(0, s.at - Math.min(ROWS, cols)), s.at);
  grid.style.gridTemplateColumns = `${name}px repeat(${cols}, minmax(0, 1fr))`;
  grid.style.minHeight = `${2 * pad + H * (ROWS + 1)}px`;
  let html = `<div class="now" style="grid-area:1/${s.at - from + 2}/${rows.length + 2}/auto"></div><div class="dim" style="grid-area:1/1">Cycle</div>`;
  for (let c = from; c <= to; c++) html += `<div class="c${c === s.at ? ' on' : ''}" style="grid-area:1/${c - from + 2}">${c <= total() ? c : ''}</div>`;
  const wrong = new Set(s.cpu === 'pipe' ? pipe.cycles.flatMap((c, k) => real(c.notes).filter(n => n.type === 'stale').map(n => `${n.row}:${k + 1}`)) : []);
  if (s.cpu === 'single') for (const r of rows) if (r.wrong) wrong.add(`${r.id}:${r.id + 1}`);
  if (s.cpu === 'multi' && fault()) run().cycles.forEach((c, k) => { if (c.should) wrong.add(`${Object.values(c.slots).find(v => v !== null)}:${k + 1}`); });
  rows.forEach((r, n) => {
    const dead = r.killedAt && r.killedAt <= s.at;
    html += `<div class="n${dead ? ' dead' : ''}" style="grid-area:${n + 2}/1" title="${esc(r.inst.shown)}">${esc(r.inst.shown)}</div>`;
    for (const [key, stage] of Object.entries(r.cells)) {
      const c = Number(key);
      if (c < from || c > to || c > s.at) continue;
      const held = r.cells[c + 1] === stage && c + 1 <= s.at || r.cells[c - 1] === stage;
      const stall = held && r.cells[c - 1] === stage;
      const cls = stage === 'all' ? 'whole' : stage, text = stage === 'x' ? 'nop' : stage === 'all' ? 'F D X M W' : stage;
      const say = stage === 'x' ? 'thrown away' : stage === 'all' ? 'all five steps' : NAMES[stage];
      html += `<button class="st ${cls}${c === s.at ? ' on' : ''}${stall ? ' stall' : ''}${wrong.has(`${r.id}:${c}`) ? ' wrong' : ''}${c === s.at && r.id === look ? ' sel' : ''}" data-c="${c}" data-k="${stage}" style="--k:var(--${cls});grid-area:${n + 2}/${c - from + 2}" aria-label="${esc(r.inst.shown)}, cycle ${c}, ${say}${wrong.has(`${r.id}:${c}`) ? ', goes wrong' : ''}" tabindex="-1">${text}</button>`;
    }
  });
  // Arrows for values that travel in this cycle
  const w = (wide - 2 * pad - name) / cols, x = pad + name + (s.at - from + 1) * w - 4;
  // Each arrow draws itself once per cycle. A click that doesn't change it must not draw it again
  const scene = [s.at, s.cpu, s.src].join('|'), was = scene === drawn.scene ? drawn.arrows : new Set();
  let arrows = '';
  const seen = new Set();
  for (const n of s.cpu === 'pipe' ? pipe.cycles[s.at - 1].notes : []) {
    if (n.from === undefined || n.type === 'stall' || n.type === 'stale' || seen.has(n.from + ':' + n.row)) continue;
    seen.add(n.from + ':' + n.row);
    const a = rows.findIndex(r => r.id === n.from), b = rows.findIndex(r => r.id === n.row);
    if (a < 0 || b < 0) continue;
    const y1 = pad + H * (a + 1.5), y2 = pad + H * (b + 1.5), d = x + 6 + 7 * (seen.size - 1);
    arrows += `<g${was.has(n.from + ':' + n.row) ? ' class="still"' : ''}><path d="M${x} ${y1}H${d + 6}V${y2}H${x + 5}" pathLength="1" class="wire"/><path d="M${x - 1} ${y2}l9 -5v10z" class="head"/></g>`;
  }
  drawn = { scene, arrows: seen };
  grid.innerHTML = html + (arrows ? `<svg aria-hidden="true">${arrows}</svg>` : '');
}

// ---- The score so far ----
function drawStats() {
  const at = s.at, end = at === total(), rows = staged() ? run().rows : null;
  const done = rows ? rows.filter(r => Object.entries(r.cells).every(([c]) => Number(c) <= at) && !r.killedAt).length : at;
  const count = run().stats.instructions, g = s.given;
  const clock = clocks()[s.cpu];
  const tile = (name, value, more = '', bad = false) => `<div class="${bad ? 'bad' : ''}"><dt>${name}</dt><dd>${value}${more && ` <small>${more}</small>`}</dd></div>`;
  const list = [tile('Finished', done, `of ${s.cpu === 'pipe' && !end ? pipe.stats.instructions : count}`), tile('Time so far', tidy(at * clock), g.unit)];
  if (s.cpu === 'pipe') {
    const seen = pipe.cycles.slice(0, at), dead = rows.filter(r => r.killedAt && r.killedAt <= at).length, stalls = seen.filter(c => c.notes.some(n => n.type === 'stall')).length;
    list.push(tile('Cycles waited', stalls, '', stalls > 0), tile('Thrown away', dead, '', dead > 0));
  } else {
    // Mid-instruction an average would mislead, so show how far this instruction is
    const row = rows && inStage(chosen()).id, here = rows && Object.keys(rows[row].cells).map(Number);
    list.push(rows ? tile('This instruction', here.filter(c => c <= at).length, `of ${here.length} cycles`) : tile('Each instruction', 1, 'cycle'), tile('One cycle', tidy(clock), g.unit));
  }
  $('stats').innerHTML = list.join('');
}

function drawState() {
  const regs = new Int32Array(32), mem = new Map(prog.data), cycles = run().cycles;
  regs[2] = RV.STACK; regs[3] = DATA;
  const stack = new Set();
  let out = '';
  for (let k = 0; k < s.at && k < cycles.length; k++) {
    const { reg, mem: m, out: o } = cycles[k];
    if (reg) regs[reg.reg] = reg.value;
    if (m) { for (let b = 0; b < m.size; b++) mem.set(m.at + b, m.value >>> 8 * b & 255); stack.add(m.at & ~3); }
    if (o) out += o;
  }
  const c = cycles[s.at - 1];
  // Only what the program touches, unless the reader wants all 32
  const used = new Set(prog.insts.flatMap(i => [i.writes, ...i.uses]));
  const shown = ABI.map((_, i) => i).filter(i => s.all || (i && used.has(i)));
  $('rg').className = s.hex || shown.some(i => isAddress(regs[i])) && !s.all ? 'wide' : '';
  $('rg').innerHTML = shown.map(i => `<div class="${c.reg?.reg === i ? 'hot' : ''}${c.reg?.reg === i && c.should && c.should.write?.value !== c.reg.value ? ' bad' : ''}" title="x${i}"><span>${ABI[i]}</span><span>${num(regs[i])}</span></div>`).join('') || '<p class="dim">None used.</p>';
  const words = new Set([...prog.data.map(([a]) => a - a % 4), ...[...stack].map(a => a >>> 0)]);
  const list = [...words].sort((a, b) => a - b).slice(0, 200);
  const hot = c.mem ? (c.mem.at & ~3) >>> 0 : -1;
  $('memory').hidden = !list.length;
  $('mem').innerHTML = list.map(a => {
    const v = [3, 2, 1, 0].reduce((t, k) => t << 8 | (mem.get(a + k) || 0), 0);
    return `<div class="${a === hot ? 'hot' : ''}"><span class="dim">${hex(a)}</span><span>${num(v)}</span></div>`;
  }).join('');
  $('output').hidden = !out;
  $('out').textContent = out;
}

function drawGutter() {
  const at = {}, bad = Number($('err').dataset.line);
  if (prog && run().cycles.length) {
    if (staged()) for (const [stage, id] of Object.entries(run().cycles[s.at - 1].slots)) { if (id !== null) (at[run().rows[id].inst.line] ??= []).push(stage); }
    else at[run().cycles[s.at - 1].inst.line] = ['*'];
  }
  // A stage letter takes the place of the line number, so nothing shifts
  $('gut').innerHTML = s.src.split('\n').map((_, n) => {
    const t = (at[n + 1] || []).at(-1);
    return `<div class="${bad === n + 1 ? 'bad' : ''}">${!t ? n + 1 : t === '*' ? '<span class="st" style="--k:var(--accent)">▸</span>' : `<span class="st ${t}">${t}</span>`}</div>`;
  }).join('');
  $('ed').style.height = `${Math.min(430, Math.max(8, s.src.split('\n').length + 1) * 22 + 22)}px`;
  $('gut').scrollTop = $('src').scrollTop;
}

// ---- Running time, worked out the way an exam answer is ----
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const tidy = n => String(Math.round(n * 1000) / 1000);
// A typed number, or a fraction like 2/3. NaN if it is neither
const amount = v => { const [, a, b] = /^\s*(\d*\.?\d+|\d+\.)\s*(?:\/\s*(\d*\.?\d+))?\s*$/.exec(v) || []; return a === undefined || Number(b) === 0 ? NaN : Number(a) / (b === undefined ? 1 : Number(b)); };
const share = v => amount(v) / (String(v).includes('/') ? 1 : 100);
function clocks() {
  const g = s.given, d = s.direct, step = Math.max(...STEPS.map(k => g[k])), own = Object.fromEntries(['single', 'multi', 'pipe'].map(k => [k, amount(d[k])]));
  return d.on && Object.values(own).every(v => v > 0) ? own : { single: STEPS.reduce((a, k) => a + g[k], 0), multi: step, pipe: step };
}
const CPUS = [['single', 'Single-cycle'], ['multi', 'Multi-cycle'], ['pipe', 'Pipeline']];
const KIND = { calc: 'calculations', load: 'loads', store: 'stores', branch: 'branches', jump: 'jumps', use: 'loads used by the next instruction', near: 'others that need the result before', far: 'others that need the one before that' };
function drawTimes() {
  const g = s.given, u = g.unit, mix = s.mix.on, clock = clocks(), lost = COST[s.pl.branchIn], guess = s.pl.predict;
  for (const k of [...STEPS, 'unit']) if (document.activeElement !== $('g-' + k)) $('g-' + k).value = g[k];
  for (const box of document.querySelectorAll('[data-mix], [data-direct]')) if (document.activeElement !== box) box.value = box.dataset.mix ? s.mix[box.dataset.mix] : s.direct[box.dataset.direct];
  for (const b of $('kind').children) b.setAttribute('aria-pressed', (b.dataset.kind === 'mix') === mix);
  $('mix').hidden = !mix;
  $('cpi').hidden = mix; // the cycles already say it
  $('direct').checked = s.direct.on;
  $('parts').hidden = s.direct.on;
  $('own').hidden = !s.direct.on;
  $('rules').textContent = `Pipeline: branches are decided in ${s.pl.branchIn} (${plural(lost, 'lost cycle')}), ${{ not: 'and it guesses that they don\'t jump', taken: 'and it guesses that they jump', right: 'but its guess is always right, so none are lost' }[guess]}.`;
  $('clocks').innerHTML = s.direct.on ? `<li>Given in the question.<br><span class="eq">${CPUS.map(([k, name]) => `<span>${name} <b>${tidy(clock[k])} ${u}</b></span>`).join('<br>')}</span></li>`
    : `<li><b>Single-cycle:</b> one cycle must fit the slowest instruction, a load: fetch + read + ALU + memory + write.<br><span class="eq">${STEPS.map(k => g[k]).join(' + ')} = <b>${tidy(clock.single)} ${u}</b></span></li>
    <li><b>Multi-cycle and pipeline:</b> one cycle must fit the slowest step.<br><span class="eq">max(${STEPS.map(k => g[k]).join(', ')}) = <b>${tidy(clock.multi)} ${u}</b></span></li>`;
  $('step2').textContent = mix ? '2. Cycles per instruction, on average' : '2. Number of cycles';
  if (mix) return drawMix(clock, u);
  $('partial').hidden = !(one.error || multi.error || pipe.error);
  const n = one.stats.instructions, p = pipe.stats, m = multi.stats.cycles;
  $('unfixed').hidden = !need.count;
  $('unfixed').innerHTML = `<b>On the pipeline this code goes wrong</b> until you add ${plural(need.count, 'NOP')}, so its cycles are not final.`;
  const count = { load: 0, store: 0, calculation: 0, branch: 0, jump: 0, ecall: 0 };
  for (const { inst: i } of one.cycles) count[i.fmt === 'L' && i.op !== 'jalr' ? 'load' : i.fmt === 'S' ? 'store' : i.fmt === 'B' ? 'branch' : i.fmt === 'J' || i.op === 'jalr' ? 'jump' : i.fmt === 'E' ? 'ecall' : 'calculation']++;
  const each = { load: 5, store: 4, calculation: 4, branch: 3, jump: 3, ecall: 3 }, many = (k, c) => c === 1 ? k : k === 'branch' ? 'branches' : k + 's';
  const kinds = Object.keys(each).filter(k => count[k]);
  $('counts').innerHTML = `<li><b>Single-cycle:</b> one per instruction.<br><span class="eq">${n} × 1 = <b>${n}</b></span></li>
    <li><b>Multi-cycle:</b> depends on the kind of instruction.<br><span class="eq">${kinds.map(k => `<span>${count[k]} ${many(k, count[k])} × ${each[k]}</span>`).join(' + ')} = <b>${m}</b></span></li>
    <li><b>Pipeline:</b> one per instruction, plus 4 until the last one leaves, plus lost cycles.<br><span class="eq">${n} + 4${p.stalls ? ` + <span>${p.stalls} stall${p.stalls > 1 ? 's' : ''}</span>` : ''}${p.jumps ? ` + <span>${guess === 'not' ? `${plural(p.jumps, 'jump')} taken` : plural(p.jumps, 'wrong guess', 'wrong guesses')} × ${lost}</span>` : ''} = <b>${p.cycles}</b></span></li>`;
  const cycles = { single: n, multi: m, pipe: p.cycles };
  drawAnswer(CPUS.map(([id, name]) => ({ id, name, cycles: cycles[id], clock: clock[id], t: cycles[id] * clock[id], cpi: cycles[id] / n })), u, r => [r.cycles, tidy(r.t)], ` CPI is cycles ÷ ${n} instructions.`);
}
function drawAnswer(rows, u, show, more) {
  const most = Math.max(...rows.map(r => r.t)), best = rows.reduce((a, b) => b.t < a.t ? b : a), worst = rows.reduce((a, b) => b.t > a.t ? b : a);
  $('answer').innerHTML = rows.map(r => { const [cycles, time] = show(r); return `<tr class="${r.id === s.cpu ? 'me' : ''}"><th scope="row">${r.name}</th><td>${cycles}</td><td>× ${tidy(r.clock)} ${u}</td><td><b>${time} ${u}</b><i style="width:${(r.t / most * 100).toFixed(1)}%"></i></td>${s.mix.on ? '' : `<td>${r.cpi.toFixed(2)}</td>`}</tr>`; }).join('');
  $('sum').innerHTML = (Math.abs(best.t - worst.t) < 1e-9 * most ? 'All three take the same time.' : `<b>${best.name} is the fastest:</b> ${tidy(worst.t)} ÷ ${tidy(best.t)} = ${(worst.t / best.t).toFixed(2)} times faster than ${worst.name.toLowerCase()}.`) + more;
}
// The same answer, from how common each kind of instruction is
const percent = v => `${Math.round(v * 1e4) / 100}%`;
function drawMix(clock, u) {
  const m = s.mix, v = Object.fromEntries(Object.keys(MIX).filter(k => k !== 'on' && k !== 'n').map(k => [k, share(m[k])])), N = m.n.trim() === '' ? null : amount(m.n);
  $('partial').hidden = true;
  // Needing the result before costs nothing with full forwarding, so the page only asks when it matters
  const { costs } = average(v, s.pl).pipe;
  for (const k of ['near', 'far']) { $('m-' + k).hidden = !costs[k]; if (!costs[k]) v[k] = 0; }
  for (const box of document.querySelectorAll('[data-mix]')) { const k = box.dataset.mix; box.classList.toggle('frac', box.value.includes('/')); box.setAttribute('aria-invalid', k === 'n' ? N !== null && !(N >= 1) : !(v[k] >= 0 && v[k] <= 1)); }
  const all = ['calc', 'load', 'store', 'branch', 'jump'].reduce((a, k) => a + v[k], 0), bad = Object.values(v).some(x => !(x >= 0 && x <= 1)) || (N !== null && !(N >= 1)), off = !bad && Math.abs(all - 1) > .001;
  $('unfixed').hidden = !(bad || off);
  $('unfixed').innerHTML = bad ? '<b>One of the numbers is missing or too big.</b> Write a percentage, or a fraction like 1/3.' : `<b>The kinds add up to ${percent(all)}.</b> They should add up to 100%.`;
  $('work').hidden = bad || off;
  if (bad || off) return;
  const { multi: a, pipe: b } = average(v, s.pl), term = r => `<span>${r.shares.map(percent).join(' × ')} × ${r.cost}</span>`;
  const notes = b.terms.map(r => `${r.shares.map(percent).join(' × ')}: ${r.kind === 'branch' ? 'branches guessed wrong' : KIND[r.kind]}`).join('. ');
  $('counts').innerHTML = `<li><b>Single-cycle:</b> always 1.<br><span class="eq"><b>1</b></span></li>
    <li><b>Multi-cycle:</b> ${a.terms.map(r => `${KIND[r.kind]} take ${r.cost}`).join(', ')}.<br><span class="eq">${a.terms.map(term).join(' + ')} = <b>${tidy(a.cpi)}</b></span></li>
    <li><b>Pipeline:</b> 1, plus the cycles that are lost.<br><span class="eq">1${b.terms.map(r => ' + ' + term(r)).join('')} = <b>${tidy(b.cpi)}</b></span>${notes ? `<small class="dim">${notes}.</small>` : ''}</li>`;
  const cpi = { single: 1, multi: a.cpi, pipe: b.cpi }, times = x => x === 1 ? 'N' : `${tidy(x)}N`;
  drawAnswer(CPUS.map(([id, name]) => ({ id, name, cpi: cpi[id], clock: clock[id], t: N === null ? cpi[id] * clock[id] : (cpi[id] * N + (id === 'pipe' ? 4 : 0)) * clock[id] })), u,
    r => N === null ? [times(r.cpi) + (r.id === 'pipe' ? ' + 4' : ''), times(r.cpi * r.clock) + (r.id === 'pipe' ? ` + ${tidy(4 * r.clock)}` : '')] : [tidy(r.t / r.clock), tidy(r.t)],
    N === null ? ' N is the number of instructions. In a long program the last 4 cycles hardly matter.' : '');
}

// ---- Pipeline settings, and the NOPs this code needs with them ----
const same = (a, b) => Object.keys(COURSE).every(k => a[k] === b[k]);
function drawSetup() {
  for (const box of $('setup').querySelectorAll('[data-p]')) { if (box.type === 'checkbox') box.checked = s.pl[box.dataset.p]; else box.value = s.pl[box.dataset.p]; }
  $('preset').value = Object.keys(PRESETS).find(k => same(pipeline(PRESETS[k]), s.pl)) || '';
  const n = need.count, code = i => `<code>${esc(i.shown)}</code>`;
  $('need').hidden = !(s.cpu === 'pipe' && n);
  $('need').firstElementChild.innerHTML = `This CPU doesn't wait for every value, so the code needs <b>${plural(n, 'NOP')}</b>.`;
  $('count').innerHTML = s.pl.wait === 'all' ? '<p><b class="big">0</b> The CPU waits by itself whenever it has to.</p><p class="dim">To count NOPs like an exam does, set the hazard unit to "only after a load" or "none".</p>'
    : `<p><b class="big">${need.exact ? n : `At most ${n}`}</b> ${n ? `Without ${n === 1 ? 'it' : 'them'}, the code gives wrong results on this CPU.` : 'Every value arrives in time.'}</p>` +
      (n ? `<ul>${need.places.map(p => `<li><b>${plural(p.n, 'NOP')} ${p.above ? 'above the label of' : 'before'} line ${prog.insts[p.at].line}</b> ${code(prog.insts[p.at])}<br><span class="dim">${p.to ? `${esc(p.to.shown)} needs ${ABI[p.reg]} from ${esc(p.from.shown)}` : ''}</span></li>`).join('')}</ul><p class="dim">Counted for the path this program takes, written once each in the code.</p>` : '');
  const fixed = n ? withNops(s.src, prog, need) : null;
  $('add').hidden = !fixed && !before;
  $('add').textContent = fixed ? `Add ${n === 1 ? 'it' : 'them'} to the program` : 'Take the NOPs out again';
}
function setPipe(change) { Object.assign(s.pl, change); before = null; compile(); store(); }

function draw() {
  for (const id of ['single', 'multi', 'pipe']) $(id).setAttribute('aria-pressed', s.cpu === id);
  const paths = Number(s.pl.MX) + Number(s.pl.WX);
  $('fwd').setAttribute('aria-checked', paths > 0);
  $('fwd').querySelector('b').textContent = ['off', 'partly', 'on'][paths];
  $('setup').hidden = s.cpu !== 'pipe';
  $('setup').open = s.setup;
  $('fwd').hidden = s.cpu !== 'pipe';
  $('base').checked = s.hex;
  $('all').textContent = s.all ? 'Show fewer' : 'Show all';
  $('more').open = s.more;
  $('why').open = s.why;
  const ready = prog && run().cycles.length > 0;
  for (const id of ['back', 'step', 'play', 'cycle']) $(id).disabled = !ready;
  for (const id of ['run', 'regs', 'memory', 'output']) $(id).style.opacity = prog ? '' : .45;
  if (ready) {
    s.at = Math.min(s.at, total());
    $('cycle').max = total();
    $('cycle').value = s.at;
    $('cycle').style.setProperty('--p', `${total() > 1 ? (s.at - 1) / (total() - 1) * 100 : 100}%`);
    $('now').textContent = `Cycle ${s.at} of ${total()}`;
    if (s.at === total() && !ended) $('time').open = true; // once per run, so it can be closed
    ended = s.at === total();
    $('back').disabled = s.at === 1;
    $('step').disabled = s.at === total();
    drawPath(); drawGrid(); drawNotes(); drawLook(); drawState(); drawStats(); drawSetup();
  }
  if (!s.mix.on) $('work').hidden = false;
  if (ready || s.mix.on) drawTimes();
  drawGutter();
}

// ---- Controls ----
const GROUPS = [['Learn one thing', [0, 1, 2, 3]], ['Exam style', [7, 6, 8]], ['Whole programs', [4, 5]]];
$('example').innerHTML = '<option value="">My program</option>' + GROUPS.map(([g, list]) => `<optgroup label="${g}">${list.map(i => `<option value="${i}">${EXAMPLES[i][0]}</option>`).join('')}</optgroup>`).join('');
// Every change to the code goes through here. Editing an example makes it the reader's program, and
// the one they had before stays in the list. Code from a practice question is never theirs.
let undo = null; // what the list held before the first change, in case the change is undone
function write(text) {
  const mine = s.src === s.own;
  s.src = text;
  if (s.kept) return;
  if (EXAMPLES.some(e => e[2] === text)) { if (undo) Object.assign(s, undo); undo = null; return; }
  if (!mine) { undo = { own: s.own, older: s.older }; if (s.own) s.older = s.own; }
  s.own = text;
}
const pickFrom = i => { $('example').value = i; $('example').onchange({ target: $('example') }); };
$('examples').onclick = e => { const k = e.target.dataset.ex; if (k) pickFrom(EXAM[k]); };
const EXAM = { nops: 7, times: 6, broken: 8 };
const pickExample = () => { const i = EXAMPLES.findIndex(e => e[2] === s.src);
  const old = $('example').querySelector('[value=older]');
  if (!s.older) old?.remove(); else if (!old) $('example').options[0].insertAdjacentHTML('afterend', '<option value="older">My earlier program</option>');
  $('example').value = i < 0 ? '' : i;
  $('exam').hidden = !GROUPS[1][1].includes(i); // the exam buttons belong to the exam examples
  for (const b of $('exam').querySelectorAll('button')) b.setAttribute('aria-pressed', EXAM[b.dataset.ex] === i);
};
$('example').onchange = e => {
  const k = e.target.value;
  if (k === 'older') [s.own, s.older] = [s.older, s.own]; // the two trade places
  const ex = EXAMPLES[k] || ['', 1, s.own || BLANK, s.given];
  pick = undo = null;
  before = null;
  if (ex[4]?.wait) s.cpu = 'pipe'; // counting NOPs only makes sense there
  if (ex[5]) { s.cpu = 'single'; s.view.single = 'path'; }
  if (EXAMPLES[k] && ex[3]) { $('time').open = true; s.mix.on = s.direct.on = false; }
  s.faults = { single: ex[5] || '', multi: '' };
  Object.assign(s, { given: { ...(ex[3] || GIVEN) }, pl: ex[4] ? { ...COURSE, ...ex[4] } : { ...s.pl, wait: 'all', branchIn: 'X' }, src: ex[2], at: s.cpu === 'pipe' ? ex[1] : 1 });
  $('src').value = s.src; $('src').scrollTop = 0;
  pickExample(); compile(); store();
  if (ex[2] === BLANK) $('src').focus();
};
$('src').oninput = () => {
  write($('src').value);
  before = null;
  drawGutter(); store();
  clearTimeout(wait);
  wait = setTimeout(() => { s.at = 1; pickExample(); compile(); }, 350);
};
$('src').onscroll = () => { $('gut').scrollTop = $('src').scrollTop; };
$('src').onkeydown = e => { if (e.key === 'Escape') $('step').focus(); };
const cpu = name => () => { if (s.cpu === name) return; stop(); s.cpu = name; s.at = 1; draw(); store(); };
$('single').onclick = cpu('single');
$('multi').onclick = cpu('multi');
for (const k of STEPS) $('g-' + k).oninput = e => {
  const v = Number(e.target.value), good = e.target.value !== '' && v >= 0 && STEPS.some(o => (o === k ? v : s.given[o]) > 0);
  e.target.setAttribute('aria-invalid', !good);
  if (good) { s.given[k] = v; retime(); }
};
function retime() { if (prog) drawStats(); $('work').hidden = false; if (prog || s.mix.on) drawTimes(); store(); }
$('kind').onclick = e => { const k = e.target.dataset.kind; if (k) { s.mix.on = k === 'mix'; retime(); } };
$('direct').onchange = e => { s.direct.on = e.target.checked; retime(); };
for (const box of document.querySelectorAll('[data-mix]')) box.oninput = () => { s.mix[box.dataset.mix] = box.value; retime(); };
for (const box of document.querySelectorAll('[data-direct]')) box.oninput = () => { s.direct[box.dataset.direct] = box.value; box.setAttribute('aria-invalid', !(amount(box.value) > 0)); retime(); };
for (const b of document.querySelectorAll('.num button')) b.onclick = e => {
  e.preventDefault();
  const k = b.dataset.up || b.dataset.down, box = $('g-' + k), by = (s.given.unit === 'ps' ? 50 : 1) * (b.dataset.up ? 1 : -1);
  box.value = Math.max(0, tidy(Number(box.value) + by));
  box.oninput({ target: box });
};
$('g-unit').onchange = e => { s.given.unit = e.target.value; retime(); };
for (const box of $('setup').querySelectorAll('[data-p]')) box.onchange = () => setPipe({ [box.dataset.p]: box.type === 'checkbox' ? box.checked : box.value });
$('preset').onchange = e => { if (e.target.value) setPipe(pipeline(PRESETS[e.target.value])); };
$('setup').ontoggle = () => { s.setup = $('setup').open; store(); };
const openSetup = () => { if (s.cpu !== 'pipe') $('pipe').click(); s.setup = $('setup').open = true; $('setup').scrollIntoView({ block: 'start', behavior: 'smooth' }); $('setup').querySelector('summary').focus({ preventScroll: true }); };
$('where').onclick = $('change').onclick = openSetup;
$('add').onclick = () => {
  const old = before;
  before = old === null ? s.src : null;
  const mine = s.src === s.own;
  s.src = $('src').value = old ?? withNops(s.src, prog, need);
  if (mine) s.own = s.src;
  s.at = 1;
  pickExample(); compile(); store();
};
$('fault').onchange = e => setFault(e.target.value);
$('repair').onclick = () => setFault('');
$('what').onclick = () => { s.broken = $('break').open = true; drawBroken(); $('break').scrollIntoView({ block: 'start', behavior: 'smooth' }); };
$('break').ontoggle = () => { s.broken = $('break').open; if (s.cpu !== 'pipe' && prog) drawBroken(); store(); };
$('view').onclick = e => { const v = e.target.dataset.v; if (v) { stop(); s.view[s.cpu] = v; draw(); store(); } };
$('path').onclick = e => {
  const { w } = e.target.dataset, sig = e.target.closest('[data-s]')?.dataset.s;
  if (w && s.cpu === 'pipe') { const way = w.startsWith('fw_m') ? 'MX' : 'WX'; return setPipe({ [way]: !s.pl[way] }); }
  if (w) return setFault(fault() === 'cut:' + w ? '' : 'cut:' + w);
  if (!sig) return;
  // Each click goes to the next value, and after the last one the signal works again
  const list = BREAK[s.cpu].stuck[sig], at = list.indexOf(fault().split(':')[1] === sig ? fault().split(':')[2] : '');
  setFault(at + 1 < list.length ? `sig:${sig}:${list[at + 1]}` : '');
};
$('pipe').onclick = cpu('pipe');
$('fwd').onclick = () => { const on = !(s.pl.MX && s.pl.WX); setPipe({ MX: on, WX: on }); };
$('base').onchange = e => { s.hex = e.target.checked; draw(); store(); };
$('all').onclick = () => { s.all = !s.all; draw(); store(); };
for (const id of ['more', 'why']) $(id).ontoggle = () => { s[id] = $(id).open; store(); };
$('pick').onclick = e => { const k = e.target.closest('[data-k]')?.dataset.k; if (!k) return; pick = k; draw(); $('pick').querySelector(`[data-k=${k}]`).focus(); };
addEventListener('pointerdown', e => { if (!e.target.closest('#menu')) $('menu').open = false; });
$('back').onclick = () => { stop(); go(s.at - 1); };
$('step').onclick = () => { stop(); go(s.at + 1); };
$('cycle').oninput = e => { stop(); go(Number(e.target.value)); };
$('play').onclick = () => {
  if (timer) return stop();
  if (s.at === total()) go(1);
  $('play').textContent = 'Pause';
  // The datapath needs time to show the whole trip of an instruction
  timer = setInterval(() => go(s.at + 1), s.view[s.cpu] === 'path' ? { single: 2400, multi: 1800, pipe: 1800 }[s.cpu] : 800);
};
$('grid').onclick = e => { const c = e.target.closest('[data-c]'); if (c) { stop(); go(Number(c.dataset.c), NAMES[c.dataset.k] ? c.dataset.k : null); } };
addEventListener('keydown', e => {
  if (e.key === 'Escape') $('menu').open = false;
  if (e.target.matches('textarea, select, input') || e.ctrlKey || e.metaKey || e.altKey || !prog || s.quiz.open) return;
  if (e.key === 'ArrowRight') $('step').click();
  else if (e.key === 'ArrowLeft') $('back').click();
  else return;
  e.preventDefault();
});
let width = 0;
const watchSize = new ResizeObserver(() => { const w = $('grid').clientWidth; if (w && w !== width) { width = w; if (prog && run().cycles.length) drawGrid(); } });

// ---- Practice: answer first, then check, then watch it happen ----
let question = null;
function drawRoom(focus) {
  const z = s.quiz;
  $('room').hidden = !z.open;
  document.querySelector('main').hidden = z.open;
  $('practice').setAttribute('aria-pressed', z.open);
  $('practice').textContent = z.open ? 'Debugger' : 'Practice';
  $('watch').hidden = !s.kept;
  if (!z.open) return;
  if (!z.seed) return ask(focus);
  const q = question = QUIZ.make(z.topic, z.seed);
  $('topics').innerHTML = Object.entries({ all: 'Everything', ...QUIZ.TOPICS }).map(([k, name]) => `<button type="button" data-topic="${k}" aria-pressed="${k === z.topic}">${name}</button>`).join('');
  $('ask').textContent = q.ask;
  $('terms').innerHTML = [...(q.fault ? [`<b>${esc(faultName(q.fault, q.cpu))}.</b>`] : []), ...q.rules.map(esc)].map(l => `<li>${l}</li>`).join('');
  const rows = list => list ? `<table>${list.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>` : '';
  $('facts').innerHTML = rows(q.table) + rows(q.times);
  $('qcode').hidden = !q.code;
  $('qcode').innerHTML = (q.code || '').split('\n').map((l, n) => `<i>${n + 1}</i>${esc(l)}`).join('\n');
  $('qpic').hidden = !q.fault;
  document.querySelector('.halves').classList.toggle('tall', !!q.fault);
  $('qpic').innerHTML = q.fault ? drawDatapath(q.cpu, { single: runSingle, multi: runMulti }[q.cpu](assemble('add t0, t0, t0')).cycles[0], { num, fault: q.fault }).svg : '';
  $('guess').disabled = false;
  $('typed').hidden = q.kind !== 'number';
  $('guess').value = '';
  $('unit').textContent = q.unit || '';
  $('choices').hidden = q.kind !== 'pick';
  $('choices').innerHTML = (q.options || []).map((o, k) => `<label><input type="checkbox" value="${k}">${esc(o.text)}</label>`).join('');
  $('verdict').textContent = '';
  $('verdict').className = '';
  $('see').textContent = { time: 'See the whole calculation', broken: 'Open this CPU', value: 'Watch it run' }[q.topic] || 'Watch it run';
  drawScore();
  if (z.done) reveal(solution(q));
  else { $('try').hidden = false; $('after').hidden = true; $('reason').innerHTML = ''; }
  if (focus) (q.kind === 'number' && !z.done && matchMedia('(pointer:fine)').matches ? $('guess') : $('ask')).focus({ preventScroll: true });
}
const drawScore = () => { const { right, total } = s.quiz; $('score').innerHTML = total ? `<b>${right} of ${total}</b> right on the first try <button type="button" id="reset" class="link">Start over</button>` : 'Only your first try counts.'; };
const solution = q => q.kind === 'pick' ? 'Each one is marked above.' : `The answer is ${answerOf(q)}.`;
const answerOf = q => `${tidy(q.answer)}${q.unit ? (q.unit.startsWith('×') ? 'N ns' : ` ${q.answer === 1 ? q.unit.replace(/s$/, '') : q.unit}`) : ''}`;
function ask(focus) { Object.assign(s.quiz, { seed: 1 + Math.floor(Math.random() * 2 ** 31), done: false, tried: false }); drawRoom(focus); store(); }
const picked = () => [...$('choices').querySelectorAll('input:checked')].map(b => Number(b.value));
function reveal(text, good = null) {
  const q = question, mine = picked();
  s.quiz.done = true;
  $('verdict').textContent = text;
  $('verdict').className = good ? 'yes' : '';
  $('reason').innerHTML = q.why.map(w => `<li>${esc(w)}</li>`).join('');
  if (q.kind === 'pick') [...$('choices').children].forEach((label, k) => {
    const o = q.options[k];
    label.className = `${o.right ? 'bad' : 'fine'}${mine.length && o.right !== mine.includes(k) ? ' missed' : ''}`;
    label.querySelector('input').disabled = true;
    label.insertAdjacentHTML('beforeend', `<b>${o.right ? 'Can go wrong' : 'Always works'}</b>${o.right ? `<small>${instance(o.example)}</small>` : ''}`);
  });
  $('guess').disabled = true;
  $('try').hidden = true;
  $('after').hidden = false;
  drawScore();
}
$('reply').onsubmit = e => {
  e.preventDefault();
  const q = question, z = s.quiz;
  if (z.done) return;
  const typed = $('guess').value.trim().replace(/−/g, '-'), value = q.kind === 'pick' ? picked() : typed.startsWith('-') ? -amount(typed.slice(1)) : amount(typed);
  if (q.kind === 'pick' ? !value.length : Number.isNaN(value)) { $('verdict').className = ''; $('verdict').textContent = q.kind === 'pick' ? 'Pick at least one.' : 'Write a number first.'; return; }
  const good = QUIZ.check(q, value);
  if (!z.tried) { z.tried = true; z.total++; if (good) z.right++; }
  if (good) { reveal(q.kind === 'pick' ? 'Right.' : `Right, ${answerOf(q)}.`, true); $('another').focus({ preventScroll: true }); }
  else { $('verdict').className = 'no'; $('verdict').textContent = 'Not quite. Try again, or show the answer.'; drawScore(); $('guess').select(); }
  store();
};
$('tell').onclick = () => { const z = s.quiz; if (!z.tried) { z.tried = true; z.total++; } reveal(solution(question)); $('another').focus({ preventScroll: true }); store(); };
$('another').onclick = () => ask(true);
$('score').onclick = e => { if (e.target.id === 'reset') { s.quiz.right = s.quiz.total = 0; drawScore(); store(); } };
$('topics').onclick = e => { const k = e.target.dataset.topic; if (k && k !== s.quiz.topic) { s.quiz.topic = k; ask(true); } };
// Opening a question in the debugger puts the reader's own work aside until they come back
const OWN = ['src', 'cpu', 'pl', 'faults', 'given', 'mix', 'direct', 'at', 'view', 'setup', 'broken'];
const TOUR = `# A bit of everything, to see what breaks.
.data
nums: .word 5, -3
.text
      lw   t0, 0(gp)
      lw   t1, 4(gp)
      add  t2, t0, t1
      sw   t2, 4(gp)
      addi t3, t2, -2
      beqz t3, skip
      lui  t4, 1
skip: jal  ra, end
      sub  t5, t0, t1
end:  auipc t6, 0`;
function load() { $('src').value = s.src; before = null; pick = null; pickExample(); compile(); store(); }
$('see').onclick = () => {
  const { show: w, topic } = question;
  s.kept ||= JSON.parse(JSON.stringify(Object.fromEntries(OWN.map(k => [k, s[k]]))));
  Object.assign(s, { src: w.src || (topic === 'broken' ? TOUR : s.src), cpu: w.cpu, at: 1, pl: { ...COURSE, ...w.pl }, faults: { single: '', multi: '' }, given: { ...GIVEN, ...w.given }, mix: { ...MIX, ...w.mix, on: !!w.mix }, direct: { ...DIRECT }, setup: !!w.setup, broken: !!w.fault });
  if (w.fault) s.faults[w.cpu] = w.fault;
  s.view[w.cpu] = w.cpu === 'pipe' ? 'grid' : 'path';
  s.quiz.open = false;
  load();
  drawRoom();
  const part = w.mix || w.time ? 'time' : w.setup ? 'setup' : w.fault ? 'break' : '';
  if (part) $(part).open = true;
  (w.mix || w.setup ? $(part) : $('watch')).scrollIntoView({ block: w.mix || w.setup ? 'start' : 'nearest' });
  (part ? $(part).querySelector('summary') : $('step')).focus({ preventScroll: true });
};
function comeBack() { if (s.kept) { Object.assign(s, s.kept); s.kept = null; load(); } }
$('practice').onclick = $('return').onclick = () => { stop(); comeBack(); s.quiz.open = !s.quiz.open; drawRoom(s.quiz.open); scrollTo(0, 0); store(); };

// ---- The opening guide: dims the page and lights up one part at a time ----
const CARDS = [
  ['#prog', 'Your program', 'Write RISC-V code here, or pick a ready example at the top.'],
  ['#grid', 'The timeline', 'Each row is an instruction and each column is a clock cycle. The letters are its steps: Fetch, Decode, eXecute, Memory, Write back.'],
  ['.ctl', 'Move the clock', 'Step goes forward one cycle and Back undoes it. You can also use the arrow keys or drag the slider.'],
  ['#notes', 'What just happened?', 'This line explains the current cycle: who waits, who gets a value early, and why. Open the arrow below it for more.'],
  ['#cpus', 'Three CPUs', 'Run the same program on each one and compare. Under the timeline you can change what the pipeline can do, to match an exam question.'],
  ['#practice', 'Practice', 'Exam-style questions, as many as you want. Answer first, then check, then watch it run.'],
];
let card = -1;
function guide(n) {
  const open = n >= 0 && n < CARDS.length;
  card = open ? n : -1;
  $('guide').hidden = !open;
  for (const e of document.querySelectorAll('header, main')) e.inert = open;
  if (!open) {
    try { localStorage.setItem('riscv-debugger-guide', '1'); } catch { /* shows again next time */ }
    $('step').focus({ preventScroll: true });
    return;
  }
  stop();
  $('menu').open = false;
  const [where, title, text] = CARDS[n];
  $('gtitle').textContent = title;
  $('gtext').textContent = text;
  $('gcount').textContent = `${n + 1} of ${CARDS.length}`;
  $('gback').hidden = n === 0;
  $('gnext').textContent = n === CARDS.length - 1 ? 'Start' : 'Next';
  document.querySelector(where).scrollIntoView({ block: 'center' });
  placeCard();
  $('gnext').focus({ preventScroll: true });
}
function placeCard() {
  if (card < 0) return;
  const r = document.querySelector(CARDS[card][0]).getBoundingClientRect(), box = $('gcard'), gap = 14, m = 6;
  Object.assign($('spot').style, { left: `${r.left - m}px`, top: `${r.top - m}px`, width: `${r.width + 2 * m}px`, height: `${r.height + 2 * m}px` });
  const h = box.offsetHeight, w = box.offsetWidth, below = r.bottom + m + gap;
  const top = below + h < innerHeight ? below : r.top - m - gap - h > 0 ? r.top - m - gap - h : innerHeight - h - 12;
  box.style.top = `${top}px`;
  box.style.left = `${Math.max(12, Math.min(r.left, innerWidth - w - 12))}px`;
}
$('gnext').onclick = () => guide(card + 1);
$('gback').onclick = () => guide(card - 1);
$('gskip').onclick = () => guide(-1);
$('again').onclick = () => guide(0);
$('guide').onkeydown = e => {
  e.stopPropagation();
  if (e.key === 'Escape') guide(-1);
  else if (e.key === 'ArrowRight') guide(card + 1);
  else if (e.key === 'ArrowLeft' && card > 0) guide(card - 1);
};
addEventListener('resize', placeCard);
addEventListener('scroll', placeCard, { passive: true });

function start(old) {
  let saved = old && old.src !== undefined ? old : null;
  if (!saved) try { saved = JSON.parse(localStorage.getItem('riscv-debugger')); } catch { /* start fresh */ }
  if (saved && typeof saved.src === 'string') s = { ...s, ...saved, given: { ...GIVEN, ...saved.given, fetch: saved.given?.fetch ?? saved.given?.mem ?? GIVEN.fetch }, mix: { ...MIX, ...saved.mix }, direct: { ...DIRECT, ...saved.direct }, quiz: { ...QUIZ0, ...saved.quiz }, kept: saved.kept || null, pl: { ...pipeline({ forwarding: saved.fwd !== false }), ...saved.pl }, at: Number(saved.at) || 1 };
  if (!['single', 'multi', 'pipe'].includes(s.cpu)) s.cpu = 'pipe';
  s.faults = { single: saved?.fault || '', multi: '', ...saved?.faults };
  const view = saved?.view, both = typeof view === 'string' ? { single: view, multi: view } : view;
  s.view = Object.fromEntries(['single', 'multi', 'pipe'].map(k => [k, ['path', 'grid'].includes(both?.[k]) ? both[k] : k === 'pipe' ? 'grid' : 'path']));
  delete s.fault;
  for (const k in s.faults) try { if (!Object.keys(BREAK[k].faults).includes(s.faults[k]) && !s.faults[k].includes(':')) s.faults[k] = ''; } catch { s.faults = { single: '', multi: '' }; }
  if (!s.own && !s.kept && !EXAMPLES.some(e => e[2] === s.src)) s.own = s.src; // saved before "My program" had a place
  $('src').value = s.src;
  pickExample();
  compile();
  watchSize.observe($('grid'));
  drawRoom();
  let seen = !!old?.src; // a page that only reloaded for an update
  try { seen ||= !!localStorage.getItem('riscv-debugger-guide'); } catch { /* show it */ }
  if (!seen && !s.quiz.open) guide(0);
}
window.claude?.hot?.snapshot(() => s);
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data);
}
