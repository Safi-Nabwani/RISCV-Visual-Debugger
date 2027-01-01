'use strict';
// Makes practice questions in the style of the exams. The same topic and number always give the same question,
// and every answer comes from the simulators in rv.js.
const QUIZ = (() => {
  const { ABI, assemble, average, runSingle, runMulti, runPipeline, pipeline, COST, nops, survivors, BREAK } = typeof RV === 'undefined' ? require('./rv.js') : RV;
  const TOPICS = { cycles: 'Cycles', nops: 'NOPs', time: 'Time', broken: 'Broken CPU', value: 'Assembly' };
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`, tidy = n => String(Math.round(n * 1000) / 1000);

  function dice(seed) { // mulberry32
    const next = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const r = n => Math.floor(next() * n);
    return Object.assign(r, { pick: list => list[r(list.length)], some: (list, n) => { const from = [...list], out = []; while (out.length < n && from.length) out.push(from.splice(r(from.length), 1)[0]); return out; } });
  }
  const line = (label, op, args) => `${label.padEnd(6)}${op.padEnd(5)}${args}`.trimEnd();

  // A short program where neighbours often need each other. With `loop` it goes around 2 or 3 times
  function program(r, loop) {
    const T = ['t0', 't1', 't2', 't3', 't4'], out = [], known = [], spots = [0, 4, 8, 12];
    const data = Array.from({ length: 4 }, () => 1 + r(9));
    out.push('.data', `nums: .word ${data.join(', ')}`, '.text');
    const start = r.some(T, 2);
    for (const t of start) { out.push(line('', 'li', `${t}, ${1 + r(9)}`)); known.push(t); }
    const times = 2 + r(2);
    if (loop) out.push(line('', 'li', `s0, ${times}`));
    let first = loop ? 'loop:' : '';
    const put = (op, args) => { out.push(line(first, op, args)); first = ''; };
    const recent = () => r(3) ? known[known.length - 1] : r.pick(known); // mostly the value that was just made
    const write = () => { const t = r.pick(T); const at = known.indexOf(t); if (at >= 0) known.splice(at, 1); return t; };
    const body = (loop ? 3 : 5) + r(2);
    let stored = 0;
    for (let k = 0; k < body; k++) {
      const kind = r(10);
      if (kind < 4) { const t = write(); put('lw', `${t}, ${r.pick(spots)}(gp)`); known.push(t); }
      else if (kind < 6 && stored < 2) { stored++; put('sw', `${recent()}, ${r.pick(spots)}(gp)`); }
      else if (kind < 7) { const a = recent(), t = write(); put('addi', `${t}, ${a}, ${1 + r(8)}`); known.push(t); }
      else { const a = recent(), b = r.pick(known), t = write(); put(a === b ? 'add' : r.pick(['add', 'sub', 'and', 'or', 'xor']), `${t}, ${a}, ${b}`); known.push(t); }
    }
    if (loop) out.push(line('', 'addi', 's0, s0, -1'), line('', 'bnez', 's0, loop'));
    return out.join('\n');
  }

  // What the question says about the pipeline
  function rules(p, { branches = true } = {}) {
    const paths = [p.MX && 'M to X', p.WX && 'W to X', p.WD && 'W to D'].filter(Boolean);
    return [p.MX && p.WX ? 'Full forwarding (M to X, W to X, W to D).' : `No forwarding, except ${paths.join(' and ')}.`.replace('except W to D', 'except inside the register file (W to D)'),
      { all: 'The hazard unit waits for every value that isn\'t ready.', load: 'The hazard unit only waits after a load.', none: 'There is no hazard unit.' }[p.wait],
      ...(branches ? [`Branches are decided in ${p.branchIn}. The CPU guesses that they ${p.predict === 'taken' ? 'jump' : 'don\'t jump'}.`] : [])];
  }

  const MAKE = {
    cycles(r) {
      const multi = r(4) === 0;
      for (;;) {
        const src = program(r, r(4) > 0), prog = assemble(src);
        if (multi) {
          const run = runMulti(prog), one = runSingle(prog), kinds = { 5: 0, 4: 0, 3: 0 };
          for (const row of run.rows) kinds[Object.keys(row.cells).length]++;
          if (run.cycles.length > 90) continue;
          return { ask: 'How many cycles does this code take on the multi-cycle CPU?', code: src, rules: [], kind: 'number', unit: 'cycles', answer: run.cycles.length,
            why: [`${plural(one.cycles.length, 'instruction')} run in total.`, [[5, 'load'], [4, 'store or calculation', 'stores and calculations'], [3, 'branch', 'branches']].filter(([c]) => kinds[c]).map(([c, ...w]) => `${plural(kinds[c], ...w)} × ${c}`).join(' + ') + ` = ${run.cycles.length}`],
            show: { src, cpu: 'multi', time: true } };
        }
        const pl = pipeline({ forwarding: r(3) > 0, branchIn: r.pick(['D', 'X', 'X', 'M']), predict: r.pick(['not', 'not', 'taken']) });
        const { cycles, stats: { instructions: n, stalls, jumps } } = runPipeline(prog, pl), lost = COST[pl.branchIn];
        if (!stalls || cycles.length > 60) continue;
        return { ask: 'How many cycles does this code take on the pipeline, until the last instruction leaves W?', code: src, rules: rules(pl, { branches: src.includes('bnez') }), kind: 'number', unit: 'cycles', answer: cycles.length,
          why: [`${plural(n, 'instruction')} run, and the last one needs 4 more cycles to leave.`, `${plural(stalls, 'cycle')} lost to waiting.`, ...(jumps ? [`${plural(jumps, 'wrong guess', 'wrong guesses')}, ${plural(lost, 'cycle')} each.`] : []),
            `${n} + 4 + ${stalls}${jumps ? ` + ${jumps} × ${lost}` : ''} = ${cycles.length}`],
          show: { src, cpu: 'pipe', pl } };
      }
    },
    nops(r) {
      for (;;) {
        const src = program(r, r(2)), prog = assemble(src), full = r(3) > 0, pl = pipeline({ forwarding: full, wait: !full && r(2) ? 'load' : 'none', branchIn: r.pick(['X', 'X', 'M']) });
        const need = nops(prog, pl);
        if (!need.exact || !need.count || need.count > 9) continue;
        return { ask: 'What is the smallest number of NOPs you have to add to this code, so that it works on this CPU?', code: src, rules: rules(pl, { branches: src.includes('bnez') }), kind: 'number', unit: 'NOPs', answer: need.count,
          why: need.places.map(q => `${plural(q.n, 'NOP')} ${q.above ? 'above the label of' : 'before'} "${prog.insts[q.at].shown}"${q.to ? `: ${q.to.shown.split(' ')[0]} needs ${ABI[q.reg]} from ${q.from.shown.split(' ')[0]}` : ''}.`),
          show: { src, cpu: 'pipe', pl, setup: true } };
      }
    },
    time(r) {
      const five = (from, to) => from + 5 * r((to - from) / 5 + 1);
      const load = five(15, 35), store = five(5, 20), branch = five(10, 30), calc = 100 - load - store - branch;
      const use = r.pick([20, 25, 40, 50, 60]), taken = r.pick([40, 50, 60, 70, 80]), given = { fetch: 1 + r(4), read: 1 + r(2), alu: 1 + r(4), mem: 2 + r(4), write: 1 + r(2), unit: 'ns' };
      const cpu = r.pick(['pipe', 'pipe', 'pipe', 'multi', 'single']), pl = pipeline({ branchIn: r.pick(['X', 'X', 'M']), predict: r.pick(['not', 'not', 'taken']) });
      const parts = ['fetch', 'read', 'alu', 'mem', 'write'].map(k => given[k]), max = Math.max(...parts), sum = parts.reduce((a, b) => a + b, 0), lost = COST[pl.branchIn];
      const cost = average({ calc: calc / 100, load: load / 100, store: store / 100, branch: branch / 100, jump: 0, use: use / 100, taken: taken / 100, near: 0, far: 0 }, pl);
      const cpi = { single: 1, multi: cost.multi.cpi, pipe: cost.pipe.cpi }[cpu], clock = cpu === 'single' ? sum : max, answer = cpi * clock, wrong = pl.predict === 'taken' ? 100 - taken : taken;
      return {
        ask: `A very long program runs N instructions on the ${{ single: 'single-cycle CPU', multi: 'multi-cycle CPU', pipe: 'pipeline' }[cpu]}. How long does it take?`,
        table: [['Calculations', `${calc}%`], ['Loads', `${load}%`], ['Stores', `${store}%`], ['Branches', `${branch}%`]], times: [['Fetch', given.fetch], ['Register read', given.read], ['ALU', given.alu], ['Memory', given.mem], ['Register write', given.write]].map(([a, b]) => [a, `${b} ns`]),
        rules: cpu === 'pipe' ? [...rules(pl), `${use}% of the loads are used by the very next instruction.`, `${taken}% of the branches jump.`] : [],
        kind: 'number', unit: '× N ns', answer, close: .0151,
        why: [cpu === 'single' ? `One cycle fits a whole load: ${parts.join(' + ')} = ${sum} ns.` : `One cycle fits the slowest step: max(${parts.join(', ')}) = ${max} ns.`,
          { single: 'Every instruction takes 1 cycle.', multi: `Cycles per instruction: ${calc}% × 4 + ${load}% × 5 + ${store}% × 4 + ${branch}% × 3 = ${tidy(cpi)}`, pipe: `Cycles per instruction: 1 + ${load}% × ${use}% × 1 + ${branch}% × ${wrong}% × ${lost} = ${tidy(cpi)}` }[cpu], `${tidy(cpi)} × ${clock} = ${tidy(answer)}`],
        show: { cpu, pl, given, mix: { calc: String(calc), load: String(load), store: String(store), branch: String(branch), jump: '0', use: String(use), taken: String(taken), near: '0', far: '0', n: '' } },
      };
    },
    broken(r) {
      const cpu = r.pick(['single', 'single', 'multi']), { wires, stuck, faults } = BREAK[cpu];
      const shape = { add: 'add rd, rs1, rs2', sub: 'sub rd, rs1, rs2', and: 'and rd, rs1, rs2', addi: 'addi rd, rs1, imm', andi: 'andi rd, rs1, imm', slli: 'slli rd, rs1, imm', lw: 'lw rd, imm(rs1)', lb: 'lb rd, imm(rs1)', sw: 'sw rs2, imm(rs1)', beq: 'beq rs1, rs2, label', blt: 'blt rs1, rs2, label', jal: 'jal rd, label', jalr: 'jalr rd, imm(rs1)', lui: 'lui rd, imm', auipc: 'auipc rd, imm' };
      for (;;) {
        const kind = r(3);
        const fault = kind === 0 ? r.pick(Object.keys(faults)) : kind === 1 ? 'cut:' + r.pick(Object.keys(wires)) : (([k, list]) => `sig:${k}:${r.pick(list)}`)(r.pick(Object.entries(stuck)));
        const ops = Object.values(survivors(fault, cpu)).flatMap(k => k.ops).filter((o, k, all) => shape[o.op] && all.findIndex(x => x.op === o.op) === k);
        const bad = ops.filter(o => o.fails), good = ops.filter(o => !o.fails);
        if (bad.length < 2 || good.length < 2) continue;
        const few = 1 + r(Math.min(3, bad.length)), chosen = [...r.some(bad, few), ...r.some(good, 5)].slice(0, 5);
        const options = Object.keys(shape).filter(op => chosen.some(o => o.op === op)).map(op => { const o = chosen.find(c => c.op === op); return { text: shape[op], right: !!o.fails, example: o.example }; });
        return { ask: `This ${cpu}-cycle CPU is broken. Which of these instructions can go wrong?`, rules: ['Registers and constants can have any value.', ...(kind === 1 ? ['Whatever the cut wire feeds reads 0.'] : [])], fault, cpu, kind: 'pick', options, why: [], show: { cpu, fault } };
      }
    },
    value(r) {
      for (;;) {
        const n = 4 + r(2), data = Array.from({ length: n }, () => r(19) - 6), from = r.pick([0, 0, 1, 10]), limit = 1 + r(7);
        const [skip, step] = r.pick([
          [line('', 'blt', 't3, t4, skip'), [line('', 'add', 't2, t2, t3')]], [line('', 'bge', 't3, t4, skip'), [line('', 'addi', 't2, t2, 1')]],
          [line('', 'bge', 't2, t3, skip'), [line('', 'mv', 't2, t3')]], [line('', 'beq', 't3, t4, skip'), [line('', 'sub', 't2, t2, t3')]],
          [line('', 'blt', 't3, x0, skip'), [line('', 'slli', 't5, t3, 1'), line('', 'add', 't2, t2, t5')]], [line('', 'andi', 't5, t3, 1') + '\n' + line('', 'bnez', 't5, skip'), [line('', 'add', 't2, t2, t3')]],
        ]);
        const src = ['.data', `nums: .word ${data.join(', ')}`, '.text', line('', 'mv', 't0, gp'), line('', 'li', `t1, ${n}`), line('', 'li', `t2, ${from}`), ...(/t4/.test(skip) ? [line('', 'li', `t4, ${limit}`)] : []),
          line('loop:', 'lw', 't3, 0(t0)'), skip, ...step, line('skip:', 'addi', 't0, t0, 4'), line('', 'addi', 't1, t1, -1'), line('', 'bnez', 't1, loop')].join('\n');
        const run = runSingle(assemble(src)), t2 = ABI.indexOf('t2'), seen = run.cycles.filter(c => c.reg?.reg === t2).map(c => c.reg.value);
        if (seen.length < 3 || seen.length > n) continue; // some numbers count and some are skipped
        return { ask: 'What is in t2 when this code ends?', code: src, rules: ['gp holds the address of nums.'], kind: 'number', unit: '', answer: seen.at(-1),
          why: [`t2 changes like this: ${seen.join(' → ')}.`, `${plural(n - seen.length + 1, 'number is', 'numbers are')} skipped.`], show: { src, cpu: 'single' } };
      }
    },
  };
  function make(topic, seed) {
    const r = dice(seed), name = MAKE[topic] ? topic : r.pick(Object.keys(TOPICS));
    return { topic: name, seed, ...MAKE[name](r) };
  }
  // given: a typed number, or for 'pick' the chosen places
  function check(q, given) {
    if (q.kind === 'pick') return q.options.every((o, k) => o.right === given.includes(k));
    return Math.abs(given - q.answer) <= (q.close || 0);
  }
  return { TOPICS, make, check };
})();
if (typeof module !== 'undefined') module.exports = QUIZ;
