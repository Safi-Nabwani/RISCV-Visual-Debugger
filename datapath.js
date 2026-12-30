'use strict';
// Draws a datapath for one clock cycle, with the wires that matter lit in the order they are used.
// `was` is what the last picture of this same cycle showed. Those parts stay still, and only new ones move in.
const drawDatapath = (() => {
  const { ABI, BREAK, STATES } = RV;
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

  // ---- One layout per CPU ----
  // lines    each wire: its corners from the source, the stage that colors it, when it lights up, and the fork where it
  //          leaves the wires that share its source. Only the part after the fork belongs to this wire alone.
  // fixed    wires that can't be cut
  // signals  each control signal: its corners from the control unit, and where its name goes
  // parts    which box a fault from the list hurts
  // lit      the wires that this cycle uses
  // values   the numbers on the wires
  // boxes    everything else
  const single = (() => {
    const lines = {
      pc_imem: ['166,188 205,188', 'F', 0, '176,188'], pc_add: ['166,188 176,188 176,98 205,98', 'F', 0, '176,126'], pc_a: ['166,188 176,188 176,126 742,126 742,143 772,143', 'F', 2, '176,126'],
      i_d: ['318,215 318,190 400,190', 'D', 1, '318,215'], i_a: ['318,215 318,225 400,225', 'D', 1, '318,225'], i_b: ['318,215 318,260 400,260', 'D', 1, '318,260'], i_imm: ['318,215 318,404 410,404', 'D', 1, '318,404'],
      rs1_a: ['520,215 546,215 546,183 772,183', 'D', 2, '546,215'], rs1_cmp: ['520,215 592,215', 'D', 2, '546,215'],
      rs2_b: ['520,260 546,260 546,305 722,305 722,275 772,275', 'D', 2, '546,305'], rs2_cmp: ['520,260 592,260', 'D', 2, '546,260'], rs2_mem: ['520,260 546,260 546,352 1014,352 1014,282 1045,282', 'D', 3, '546,305'],
      imm_b: ['492,404 744,404 744,315 772,315', 'D', 2],
      alu_mem: ['950,228 1045,228', 'X', 4, '994,228'], alu_wb: ['950,228 994,228 994,130 1172,130 1172,222 1215,222', 'X', 4, '994,130'], alu_pc: ['950,228 994,228 994,64 44,64 44,168 62,168', 'X', 4, '994,130'],
      mem_wb: ['1145,256 1215,256', 'M', 5], pc4_wb: ['245,98 262,98 262,40 1192,40 1192,190 1215,190', 'F', 4, '262,40'],
      wb_d: ['1241,228 1262,228 1262,16 376,16 376,158 400,158', 'W', 6], pc4_pc: ['245,98 262,98 262,40 30,40 30,208 62,208', 'F', 5, '262,40'],
    };
    const fixed = { inst: ['290,215 318,215', 'F', 0.6], a_alu: ['798,163 885,163', 'X', 3], b_alu: ['798,295 885,295', 'X', 3], npc: ['88,188 112,188', 'F', 6], ctl: ['318,215 318,492', 'D', 1] };
    // BrEq and BrLT go into the control unit
    const signals = {
      PCSel: ['75,492 75,226', 75], ImmSel: ['450,492 450,432', 450], RegWEn: ['510,492 510,310', 510], BrUn: ['607,492 607,283', 607], BrEq: ['643,283 643,492', 643], BrLT: ['679,283 679,492', 679],
      BSel: ['785,492 785,333', 780], ASel: ['824,492 824,222 785,222 785,203', 826], ALUSel: ['918,492 918,297', 918], MemRW: ['1095,492 1095,308', 1095], WBSel: ['1228,492 1228,288', 1222],
    };
    const parts = { nosign: 'imm', alu0: 'alu', swapimm: 'mux', swapbits: 'mux', swaprs: 'imem', inst0: 'imem' };
    function lit(c) {
      const on = new Set(['pc_imem', 'pc_add', 'inst', 'ctl', 'npc']), i = c.inst, g = c.real || c.signals;
      if (i.fmt === 'E') return on.add('pc4_pc');
      on.add(g.PCSel === 'ALU' ? 'alu_pc' : 'pc4_pc');
      const write = g.RegWEn === '1', useA = i.op !== 'lui', data = g.MemRW === 'Write' || (g.WBSel === 'Mem' && write);
      if (i.fmt !== 'R') on.add('i_imm');
      if ('RSB'.includes(i.fmt)) on.add('i_b');
      if ('RIHLSB'.includes(i.fmt)) on.add('i_a');
      if (i.fmt === 'B') on.add('rs1_cmp').add('rs2_cmp');
      if (useA) on.add('a_alu').add(g.ASel === 'PC' ? 'pc_a' : 'rs1_a');
      on.add('b_alu').add(g.BSel === 'Imm' ? 'imm_b' : 'rs2_b');
      if (data) on.add('alu_mem');
      if (g.MemRW === 'Write') on.add('rs2_mem');
      if (write) on.add('i_d').add('wb_d').add({ Mem: 'mem_wb', ALU: 'alu_wb', 'PC+4': 'pc4_wb' }[g.WBSel]);
      return on;
    }
    function values({ c, on, has, pill }) {
      const n = c.nets;
      if (n && c.inst.fmt !== 'E') {
        if (has('rs1_a')) pill(655, 183, n.A, 'D', 2);
        if (has('rs2_b')) pill(645, 305, n.B, 'D', 2);
        if (has('rs2_mem')) pill(860, 352, n.B, 'D', 3);
        if (has('imm_b')) pill(590, 404, n.imm, 'D', 2);
        if (on.has('a_alu')) pill(841, 143, n.one, 'X', 3);
        pill(841, 316, n.two, 'X', 3);
        if (has('alu_wb')) pill(1083, 130, n.out, 'X', 4);
        if (has('alu_pc')) pill(640, 64, n.out, 'X', 4);
        if (has('alu_mem')) pill(996, 252, n.out, 'X', 4);
        if (has('mem_wb') && n.read !== null) pill(1184, 278, n.read, 'M', 5);
        if (has('pc4_wb')) pill(900, 40, n.pc4, 'F', 4);
        if (has('wb_d')) pill(700, 16, n.wb, 'W', 6);
      }
      if (has('pc4_pc')) pill(146, 40, n.pc4, 'F', 5);
    }
    function boxes({ c, field, box, mux, num, hurt }) {
      const i = c.inst, n = c.nets, both = i.fmt === 'B' && n ? `${num(n.x)} ? ${num(n.y)}` : '';
      return `${mux(62, 148, 80, [[168, 1], [208, 0]])}${box(112, 148, 54, 80, 'PC')}<text x="139" y="202" class="v">${n ? n.pc : ''}</text>
<path d="M205 80L245 88V108L205 116z" class="box"/><text x="225" y="103" class="title">+4</text>
${box(205, 150, 85, 100, 'IMEM', hurt('imem'))}<text x="248" y="273" class="inst">${esc(i.shown)}</text>
${field(324, 184, '11:7', 'i_d', i.rd)}${field(324, 219, '19:15', 'i_a', i.rs1)}${field(324, 254, '24:20', 'i_b', i.rs2)}${field(324, 398, '31:7', 'i_imm', null)}
${box(400, 134, 120, 176, '')}<text x="476" y="154" class="title">Registers</text><text x="408" y="163" class="pin">DataD</text><text x="408" y="195" class="pin">AddrD</text><text x="408" y="230" class="pin">AddrA</text><text x="408" y="265" class="pin">AddrB</text><text x="513" y="220" class="pin r">DataA</text><text x="513" y="265" class="pin r">DataB</text>
<path d="M410 372L492 382V426L410 436z" class="box ${hurt('imm')}"/><text x="451" y="409" class="title">ImmGen</text>
<path d="M592 195L690 205V275L592 285z" class="box"/><text x="641" y="232" class="title">Branch</text><text x="641" y="${both ? 254 : 252}" class="${both && both.length < 12 ? 'v' : 'title'}">${both && both.length < 12 ? esc(both) : 'comp.'}</text>
${mux(772, 125, 80, [[143, 1], [183, 0]], hurt('mux'))}${mux(772, 255, 80, [[275, 0], [315, 1]], hurt('mux'))}
<path d="M885 138L950 184V272L885 320V246L902 229L885 212z" class="box ${hurt('alu')}"/><text x="926" y="234" class="title">ALU</text>
${box(1045, 190, 100, 118, 'DMEM')}<text x="1051" y="233" class="pin">Addr</text><text x="1051" y="287" class="pin">DataW</text><text x="1139" y="261" class="pin r">DataR</text>
${mux(1215, 168, 122, [[190, 2], [222, 1], [256, 0]])}`;
    }
    return { width: 1280, control: 250, lines, fixed, signals, parts, lit, values, boxes };
  })();

  // Every wire of the multi-cycle CPU takes the color of the current stage, because one cycle is one stage
  const multi = (() => {
    const lines = {
      pc_imem: ['146,208 182,208', '', 0, '160,208'], pc_pcc: ['146,208 160,208 160,112 196,112', '', 0, '160,112'], pc_a: ['146,208 160,208 160,84 724,84 724,178 770,178', '', 0, '160,112'],
      pc_wb: ['146,208 160,208 160,150 350,150 350,184 392,184', '', 0, '160,150'], pcc_a: ['276,112 740,112 740,148 770,148', '', 0],
      ir_d: ['322,225 340,225 340,214 450,214', '', 0, '340,225'], ir_a: ['322,225 340,225 340,246 450,246', '', 0, '340,246'], ir_b: ['322,225 340,225 340,282 450,282', '', 0, '340,282'], ir_imm: ['322,225 340,225 340,414 450,414', '', 0, '340,414'],
      a_a: ['668,218 712,218 712,208 770,208', '', 0], b_b: ['668,274 770,274', '', 0, '690,274'], b_mem: ['668,274 690,274 690,368 1084,368 1084,296 1100,296', '', 0, '690,274'],
      imm_b: ['530,414 744,414 744,334 770,334', '', 1],
      alu_out: ['945,241 984,241', '', 3, '964,241'], alu_pc: ['945,241 964,241 964,64 36,64 36,188 50,188', '', 3, '964,241'],
      aluout_mem: ['1064,241 1100,241', '', 0, '1078,241'], aluout_pc: ['1064,241 1078,241 1078,40 24,40 24,228 50,228', '', 0, '366,40'], aluout_wb: ['1064,241 1078,241 1078,40 366,40 366,140 392,140', '', 0, '366,40'],
      mem_mdr: ['1166,262 1192,262', '', 1], mdr_wb: ['1270,262 1280,262 1280,16 378,16 378,162 392,162', '', 0], wb_d: ['418,162 450,162', '', 1],
    };
    const fixed = {
      imem_ir: ['258,225 284,225', '', 1], d_a: ['560,218 588,218', '', 1], d_b: ['560,274 588,274', '', 1], four: ['754,304 770,304', '', 0],
      a_alu: ['796,178 880,178', '', 2], b_alu: ['796,304 880,304', '', 2], npc: ['76,208 96,208', '', 4], ctl: ['322,225 340,225 340,492', '', 0], flag: ['930,297 930,440 960,440 960,492', '', 3],
    };
    const signals = {
      PCSource: ['63,492 63,243', 60], PCwrite: ['121,492 121,248', 125], PCwrCond: ['192,492 192,470 121,470', 192], PCCen: ['255,492 255,472 270,472 270,130', 254], IRwrite: ['322,492 322,474 303,474 303,255', 318],
      WBSel: ['411,492 411,192', 411], ImmSel: ['490,492 490,438', 485], RegWEn: ['545,492 545,326', 546], BSel: ['783,492 783,345', 778], ASel: ['822,492 822,241 783,241 783,219', 822],
      ALUSel: ['898,492 898,320', 892], MemRW: ['1133,492 1133,320', 1133], MDRwrite: ['1231,492 1231,284', 1231],
    };
    const parts = { nosign: 'imm', alu0: 'alu', noir: 'ir', swaprs: 'ir', inst0: 'ir', nopcc: 'pcc' };
    function lit({ state, inst: i, real: g, wrotePC }) {
      const on = new Set();
      if (state === 11) return on;
      if (state === 0) { on.add('pc_imem'); if (g.IRwrite === '1') on.add('imem_ir'); }
      if (g.PCCen === '1') on.add('pc_pcc');
      if (state === 1) {
        on.add('ctl');
        if ('RIHLSB'.includes(i.fmt)) on.add('ir_a').add('d_a');
        if ('RSB'.includes(i.fmt)) on.add('ir_b').add('d_b');
      }
      if ([0, 1, 2, 6, 8, 9].includes(state)) {
        if (!(state === 2 && i.op === 'lui')) on.add('a_alu').add({ PC: 'pc_a', PCC: 'pcc_a', Reg: 'a_a' }[g.ASel]);
        on.add('b_alu').add({ Imm: 'imm_b', 4: 'four', Reg: 'b_b' }[g.BSel]);
        if (g.BSel === 'Imm') on.add('ir_imm');
      }
      if ([1, 2, 6].includes(state)) on.add('alu_out');
      if (state === 8) on.add('flag');
      if (wrotePC) on.add('npc').add(g.PCSource === 'ALU' ? 'alu_pc' : 'aluout_pc');
      if (g.MDRwrite === '1') on.add('aluout_mem').add('mem_mdr');
      if (g.MemRW === 'Write') on.add('aluout_mem').add('b_mem');
      if (g.RegWEn === '1') on.add('ir_d').add('wb_d').add({ ALUOut: 'aluout_wb', MDR: 'mdr_wb', PC: 'pc_wb' }[g.WBSel]);
      return on;
    }
    function values({ c, on, has, pill }) {
      const n = c.nets, old = c.before;
      if (has('pc_a')) pill(470, 84, old.PC, '', 0);
      if (has('pcc_a')) pill(470, 112, n.PCC, '', 0);
      if (has('pc_wb')) pill(215, 150, old.PC, '', 0);
      if (has('imm_b')) pill(640, 414, n.imm, '', 1);
      if (on.has('a_alu')) pill(838, 158, n.one, '', 2);
      if (on.has('b_alu')) pill(838, 325, n.two, '', 2);
      if (has('alu_pc')) pill(560, 64, n.out, '', 3);
      if (has('aluout_pc')) pill(200, 40, old.ALUOut, '', 0);
      if (has('aluout_wb')) pill(700, 40, old.ALUOut, '', 0);
      if (has('b_mem')) pill(880, 368, old.B, '', 0);
      if (has('mdr_wb')) pill(820, 16, old.MDR, '', 0);
      if (on.has('flag')) pill(960, 440, n.yes ? 'true' : 'false', '', 3);
    }
    function boxes({ c, on, field, box, mux, temp, change, hurt }) {
      const i = c.inst, old = c.before, now = c.temps;
      return `${mux(50, 168, 80, [[188, 1], [228, 0]])}${box(96, 168, 50, 80, 'PC')}${change(121, 222, 'PC', old.PC, now.PC, on.has('npc'), 5)}
${temp(196, 92, 80, 'PCC', on.has('pc_pcc'), 1, hurt('pcc'))}
${box(182, 170, 76, 80, 'IMEM')}${box(284, 195, 38, 60, 'IR', `temp ${hurt('ir')} ${on.has('imem_ir') ? 'wrote' : ''}`, 35)}${change(262, 277, 'IR', old.IR, now.IR, on.has('imem_ir'), 2, 'inst')}
${mux(392, 124, 76, [])}
${field(346, 208, '11:7', 'ir_d', i.rd)}${field(346, 240, '19:15', 'ir_a', i.rs1)}${field(346, 276, '24:20', 'ir_b', i.rs2)}${field(346, 408, '31:7', 'ir_imm', null)}
${box(450, 136, 110, 190, '')}<text x="520" y="156" class="title">Registers</text><text x="457" y="167" class="pin">DataD</text><text x="457" y="219" class="pin">AddrD</text><text x="457" y="251" class="pin">AddrA</text><text x="457" y="287" class="pin">AddrB</text><text x="554" y="223" class="pin r">DataA</text><text x="554" y="279" class="pin r">DataB</text>
<path d="M450 382L530 392V436L450 446z" class="box ${hurt('imm')}"/><text x="490" y="419" class="title">ImmGen</text>
${temp(588, 198, 80, 'A', on.has('d_a'), 2)}${temp(588, 254, 80, 'B', on.has('d_b'), 2)}
${mux(770, 130, 96, [])}${mux(770, 256, 96, [])}<text x="746" y="309" class="v">4</text>
<path d="M880 150L945 198V284L880 332V258L897 241L880 224z" class="box ${hurt('alu')}"/><text x="921" y="246" class="title">ALU</text>
${temp(984, 221, 80, 'ALUOut', on.has('alu_out'), 4)}
${box(1100, 200, 66, 120, 'DMEM')}<text x="1106" y="246" class="pin">Addr</text><text x="1106" y="300" class="pin">DataW</text><text x="1161" y="267" class="pin r">DataR</text>
${temp(1192, 242, 78, 'MDR', on.has('mem_mdr'), 2)}`;
    }
    return { width: 1292, control: 1010, lines, fixed, signals, parts, lit, values, boxes };
  })();
  const LAYOUTS = { single, multi };

  // ---- Shared drawing ----
  // Splits a wire at its fork: [shared part, own part]
  function split([p, , , fork]) {
    if (!fork) return ['', p];
    const at = p.split(' '), xy = q => q.split(',').map(Number), [fx, fy] = xy(fork);
    const on = at.findIndex((q, k) => { if (!k) return false; const [[a, b], [c, d]] = [xy(at[k - 1]), xy(q)]; return fx >= Math.min(a, c) && fx <= Math.max(a, c) && fy >= Math.min(b, d) && fy <= Math.max(b, d); });
    const rest = at.slice(on).filter(q => q !== fork);
    return [[...at.slice(0, on), fork].join(' '), [fork, ...rest].join(' ')];
  }
  const path = p => 'M' + p.split(' ').join('L');
  function middle(p) { // of the longest straight piece
    const at = p.split(' ').map(q => q.split(',').map(Number));
    let best = 0, mid = at[0];
    for (let k = 1; k < at.length; k++) { const [a, b] = [at[k - 1], at[k]], d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d > best) { best = d; mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; } }
    return mid;
  }
  function head(p) {
    const at = p.split(' ').map(q => q.split(',').map(Number)), [[x0, y0], [x, y]] = at.slice(-2);
    return x < x0 ? `M${x} ${y}l9 -5v10z` : x > x0 ? `M${x} ${y}l-9 -5v10z` : y > y0 ? `M${x} ${y}l-5 -9h10z` : `M${x} ${y}l-5 9h10z`;
  }

  return function draw(cpu, c, { num, fault = '', was = null }) {
    const { width, control, lines, fixed, signals, parts, lit, values, boxes } = LAYOUTS[cpu], names = BREAK[cpu].wires;
    const on = lit(c), i = c.inst, shown = new Set(), all = { ...fixed, ...lines }, only = cpu === 'multi' ? STATES[c.state][0] : '';
    const cut = fault.startsWith('cut:') ? fault.slice(4) : '', [, stuck] = fault.startsWith('sig:') ? fault.split(':') : [], part = parts[fault];
    // When a click changes something, the first new wire starts right away
    const start = was ? Math.min(...[...on].filter(id => id !== cut && !was.has(id)).map(id => all[id][2]), 9) : 0;
    const late = (key, t) => { shown.add(key); return was?.has(key) ? 'still"' : `" style="--t:${(Math.max(0, t - start) * .2).toFixed(2)}s"`; };
    let dim = '', bright = '', pills = '', hits = '', sig = '';
    for (const [id, [p, own, t]] of Object.entries(all)) {
      const stage = only || own, live = on.has(id) && id !== cut, [shared, rest] = split(all[id]);
      dim += `<path d="${path(p)}"/>`;
      if (live) bright += `<g class="live ${stage} ${late(id, t)}><path d="${path(p)}" pathLength="1" class="run"/><path d="${head(p)}" class="tip"/></g>`;
      else if (id !== cut) dim += `<path d="${head(p)}" class="tip"/>`;
      if (id === cut) {
        const [x, y] = middle(rest);
        // The signal still gets as far as the fork
        if (on.has(id) && shared) bright += `<g class="live ${stage} ${late('to ' + id, t)}><path d="${path(shared)}" pathLength="1" class="run"/></g>`;
        bright += `<path d="${path(rest)}" class="cut"/><path d="M${x - 7} ${y - 7}l14 14M${x + 7} ${y - 7}l-14 14" class="cross"/>`;
      }
      if (names[id]) hits += `<path d="${path(rest)}" data-w="${id}"><title>${esc(names[id])}</title></path>`;
    }
    const sent = fault && c.real ? c.real : c.signals; // a broken CPU shows what is really sent
    for (const [name, [p, x]] of Object.entries(signals)) {
      const v = sent[name] ?? '', idle = v === '*' || v === '', bad = name === stuck, wide = Math.max(38, name.length * 8 + 4);
      dim += `<path d="${path(p)}" class="s${idle ? '' : ' on'}${bad ? ' bad' : ''}"/><path d="${head(p)}" class="s tip${idle ? '' : ' on'}${bad ? ' bad' : ''}"/>`;
      sig += `<g data-s="${name}" class="sig${idle ? ' idle' : ''}${bad ? ' bad' : ''}"><rect x="${x - wide / 2}" y="496" width="${wide}" height="48" rx="7"/><text x="${x}" y="515">${name}</text><text x="${x}" y="536" class="v">${esc(idle ? (cpu === 'multi' ? '–' : '*') : v)}</text><title>${name}: click to make it stick</title></g>`;
    }
    const text = v => typeof v === 'string' ? v : num(v);
    const pill = (x, y, v, own, t) => {
      const s = text(v), long = s.length > 8, w = s.length * (long ? 7.8 : 9) + (long ? 10 : 14);
      pills += `<g class="pill ${only || own} ${late(`${x},${y}:${s}`, t + 1)}><rect x="${x - w / 2}" y="${y - 12}" width="${w}" height="24" rx="7"/><text x="${x}" y="${y + 5}"${long ? ' class="long"' : ''}>${esc(s)}</text></g>`;
    };
    const field = (x, y, bits, id, reg) => `<text x="${x}" y="${y}" class="bits${on.has(id) ? ' on' : ''} ${only || 'D'}">${bits}${on.has(id) && reg !== null ? ` <tspan>${id === cut ? 'x0' : ABI[reg]}</tspan>` : ''}</text>`;
    const box = (x, y, w, h, title, cls = '', ty = 22) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" class="box ${cls} ${only}"/><text x="${x + w / 2}" y="${y + ty}" class="title">${title}</text>`;
    const mux = (x, y, h, pins, cls = '') => `<path d="M${x} ${y}L${x + 26} ${y + 14}V${y + h - 14}L${x} ${y + h}z" class="box ${cls}"/>` + pins.map(([py, t]) => `<text x="${x + 5}" y="${py + 5}" class="pin">${t}</text>`).join('');
    // A register keeps its old value until the new one arrives
    const change = (x, y, name, old, now, wrote, t, cls = 'v') => {
      const [a, b] = [text(old), text(now)], small = b.length > 8 && cls === 'v' ? ' long' : '';
      if (!wrote || a === b) return `<text x="${x}" y="${y}" class="${cls}${small}">${esc(b)}</text>`;
      const when = late(`${name}=${b}`, t);
      return `<text x="${x}" y="${y}" class="${cls}${a.length > 8 && cls === 'v' ? ' long' : ''} gone ${when}>${esc(a)}</text><text x="${x}" y="${y}" class="${cls}${small} come ${when}>${esc(b)}</text>`;
    };
    const temp = (x, y, w, name, wrote, t, cls = '') => `<rect x="${x}" y="${y}" width="${w}" height="40" rx="7" class="box temp ${cls} ${wrote ? 'wrote' : ''} ${only}"/><text x="${x + w / 2}" y="${y + 15}" class="name">${name}</text>${change(x + w / 2, y + 33, name, c.before[name], c.temps[name], wrote, t)}`;
    const kit = { c, on, has: id => on.has(id) && id !== cut, num, pill, field, box, mux, change, temp, hurt: name => part === name ? 'hurt' : '' };
    const drawn = boxes(kit);
    values(kit);
    const nodes = [...new Set(Object.values(lines).map(l => l[3]).filter(Boolean))].map(q => { const [x, y] = q.split(','); return `<circle cx="${x}" cy="${y}" r="4"/>`; }).join('');
    const label = `Datapath for ${i.shown}. ` + [...on].filter(id => names[id]).map(id => names[id]).join(', ') + '.';
    const svg = `<svg viewBox="0 0 ${width} 556" role="img" aria-label="${esc(label)}">
<g class="dim">${dim}</g><g class="nodes">${nodes}</g><g>${bright}</g>
${drawn}
<rect x="24" y="492" width="${width - 40}" height="56" rx="10" class="box ctl"/><text x="${control}" y="525" class="title">Control</text>${sig}
${pills}<g class="hits">${hits}</g></svg>`;
    return { svg, shown };
  };
})();
