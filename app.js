'use strict';
{
const { ABI, DATA, assemble, runSingle, runPipeline, hex } = RV;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const NAMES = { F: 'F fetch', D: 'D decode', X: 'X execute', M: 'M memory', W: 'W write back' };

const EXAMPLES = [
  ['Load, then use', 4, `# lw gets its value in M, but add needs it in X.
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
];

let s = { src: EXAMPLES[0][2], cpu: 'pipe', fwd: true, at: 6, hex: false };
let prog = null, one = null, pipe = null, timer = null, wait = null;
const run = () => s.cpu === 'pipe' ? pipe : one;
// Addresses stay in hex even in decimal mode, where they would mean nothing
const isAddress = v => (v >= DATA && v < DATA + 65536) || (v > RV.STACK - 65536 && v <= RV.STACK);
const num = v => s.hex || isAddress(v) ? hex(v) : String(v | 0);

function compile() {
  stop();
  try {
    prog = assemble(s.src);
    one = runSingle(prog);
    pipe = runPipeline(prog, { forwarding: s.fwd });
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
function go(at) {
  s.at = Math.min(total(), Math.max(1, at));
  if (s.at === total()) stop();
  draw();
  store();
}
function stop() { clearInterval(timer); timer = null; $('play').textContent = 'Play'; }
function store() { try { localStorage.setItem('riscv-debugger', JSON.stringify(s)); } catch { /* not saved */ } }

const SIGN = { add: '+', sub: '−', and: '&', or: '|', xor: '^', sll: '<<', srl: '>>>', sra: '>>', slt: '<', sltu: '< (unsigned)' };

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
      if (i.fmt === 'E') return x.stop ? 'Stops the program' : 'Prints';
      if (i.fmt === 'B') return `Compares ${num(x.a)} and ${num(x.b)}: ${x.taken ? 'jump' : 'no jump'}`;
      if (i.fmt === 'J' || i.op === 'jalr') return `Jumps to ${x.target}`;
      if (i.fmt === 'L' || i.fmt === 'S') return `Address: ${num(x.a)} + ${i.imm} = ${num(x.alu)}`;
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

function drawStages() {
  const c = run().cycles[s.at - 1];
  const cards = Object.keys(NAMES).map(stage => {
    let i, x, stalled = false;
    if (s.cpu === 'pipe') {
      const id = c.slots[stage], row = pipe.rows[id];
      if (row) { i = row.inst; x = row.x; }
      stalled = c.notes.some(n => n.type === 'stall') && (stage === 'D' || stage === 'F');
      if (stage === 'F') stalled = row && row.cells[s.at - 1] === 'F';
    } else { i = c.inst; x = c.x; }
    const body = !i ? '<p class="empty">Empty</p>'
      : `<p class="mono">${esc(i.shown)}</p><p class="dim">${esc(x || 'FD'.includes(stage) ? doing(stage, i, x, stalled) : '')}</p>`;
    return `<div><h3 class="st ${stage}">${NAMES[stage]}</h3>${body}</div>`;
  });
  $('stages').innerHTML = cards.join('');
  $('sig').innerHTML = s.cpu === 'pipe' ? '' : Object.entries(c.signals).map(([k, v]) => `<span>${k} <b>${esc(v)}</b></span>`).join('');
}

const LABEL = { stall: 'Stall.', forward: 'Forwarding.', flush: 'Flush.', regfile: 'Same cycle.' };
function drawNotes() {
  const c = run().cycles[s.at - 1], failed = run().error && s.at === total();
  const items = (c.notes || []).map(n => `<p><b>${LABEL[n.type]}</b> ${esc(n.text)}${n.path ? ` <span class="dim">(${n.path}, rule ${n.rule})</span>` : ''}</p>`);
  if (failed) items.push(`<p><b>Stopped.</b> ${esc(run().error)}</p>`);
  if (!items.length) items.push(`<p class="quiet">${s.cpu === 'pipe' ? 'No hazards in this cycle.' : 'One instruction goes through all five steps in a single, long cycle. The control signals are below.'}</p>`);
  $('whyh').textContent = s.cpu === 'pipe' ? `Why? Cycle ${s.at}` : `Cycle ${s.at}`;
  $('notes').innerHTML = items.join('');
}

// ---- The timeline: instructions down, clock cycles across ----
function drawGrid() {
  const grid = $('grid'), wide = grid.clientWidth || 600, phone = wide < 520;
  const name = phone ? 118 : 200, col = s.cpu === 'pipe' ? (phone ? 34 : 44) : (phone ? 62 : 96);
  const cols = Math.max(4, Math.floor((wide - 20 - name) / col)), ROWS = Math.min(phone ? 7 : 9, Math.max(4, s.cpu === 'pipe' ? pipe.rows.length : one.cycles.length));
  const from = Math.max(1, Math.min(s.at - Math.ceil(cols * .75), total() - cols + 1)), to = from + cols - 1;
  let rows;
  if (s.cpu === 'pipe') {
    rows = pipe.rows.filter(r => { const k = Object.keys(r.cells).map(Number); return k[0] <= s.at && k[k.length - 1] >= from; }).slice(-ROWS);
  } else rows = one.cycles.map((c, n) => ({ id: n, inst: c.inst, cells: { [n + 1]: 'all' } })).slice(Math.max(0, s.at - Math.min(ROWS, cols)), s.at);
  grid.style.gridTemplateColumns = `${name}px repeat(${cols}, minmax(0, 1fr))`;
  grid.style.minHeight = `${20 + 34 * (ROWS + 1)}px`;
  let html = `<div class="now" style="grid-area:1/${s.at - from + 2}/${rows.length + 2}/auto"></div><div class="dim" style="grid-area:1/1">Cycle</div>`;
  for (let c = from; c <= to; c++) html += `<div class="c${c === s.at ? ' on' : ''}" style="grid-area:1/${c - from + 2}">${c <= total() ? c : ''}</div>`;
  rows.forEach((r, n) => {
    const dead = r.killedAt && r.killedAt <= s.at;
    html += `<div class="n${dead ? ' dead' : ''}" style="grid-area:${n + 2}/1" title="${esc(r.inst.shown)}">${esc(r.inst.shown)}</div>`;
    for (const [key, stage] of Object.entries(r.cells)) {
      const c = Number(key);
      if (c < from || c > to || c > s.at) continue;
      const held = r.cells[c + 1] === stage && c + 1 <= s.at || r.cells[c - 1] === stage;
      const stall = held && r.cells[c - 1] === stage;
      const cls = stage === 'all' ? 'X' : stage, text = stage === 'x' ? 'nop' : stage === 'all' ? 'F D X M W' : stage;
      const say = stage === 'x' ? 'thrown away' : stage === 'all' ? 'all five steps' : NAMES[stage];
      html += `<button class="st ${cls}${c === s.at ? ' on' : ''}${stall ? ' stall' : ''}" data-c="${c}" style="--k:var(--${cls});grid-area:${n + 2}/${c - from + 2}${stage === 'all' ? ';background:var(--ink);color:var(--bg);font-size:' + (phone ? 10 : 13) + 'px' : ''}" aria-label="${esc(r.inst.shown)}, cycle ${c}, ${say}" tabindex="-1">${text}</button>`;
    }
  });
  // Arrows for values that travel in this cycle
  const w = (wide - 20 - name) / cols, x = 10 + name + (s.at - from + 1) * w - 5;
  let arrows = '';
  const seen = new Set();
  for (const n of s.cpu === 'pipe' ? pipe.cycles[s.at - 1].notes : []) {
    if (n.from === undefined || n.type === 'stall' || seen.has(n.from + ':' + n.row)) continue;
    seen.add(n.from + ':' + n.row);
    const a = rows.findIndex(r => r.id === n.from), b = rows.findIndex(r => r.id === n.row);
    if (a < 0 || b < 0) continue;
    const y1 = 10 + 34 * (a + 1) + 17, y2 = 10 + 34 * (b + 1) + 17, d = x + 6 + 7 * (seen.size - 1);
    arrows += `<path d="M${x} ${y1}H${d + 6}V${y2}H${x + 5}" fill="none" stroke="var(--ink)" stroke-width="2.5"/><path d="M${x - 1} ${y2}l9 -5v10z" fill="var(--ink)"/>`;
  }
  grid.innerHTML = html + (arrows ? `<svg aria-hidden="true">${arrows}</svg>` : '');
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
  $('rg').className = s.hex ? 'hex' : '';
  $('rg').innerHTML = ABI.map((n, i) => `<div class="${c.reg?.reg === i ? 'hot' : regs[i] ? '' : 'zero'}" title="x${i}"><span>${n}</span><span>${num(regs[i])}</span></div>`).join('');
  const words = new Set([...prog.data.map(([a]) => a - a % 4), ...[...stack].map(a => a >>> 0)]);
  const list = [...words].sort((a, b) => a - b).slice(0, 200);
  const hot = c.mem ? (c.mem.at & ~3) >>> 0 : -1;
  $('mem').innerHTML = list.length ? list.map(a => {
    const v = [3, 2, 1, 0].reduce((t, k) => t << 8 | (mem.get(a + k) || 0), 0);
    return `<div class="${a === hot ? 'hot' : ''}"><span class="dim">${hex(a)}</span><span>${num(v)}</span></div>`;
  }).join('') : '<p class="dim">Nothing stored yet.</p>';
  $('out').textContent = out || 'Nothing printed yet.';
  $('out').classList.toggle('dim', !out);
}

function drawGutter() {
  const at = {}, bad = Number($('err').dataset.line);
  if (prog && run().cycles.length) {
    if (s.cpu === 'pipe') for (const [stage, id] of Object.entries(pipe.cycles[s.at - 1].slots)) { if (id !== null) (at[pipe.rows[id].inst.line] ??= []).push(stage); }
    else at[one.cycles[s.at - 1].inst.line] = ['*'];
  }
  $('gut').innerHTML = s.src.split('\n').map((_, n) => {
    const tags = (at[n + 1] || []).slice(-2).map(t => t === '*' ? '<span class="st" style="background:var(--ink);color:var(--bg)">▸</span>' : `<span class="st ${t}">${t}</span>`).join('');
    return `<div class="${bad === n + 1 ? 'bad' : ''}">${tags}<span>${(at[n + 1] || []).length > 1 ? '' : n + 1}</span></div>`;
  }).join('');
  $('gut').scrollTop = $('src').scrollTop;
}

function drawTimes() {
  const a = one.stats.cycles, b = pipe.stats, ta = a * .8, tb = b.cycles * .2, most = Math.max(ta, tb);
  const bar = (label, t, cycles, ps, me) => `<div class="${me ? 'me' : ''}"><span>${label}</span><span class="b"><i style="width:${(t / most * 62).toFixed(1)}%"></i><span>${t.toFixed(1)} ns</span> ${cycles} cycles of ${ps} ps</span></div>`;
  $('bars').innerHTML = bar('Single-cycle', ta, a, 800, s.cpu !== 'pipe') + bar('Pipeline', tb, b.cycles, 200, s.cpu === 'pipe');
  if (one.error || pipe.error) { $('sum').textContent = 'The program did not finish, so these times are only partial.'; return; }
  const jumps = b.cycles - b.instructions - 4 - b.stalls;
  $('sum').innerHTML = `Pipeline: ${b.instructions} instructions + 4 cycles to empty the pipe${b.stalls ? ` + ${b.stalls} stall${b.stalls > 1 ? 's' : ''}` : ''}${jumps ? ` + ${jumps} lost to jumps` : ''} = <b>${b.cycles} cycles</b>, a CPI of ${(b.cycles / b.instructions).toFixed(2)}.`;
}

function draw() {
  $('single').setAttribute('aria-pressed', s.cpu !== 'pipe');
  $('pipe').setAttribute('aria-pressed', s.cpu === 'pipe');
  $('fwd').setAttribute('aria-pressed', s.fwd);
  $('fwd').hidden = s.cpu !== 'pipe';
  $('base').textContent = s.hex ? 'Decimal' : 'Hex';
  const ready = prog && run().cycles.length > 0;
  for (const id of ['first', 'back', 'step', 'play', 'last', 'cycle']) $(id).disabled = !ready;
  for (const id of ['run', 'why', 'regs', 'time']) $(id).style.opacity = prog ? '' : .45;
  if (ready) {
    s.at = Math.min(s.at, total());
    $('cycle').max = total();
    $('cycle').value = s.at;
    $('now').textContent = `Cycle ${s.at} of ${total()}`;
    $('back').disabled = $('first').disabled = s.at === 1;
    $('step').disabled = $('last').disabled = s.at === total();
    drawGrid(); drawNotes(); drawStages(); drawState(); drawTimes();
  }
  drawGutter();
}

// ---- Controls ----
$('example').innerHTML = '<option value="">My program</option>' + EXAMPLES.map(([n], i) => `<option value="${i}">${n}</option>`).join('');
const pickExample = () => { const i = EXAMPLES.findIndex(e => e[2] === s.src); $('example').value = i < 0 ? '' : i; };
$('example').onchange = e => {
  const ex = EXAMPLES[e.target.value];
  if (!ex) return pickExample();
  Object.assign(s, { src: ex[2], at: s.cpu === 'pipe' ? ex[1] : 1 });
  $('src').value = s.src; $('src').scrollTop = 0;
  compile(); store();
};
$('src').oninput = () => {
  s.src = $('src').value;
  drawGutter(); store();
  clearTimeout(wait);
  wait = setTimeout(() => { s.at = 1; pickExample(); compile(); }, 350);
};
$('src').onscroll = () => { $('gut').scrollTop = $('src').scrollTop; };
$('src').onkeydown = e => { if (e.key === 'Escape') $('step').focus(); };
const cpu = name => () => { if (s.cpu === name) return; stop(); s.cpu = name; s.at = 1; draw(); store(); };
$('single').onclick = cpu('single');
$('pipe').onclick = cpu('pipe');
$('fwd').onclick = () => { s.fwd = !s.fwd; compile(); store(); };
$('base').onclick = () => { s.hex = !s.hex; draw(); store(); };
$('first').onclick = () => { stop(); go(1); };
$('back').onclick = () => { stop(); go(s.at - 1); };
$('step').onclick = () => { stop(); go(s.at + 1); };
$('last').onclick = () => { stop(); go(total()); };
$('cycle').oninput = e => { stop(); go(Number(e.target.value)); };
$('play').onclick = () => {
  if (timer) return stop();
  if (s.at === total()) go(1);
  $('play').textContent = 'Pause';
  timer = setInterval(() => go(s.at + 1), 800);
};
$('grid').onclick = e => { const c = e.target.closest('[data-c]'); if (c) { stop(); go(Number(c.dataset.c)); } };
addEventListener('keydown', e => {
  if (e.target.matches('textarea, select, input') || e.ctrlKey || e.metaKey || e.altKey || !prog) return;
  if (e.key === 'ArrowRight') $('step').click();
  else if (e.key === 'ArrowLeft') $('back').click();
  else return;
  e.preventDefault();
});
let width = 0;
const watchSize = new ResizeObserver(() => { const w = $('grid').clientWidth; if (w !== width) { width = w; if (prog && run().cycles.length) drawGrid(); } });

function start(old) {
  let saved = old && old.src !== undefined ? old : null;
  if (!saved) try { saved = JSON.parse(localStorage.getItem('riscv-debugger')); } catch { /* start fresh */ }
  if (saved && typeof saved.src === 'string') s = { ...s, ...saved, at: Number(saved.at) || 1 };
  $('src').value = s.src;
  pickExample();
  compile();
  watchSize.observe($('grid'));
}
window.claude?.hot?.snapshot(() => s);
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data);
}
