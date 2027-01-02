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

## Multi-file project generation

The on-device project builder combines original Node.js server and browser modules with an editable project specification. It recognizes video-sharing, online stores, messaging, inventory, student records, booking, expense, task, library, social feeds, generic CRUD, quizzes, games and website starters. It generates a standard ZIP locally, never runs the returned code and applies the existing request/output policy to each source file. Brand names in requests identify functionality classes; projects use original names and designs.

The video platform includes real upload validation, HTTP byte ranges, accounts, likes, comments, following, saved lists, search and persistent storage. It is a runnable single-server starter, not a global-scale video network. No adaptive transcoding, worldwide distribution, automatic content moderation or live video service is supplied. Other project categories likewise state their implemented scope and omissions. The server defaults to loopback; deployment and security review are the user's responsibility.

### Custom schema compilation

The browser-local schema compiler is not limited to the specialized project kinds. It compiles arbitrary user-defined data collections into a private, persistent, multi-collection application with a browser interface and authenticated JSON API. For example:

    Build a laboratory workspace named "Lab Track" with entities: samples(name, collected date, barcode unique); results(sample ref samples, value number, measured date, status [Pending|Verified])

Fields support text, long text, numbers, integers, dates, email, Booleans, choices, references, required/optional and unique constraints. The server validates inputs, restricts relationships to the signed-in user's records and prevents deletion of referenced records. Collections support search, filters, totals, pagination and page CSV export. The interface shows up to 300 recent records in a reference picker. The generated server uses a single JSON data store; complex workflows, arbitrary algorithms, production-scale infrastructure and unlisted integrations are not implemented. The builder can also infer basic collections from requests such as “make a system to manage manuscripts, reviewers and issues” and labels inferred fields accordingly. All generated files continue through existing public policy and baseline checks.

## Atlas 2: learned sequence completion and cross-language compilers

Atlas 2 adds a second model trained from scratch over baseline-screened Core code using language-conditioned adjacent-token and hashed two-token context counts. It learns a compact next-token table from the same authorized corpus as the ranker. It is an original statistical autoregressive completion model, **not** a transformer or a general-purpose LLM. The fixed vocabulary contains syntax and common language tokens; other identifiers and literal contents are normalized to markers, and the trained table stores only token IDs, probabilities and support counts. The holdout uses disjoint corpus families and a bounded reservoir of held-out tokens. Published metrics are next-token top-1/top-3 prediction accuracy and a language-unigram baseline, not program correctness. Tokenization is bounded to 512 tokens per corpus row.

Training occurs on the host at process startup, yielding between batches, then users receive the model weights from PAKSAP. Both inference paths (ranker and sequence completion) run locally. The sequence table is included in the existing weights endpoint; it is subject to the existing owner stop and policy checks. User prompts do not become training data. No Qwen, Hugging Face, external model downloads or inference APIs are used.

Use an explicit completion request:

    Complete code in Python:
    def total(values):
        return sum(

When confidence and contextual support are sufficient, Atlas predicts up to 16 known syntax tokens. It stops at uncertain, unknown or line-ending tokens; it cannot guarantee a complete or executable program. No generated code is automatically executed. An unsupported request returns a relevant screened example or an honest limitation.

The typed intermediate representation now supports numeric pipelines in Python, JavaScript, TypeScript, C++, Perl and jq. Arbitrary typed arithmetic and boolean expression trees can be compiled to those languages and C. Example:

    Define function subtotal(price, quantity, discount, active: boolean) = active ? price * quantity * (1 - discount) : 0

Parameters may be numbers or booleans; expressions support arithmetic, comparisons, logic, parentheses and lazy conditional branches. The compiler rejects unknown symbols, malformed expressions, incompatible types and constant division by zero, and emitted code checks non-finite arithmetic and dynamic zero division. C returns a success flag with an output pointer. jq functions read an input JSON object for expression parameters or a numeric JSON array for pipelines. Perl uses array references for pipelines and 0/1 booleans. This is an extensible, language-independent source compiler, not arbitrary source synthesis. Languages not supported by a particular compiler may still have learned completion and corpus examples.

Run the cross-language maintainer test with:

    node studio/tools/check-compiler.mjs

This requires local Python, Node 22+, GCC/G++, Perl and jq. The public site does not execute code. The offline training and inference commands above continue to work; retraining now writes both learned models. For offline completion, supply the same code-prefix request to run-atlas.mjs. Retain a backup of the screened corpus, notices, source and weights. Full model or compiler support for every language, algorithm, integration or future platform is not guaranteed.

The completion decoder checks balanced bracket types, stops when it closes an input group, and prevents obvious Python colon placement errors. It does not replace a real language parser or compiler; every continuation remains an explicitly unverified draft.
