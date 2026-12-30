'use strict';
// Draws the single-cycle datapath for one clock cycle, with the wires that matter lit in the order they are used.
// `was` is what the last picture of this same cycle showed. Those parts stay still, and only new ones move in.
const drawDatapath = (() => {
  const { ABI, WIRES } = RV;
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  // Each wire: its corners from the source, the stage that colors it, when it lights up, and the fork where
  // it leaves the wires that share its source. Only the part after the fork belongs to this wire alone.
  const LINES = {
    pc_imem: ['166,188 205,188', 'F', 0, '176,188'], pc_add: ['166,188 176,188 176,98 205,98', 'F', 0, '176,126'], pc_a: ['166,188 176,188 176,126 742,126 742,143 772,143', 'F', 2, '176,126'],
    i_d: ['318,215 318,190 400,190', 'D', 1, '318,215'], i_a: ['318,215 318,225 400,225', 'D', 1, '318,225'], i_b: ['318,215 318,260 400,260', 'D', 1, '318,260'], i_imm: ['318,215 318,404 410,404', 'D', 1, '318,404'],
    rs1_a: ['520,215 546,215 546,183 772,183', 'D', 2, '546,215'], rs1_cmp: ['520,215 592,215', 'D', 2, '546,215'],
    rs2_b: ['520,260 546,260 546,305 722,305 722,275 772,275', 'D', 2, '546,305'], rs2_cmp: ['520,260 592,260', 'D', 2, '546,260'], rs2_mem: ['520,260 546,260 546,352 1014,352 1014,282 1045,282', 'D', 3, '546,305'],
    imm_b: ['492,404 744,404 744,315 772,315', 'D', 2],
    alu_mem: ['950,228 1045,228', 'X', 4, '994,228'], alu_wb: ['950,228 994,228 994,130 1172,130 1172,222 1215,222', 'X', 4, '994,130'], alu_pc: ['950,228 994,228 994,64 44,64 44,168 62,168', 'X', 4, '994,130'],
    mem_wb: ['1145,256 1215,256', 'M', 5], pc4_wb: ['245,98 262,98 262,40 1192,40 1192,190 1215,190', 'F', 4, '262,40'],
    wb_d: ['1241,228 1262,228 1262,16 376,16 376,158 400,158', 'W', 6], pc4_pc: ['245,98 262,98 262,40 30,40 30,208 62,208', 'F', 5, '262,40'],
  };
  const FIXED = { inst: ['290,215 318,215', 'F', 0.6], a_alu: ['798,163 885,163', 'X', 3], b_alu: ['798,295 885,295', 'X', 3], npc: ['88,188 112,188', 'F', 6], ctl: ['318,215 318,492', 'D', 1] };
  // Control signals: where each one leaves the control unit and what it steers. BrEq and BrLT come in
  const SIGNALS = {
    PCSel: ['75,492 75,226', 75], ImmSel: ['450,492 450,432', 450], RegWEn: ['510,492 510,310', 510], BrUn: ['607,492 607,283', 607], BrEq: ['643,283 643,492', 643], BrLT: ['679,283 679,492', 679],
    BSel: ['785,492 785,333', 780], ASel: ['824,492 824,222 785,222 785,203', 826], ALUSel: ['918,492 918,297', 918], MemRW: ['1095,492 1095,308', 1095], WBSel: ['1228,492 1228,288', 1222],
  };
  const PARTS = { nosign: 'imm', alu0: 'alu', swapimm: 'mux', swapbits: 'mux', swaprs: 'imem', inst0: 'imem' };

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
    return x !== x0 ? `M${x} ${y}l-9 -5v10z` : y > y0 ? `M${x} ${y}l-5 -9h10z` : `M${x} ${y}l-5 9h10z`;
  }

  const NODES = [...new Set(Object.values(LINES).map(l => l[3]).filter(Boolean))].map(q => { const [x, y] = q.split(','); return `<circle cx="${x}" cy="${y}" r="4"/>`; }).join('');

  return function draw(c, { num, fault = '', was = null }) {
    const on = lit(c), n = c.nets, i = c.inst, shown = new Set();
    const all = { ...FIXED, ...LINES };
    const cut = fault.startsWith('cut:') ? fault.slice(4) : '', [, stuck] = fault.startsWith('sig:') ? fault.split(':') : [], part = PARTS[fault];
    // When a click changes something, the first new wire starts right away
    const start = was ? Math.min(...[...on].filter(id => id !== cut && !was.has(id)).map(id => all[id][2]), 9) : 0;
    const late = (key, t) => { shown.add(key); return was?.has(key) ? 'still"' : `" style="--t:${(Math.max(0, t - start) * .2).toFixed(2)}s"`; };
    let dim = '', bright = '', pills = '', hits = '';
    for (const [id, [p, stage, t]] of Object.entries(all)) {
      const live = on.has(id) && id !== cut;
      dim += `<path d="${path(p)}"/>`;
      if (live) bright += `<g class="live ${stage} ${late(id, t)}><path d="${path(p)}" pathLength="1" class="run"/><path d="${head(p)}" class="tip"/></g>`;
      else if (id !== cut) dim += `<path d="${head(p)}" class="tip"/>`;
      const [shared, own] = split(all[id]);
      if (id === cut) {
        const [x, y] = middle(own);
        // The signal still gets as far as the fork
        if (on.has(id) && shared) bright += `<g class="live ${stage} ${late('to ' + id, t)}><path d="${path(shared)}" pathLength="1" class="run"/></g>`;
        bright += `<path d="${path(own)}" class="cut"/><path d="M${x - 7} ${y - 7}l14 14M${x + 7} ${y - 7}l-14 14" class="cross"/>`;
      }
      if (WIRES[id]) hits += `<path d="${path(own)}" data-w="${id}"><title>${esc(WIRES[id])}</title></path>`;
    }
    let sig = '';
    for (const [name, [p, x]] of Object.entries(SIGNALS)) {
      const v = c.signals[name], idle = v === '*' || v === '', bad = name === stuck;
      dim += `<path d="${path(p)}" class="s${idle ? '' : ' on'}${bad ? ' bad' : ''}"/><path d="${head(p)}" class="s tip${idle ? '' : ' on'}${bad ? ' bad' : ''}"/>`;
      const wide = name.length > 4 ? 58 : 38;
      sig += `<g data-s="${name}" class="sig${idle ? ' idle' : ''}${bad ? ' bad' : ''}"><rect x="${x - wide / 2}" y="496" width="${wide}" height="48" rx="7"/><text x="${x}" y="515">${name}</text><text x="${x}" y="536" class="v">${esc(idle ? '*' : v)}</text><title>${name}: click to make it stick</title></g>`;
    }
    const pill = (x, y, v, stage, t) => {
      const s = num(v), long = s.length > 8, w = s.length * (long ? 7.8 : 9) + (long ? 10 : 14);
      pills += `<g class="pill ${stage} ${late(`${x},${y}:${s}`, t + 1)}><rect x="${x - w / 2}" y="${y - 12}" width="${w}" height="24" rx="7"/><text x="${x}" y="${y + 5}"${long ? ' class="long"' : ''}>${esc(s)}</text></g>`;
    };
    const has = id => on.has(id) && id !== cut;
    if (n && i.fmt !== 'E') {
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
    const field = (y, bits, id, reg) => `<text x="324" y="${y}" class="bits${on.has(id) ? ' on' : ''}">${bits}${on.has(id) && reg !== null ? ` <tspan>${id === cut ? 'x0' : ABI[reg]}</tspan>` : ''}</text>`;
    const box = (x, y, w, h, title, cls = '', ty = 22) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" class="box ${cls}"/><text x="${x + w / 2}" y="${y + ty}" class="title">${title}</text>`;
    const mux = (x, y, h, pins, cls = '') => `<path d="M${x} ${y}L${x + 26} ${y + 14}V${y + h - 14}L${x} ${y + h}z" class="box ${cls}"/>` + pins.map(([py, t]) => `<text x="${x + 5}" y="${py + 5}" class="pin">${t}</text>`).join('');
    const both = i.fmt === 'B' && n ? `${num(n.x)} ? ${num(n.y)}` : '';
    const text = `Datapath for ${i.shown}. ` + [...on].filter(id => WIRES[id]).map(id => WIRES[id]).join(', ') + '.';
    const svg = `<svg viewBox="0 0 1280 556" role="img" aria-label="${esc(text)}">
<g class="dim">${dim}</g><g class="nodes">${NODES}</g>
<g>${bright}</g>
${mux(62, 148, 80, [[168, 1], [208, 0]])}${box(112, 148, 54, 80, 'PC')}<text x="139" y="202" class="v">${n ? n.pc : ''}</text>
<path d="M205 80L245 88V108L205 116z" class="box"/><text x="225" y="103" class="title">+4</text>
${box(205, 150, 85, 100, 'IMEM', part === 'imem' ? 'hurt' : '')}<text x="248" y="273" class="inst">${esc(i.shown)}</text>
${field(184, '11:7', 'i_d', i.rd)}${field(219, '19:15', 'i_a', i.rs1)}${field(254, '24:20', 'i_b', i.rs2)}${field(398, '31:7', 'i_imm', null)}
${box(400, 134, 120, 176, '')}<text x="476" y="154" class="title">Registers</text><text x="408" y="163" class="pin">DataD</text><text x="408" y="195" class="pin">AddrD</text><text x="408" y="230" class="pin">AddrA</text><text x="408" y="265" class="pin">AddrB</text><text x="513" y="220" class="pin r">DataA</text><text x="513" y="265" class="pin r">DataB</text>
<path d="M410 372L492 382V426L410 436z" class="box ${part === 'imm' ? 'hurt' : ''}"/><text x="451" y="409" class="title">ImmGen</text>
<path d="M592 195L690 205V275L592 285z" class="box"/><text x="641" y="232" class="title">Branch</text><text x="641" y="${both ? 254 : 252}" class="${both && both.length < 12 ? 'v' : 'title'}">${both && both.length < 12 ? esc(both) : 'comp.'}</text>
${mux(772, 125, 80, [[143, 1], [183, 0]], part === 'mux' ? 'hurt' : '')}${mux(772, 255, 80, [[275, 0], [315, 1]], part === 'mux' ? 'hurt' : '')}
<path d="M885 138L950 184V272L885 320V246L902 229L885 212z" class="box ${part === 'alu' ? 'hurt' : ''}"/><text x="926" y="234" class="title">ALU</text>
${box(1045, 190, 100, 118, 'DMEM')}<text x="1051" y="233" class="pin">Addr</text><text x="1051" y="287" class="pin">DataW</text><text x="1139" y="261" class="pin r">DataR</text>
${mux(1215, 168, 122, [[190, 2], [222, 1], [256, 0]])}
<rect x="24" y="492" width="1240" height="56" rx="10" class="box ctl"/><text x="250" y="525" class="title">Control</text>${sig}
${pills}<g class="hits">${hits}</g></svg>`;
    return { svg, shown };
  };
})();
