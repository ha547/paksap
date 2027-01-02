# OPLEAI Atlas Neural 1

Atlas 3 includes an independent, byte-level decoder-only Transformer. It starts
from random parameters and learns through backpropagation and Adam. Inference
runs inside a browser worker using JavaScript typed arrays. No model APIs,
pretrained parameters or external model runtimes are required.

The default architecture has 66,595 parameters, two attention/MLP blocks, four
heads, width 48, a 96-byte context and a 259-token vocabulary (bytes plus three
control tokens). The byte vocabulary can represent any UTF-8 programming
language, but representability is not equivalent to learned proficiency.

Production trains with a bounded CPU budget in a separate worker using a
reservoir of already-screened public Core corpus rows. Code targets are separated
from English prompts; evaluation uses a deterministic held-out record-family
split, not training examples. Numerical weights are quantized and cached in a
private authenticated checkpoint. Only weights and aggregate measurements are
served to the browser. User prompts never enter the training worker.

For offline continued training, supply an authorized, licensed Core JSONL with
the existing CodeAtlas row schema and run:

    node studio/tools/train-neural.mjs authorized-core.jsonl atlas-neural.json 8192
    node studio/tools/train-neural.mjs authorized-core.jsonl atlas-next.json 32768 atlas-neural.json

Training and evaluation of larger architectures can be configured using the
exports in atlas-neural-train.mjs. The CLI reinitializes Adam when resuming a
checkpoint. Choose candidate models using held-out executable tasks, syntax
checks, safety tests and language-specific tests before release; next-byte loss
and accuracy are not measures of functional correctness.

Neural draft and continuation modes are explicitly experimental. The browser
performs baseline checks before returning text; existing policy controls are
checked again before display. The project builder, compiler and corpus retrieval
are separate paths. The public service has no per-prompt daily quota, but memory
and context are finite. This compact model is not a general-purpose large
language model and cannot guarantee functional or error-free code. Local weights
cannot be remotely erased if someone has separately copied them.
