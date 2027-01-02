# OPLEAI Atlas 1

Atlas is PAKSAP's original, compact statistical prompt/code model and typed program composer. It is not an autoregressive general-purpose LLM. The model starts with seeded random numerical weights (160 × 160) and learns from paired English prompts and source-code fingerprints using pairwise logistic updates. It ranks candidate code from the corpus. The compiler builds supported novel numeric pipelines and explicit typed function compositions; it rejects incompatible or unknown operations instead of claiming arbitrary correctness.

## Production architecture

- The application reads its existing encrypted Core shelves internally. It trains once per process on baseline-screened Core records, with a deterministic family-aware held-out split. Expanded, owner-only records are not used to train the publicly delivered model. Training is asynchronous and yields between batches. No user requests are training data.
- Inference happens entirely inside a browser worker. The worker loads only PAKSAP assets and JSON weights; there are no third-party model downloads, APIs, or inference servers. The web app still performs same-origin policy checks and may request screened example shelves. It does not send English prompts or generated code. Shelf IDs can reveal approximate topics.
- The trained weights endpoint is subject to the existing public stop and authenticated-owner controls. Existing baseline guards and policy checks run before display. The stop switch cannot revoke bytes already downloaded or prevent a modified client from running independent copies.
- The private admin route, authentication, storage, and corpus access rules are preserved. Do not publish its credentials or path.

## Long-term maintenance and reproducibility

Keep a verified backup of the corpus, its licence and provenance notices, the source tree, the weights file, and the private encryption key in separate protected storage. Never commit the key. The model format is JSON, tagged `atlas-1`; the 25,600 finite signed numeric weights and deterministic feature hashing are specified in `client/atlas-model.mjs`. The training and inference source uses standard JavaScript, without AI runtime packages. This reduces lock-in, but future browsers, operating systems, languages and security policies will still require maintenance. No software can guarantee compatibility or correctness through 3050.

The hosted model trains from the preserved Core shelves. For offline rebuilding, export authorized Core records as JSONL. Each line can be a normalized shelf array or an object:

    {"id":"recipe-example","language":"Python","title":"Sum numbers","prompt":"Sum a list of numbers","code":"def total(xs): return sum(xs)","source":"Core"}

The tool refuses non-Core and baseline-restricted rows. Use only training material you are authorized to use. Retain the original licence/attribution. Run:

    node studio/tools/train-atlas.mjs CORE.jsonl atlas-weights.json
    node studio/tools/run-atlas.mjs atlas-weights.json Python "filter even numbers then multiply by 3 then sum"

The output is code, not executed code. The offline script does not perform online owner policy checks; do not distribute independent copies if centrally enforced access is a requirement.

## Evaluation

The live state endpoint exposes training record counts and held-out pair-ranking accuracy. This measures whether the learned score prefers the paired code over another held-out same-language candidate, not exact generation accuracy. The typed composer is checked using separate executable tests. It currently supports ordered numeric list filters/maps, sorting, deduplication, reductions, CSV export, and declared function connections in Python, JavaScript and TypeScript. Other languages and complex applications may be served as clearly labelled reference examples. For deployment, review the existing policy limitations and test real generated code before use.
