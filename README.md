# RISC-V visual debugger

**Try it: [riscv.safi-nabwani.com](https://riscv.safi-nabwani.com)**

Write RISC-V assembly and watch the CPU run it one clock cycle at a time, forwards or backwards. Every stall, forward and flush comes with a plain explanation of why it happened.

![The pipeline timeline at the moment a loaded value is forwarded to an add instruction](docs/screenshot.png)

## What it does

- **Three CPUs, one program:** single-cycle, multi-cycle and a five-stage pipeline (F, D, X, M, W).
- **Animated datapaths** for all three CPUs: the wires in use light up in order, with the real values on them. The pipeline shows all five stages at once, with its forwarding paths, bubbles and thrown-away instructions.
- **A CPU you can break:** cut a wire, jam a control signal or pick a fault, then watch the program go wrong and see which instructions still work.
- **"Why?" for every hazard:** which instruction waits, for which value, and which forwarding rule applies.
- **A pipeline you can change:** switch each forwarding path and the hazard unit on or off, and choose where branches are decided and how they are predicted.
- **The fewest NOPs a program needs** on that pipeline, where they go and why. One click writes them into the code.
- **Full state at every cycle:** registers, memory and output, plus the control signals and, on the multi-cycle CPU, the controller's state diagram and temporary registers.
- **Running time, worked out step by step:** enter the times from a question and get the clock period, cycle count, CPI and time on each CPU. It also works from percentages alone, like "20% loads, half of them used right away".
- **Practice mode:** endless exam-style questions about cycles, NOPs, running time, broken CPUs and assembly. Answer first, check yourself, then watch the same code run.
- **A short guide** on the first visit.
- **Built-in examples,** from a single load-use stall to a recursive function with a stack.

![The single-cycle datapath running an add instruction, with its values on the wires](docs/datapath.png)

![The multi-cycle datapath computing an address for a load, with its temporary registers](docs/multi-cycle.png)

![The pipeline datapath forwarding two values to an add instruction at once](docs/pipeline.png)

## Run it

Use the link above, or clone the repo and open `index.html` in a browser. There is nothing to install or build.

## How the pipeline behaves

This is the default. Each part can be changed on the page.

| Situation | Cost |
|---|---|
| Result used by the next instruction | None, with forwarding |
| Load followed right away by a use of its value | 1 cycle |
| Taken branch or jump, decided in X | 2 cycles |
| Taken branch or jump, decided in D or M (optional) | 1 or 3 cycles |
| Branch not taken | None |

Registers can be written and read in the same cycle. Instructions and data have separate memories.

## Supported code

RV32I plus `mul`, `mulh`, `mulhu`, `div`, `divu`, `rem` and `remu`, with the usual shortcuts (`li`, `la`, `mv`, `j`, `call`, `ret`, `beqz` and so on) and the data directives `.word`, `.half`, `.byte`, `.asciiz`, `.space` and `.align`. `ecall` can print a number, text or a character, and stop the program. `fence` and `ebreak` are not included.

## Code

| File | Job |
|---|---|
| `rv.js` | Assembler and all three CPU simulators, with no page code |
| `datapath.js` | Draws the three datapaths |
| `quiz.js` | Makes the practice questions, and takes every answer from the simulators |
| `app.js` | Drawing and controls |
| `stamp.js` | Fingerprints the scripts in `index.html`, so browsers never mix old and new versions |
| `test/` | Known results, plus random programs |

The pipeline is a real simulation: it moves values through the stages, forwards them and throws away wrong instructions, instead of only calculating where stalls belong. The tests run 2,000 random programs on all three CPUs, with forwarding on and off, and require the same final registers and memory, and the expected number of cycles. Another 1,500 run on pipelines with random parts switched off, once with the CPU waiting and once with only the counted NOPs added. For short programs, the NOP count is also compared with trying every placement.

The broken CPU is not scripted either. Every wire of the single-cycle and multi-cycle datapaths is computed, so a fault changes whatever depends on it. To find out what still works, each instruction runs with random values on the broken CPU and on a healthy one, and the results are compared.

Run them with `npm test`. After changing a script, run `npm run stamp`.

## Credits

Designed and directed by Safi Nabwani. Code written with [Claude](https://claude.ai), Anthropic's AI assistant.
