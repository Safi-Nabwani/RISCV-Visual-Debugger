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
  // Five instructions at once, so every wire has the color of the stage that uses it. The settings decide which paths exist
  const pipe = p => {
    const D = p.branchIn === 'D', guess = p.predict !== 'not';
    const lines = {
      fw_ma: ['1000,275 1010,275 1010,128 626,128 626,212 640,212', 'P', 0, '626,212'], fw_mb: ['1000,275 1010,275 1010,128 626,128 626,296 640,296', 'P', 0, '626,212'],
      fw_wa: ['1270,248 1290,248 1290,106 612,106 612,233 640,233', 'P', 0, '612,233'], fw_wb: ['1270,248 1290,248 1290,106 612,106 612,317 640,317', 'P', 0, '612,233'],
    };
    const fixed = {
      pc_add: ['130,236 142,236 142,110 160,110', 'F', 0, '142,152'], pc_d: ['130,236 142,236 142,152 230,152', 'F', 0, '142,152'], pc_imem: ['130,236 160,236', 'F', 0, '142,236'], imem_d: ['218,260 230,260', 'F', 1], npc: ['60,236 80,236', 'F', 4],
      pc4_pc: ['198,110 208,110 208,84 20,84 20,264 34,264', 'F', 2],
      pc_x: ['310,152 520,152', 'D', 0], i_a: ['310,260 322,260 322,284 372,284', 'D', 0, '322,284'], i_b: ['310,260 322,260 322,316 372,316', 'D', 0, '322,316'], i_x: ['310,260 322,260 322,478 520,478', 'D', 0, '322,316'],
      d_a: ['492,254 520,254', 'D', 2, D ? '508,254' : ''], d_b: ['492,338 520,338', 'D', 2, D ? '508,338' : ''],
      rs1: ['600,254 640,254', 'X', 0], rs2: ['600,338 640,338', 'X', 0], a_a: ['664,232 684,232 684,210 790,210', 'X', 1, D ? '' : '684,232'], b_b: ['664,316 684,316 684,340 790,340', 'X', 1, '684,340'], b_m: ['664,316 684,316 684,412 920,412', 'X', 1, '684,340'],
      pc_m: ['600,152 920,152', 'X', 0, '772,152'], pc_a: ['600,152 772,152 772,180 790,180', 'X', 0, '772,152'], i_imm: ['600,478 612,478 612,446 690,446', 'X', 0, '612,478'], i_m: ['600,478 920,478', 'X', 0, '612,478'], imm_b: ['758,446 776,446 776,378 790,378', 'X', 1],
      a_alu: ['816,200 836,200', 'X', 2], b_alu: ['816,360 836,360', 'X', 2], out_m: ['894,275 920,275', 'X', 3],
      pc_4: ['1000,152 1040,152', 'M', 0], m_addr: ['1000,275 1040,275', 'M', 0, '1010,275'], m_data: ['1000,412 1040,412', 'M', 0], m_read: ['1120,300 1150,300', 'M', 1], alu_wb: ['1000,275 1010,275 1010,226 1150,226', 'M', 0, '1010,226'], pc4_wb: ['1078,152 1134,152 1134,204 1150,204', 'M', 1], m_wb: ['1176,248 1190,248', 'M', 2], i_w: ['1000,478 1190,478', 'M', 0],
      wb_d: ['1270,248 1290,248 1290,106 352,106 352,214 372,214', 'W', 0, '612,106'], i_d: ['1270,478 1306,478 1306,90 340,90 340,240 372,240', 'W', 0],
    };
    if (!D) Object.assign(fixed, { a_cmp: ['664,232 704,232', 'X', 1, '684,232'], b_cmp: ['664,316 704,316', 'X', 1, '684,316'] });
    else Object.assign(fixed, { a_cmp: ['492,254 508,254 508,404 464,404', 'D', 2, '508,254'], b_cmp: ['492,338 500,338 500,420 464,420', 'D', 2, '500,338'], i_cmp: ['310,260 322,260 322,412 372,412', 'D', 0, '322,412'] });
    fixed.jump = { D: ['464,436 514,436 514,70 28,70 28,208 34,208', 'D', 4], X: ['894,275 907,275 907,70 28,70 28,208 34,208', 'X', 4, '907,275'], M: ['1000,275 1010,275 1010,70 28,70 28,208 34,208', 'M', 2, '1010,128'] }[p.branchIn];
    if (guess) Object.assign(fixed, { pc_g: ['130,236 142,236 142,334 156,334', 'F', 0, '142,236'], guess: ['216,334 224,334 224,368 12,368 12,236 34,236', 'F', 2] });
    const signals = {
      PCSel: ['47,520 47,278', 47, 'F'], Stall: ['105,520 105,280', 105, 'D'], Flush: ['270,520 270,284', 270, p.branchIn], RegWEn: ['480,520 480,370', 480, 'W'],
      FwdB: ['652,520 652,350', 640, 'X'], FwdA: ['672,520 672,274 652,274 652,266', 686, 'X'], ImmSel: ['724,520 724,471', 736, 'X'], BSel: ['803,520 803,392', 788, 'X'], ASel: ['826,520 826,246 803,246 803,234', 832, 'X'], ALUSel: ['866,520 866,376', 884, 'X'],
      MemRW: ['1080,520 1080,444', 1080, 'M'], WBSel: ['1163,520 1163,312', 1163, 'M'],
    };
    const reads = (i, second) => i.uses.includes(second ? i.rs2 : i.rs1) && (!second || 'RSBE'.includes(i.fmt));
    function lit({ parts: { F: f, D: d, X: x, M: m, W: w }, next, stall }) {
      const on = new Set(), add = (...ids) => ids.forEach(id => on.add(id)), pc = i => 'BJ'.includes(i.fmt) || i.op === 'auipc' || i.op === 'jalr', jumps = i => 'BJ'.includes(i.fmt) || i.op === 'jalr';
      if (f) add('pc_imem', 'pc_add');
      if (f && !stall) add('imem_d', 'pc_d');
      if (f && guess) add('pc_g');
      if (next && next.from !== 'stop') add('npc', { jump: 'jump', guess: 'guess', pc4: 'pc4_pc' }[next.from]);
      if (d) {
        if (reads(d.inst)) add('i_a');
        if (reads(d.inst, true)) add('i_b');
        if (!stall) {
          add('i_x');
          if (pc(d.inst)) add('pc_x');
          if (reads(d.inst)) add('d_a');
          if (reads(d.inst, true)) add('d_b');
          if (D && jumps(d.inst)) { add('i_cmp'); if (reads(d.inst)) add('a_cmp'); if (reads(d.inst, true)) add('b_cmp'); }
        }
      }
      if (x && x.done) {
        const i = x.inst, g = x.signals;
        if (reads(i)) add({ Reg: 'rs1', M: 'fw_ma', W: 'fw_wa' }[x.viaA]);
        if (reads(i, true)) add({ Reg: 'rs2', M: 'fw_mb', W: 'fw_wb' }[x.viaB]);
        add('i_m');
        if (i.fmt !== 'E') {
          if (i.op !== 'lui') add('a_alu', g.ASel === 'PC' ? 'pc_a' : 'a_a');
          add('b_alu', 'out_m', i.fmt === 'R' ? 'b_b' : 'imm_b');
          if (i.fmt !== 'R') add('i_imm');
          if (i.fmt === 'B' && !D) add('a_cmp', 'b_cmp');
          if (i.fmt === 'S') add('b_m');
          if (i.fmt === 'J' || i.op === 'jalr') add('pc_m');
        }
      }
      if (m) {
        const i = m.inst, { MemRW, WBSel } = m.signals;
        add('i_w');
        if (MemRW === 'Write') add('m_addr', 'm_data');
        if (WBSel === 'Mem') add('m_addr', 'm_read');
        if (i.writes) add('m_wb', ...(WBSel === 'Mem' ? [] : WBSel === 'ALU' ? ['alu_wb'] : ['pc_4', 'pc4_wb']));
      }
      if (w && w.inst.writes) add('wb_d', 'i_d');
      return on;
    }
    function values({ c, on, pill }) {
      const { X: x, M: m, W: w } = c.parts;
      if (on.has('jump')) pill(D ? 440 : 790, 70, c.next.value, p.branchIn, { D: 4, X: 4, M: 2 }[p.branchIn]);
      if (on.has('pc4_pc')) pill(112, 84, c.next.value, 'F', 2);
      if (on.has('guess')) pill(112, 368, c.next.value, 'F', 2);
      if (on.has('fw_ma') || on.has('fw_mb')) pill(860, 128, m.alu, 'P', 0);
      if (on.has('fw_wa') || on.has('fw_wb')) pill(740, 106, w.wb, 'P', 0);
      if (on.has('wb_d')) pill(440, 106, w.wb, 'W', 0);
      if (on.has('out_m')) pill(893, 312, x.out, 'X', 3);
      if (on.has('m_read')) pill(1138, 332, m.read, 'M', 1);
    }
    function boxes({ c, on, num, box, mux, hold }) {
      const { F: f, D: d, X: x, M: m, W: w } = c.parts, lost = new Set(Object.entries(c.slots).filter(([, id]) => c.lost.includes(id)).map(([k]) => k));
      const name = { F: 'fetch', D: 'decode', X: 'execute', M: 'memory', W: 'write back' };
      const edge = { F: [6, 270], D: [270, 560], X: [560, 960], M: [960, 1230], W: [1230, 1374] };
      const columns = Object.entries(edge).map(([k, [a, b]]) => {
        const part = c.parts[k], room = Math.floor((b - a - 24) / 8), hole = !part && c.holes[k], text = part ? part.inst.shown : hole === 'bubble' ? 'bubble' : hole === 'flush' ? 'nop' : 'empty';
        const state = lost.has(k) ? 'thrown away' : c.stall && (k === 'F' || k === 'D') && part ? 'waits' : '';
        return `<g class="stage ${k}${part ? '' : ' none'}"><rect x="${a + 2}" y="6" width="${b - a - 4}" height="504" rx="10" class="band"/><text x="${a + 14}" y="27" class="where"><tspan class="k">${k}</tspan> ${name[k]}${state ? `<tspan class="state ${state === 'waits' ? 'wait' : 'lost'}" dx="10">${state}</tspan>` : ''}</text><text x="${a + 14}" y="50" class="who${state === 'thrown away' ? ' dropped' : ''}">${esc(text.length > room ? text.slice(0, room - 1) + '…' : text)}</text></g>`;
      }).join('');
      const pin = (px, y, label, id, reg, r) => `<text x="${px}" y="${y}" class="pin${r ? ' r' : ''}">${label}${id && on.has(id) ? ` <tspan class="reg">${ABI[reg]}</tspan>` : ''}</text>`;
      const held = c.stall, uses = (part, second) => part && reads(part.inst, second);
      const cmp = (part, a, b) => { const t = part && part.inst.fmt === 'B' ? `${num(a)} ? ${num(b)}` : ''; return t && t.length < 9 ? `<tspan class="v">${esc(t)}</tspan>` : 'comp.'; };
      return `${columns}
${mux(34, 190, 92, [[208, 1], [264, 0]])}${box(80, 196, 50, 80, 'PC', `F ${held && f ? 'held' : ''}`)}<text x="105" y="250" class="v">${f ? f.inst.addr : '–'}</text>
<path d="M160 92L198 100V120L160 128z" class="box"/><text x="179" y="115" class="title">+4</text>${box(160, 204, 58, 86, 'IMEM', 'F')}
${guess ? box(156, 314, 60, 40, 'Guess', 'F', 25) : ''}
${hold(230, 132, 'pcD', d && d.inst.addr, 'D', held)}${hold(230, 240, 'instD', null, 'D', held && d)}
${box(372, 176, 120, 190, 'Registers', '', 20)}${pin(379, 219, 'DataD')}${pin(379, 245, 'AddrD', 'i_d', w && w.inst.rd)}${pin(379, 289, 'AddrA', 'i_a', d && d.inst.rs1)}${pin(379, 321, 'AddrB', 'i_b', d && d.inst.rs2)}${pin(486, 259, 'DataA', '', 0, 1)}${pin(486, 343, 'DataB', '', 0, 1)}
${D ? `<path d="M372 384H464V450H372z" class="box"/><text x="418" y="408" class="title">Branch</text><text x="418" y="430" class="title">target</text>` : ''}
${hold(520, 132, 'pcX', x && x.inst.addr, 'X')}${hold(520, 234, 'rs1X', uses(x) ? x.A : null, 'X', false, uses(x) && x.viaA !== 'Reg')}${hold(520, 318, 'rs2X', uses(x, true) ? x.B : null, 'X', false, uses(x, true) && x.viaB !== 'Reg')}${hold(520, 458, 'instX', null, 'X')}
${mux(640, 194, 78, [])}${mux(640, 278, 78, [])}
${D ? '' : `<path d="M704 220L766 228V320L704 328z" class="box"/><text x="735" y="268" class="title">Branch</text><text x="735" y="290" class="title">${cmp(x, x?.x, x?.y)}</text>`}
<path d="M690 422L758 430V462L690 470z" class="box"/><text x="724" y="${on.has('imm_b') ? 443 : 451}" class="title">Imm</text>${on.has('imm_b') ? `<text x="724" y="460" class="v${num(x.imm).length > 7 ? ' tiny' : ''}">${num(x.imm)}</text>` : ''}
${mux(790, 158, 80, [])}${mux(790, 318, 80, [])}
<path d="M836 168L894 214V336L836 382V296L853 275L836 254z" class="box"/><text x="872" y="272" class="title">ALU</text>
${hold(920, 132, 'pcM', m && m.inst.addr, 'M')}${hold(920, 255, 'aluM', m && m.inst.fmt !== 'E' ? m.alu : null, 'M')}${hold(920, 392, 'rs2M', m && m.inst.fmt === 'S' ? m.b : null, 'M')}${hold(920, 458, 'instM', null, 'M')}
<path d="M1040 134L1078 142V162L1040 170z" class="box"/><text x="1059" y="157" class="title">+4</text>
${box(1040, 242, 80, 198, 'DMEM', '', 20)}${pin(1046, 280, 'Addr')}${pin(1114, 305, 'DataR', '', 0, 1)}${pin(1046, 417, 'DataW')}
${mux(1150, 186, 130, [])}${hold(1190, 228, 'wbW', w && w.wb, 'W')}${hold(1190, 458, 'instW', null, 'W')}`;
    }
    const gone = new Set([...(p.MX ? [] : ['fw_ma', 'fw_mb']), ...(p.WX ? [] : ['fw_wa', 'fw_wb'])]);
    return { width: 1380, height: 584, control: 1300, lines, fixed, signals, parts: {}, lit, values, boxes, gone, from: { fw_ma: '1010,226', fw_mb: '1010,226', fw_wa: '612,106', fw_wb: '612,106' }, names: { fw_ma: 'M to X', fw_mb: 'M to X', fw_wa: 'W to X', fw_wb: 'W to X' } };
  };
  const LAYOUTS = { single: () => single, multi: () => multi, pipe };

  // What the control unit sends to each stage. An empty stage gets nothing
  function pipeSignals({ parts: { X: x, M: m, W: w }, next, stall, lost }) {
    const g = x?.done ? x.signals : {}, used = (second) => x?.done && x.inst.uses.includes(second ? x.inst.rs2 : x.inst.rs1) && (!second || 'RSBE'.includes(x.inst.fmt));
    return {
      PCSel: next ? { jump: 'jump', pc4: '+4', guess: 'guess', stop: '' }[next.from] : '', Stall: stall ? '1' : '0', Flush: lost.length ? '1' : '0', RegWEn: w ? w.signals.RegWEn : '',
      FwdA: used() ? x.viaA : '', FwdB: used(true) ? x.viaB : '', ImmSel: g.ImmSel, BSel: g.BSel, ASel: g.ASel, ALUSel: g.ALUSel, MemRW: m?.signals.MemRW, WBSel: m?.signals.WBSel,
    };
  }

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

  return function draw(cpu, c, { num, fault = '', was = null, options }) {
    const { width, height = 556, control, lines, fixed, signals, parts, lit, values, boxes, gone = new Set(), from = {}, names = BREAK[cpu].wires } = LAYOUTS[cpu](options), bar = height - 64;
    const on = lit(c), i = c.inst, shown = new Set(), all = { ...fixed, ...lines }, only = cpu === 'multi' ? STATES[c.state][0] : '';
    const cut = fault.startsWith('cut:') ? fault.slice(4) : '', [, stuck] = fault.startsWith('sig:') ? fault.split(':') : [], part = parts[fault];
    // When a click changes something, the first new wire starts right away
    const start = was ? Math.min(...[...on].filter(id => id !== cut && !was.has(id)).map(id => all[id][2]), 9) : 0;
    const late = (key, t) => { shown.add(key); return was?.has(key) ? 'still"' : `" style="--t:${(Math.max(0, t - start) * .2).toFixed(2)}s"`; };
    let dim = '', bright = '', pills = '', hits = '', sig = '';
    for (const [id, [p, own, t]] of Object.entries(all)) {
      const stage = only || own, live = on.has(id) && id !== cut, [shared, rest] = split(all[id]), way = from[id] && split([p, '', 0, from[id]])[1];
      if (names[id]) hits += `<path d="${path(way || rest)}" data-w="${id}"><title>${esc(cpu === 'pipe' ? `${names[id]} forwarding path: click to ${gone.has(id) ? 'add it back' : 'remove it'}` : names[id])}</title></path>`;
      if (gone.has(id)) { dim += `<path d="${path(way)}" class="off"/>`; continue; }
      dim += `<path d="${path(p)}"/>`;
      if (way) dim += `<path d="${path(way)}" class="way"/>`;
      if (live) bright += `<g class="live ${stage} ${late(id, t)}><path d="${path(p)}" pathLength="1" class="run"/><path d="${head(p)}" class="tip"/></g>`;
      else if (id !== cut) dim += `<path d="${head(p)}" class="tip"/>`;
      if (id === cut) {
        const [x, y] = middle(rest);
        // The signal still gets as far as the fork
        if (on.has(id) && shared) bright += `<g class="live ${stage} ${late('to ' + id, t)}><path d="${path(shared)}" pathLength="1" class="run"/></g>`;
        bright += `<path d="${path(rest)}" class="cut"/><path d="M${x - 7} ${y - 7}l14 14M${x + 7} ${y - 7}l-14 14" class="cross"/>`;
      }
    }
    const sent = cpu === 'pipe' ? pipeSignals(c) : fault && c.real ? c.real : c.signals; // a broken CPU shows what is really sent
    for (const [name, [p, x, own = '']] of Object.entries(signals)) {
      const v = sent[name] ?? '', idle = v === '*' || v === '', bad = name === stuck, wide = Math.max(38, name.length * 8 + 4);
      dim += `<path d="${path(p)}" class="s${idle ? '' : ' on'}${bad ? ' bad' : ''}"/><path d="${head(p)}" class="s tip${idle ? '' : ' on'}${bad ? ' bad' : ''}"/>`;
      sig += `<g${cpu === 'pipe' ? '' : ` data-s="${name}"`} class="sig ${own}${idle ? ' idle' : ''}${bad ? ' bad' : ''}"><rect x="${x - wide / 2}" y="${bar + 4}" width="${wide}" height="48" rx="7"/><text x="${x}" y="${bar + 23}">${name}</text><text x="${x}" y="${bar + 44}" class="v">${esc(idle ? (cpu === 'multi' || v === '' ? '–' : '*') : v)}</text>${cpu === 'pipe' ? '' : `<title>${name}: click to make it stick</title>`}</g>`;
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
    // A register between two stages. It holds the same value for the whole cycle
    const hold = (x, y, name, v, own, held, stale) => `<rect x="${x}" y="${y}" width="80" height="40" rx="7" class="box temp ${own}${c.parts[own] ? ' full' : ''}${held ? ' held' : ''}"/><text x="${x + 40}" y="${y + (v === null || v === undefined ? 25 : 15)}" class="name">${name}</text>${v === null || v === undefined ? '' : `<text x="${x + 40}" y="${y + 33}" class="v${text(v).length > 8 ? ' long' : ''}${stale ? ' stale' : ''}">${esc(text(v))}</text>`}`;
    const kit = { c, hold, on, has: id => on.has(id) && id !== cut, num, pill, field, box, mux, change, temp, hurt: name => part === name ? 'hurt' : '' };
    const drawn = boxes(kit);
    values(kit);
    const nodes = [...new Set(Object.values(cpu === 'pipe' ? Object.fromEntries(Object.entries(all).filter(([id]) => !gone.has(id))) : lines).map(l => l[3]).filter(Boolean))].map(q => { const [x, y] = q.split(','); return `<circle cx="${x}" cy="${y}" r="4"/>`; }).join('');
    const label = cpu === 'pipe' ? 'Pipeline datapath. ' + Object.entries(c.parts).map(([k, v]) => `${k}: ${v ? v.inst.shown : 'empty'}`).join(', ') + '.' : `Datapath for ${i.shown}. ` + [...on].filter(id => names[id]).map(id => names[id]).join(', ') + '.';
    const cutAt = cpu === 'pipe' ? drawn.indexOf('\n') : 0, back = drawn.slice(0, cutAt), front = drawn.slice(cutAt); // the stage columns go behind the wires
    const svg = `<svg viewBox="0 0 ${width} ${height}" class="${cpu}" role="img" aria-label="${esc(label)}">
${back}<g class="dim">${dim}</g><g class="nodes">${nodes}</g><g>${bright}</g>
${front}
<rect x="24" y="${bar}" width="${width - 40}" height="56" rx="10" class="box ctl"/><text x="${control}" y="${bar + 33}" class="title">Control</text>${sig}
${pills}<g class="hits">${hits}</g></svg>`;
    return { svg, shown };
  };
})();
