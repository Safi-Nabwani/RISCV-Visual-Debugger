# RISC-V visual debugger

**Try it: [riscv.safi-nabwani.com](https://riscv.safi-nabwani.com)**

Write RISC-V assembly and watch the CPU run it one clock cycle at a time, forwards or backwards. Every stall, forward and flush comes with a plain explanation of why it happened.

![The pipeline timeline at the moment a loaded value is forwarded to an add instruction](docs/screenshot.png)

## What it does

- **Three CPUs, one program:** single-cycle, multi-cycle and a five-stage pipeline (F, D, X, M, W).
- **"Why?" for every hazard:** which instruction waits, for which value, and which forwarding rule applies.
- **Forwarding on or off:** see what it saves.
- **Full state at every cycle:** registers, memory and output, plus the control signals and, on the multi-cycle CPU, the controller's state diagram and temporary registers.
- **Running time, worked out step by step:** enter the memory, register and ALU times from a question and get the clock period, cycle count, CPI and time on each CPU.
- **A short guide** on the first visit.
- **Built-in examples,** from a single load-use stall to a recursive function with a stack.

## Run it

Use the link above, or clone the repo and open `index.html` in a browser. There is nothing to install or build.

## How the pipeline behaves

| Situation | Cost |
|---|---|
| Result used by the next instruction | None, with forwarding |
| Load followed right away by a use of its value | 1 cycle |
| Taken branch or jump, decided in X | 2 cycles |
| Taken branch or jump, decided in M (optional) | 3 cycles |
| Branch not taken | None |

Registers can be written and read in the same cycle. Instructions and data have separate memories.

## Supported code

RV32I with the usual shortcuts (`li`, `la`, `mv`, `j`, `call`, `ret`, `beqz` and so on) and the data directives `.word`, `.half`, `.byte`, `.asciiz`, `.space` and `.align`. `ecall` can print a number, text or a character, and stop the program. `fence` and `ebreak` are not included.

## Code

| File | Job |
|---|---|
| `rv.js` | Assembler and all three CPU simulators, with no page code |
| `app.js` | Drawing and controls |
| `stamp.js` | Fingerprints the scripts in `index.html`, so browsers never mix old and new versions |
| `test/` | Known results, plus random programs |

The pipeline is a real simulation: it moves values through the stages, forwards them and throws away wrong instructions, instead of only calculating where stalls belong. The tests run 2,000 random programs on all three CPUs, with forwarding on and off, and require the same final registers and memory, and the expected number of cycles.

Run them with `npm test`. After changing a script, run `npm run stamp`.

## Next

- Animated datapath
- Exam mode: predict the stalls, then check yourself

## Credits

Designed and directed by Safi Nabwani. Code written with [Claude](https://claude.ai), Anthropic's AI assistant.
