# Decisions and history (Python Teacher)

Why the app works the way it does: each entry states the problem that was hit, the decision taken and where it lives in
the code. Entries describe the current state; when a decision was later changed, the entry was rewritten to the final
version rather than kept alongside it.

Rules for this file: English only; anonymous — no real profile names or personal details (write `<user>`); add a new
entry under the matching section (or extend an existing one) instead of appending a dated log; keep entries short.

## Contents

- [Lesson flow](#lesson-flow) — How a topic is taught: facets, steps, threads, prefetch and saved state.
- [Parsing the model's reply](#parsing-the-models-reply) — Turning free-form model output into theory, quiz and exercise steps.
- [Verification and automatic repair](#verification-and-automatic-repair) — Background checks that catch wrong answers, broken code and unsolvable tasks.
- [Agent, prompts and tools](#agent-prompts-and-tools) — What the model is asked to do and which tools each kind of request gets.
- [Progress, curriculum and Excel](#progress-curriculum-and-excel) — The student's file as the source of truth, the completion gate, curriculum and migration.
- [Running Python code](#running-python-code) — Runners, the interactive console, sandbox limits and the project venv.
- [Model and Ollama](#model-and-ollama) — Model choice, Ollama settings, hardware and measured speed.
- [Interface](#interface) — Lesson page, chat, terminal panel and code blocks.
- [Offline docs and web tools](#offline-docs-and-web-tools) — Search, page reading and the committed Python docs archive.
- [Server robustness and code structure](#server-robustness-and-code-structure) — Streaming, salvage of broken replies, concurrency and module layout.

## Lesson flow

How a topic is taught: facets, steps, threads, prefetch and saved state.

### The lesson is a stepper, not a chat

The agent replies in markdown with two strict fenced blocks — `` ```quiz `` (JSON, one question) and `` ```exercise `` (JSON `{instructions, starterCode}`). `parseLessonBlocks()` (`lib/lesson-blocks/`) slices a reply into theory/quiz/exercise blocks and `app/lesson/[topicId]/page.tsx` shows one screen at a time; "Next" on a quiz/exercise unlocks after "Check". When the blocks run out, "Next" asks the agent for the next step. Free chat (`ChatPanel`) is auxiliary.

### One conversation thread per topic

`thread_id` used to be just the user, so every topic and every reload piled into one context (replies slowed from 33 s to 78 s, then degenerated). Threads are `user:topicId` (facet steps use `user:topicId#facet`, see "Facet-by-facet lessons").

### Long theory is split into screens by headings

`splitTheoryIntoSections()` (`lib/lesson-blocks/`) splits theory on `##` and `###` headings (the model puts facets under `###`), merges headings with no text between them, and never splits inside code fences. (The original "one exhaustive reply per topic" approach was replaced by facet-by-facet lessons.)

### Revisiting a started topic doesn't restart it

The page waits for progress before the first request: a topic that is no longer `not_started` (or has attempts) gets "continue where we left off" instead of "explain from scratch", so the thread isn't fed the intro twice.

### A completed topic opened again is a revision

It starts from the beginning and nothing about it is recorded. Before, it resumed
at the end of the plan (a consolidation step) and went on counting attempts and scores. Now the lesson page (`openedCompletedRef`) skips
the saved lesson state, starts at the first part, saves no state, sends no progress updates (a Check changes nothing: `trackProgress` is off
for the quiz and exercise cards) and, at the end, moves on to the next topic as before. The same rule is held on the server: `/api/chat`
records no coverage, no exercise outcome, no session-log entry and no lesson state for a completed topic, and `PATCH /api/progress` drops updates
to a completed topic unless they change its status. Checked with a disposable profile: an update to a completed topic changed nothing, one to
an open topic was applied. In a revision the review does not get the list of topics not yet studied (the request is sent as untracked).

### Generated lesson content is kept on the server

Blocks and the current position are stored per `user:topicId` in `lib/lesson/state.ts` (`/api/lesson-state`), so F5 restores the screen instantly instead of regenerating. It lives in process memory: a server restart clears it. On restore, theory blocks that still contain a raw `` ```quiz ``/`` ```exercise `` fence are parsed again with the current parser.

### Moving to the next topic changes the URL and resets the page

When local blocks run out, "Next" checks the topic's real status in Excel; if `completed`, it navigates to the next recommended topic (`/api/progress?next=1`) instead of asking the model to continue. The App Router reuses the page component between topics, so a `useEffect` on `topicId` resets all topic-scoped state; `document.title` is set from the topic.

### Background prefetch of upcoming topics

Generation time (tens of seconds) is the main latency, so it is hidden behind reading time. `predictNextTopicIds()` (`lib/excel/topic-selection.ts`) forecasts a chain of upcoming topics by pretending each one is completed; `app/api/prefetch-next/route.ts` warms a buffer of 2 topics one at a time (a single Ollama process), skipping topics that are already warm or not fresh, and saves the parsed blocks to lesson state. The lesson page calls it on every topic visit, which keeps the buffer topped up. The forecast is only a cache hint, never navigation. Controlled by `NEXT_PUBLIC_PREFETCH_ENABLED`.

### Reconnecting to a running generation

When the client disconnects, `/api/chat` lets the generation finish instead of aborting it; for a lesson step (`context.isLessonStep`) it parses the text itself and saves it to lesson state, so returning to the topic is instant. Coverage tracking runs regardless.

### "Next" unlocks on the first screen

The render-time `blockReady` reset was keyed on `blockIndex`, which stays 0 when the first batch arrives, so "Next" never unlocked on a theory-only first screen. Keyed on `${blockIndex}:${blocks.length}`.

### Within-topic prefetch of the next step

`nextRoundRef` on the lesson page starts the next "continue" request as soon as a batch arrives (or, if the batch ends with an exercise, only after its Check — the review must reach the thread first) and only caches the result; "Next" then uses it instead of a fresh request. Facet steps have their own buffer (`facetBufferRef`). The status check behind "Next" doesn't show the spinner, so a ready step appears instantly. Disabled together with prefetch via `NEXT_PUBLIC_PREFETCH_ENABLED`.

### Fresh start is judged by attempts, not status

Merely opening a topic flips its status to `in_progress`, and that survives a restart while the thread and lesson state don't. A "continue where we left off" request on an empty thread made the model invent a recap of material never taught (which even filled `coveredAspects`). `isFreshStart` is `!topic || topic.attempts === 0`; attempts only grow from real quiz/exercise interaction.

### Facet-by-facet lessons

A topic is split into an ordered facet plan (`lib/langchain/topic-plan.ts`: the helper model refines the curriculum's `subtopic`, falling back to splitting it on commas), stored in the student's Excel row ("Facet plan" column) so it survives restarts; `GET /api/topic-plan` returns only the plan. Each step asks for ONE facet (`buildFacetMessage` in `lib/langchain/prompts/lesson.ts`, listing facets taught earlier and later) in its own thread `user:topicId#facet`, without tools, ~250-400 words plus a quiz and an exercise. The page prefetches up to 2 upcoming facets (`facetBufferRef`); a failed or interrupted buffered request falls back to a fresh one, so a facet is never skipped. Resume position comes from the saved lesson state, or from the first plan facet not yet confirmed — never from `coveredAspects`, whose loose text heuristic once marked all five facets of "Loops" after the first. After the plan, the generic "continue" phase (quiz/exercise rounds, closing the topic) works as before.

### Facet threads and ordering

Facet requests are chained (one starts after the previous settles) because parallel runs forked the thread and split the Ollama slot. Each facet's explanation, exercise review and suggested solution share its own thread `user:topicId#facet`, so a review always sees its own exercise. The post-plan "continue" thread has no facet explanations, so `buildContinueMessage(plan)` says they were taught in separate steps and must not be recalled or re-explained (otherwise the model invented recaps). Background prefetch requests don't set `isLessonStep`, so an aborted prefetch is never saved as the current batch; the server-side salvage advances the saved `planIndex` past its facet; the topic warm-up uses the first facet's thread. After a restart, a topic with a plan resumes through the plan rather than "continue from history" (which made the model hand out tasks for facets it never explained).

### A facet plan from the helper model is validated

A facet plan from the helper model is used only if it has no repeated titles, is not shorter than the curriculum's own list (a dropped facet) and is not absurdly long; otherwise the curriculum list is the plan (`lib/langchain/topic-plan.ts`).

### A chat question interrupts background generation

A question typed during a background facet request waited for it. Background `/api/chat` requests wait for chat to be idle (`waitForChatIdle`) and register an abort that any real chat turn triggers; an aborted run ends with `PREFETCH_ABORTED_MARKER` (`lib/chat/markers.ts`), is not saved, and the page re-requests that facet. Any failure of a buffered step falls back to a fresh foreground request, so a step is never skipped. Terminal lines are tagged by request (`[facet: …]`, `[chat]`, topic id) and only same-tag lines are grouped.

### Every teaching step has a quiz and an exercise

Coding exercises are mandatory (writing code is how programming is learned) and so is a 1-2 question quiz before them; the facet request, the post-plan "continue" request (exactly one quiz block and one single-task exercise block) and rule 3 say so. Because the model still skips them, `/api/chat` checks the parsed reply of every facet step and every non-closing "continue" step and appends what is missing — `generateMissingExercise()`/`generateMissingQuiz()` (`lib/langchain/exercise-guard.ts`), generated from the reply itself in the student's language. The parser puts a quiz that lands after the exercise in front of it.

### The first step is shown while the rest is still being written

Waiting for the whole reply left a blank screen for the full generation time, about 30 s with Gemma 12B. While a foreground request streams,
`followFirstStep` (`lib/lesson-blocks/preview.ts`) shows the theory of the first screen growing by finished paragraphs and closed code blocks, for the first
part of a topic and for every next one. An earlier version waited until the whole first screen was written (a half-written step under a spinner had been
rejected); with the slower default model that meant about half of the generation time. Replayed on 48 recorded replies: the first paragraph
appears after 9-13% of the reply instead of about 50%, and text on screen is only ever added to. "Next" is replaced by a "preparing the
rest" label, and the final reply replaces the preview without remounting the screen. Only the final reply is saved, advances the plan and is verified.
Replies prepared in the background and restored ones are not previewed, and nothing is prepared in the background while a preview is shown.

### Prompts of the exercise card live on the server

The exercise review and "suggest a solution" prompts were written inside `components/ExerciseBlock.tsx`, so agent rules were scattered over UI code. The component now sends only data (`context.exerciseReview`: task, typed inputs, language, previous error) and `/api/chat` builds the text from `lib/langchain/prompts/exercise.ts` before anything else reads the message. Rules change in one place and can be tested without the UI. The lesson page works the same way: it sends a `LessonRequest` descriptor (`continue`, `facet` or fixed `text`, `context.lessonRequest`) and `/api/chat` builds the prompt with `buildLessonMessage` (`lib/langchain/prompts/lesson.ts`), so the page and the prefetch hook hold no prompt wording. The quiz sends no prompts. "Suggest a solution" also names its kind explicitly now: `classifyRequest` used to read it as a facet explanation (facet set, no code), so a generated quiz and exercise were appended to the suggested solution and the call ran as a teaching step; with `exerciseSuggest` it is a tool-free, non-teaching call. Exercises after the facet plan has run out carry no facet, and the kind guessed from "facet and code" then failed for them: a "suggest a solution" looked like a lesson "continue" step and got a generated quiz and exercise appended (a suggestion took 140 s in a live log), and a review got every tool and the shared topic thread. `classifyRequest` now also reads `exerciseReview` and excludes both explicit kinds from the guessed ones (checked on seven request shapes, and live: the same suggestion takes ~9 s with nothing appended).

### Every model prompt lives in `lib/langchain/prompts/`

Prompt text was spread over components, hooks and logic: the exercise review in a component, the system prompt inside `agent.ts`, the start-of-topic texts on the client, thirteen helper prompts inside the checks that use them, and the wording that frames a request inside `user-content.ts`. All of it now sits in `prompts/` (`system.ts`, `lesson.ts`, `exercise.ts`, `context.ts`, `quiz.ts`, `examples.ts`, `topic.ts`) as functions that take the values they need and return text; the calling modules keep only the logic (what to ask, what to do with the answer). `agent.ts` is down to wiring, `user-content.ts` decides what to include and the text of each piece comes from `context.ts`. The move was verbatim: `buildUserContent` was compared before and after on four request shapes (identical output) and every helper was run once against the real model. The start of a topic without a plan is now a data descriptor (`kind: "topic-start"`) built into text on the server, like the other lesson requests.

### Prompt size is measured, and requests without tools get a shorter system prompt

Measured on the real model (Ollama's `prompt_eval_count`, prefix cache defeated): the system prompt is ~2200 tokens and barely grew over the project (9507 to 9674 characters); a whole request is ~2400 tokens for a lesson step, ~3100 for "continue", ~3500 for the chat and ~3700 for a review (system prompt, tool schemas, request). The model server did not reuse the prompt between requests (a repeat of the same prefix, even straight after, cost the same), and the prefill ran at ~490 tokens/s, so the system prompt alone costs ~4.5 s on every agent request. For requests that get no tools (a lesson step, a suggested solution) `buildSystemPrompt(language, chat, toolless)` leaves out the tool list (at the time of the measurement also the progress rules, since removed): 27% fewer characters (9062 to 6654), about a second per request; the full variant is byte-identical to the old prompt. Four real lesson steps with each variant: shorter prompt 3 of 4 clean, full prompt 2 of 4 clean (one failing example, one step without a quiz), so there is no sign of a loss in quality (a small sample). Time per step was 44 s against 46 s, within noise. The largest remaining parts are the code-block rules (1) and the quiz/exercise format (3), which the steps need.

### A stray closing fence no longer makes a complete reply look cut off

Two lesson steps in a row were thrown away as "cut off mid-structure" although they were complete: the model had put the `# Output:` lines after the closing fence of a code block and then closed the block a second time, so the reply held an odd number of fences, which is the test for a cut-off reply. `dropStrayFences` (`lib/utils/markdown.ts`) removes a bare fence that has nothing to close (it is a real opener only when another bare fence follows before the next tagged one, "```python" or "```quiz"); it runs before the cut-off test in `finishReply` and when a reply is turned into screens. A block really left open at the end is not touched, so a truly cut-off reply is still discarded. The system prompt now says the `# Output:` lines go inside the block. Checked on the reply from the log (it looked cut off before and is complete after) and on cases such as adjacent blocks, a normal reply and replies cut off inside a block. The log also called a discarded reply an "EMPTY reply (ReAct step limit)"; it now says it was discarded.

### The lead-in of the next step is cut off the end of a theory screen

A theory screen ended with a horizontal rule and a "Quiz" line while the quiz itself sat on the next screen. The model writes a whole reply as one document and the app splits it into steps, so the divider and the label that introduce the next step stay behind on the previous one. `moveDanglingHeadings` (`lib/lesson-blocks/cleanup.ts`) now removes trailing dividers and a trailing label from a theory block when there is real content above it: a heading, a short bold line, or a bare generic name such as "Quiz". A label that says something ("Check what you learned") becomes the intro of the next quiz or exercise instead of being lost; a generic one is dropped. A plain sentence is never taken for a label, and neither is a long bold sentence. Checked on nine variants (heading, bold, bare, with a colon, divider only, real titles, real last sentences).

### A "code:" label is not part of a quiz's code

A quiz whose code was written into the question text ("...the following code?\ncode: a = 5\nb = 0...") showed `code: a = 5` as the first line of the program: the label of the code became code (an annotation, so `a` was never assigned and the quiz could not be answered). `stripCodeLabel` (`lib/lesson-blocks/quiz-spec.ts`) removes a leading "code:" / "Код:" / "Código:" label from code taken out of the question text and from the quiz's `code` field; a variable merely named `codes` is untouched.

### "Run" only on code one can experiment with (reviews and chat)

Every ```python block in a review got a Run button, including one-line illustrations (`result = 10 and 0`, `is_active = (5 > 0)`) that print nothing and have nothing to change. The button belongs on code with logic that one can experiment with by editing it. `isExperimentable` (`components/LessonContent.tsx`, used through `runnable="experiments"` in the review and in the chat) allows it when the code prints a result and has a variable to change or logic (a branch, a loop, a function), over at least two lines; a signature, a bare expression or a snippet without output stays plain code. Lesson theory is unchanged: there the model chooses between ```python and ```py.

### A lesson example must call the function the text is about

A lesson on `zip()` showed `tuple(listA + list(tupleB))`, list concatenation, and then said "as the example shows, `zip()` returns an iterator". The consistency check (`lib/langchain/example-consistency.ts`) had noticed the mismatch (its verdict was NO), but the replacement it asked for was the same wrong code: the helper only received an abstract paraphrase ("combining iterables into tuples"), not the word zip, and at temperature 0 it wrote the concatenation again; the block was even counted as "fixed" because the identical code ran fine. Now `subjectOf` finds the function the text is about (the name most often written in backticks as a call, at least twice), and an example that never calls it is a mismatch for certain, without asking the helper. The replacement prompt names that function ("the example MUST call zip()"), the answer is accepted only if it does, an answer identical to the old example is rejected, and there are two tries with feedback. The replacement prompt also asks for snake_case names. Checked on the real model: the zip lesson with the concatenation example is replaced by an example that calls zip (2 of 2), and correct zip and enumerate lessons are left alone (4 of 4).

### Conversation history is bounded and never crosses a topic

Can the growing context spoil later topics or tasks? History lives in per-thread memory (`user:topic#facet` for a lesson step, a thread of its own for each review and suggestion, one per screen for the chat, `user:topic` for the "continue" steps), so nothing carries over between topics, and the model server keeps no memory between requests (the loaded window stays at `OLLAMA_NUM_CTX`; only the process's memory grew slightly, 16.41 to 16.55 GB over a series of requests). Two cases inside a topic could still pull history along. A lesson step is self-contained (it names the facet and what comes before and after), yet a facet requested again (a reply discarded as cut off, a reload during generation) found its own earlier answers in the thread, which pulls the new answer towards a repeat and makes the context grow with every retry: such a thread is now emptied before a new generation (`resetThread`, `lib/langchain/agent.ts`; a request that joins a run already in flight is not touched). The "continue" thread keeps its history, which helps not to repeat a question, but it could outgrow the window (at 8192 tokens after about four rounds, the system prompt being ~1.7K): past 8 messages it is forgotten (`capThread`), which is safe because each such request restates the plan and the parts still open. Checked on the real checkpointer: two requests in a thread give four messages, the cap leaves a short thread alone, forgets one over the limit, and the reset empties it.

### The server's memory no longer grows with every request

The longer the app ran, the more memory it used. Two causes in the app: `MemorySaver` never frees a thread, and every review and suggestion gets a thread of its own, so threads piled up until a restart; and the text of every reply of a topic was appended to a per-topic string that was never trimmed (`lib/lesson/topic-coverage.ts`). Now `rememberThread` (`lib/langchain/agent.ts`) forgets the oldest threads past 40 (checked: the oldest of 41 is gone, the rest are kept), and the topic text keeps only its last 60,000 characters. Outside the app: the model server keeps a model loaded for `OLLAMA_KEEP_ALIVE` after the last request, and a request that asks for another model or another context size loads a second copy next to the first. That is what the scripts used for testing did (they do not read `.env.local`, so they asked for the default model with a different window while the app used Gemma), which put two models in memory at once for a while. The MLX runner on a Mac also grew by about 0.14 GB over a series of requests; `ollama stop <model>` frees it.

## Parsing the model's reply

Turning free-form model output into theory, quiz and exercise steps.

### A quiz or exercise left unclosed before the next block is closed by the app

A complete lesson step was discarded as cut off because the model did not close the `quiz` block before "```exercise".
`dropStrayFences` (`lib/utils/markdown.ts`) now adds the missing fence when the block's JSON ends with a closing
bracket and a tagged fence follows. A block cut off inside its JSON is still discarded.

### Repairing broken quiz/exercise JSON

The model's JSON is often invalid; `parseBlockJson()` (`lib/lesson-blocks/json-repair.ts`) tries, in order: strict parse after converting Python single-quoted strings to JSON (`normalizeSingleQuotedJsonStrings`; apostrophes inside real strings are untouched); bare `None`/`True`/`False` turned into the strings "None"/"True"/"False" (not null — that would drop an option and shift the correct indexes); the first balanced `{…}` before trailing garbage such as leaked `</tool_call>` tags (`parseLeadingJsonObject`); a reply cut off mid-string by leaked tags, force-closed (`parseTruncatedBeforeLeak`). Exercise JSON with unescaped quotes inside `instructions` is recovered by scanning for the exact continuation of the known two-key schema (`parseExerciseWithEmbeddedQuotes`). Several question objects crammed into one `` ```quiz `` fence are all kept (`parseMultipleQuizQuestions`). What still can't be parsed falls back to theory text.

### Fence boundaries

`FENCE_RE` (`lib/lesson-blocks/parse.ts`) accepts a missing closing fence (falls back to end of text, for replies cut off by leaked tags), and a closing fence must start a line, because exercise JSON strings can contain "`` ```python ``\n…" that would otherwise end the block early. A closing fence with text glued after it ("`` ```Now `` let's…") is split by `splitGluedClosingFences` before parsing and display.

### Quizzes and exercises inside chat replies

The tutor uses the same prompt in chat, so chat replies can contain `` ```quiz ``/`` ```exercise `` blocks. `LessonContent.tsx` renders them with the same helpers as the stepper (`parseMultipleQuizQuestions`, `isQuizQuestionSpec`, `parseExerciseJson`): a simple question as `Quiz`, several or multiple-answer questions as `QuizBlock`, an exercise as a full `ExerciseBlock`. The two-way import between `LessonContent` and these components is safe because it is only used at render time.

### Empty steps: dividers and lead-in labels

A block that is only a horizontal rule (`---`) is dropped. A short block right before a quiz/exercise (a heading, a "Quiz:" label, a one-line lead-in) is merged onto that card as `intro` (`mergeLeadInLabels`), shown on the same screen. A lead-in that only names the block type ("## Quiz", "Практическое задание") is dropped instead — it adds nothing, and the model often wrote it in English inside a Russian lesson.

### Thin sections merge into the next screen

`mergeThinSections()` merges a section with no code and either ≤220 chars of prose or prose ending in a colon into the following one (capped at 1400 chars), so a one-sentence lead-in doesn't cost a "Next" click. A thin section right before a quiz/exercise becomes its `intro`.

### Output sections are normalised

At render time `normalizeOutputSections()` replaces an output label (Output/Result/Вывод/Результат/Salida/Resultado) with the profile's own label and wraps the plain lines under it in a `` ```text `` block; "Output:"/"# Output:" python or unlabeled fences become text. `fixHashOutputLines()` turns output written as "# Output: …" lines outside code (rendered as giant H1 headings) into the same label + text block, keeping column alignment (only the "# " marker is removed). Prose detection for Russian lines is conservative so short output lines aren't mistaken for text.

### No text after the last interactive block

Quizzes and exercises are graded instantly, but the model keeps writing "now let's check your answers" or "what would you like next?" after them. Prompt rule 3 forbids it; `dropTrailingAnswerChatter()` drops a code-less, heading-less trailing block after an exercise (any length) or after a quiz (≤400 chars), and `stripTrailingMenuParagraph()` removes a trailing "would you like…/что хотите…/quieres…" paragraph. Also applied when restoring a saved batch, unless the student is on that screen.

### An example's walkthrough stays on the example's screen

`mergeExplanationsBackward()` merges a code-free section that explains the example above it ("how it works", "this code"…, in all three languages) into the section with the code (up to 2200 chars), so the student reads the explanation with the code in view.

### Tasks written as prose become exercises

The model sometimes writes a task as plain text ("### Practical task … write a program that…") instead of an `` ```exercise `` block. A theory block with a task label or a "write the code / your turn / write a program" phrase (ru/en/es) plus a code example — or a task label plus such a phrase — becomes an exercise (`promoteLostExercises`, `lib/lesson-blocks/lost-blocks.ts`), unless a real exercise follows it. Its code block goes into the editor (a worked solution is cut down to comments and data), numbered tasks become separate exercises, and a lettered quiz in the same section is split off first. A theory screen that only announces a task already stated in a later exercise is dropped (`dropDuplicateTaskText`, ≥40% shared word stems); quizzes left adjacent are merged into one screen.

### The model's planning text no longer reaches the student

With thinking off, the model once began a facet step with its own
plan ("Checking the conditions… I must explain the facet… Starting generation. (Self-correction: …)") and gave no theory at all.
Three layers: the facet request and the system prompt say to start with the explanation and never write a plan or notes to
itself; `dropReasoningPreamble` (lib/utils/markdown.ts) removes planning paragraphs (and their heading) before the first code
block, in `finishReply` and in `parseLessonBlocks`; a facet reply with under 150 characters of theory is discarded and the
page requests it again (`finishReply`).

### "Suggest a solution" does not touch the progress

The server once treated the suggested code like teaching text, and `trackCoverage` could mark parts as covered. The request now has a route of
its own (`/api/suggest-solution`), away from the chat and everything it records. Suggest requests get no attempt, score, session-log entry or lesson-state save either.

### No LaTeX in the lesson text

The screen does not render it, and the model wrote "$(N-1)$-й шаг" and "$n!$" anyway. The system prompt now forbids dollar-sign
math (a formula in plain words or inline code, an ordinal as a word). As a safety net `lib/utils/latex.ts` turns a formula outside code
into inline code with real symbols (`$3 \times 3^2$` → `3 × 3^2`; also `$$…$$`, `\(…\)`, fractions and roots); money ("$5 and $6") is left alone.
Not KaTeX: it would add a library and its fonts for a few formulas, and it takes money for formulas as easily.

## Verification and automatic repair

Background checks that catch wrong answers, broken code and unsolvable tasks.

### Quiz questions have a separate code field

A "what does this code print?" question had no code. `QuizQuestionSpec.code` holds the code, rendered statically (never runnable — running it would give the answer away). If the model writes the code into the question text instead, `splitQuestionCode` moves it into the code block at display, and a copy repeated in the question is removed (`questionWithoutCode`).

### Starter code never contains the solution

The model often puts a full solution into `starterCode` despite the prompt. Rule 3 asks for hint comments only — no input(), print(), try/if/for/def, no commented-out code — with one exception: definitions of prepared data the task says exists. Enforced at parse time for every exercise block (`parseExerciseJson` in `lib/lesson-blocks/exercise-spec.ts`): `stripExposedOutputTemplate` replaces a line that reproduces an output template quoted in the instructions, and `stripSolutionFromStarter` reduces a starter with solution keywords (print/input/try/except/for/while/if) or 4+ code lines to its comments and plain data lines (`items = [...]`); `def`/`class` headers are a legitimate scaffold, and one with an empty body is kept even when the rest is reduced (a task to fix `add_to_list` had lost the function). The editor takes a starter replaced later by the background verification as long as the student hasn't edited the code (`ExerciseBlock` used to read it only once).

### Quiz answers are verified by running the code

A "what does this print?" question had the wrong option marked while its own explanation was right. `verifyQuizCodeAnswers()` (`lib/lesson-blocks/code-checks.ts`) runs each single-answer question's code on the server and moves `correctIndex` to the option that exactly matches the real output — only when exactly one option matches; errors, timeouts and ambiguity leave the question as is. Code that doesn't run because Python keywords were translated (`и`/`или`/`не` inside code, including f-string expressions) is repaired back to `and`/`or`/`not` and re-checked; Spanish isn't attempted (`y`/`o` are valid identifiers).

### Quizzes written as lettered prose are rebuilt

"Question? A) … B) …" in plain text has no marked answer. `recoverLetteredQuizzes()` (`lib/langchain/quiz-recovery.ts`) asks the helper model to structure it into a quiz question, working out the correct option and keeping the original language; the result must pass `isQuizQuestionSpec`, otherwise the text is left alone. Before promotion to an exercise, a lettered quiz inside a task section is split off so it can be recovered (`splitOffLetteredQuiz`).

### Theory examples are run and repaired

Every `` ```python `` example in a lesson is run on the server (`repairBrokenCodeExamples`, `lib/langchain/code-repair.ts`). One that fails gets rewritten by the helper model — given the real error, up to two attempts, the second told the first one's error — and the rewrite is accepted only if it runs. Hand-written output claims are synced to the real stdout: an "Output:" section after the example (`syncOutputSection`) and unambiguous `# → value` comments on top-level prints (`syncPrintComments`). A timed-out example (waiting for input, or an intentional infinite loop) is left alone; an example that still fails stays runnable so the student can experiment with the error. Copyable bad-code templates were removed from the prompt — the model imitated them.

### Quiz options: blanks, line breaks, near-miss answers

A blank option is dropped and the correct indexes remapped (`dropBlankQuizOptions`), except a blank option marked correct — that is the empty string itself and is shown as `""`. Options render with `white-space: pre-wrap`, so multi-line output stays distinguishable. Several correct indexes without `type` imply a multiple-answer question. When no option equals the real output of a code question, a unique near-miss (same after Cyrillic→Latin transliteration, or strictly closest within 20% edit distance) is replaced with the real output (`closestNearMissOption`).

### Verification runs on the server, in the background

`verifyLessonBlocks()` (`lib/lesson/verify.ts`, `POST /api/verify-blocks`, counted as a chat turn so it preempts prefetch) runs, in order: starter cleanup, prepared-data completion, broken-starter regeneration, solvability check, example-vs-text consistency, lettered-quiz recovery, the helper's quiz question checks, the run-based quiz answer check, non-English code repair, example run/repair/output sync. Theory is shown immediately and a quiz or exercise once the checks have finished; the verified batch replaces the shown one only if its block structure is identical. Chat replies and exercise reviews get the code run/repair step through `POST /api/verify-markdown`, updating the message in place.

### A suggested solution is checked against the task before it is shown

"Suggest a solution" put the lesson's `greet_user` example into the editor of a task about `calculate_area`. The request ran through the tutor
agent, whose rules are about lesson steps: asked for "one code block and nothing else", the model wrote a whole step, the app took its first
code block, and the only check was that it runs. Now `POST /api/suggest-solution` (`lib/langchain/exercise-solution.ts`) asks without the lesson
rules. It starts from the reference solution already written and run when the exercise was checked (kept in memory), runs it with typical
`input()` values and gives it to the same judge as the student's code (`judgeSolution`). Errors and unmet requirements go back to the
model, up to three tries. When the judge is never satisfied, the best solution that runs is shown with a note; when none runs, the editor stays as it is.

### Example matches the text beside it

`alignExamplesWithText()` (`lib/langchain/example-consistency.ts`) names the concept of a section's prose and of its single code example in two separate blind calls (one call showing both made the model echo the heading), compares them, and on a mismatch asks for a replacement. An example that covers the concept with variants or edge cases counts as matching. A replacement is rejected if it has under 60% of the original's code lines, drops a name the prose mentions from the original code (`age`, `count`…), or doesn't run — a thin or renamed example broke the surrounding text.

### Exercises that claim prepared data define it

An exercise said "the variable `data` is already set" while its starter defined nothing. Rule 3 prefers tasks where the student creates the values; if the instructions claim prepared input ("already defined / уже задана / ya definido"), `prepareExerciseInput()` (`lib/langchain/exercise-guard.ts`) has the helper write only those definition lines into the starter, validated by a syntax check.

### The helper model answers quiz questions blind

A question once had no correct option at all (which function returns True for an empty string, with `bool('')` marked and the explanation saying it is False). `checkQuizAnswers()` (`lib/langchain/quiz-check.ts`) has the helper model list EVERY correct option without seeing the marked one (`CORRECT_OPTIONS_SCHEMA`); for a question about code (not about its output) it also gets the code and the code's real output, and questions about what the code prints stay with the run-based check. It also asks whether the marked option has a twin with the same meaning (`'b'` and "the second operand"), which punishes a correct choice. When the helper disagrees, a text question may be reworded so that the marked option is the one true answer; when several options are right (the marked one among them) the question becomes a checkbox question with exactly those options. A full JSON rewrite by the helper was tried and dropped: the small model broke the JSON. Code written into a question is moved into `code`, so the run-based check covers it.

### Every exercise is checked for solvability

Reliability is preferred over speed here. After the starter fixes, the helper writes a reference solution for each exercise and `checkCodeRuns` runs it (with typical input() values); two attempts, the second told the first one's error. No working solution → the exercise is regenerated from the lesson text and the replacement must pass the same check; otherwise the original stays (logged). The reference solution is never shown. Cost: ~5-15 s of background work per exercise on the single Ollama slot.

### A quiz question that points at missing code is replaced

"What does the following code print?" arrived with no code at all. `checkQuizAnswers` recognises such wording in the three lesson languages and replaces the question with a fresh one written from the lesson text; it is dropped only if no replacement can be made and the quiz has other questions. Restoring the code from the explanation was tried and rejected (the helper picked snippets that print something else).

### Quiz checks fix questions and do not remove them

The helper model that judges the questions is wrong often enough (it called "None is returned" and "an error is raised" the same thing) that sound questions kept vanishing. A check now either fixes a question (reword, replace, correct the marked answer by running the code, turn it into a checkbox question) or leaves it as written and logs "kept as written". The one exception is a question about code it does not have, since nobody can answer it. A question about calling a function whose definition is not shown is replaced when possible (`callsUndefinedFunction`). Accepted cost: an imperfect question may be shown instead of no question.

### A quiz's code must not give the answer away

"Which function finds the smallest item?" was shown above `min(data_numbers)`. `codeRevealsAnswer` (`lib/langchain/quiz-leak.ts`) detects a question that is not about the output whose correct option is a name or call that its own code contains; such a question is replaced by a fresh one when possible. The prompts say what the code of a question is for: only what the question stands on (a definition, data), with a right and a wrong example and "write the options first, then the code".

### Quiz questions must fit their options; checkbox questions are asked for and checked

A question asked "which CALL gives this result?" over four function definitions. `questionFitsOptions` (`lib/langchain/quiz-check.ts`) has the helper say what the question asks for and what the options are (structured output; a bare yes/no was unreliable); on a mismatch the question sentence is reworded and the new one must fit. The prompts ask for code to be shown as code (the `code` field, options in backticks) and for checkbox questions where several answers are right. `QuizBlock` shows "Select all that apply" over a checkbox question and writes code options in a monospace font.

### Quizzes test the concept, not the lesson's own example

A question about `sum_up_to` (a function from the step's text, its code not shown) could
not be judged by the student and only checked memory. The system prompt and the missing-quiz prompt now say: ask about the idea, or put all needed
code in `code` (a new small example is better than the one from the text).

### An exercise must not contradict itself, and a review does not blame the student for it

Seen live: "a recursive countdown; do not check the base case in the code"
(a recursion without a base case never ends); the student wrote a base case and the review blamed them and "fixed" it with another base case.
The reference-solution check cannot see this (a solution that runs simply ignores the forbidden part), so `contradictionIn`
(lib/langchain/exercise-solvability.ts) asks the helper, as structured output, what the task demands and forbids and whether all of it can hold at
once; a contradictory task is regenerated like an unsolvable one (the replacement must pass both checks, else the original stays). Checked on the real
model: the contradictory recursion task was flagged, a consistent recursion task and a trivial one were not. The system prompt says exercises never forbid what
a solution needs, and the review prompt says to name a self-contradicting task in the verdict and judge the sensible reading. The review's "problems" (and their `fixed_code`) are now only for a program that fails or gives a different result; a corrected program that differs from the
student's in details only is not shown.

## Agent, prompts and tools

What the model is asked to do and which tools each kind of request gets.

### Quizzes and exercises use only what was taught

An exercise on the first topic asked for `input()` and arithmetic that hadn't been covered. Rule: a quiz/exercise may use only syntax taught in the current topic/facets or completed topics; a needed new construct belongs in the theory with an explanation.

### English codebase, student-facing text in the profile's language

Code, comments, prompts, curriculum, Excel schema and docs are English. The profile's `Learning language` (Meta sheet; `getUserLanguage()`) is chosen at signup (English/Spanish/Russian — shown as en/es/ru, stored as the full name because it is interpolated into the prompt). The prompt asks for everything the student sees in that language; every request ends with a reminder of the language, because long English requests otherwise pulled whole replies into English. Static UI strings come from `lib/i18n.ts`.

### Exercises assume a complete beginner

The rule against untaught constructs is a general principle, not a list: check every piece of syntax in the task and in its implied solution against what was taught. Prompt-only; the solvability check (see "Every exercise is checked for solvability") catches tasks that can't be solved as written.

### Exercise reviews run on their own, grounded in facts

In the facet's thread (whose rules ask for a quiz and an exercise after every explanation) a review of a correct solution came back as a whole lesson on the next topic, so a review runs in its own short thread (`lib/chat/request.ts`). Facts that code can establish better than a small model are put into the request: for example, a solution that avoids the `or` operator the task requires was called correct three times out of three, so the app checks the required constructs itself (`lib/langchain/exercise-facts.ts`). Quality matters more than prompt size here: the extra tokens cost about a second per review. A worked example of a good review inside the prompt was copied for incorrect code, so the prompt carries none.

### The solution is judged before its review is written

A solution without `return result` printed `None`; the requirement check marked "return the result" as not met, yet the
review, an independent call, said all requirements were met. `/api/chat` now runs `judgeSolution`
(`lib/langchain/review-verdict.ts`) first, puts the unmet requirements into the review request as established facts
(`unmetFact` in `lib/langchain/prompts/exercise.ts`) and records the same verdict afterwards. The review starts a few
seconds later.

### A review is written as structured data, not as free text, and still appears as it is written

Free text kept producing what the student had to be
spared (the student's own function again, an orphan "Output" box, tips without bullets), and a stronger prompt did not stop a small model
from doing it. The review is now JSON (`REVIEW_SCHEMA`: a verdict, problems with `fixed_code`, tips with `about`, `why`, `example`
that may be null, and `later_note`), generated by the helper model with structured output (`lib/langchain/review-stream.ts`, used by
`/api/chat` for an exercise review instead of the agent). The model decides per tip whether there is anything new to show; the app writes the
markdown (`renderReview`). It is shown as it arrives: after each complete value (`completeJsonPrefix`) the review so far is rendered and
only the new part is sent, so the text is append-only like any reply. Observed on the real model: the first part after ~3-6 s, the whole review
in 8-13 s, and no copy of the student's function in two cases. Guards: with structured output the model sometimes wrote spaces for minutes after a
field it could not fill the way the schema demanded (and a client abort did not stop the runner, so the next request waited behind it); the
schema now has fewer required fields, a ceiling on the reply (`maxTokens` 1500 in `createHelperModel`), and a run of 60 white-space
characters or 8000 characters ends the stream, keeping what is complete. If the JSON cannot be read at all, the old free-text review (the agent with
`buildExerciseReviewMessage`) is the fallback. The client-side cleaning of reviews stays as a safety net. Known weakness: a tip's
example is only as good as the model (one-line `a = 1; for ...` snippets); the code of examples is still verified and repaired after the review is shown.

### The page cleans what the model still gets wrong in a review

Free text from a small model repeated the student's own function, left an "Output" box that belonged to nothing, or added generic filler examples. Before a review is shown (`lib/utils/markdown.ts`) copies of the student's code are removed, as well as output sections without a code block and examples that are only invented assignments; an example of another approach is kept. A code block that is still open while the review streams in is held back. A solution that needs a concept not studied yet is shown with a "💡 you will study it in …" note.

### Free chat: conversational, aware of the screen, never writes progress

`ChatPanel` messages are sent with `isFreeChat`; `createTutorAgent(…, { freeChatMode })` adds a paragraph asking for proportionate, conversational answers. Quiz/exercise components rendered inside chat get `trackProgress={false}`, so their own PATCHes are skipped. The lesson page passes a short text of the current block (`describeLessonBlock()`) as `screenContent`, so "explain this" refers to what is on screen.

### The free chat has no coding exercises; quizzes stay

A coding task in the chat had no place in the lesson's flow (its result was not
counted, `trackProgress={false}`) and cluttered a conversation. The free-chat paragraph of the system prompt forbids an ```exercise block,
and `dropExerciseBlocks` (lib/utils/markdown.ts) cuts one out of a chat reply in `ChatPanel`, also while it streams in, in case the model
writes one anyway.

### Agent recursion limit

LangGraph's default of 25 steps cut off replies that chained several tool calls, returning an empty reply. `AGENT_RECURSION_LIMIT = 50` is passed per invocation in `/api/chat` and prefetch.

### Code stays English, including string values

Rule: all code — examples, quiz code, exercise instructions and starters, chat code — uses English identifiers and English string values; only comments and the prose around code follow the profile's language. Mixing Russian strings into code was one step from mixing in Russian keywords, which broke code. Non-English code that slips through is rewritten by the helper model (`repairNonEnglishCodeBlocks`, `lib/langchain/code-repair.ts`).

### Code examples: concrete, runnable, English

An abstract pattern with placeholders (`for variable in sequence:`) must never be a code block — it fails when run; it goes inline in prose, followed by a real example. Placeholder names are code too and stay English. The model also tried to call `quiz` as a tool; quiz/exercise tools now exist only as a fallback whose call is converted into the corresponding block in the reply (`lessonBlockFromToolCall`).

### System prompt kept short

The prompt is resent on every facet request, so it was cut from ~8000 to ~3300 tokens by stating each rule directly instead of telling its history (the history is here). Token generation, not prefill, dominates latency, so the gain is modest but free. Revert a single rule's wording if something regresses, not the whole trim.

### Prompt revision: templates without content, reasons before answers, one rule in one place

The prompts had grown rule by rule, and a small model paid for it. Measured on the default model (12 facets in Russian and English, raw replies before
any repair, the language reminder included): not one of 24 lesson steps was free of defects. `"# starter"` from the exercise template was copied into 23 of 24
exercises, and every fourth starter held solution code, sometimes the very line the task was about. What was learned, and is kept as the rules for editing `prompts/system.ts`:

- **The model copies the template and overlooks the caveats beside it.** A template holds a description of what goes there (`<hint in Russian: the first step in words>`),
  never sample content. A variant (a quiz with and without code) is a template of its own: with one template and a sentence about the optional `code` field
  the model either put code under every question or, the other way round, wrote "the following code" with no code at all.
- **What must be worked out is written before what depends on it.** `explanation` comes before `correctIndex`, the reason of a contradiction check before its verdict.
- **One rule, one place, and only for the requests that need it.** `buildSystemPrompt` is assembled from sections: the chat gets no exercise rules, a lesson step
  gets nothing about tools or conversation. The prompt of a step went from ~2580 to ~1540 tokens. The facet request is a numbered outline of the reply.
- **A code sample fixes the language rule.** Without one the strings inside Russian lessons turned Russian; one line of code with a `<comment in ...>` keeps them English.

Steps without any defect in the raw reply: 0 of 24 before, 18 of 24 with the final wording (two earlier wordings of the quiz part: 32 and 27 of 48, a third 31 of 48), with two
quizzes per step instead of about 1.4. One model, temperature 0.4, the final wording with one seed only. The share of wrong marked answers did not clearly change (1 of 29 before, 2-4 of 48 after,
graded by hand), but more questions now carry code, whose answer the app checks by running it.

Prompt rules do not reach 100%, so the rest is done by code: `stripSolutionFromStarter` works on whole statements (a computed assignment and commented-out code are removed, data
written over several lines stays), `syncFinalOutputComment` and `syncOutputCommentPerPrint` put the real output into `# Output:` comments, and `callsUndefinedFunction` no longer takes
a bracket in prose ("runs forever (infinite loop)") for a call, which had replaced sound questions. `verifyQuizCodeAnswers` saw when no option was the real output
and still kept the wrong one marked; the marked option now gets the real output (`markRealOutput`). `OUTPUT_QUESTION_RE` did not know "выведено" and "printed", so such questions were
replaced as "giving the answer away".

### The blind quiz check judges every option after working out the answer

The helper named the numbers of the right options at once, in ~0.1 s and without any reasoning: 16 of 21 labelled questions without code were judged right (31 of 42 with the
questions about code). Three forms were compared on the default model: a `reasoning` field before the numbers gave 17 of 21 (36 of 42); the true answer in words and then a `why` and a
verdict for every option gave 19 of 21 (36 of 42) and was adopted (`buildBlindAnswerPrompt`, `OPTION_VERDICTS_SCHEMA`). It costs a few seconds per question, in the background. Qwen 3.5 9B gave the same quality in this form (19 of 21, 35 of 42) at 6.7 s per question; its
thinking mode answered 4 of 4 but took 93 s per question, so it stays off.

### An unchanged step is verified once

Every opening of the lesson page sent the saved step through the whole verification again (~10 helper calls); three reloads in six seconds ran three of them side by side.
`verifyOnce` (`lib/lesson/verify-cache.ts`) shares a running check and keeps its result for 30 minutes; a repaired step is known as verified too.

### No dwelling on Python versions

A "(Python 3.10+)" note in a subtopic made lessons dwell on the version. Version notes were removed from the curriculum, are stripped from facet names in requests (`withoutVersionNote`), and the system prompt allows at most one short clause when the code depends on it.

## Progress, curriculum and Excel

The student's file as the source of truth, the completion gate, curriculum and migration.

### Curriculum cross-checked against the docs' table of contents

Comparing `library/*.html` of the offline docs with `scripts/curriculum-data.ts` added `statistics`, `io`, `zipfile`/`tarfile`, `operator`, introspection and the memory model ("Introspection and memory model"). Repeat this check when a newer docs version is added.

### The model changes nothing: progress, the session log and the curriculum are the application's job

Every model-driven change of the student's data produced its own class of errors: calls written as plain text (`update_progress(...)` shown to the student while nothing was recorded), invented topic ids, a topic declared completed that the gate had refused, a topic that never closed because the model did not ask, and (earlier) a duplicate topic created by `add_topic` during a background warm-up. Cleaning up after each of them only treated the symptom, so the cause was removed: the model has no tool that writes anything (only `run_python`, `web_search`, `fetch_url` and the block fallbacks exist, for the free chat). The application does the bookkeeping by fixed rules in `lib/excel/progress/update.ts`: a part is covered when its step is shown; a quiz confirms its part when more than half of its questions are right (it used to confirm on any attempt); an exercise confirms its part when `judgeSolution` (`lib/langchain/review-verdict.ts`) accepts it: a separate structured-output call that lists the task's requirements and marks each one, with a program that does not run or lacks a construct the task names rejected without asking the model (20 of 20 right verdicts on 10 different tasks; a single yes/no question missed a silently broken requirement twice out of two); the topic's score is the mean score of its parts (see `lib/excel/progress/update.ts`); wrong quiz answers and rejected exercises are added to the difficulties; the session log gets one entry per explained part and per reviewed exercise; and the topic closes by itself when every part is explained, at least 80% of the parts are confirmed and the attempts are enough (`lib/lesson/mastery.ts`). The first version demanded every part, which is wrong for a person: two wrong answers in ten do not mean the topic was not learned, and one slip in a quiz must not hold a student in a topic. After more practice (three attempts beyond the two a part normally takes, its quiz and its exercise) 50% of the parts are enough, so a student who works hard but stumbles on one stubborn part is not stuck; the score keeps showing how well it was done. Checked on disposable profiles: one slip in five parts still closes the topic, and a weaker student closes it after enough practice. Reviews, lesson steps and "continue" steps are therefore toolless, which also shortened every request (no tool schemas, a system prompt without the progress rules). A "continue" request lists the parts not yet confirmed, worked out by the server, instead of the model asking for them. The cleaning of tool calls written as text stays as a safety net for the chat. Exercises done in the free chat do not count.

### Work on a part is scored 1 to 10, by the app

A yes/no verdict hid how close a solution was: 3 of 4 requirements met and a program
that does not run were both "not accepted". A test on a hard topic (decorators with arguments) gave a model's own "1 to 10" a
4 for a solution that met 3 of 4 requirements and a 3 for a plainly wrong one: right order, wrong scale, and no reason. So the
score is computed from facts (`exerciseScore` and `quizScore` in lib/lesson/mastery.ts): an exercise is the share of the task's
requirements that are met (the model only marks them, as before), 1 if the program does not run, at most 3 if a construct the task
names is missing; a quiz is the share of right answers. An exercise counts for its part only when every requirement is met (see "An exercise is accepted only when every requirement is met"). The
scores are kept per part in a new column "Part scores" (`any/all: quiz 8, exercise 5`, the best of each kind; added to existing
files by the schema migration; lib/excel/progress/part-scores.ts), the topic's score is the mean of its parts (a part confirmed by
hand with no scores counts as 10), and the teacher's end-of-topic judgement (see "The teacher judges…") sees the scores next to
the notes. Not done: a penalty for "suggest a solution" (the request is not linked to the review).

### An exercise is accepted only when every requirement is met

With a pass mark of 8 (3 of 4 requirements) a decorator that returned `None` instead of the result was accepted with 8/10.
`judgeSolution` (`lib/langchain/review-verdict.ts`) now passes a solution only with no unmet requirement; the score is
still recorded. Known cost: the helper model can mark a requirement as unmet wrongly or invent one; the student can check
again, and a quiz still confirms the part.

### An accepted solution is also tested by running it

The judge reads the code and the printed output, so it accepted solutions wrong only for other values: `find_max` starting from 0 (negative
numbers), `factorial` without the case 0, `greet` that ignores its second argument. When the judge accepts a solution, the helper model's
tests of the function or class named in the task are run against it (`lib/langchain/solution-tests.ts`, `lib/python/function-tests.ts`); a failed one
goes into the review as an unmet requirement, with the value the code gave. A test counts only when a reference solution, written in a separate call,
passes it: otherwise a wrong test would fail a sound solution. Tests never overturn a rejection, and a task without a named function, or a solution
with `input()`, is judged as before.

Measured on 74 labelled solutions (36 correct, one run, Gemma E4B): wrongly accepted 8 → 4, wrongly rejected 2 → 2, and no correct
solution failed a test. It costs about 2.4 s for the first accepted attempt at a task; the tests are then cached.
A test is one line of Python (`average([1, 2]) == 1.5`, `withdraw(5) raises ValueError`). Separate `call` and `expected` fields failed: inside JSON the
model began the expected value without quotes and the string ended as `}, {`, so many tasks were left without tests.

### The teacher judges whether a part is learned, from facts the app collects

The rules (a quiz passed, an exercise accepted,
80% of the parts) say nothing about WHAT went wrong, so a student could close a topic with a core idea missing. Now each
failure is a note tagged with its part in the Difficulties cell (`Quiz [part], wrong: …`, `Exercise [part]: not accepted —
unmet: …`; `judgeSolution` returns the unmet requirements). At the end of a topic (`closeIfReady` through PATCH /api/progress)
`assessTopic` (lib/langchain/topic-assessment.ts) sends the model, as a structured call, only the parts with trouble and asks
for each: learned or not, and what to explain again. A part sent back loses its confirmation, gets a `Revisit [part]: reason`
note and holds the topic open; the "continue" step then receives the recent notes and explains the missing idea differently
before the quiz and exercise. Limits stay with the app: a part with no trouble is never questioned; an unconfirmed part cannot be
declared learned by the model (it can only be stricter); after enough practice (`practiceExhausted`) the teacher stops sending
the student back and the share rule decides; a part's notes are dropped when the part is confirmed; a failed model call falls
back to the rules. Checked on a disposable profile with the real model: a slip on a side detail was left alone, a failed core
idea was sent back with the reason "difference between any and all not grasped", and a later pass cleared the notes.

### Excel writes are serialised and atomic

A progress file was corrupted (truncated ZIP) by two simultaneous writes. `lib/excel/` serialises read-modify-write per file (`withFileLock`) and writes atomically (temp file + `rename`, `atomicWriteWorkbook`). The locks are kept in `shared()`: every route bundle has its own copy of a module, and a lock per copy protects nothing. Verified with 20 concurrent PATCHes and 15 mixed pairs. Rows added to a sheet read from disk must use positional arrays: exceljs loses `column.key` on read.

### The progress file is read the way people edit it

The Excel file is the database and also the place where a student marks topics they already know, so it holds whatever a person or a spreadsheet program writes. Tested by editing the file directly: `Completed`, ` completed `, `COMPLETED`, rich text pasted from another document and `done` were all read as unknown statuses (so a topic marked as known was not skipped), `String(cell.value)` turned rich text into "[object Object]", and a score typed as `80%` became NaN. `lib/excel/cells.ts` now reads cells through their own text (`cellText`, `cellNumber`, `normalizeStatus`) in the progress reader, in `updateProgress` and in the Meta fields; statuses are accepted in any case with a few plain words (done, known, skip, and Russian ones), an unknown status is logged and read as not_started, a blank stray row is ignored, and a hand-typed status is rewritten in the standard form when the app next touches the row. Two behaviours that fought a student's manual choices were fixed: a topic that was already completed when opened used to send the student on to the next topic after its first step (it is now taught from the start, see "A completed topic opened again is a revision"), and a topic set back to `not_started` by hand resumed at the end of its old plan because its covered and confirmed parts were still in the file (opening it now clears them). Verified on a throwaway profile: sorting, a blank row, filters, colours, widths, frozen header and the status drop-down survive the app's saves, and the startup migration changes no status, score or attempt count.

### Topic completion gate

`updateProgress()` (`lib/excel/progress/update.ts`) closes a topic only when enough was really done: a minimum number of attempts and, for a topic with a facet plan, every facet covered and enough facets confirmed (see "The model changes nothing" and `lib/lesson/mastery.ts`). Facets are matched by whole list entries, because their names can contain commas and a substring test counted "int" as present in "print formatting". Topics without a plan keep an English-only text heuristic (`lib/lesson/topic-coverage.ts`). A refusal because of too few attempts used to reach the model as a plain "updated" (the result had no reason, only the other refusals had one); every refusal now carries its reason.

### A topic is closed at its end, not along the way

With the 80% rule a topic was closed by `updateProgress` as soon as its last part was SHOWN (every part explained, 80% confirmed), while the student was still on that part's quiz: the topic list already said "completed" and the lesson was cut short. The closing check now runs only when the student reaches the end of the topic: the page sends `closeIfReady` after the last step's "Next" (once every part of the plan has been shown), and `updateProgress` closes the topic only for that request. Ordinary progress updates (a quiz answered, an exercise judged, a part explained) never close it. A topic that is not ready at that moment stays open and the consolidation steps follow; the check runs again at the end of each of them. Checked on throwaway profiles (4 of 5 parts confirmed and all explained: stays open while the last part is shown and a quiz is answered, closes at the end; 2 of 5: stays open).

### Covered and confirmed facets are stored in Excel

The columns `Covered aspects` (facet explained) and `Confirmed aspects` (its quiz or exercise passed) persist per topic and are what the completion gate reads. Both use the titles of the stored facet plan (`topicAspects()`), falling back to the curriculum `subtopic`: comparing the subtopic's short names with plan titles could never match.

### Progress is counted with comma-aware lists, and an exercise is an attempt

Showing a step moves nothing; only a quiz or an exercise changes the percent. Two faults were found in it. Lists of parts are stored as one ", "-joined cell and were read back cut at every comma, so a part whose title contains ", " (for example `arithmetic basics (+, -, *, /)`) was never found in the list: the percent came out too low (33 instead of 67) and, worse, `resumePlanIndex` sent the lesson back to the first part after a reload, so parts already passed were explained again; merging a confirmation of such a part also appended its title again each time. `hasAspect` and a comma-aware `mergeAspects` (`lib/excel/progress/aspects.ts`) now do every comparison of a part against a list (score, percent, resume point, the parts still open, coverage). The second fault: only quizzes counted as attempts, so "a quiz plus an exercise" was one attempt and a one-part topic could be fully confirmed but not close; a judged exercise now counts too (accepted or not), and the extra-practice threshold is two attempts per part plus three. A completed topic shows 100% in the list even when its score in the file is lower.

### Profiles follow the master at server startup

`instrumentation.ts` runs `migrateAllUsers()` (`lib/excel/migration/`) on every start: missing columns and Meta fields are added (matched by name), new curriculum topics are added with clean progress, descriptive fields (category, title, subtopic, level, prerequisites, docs link, priority) are synced, the layout is normalised to the master, and the student's own progress is never touched. A file is only rewritten when its fingerprint (compared by meaning) differs. `columnCount` is not trusted for header checks. Logged with `console.log` because the instrumentation context may not share the activity log.

### Users' progress files get one-off data steps, with a backup

The files are not in git (each person runs their own copy) and
the master template (data/templates, committed, generated from `scripts/curriculum-data.ts` and `TOPIC_COLUMN_DEFS`) is the
template of a NEW profile. The startup migration already kept the structure in line (columns, topics, the plan's own fields);
it could not put a value into a new column or convert stored data. `lib/excel/migration/steps.ts` adds ordered steps
(`{version, description, apply}`), run once per file from the version kept in Meta ("Schema version", absent = 0) up to
`CURRENT_SCHEMA_VERSION`, after a copy `progress.xlsx.bak-v<N>` is made. Steps must be idempotent. New profiles are copied from the
master, which carries the current version, so they skip every step. Ownership of cells is written in steps.ts: the plan owns ID,
Category, Topic, Subtopic, Level, Prerequisites, Docs URL and Priority (overwritten from the curriculum on every start); the student owns the
progress columns (also edited by hand, e.g. a topic marked as known): migration never overwrites them, a step may only add to them.
Version 1 is the baseline (every file as it was before the first release); steps start at version 2.

### Profile settings are found by name

The row numbers used for the `Meta` sheet had drifted from the sheet: the language was written under "Preferred pace", the current topic under "Learning language" and the last session under "Current topic (ID)". The app agreed with itself, but a hand edit of the file changed the wrong setting. Settings are now read and written by the name in the first column (`lib/excel/meta.ts`), and data step 2 moves the values in existing files, after a backup.

### Missing profiles and concurrent creation

If `/api/progress` returns 404, the lesson page clears the stored profile and returns home instead of running a lesson against a missing file. `createUser()` copies the template with `COPYFILE_EXCL`, so two simultaneous creations of the same name can't both succeed.

### Libraries curriculum audit

Added "Spreadsheet automation" (openpyxl: workbooks, formulas, styling — pandas doesn't edit cells) and "Game development" (Pygame: game loop, input, sprites after the OOP basics). Library code is run headlessly (no windows).

### Facet coverage is recorded precisely

The loose text heuristic marked every facet of "Loops" as covered after one facet, because the model's closing line mentioned them. Facet requests carry `context.facet`, and `/api/chat` records exactly that facet (`markFacetsCovered`); the heuristic remains only for steps without a named facet. Facets confirmed by a task go to `Confirmed aspects`: `QuizBlock` sends `confirmedAspectsAdd: [facet]` when the quiz is passed; an accepted exercise is recorded by the server (`lib/chat/review-outcome.ts`). The server merges these lists, so concurrent PATCHes don't lose entries.

### Long cells wrap in the workbook

Columns flagged `wrap` in `TOPIC_COLUMN_DEFS` (subtopic, docs URL, difficulties, aspect lists, facet plan, session-log texts) wrap within their width instead of spilling over; applied by the master generator and by migration.

### The facet plan and the resume position live in Excel

Lesson state is an in-memory cache only; Excel is the single source of truth. The facet plan is stored in the "Facet plan" column (one facet per line, since titles contain commas); `getOrCreateFacetPlan()` returns it or computes and saves it once. After a restart the lesson resumes at the first plan facet not in "Confirmed aspects"; if all are confirmed, it goes to the post-plan consolidation. Coverage of a prefetched facet is recorded when it is shown (`coveredAspectsAdd`), not when generated (`context.isPrefetch`). The facet request lists earlier facets as already taught (build on them, don't re-explain) and later facets as off-limits.

### Next topic: in-focus first, section by progress

`priority` is only meaningful inside a category. `pickTopicCandidates()` lists in-progress/needs-review topics before newly unlocked ones (a new low-priority topic must not jump ahead of the one being studied). The "current section" is the category of the most recently completed topic, falling back to the most recently touched in-focus topic — merely opening a topic in another section doesn't move the student there. The current section goes first and is left only when it has no candidates; an explicit category argument bypasses this.

### Curriculum content

Audited for gaps and overlaps: added type conversion, truthiness and short-circuit, iteration helpers, recursion, sorting, two more magic-method topics; added facets instead of topics where they belonged (`del`, mutable defaults, `range()`, `return`, list/dict methods, `raise`/`assert`…); removed duplicates between topics; facet counts stay within 2–8; version notes like "(Python 3.10+)" removed. A topic with a stored facet plan keeps it (an in-progress lesson isn't re-planned). Topic IDs in "Basic syntax" and "OOP" follow the learning order (renumbered; `renumberTopicIds()` in the startup migration renames existing profile rows by category + title and remaps prerequisites, revisit links and session-log IDs, so progress moves with the topic). The curriculum is verified for unique IDs, existing prerequisites, no cycles and unique priorities per category; `npm run generate:workbook` rebuilds the master.

### Master workbook and layout migration

The master (`data/templates/master_topics.xlsx`) has an empty "Profile created at" (stamped by `createUser()`), frozen headers on every sheet, and cell validations (status/level lists, score 0–100, attempts ≥ 0, priority ≥ 1, rows 2–310) shared with migration via `applyTopicValidations()`. `normalizeLayout()` brings every profile to the master's column order, row order, widths, wrapping, frozen headers and validations; unknown columns are kept at the end; a topic not in the curriculum is removed only if it holds no progress. exceljs quirks: multi-row `spliceRows` removes nothing (rows are removed one by one); `getColumn(key)` fails on files read back (columns are addressed by number); validations must be reset before re-adding or they duplicate.

### The last open topic is stored in Excel

So a profile can be moved to another computer by copying `data/users/<slug>/`: the lesson page writes the open topic to Meta "Current topic (ID)" (`PATCH /api/users?user=…&topic=…`), and "Resume learning" opens it (`currentTopicId` from `GET /api/progress?next=1`, if it still exists), otherwise the recommended next topic. The browser only remembers which profile was picked on that device.

## Running Python code

Runners, the interactive console, sandbox limits and the project venv.

### Interactive console for programs that call input()

A one-shot run can't answer `input()`. `lib/python/session.ts` keeps `python3 -u` alive, streams output over SSE (`/api/py-session/stream`) and accepts stdin via `/api/py-session/input`; `components/InteractiveConsole.tsx` exposes `run(code)` returning a promise resolved on exit. The agent's `run_python` tool still uses the one-shot runner (`lib/python/runner.ts`). Sessions are cleaned up 5 minutes after they finish. A code snippet may run for 3 minutes and an experiment for 30; a program nobody listens to any more (the tab was closed) is stopped after 5 seconds. Output is decoded as a UTF-8 stream, because a chunk can end in the middle of a Cyrillic letter.

### Run/Check no longer hang on the first click

`InteractiveConsole.run()` had no `.catch()`, so a failed start request left the button spinning forever; a `settle()` guard prevents a double resolve. In `RunnableCodeBlock` the console is mounted up front, because a conditionally mounted ref was still null on the first click.

### Project venv for library topics

The system `python3` often has no third-party packages and refuses `pip install` (externally managed), so library examples failed. A project-local `.venv` is used whenever it exists (`lib/python/env.ts`) by the one-shot runner and the interactive sessions. `ensurePythonVenv()` (`lib/python/venv-setup.ts`, from `instrumentation.ts`) creates it on first start (blocking, with pip's progress in the terminal) using `--copies`, because a symlink pointing outside the project root crashes `next build`. A copied interpreter stops working when the system Python is upgraded, so the venv is checked by running it and recreated when broken. Mac and Linux only (the sandbox is POSIX-based). Tkinter needs the OS Tk bindings; Pygame needs SDL headers and is left to the on-demand install.

### Missing packages are installed before a run

`ensureDependencies()` (`lib/python/packages.ts`) checks a program's top-level imports before every run and `pip install`s what is missing into the venv if it is on the list of the lessons' libraries (installation runs outside the sandbox, so an arbitrary or invented name is only reported); the console shows "📦 installed 'x'" (or the pip error). `ALLOWLISTED_IMPORT_TO_PACKAGE` is that list and maps import names that differ from the pip name (`sklearn` → `scikit-learn`, `PIL` → `pillow`). tkinter can't be installed this way. Installations run one after another: two `pip` processes in one venv can break it.

### Runaway programs: output cap and Stop

A deliberate infinite loop printed millions of lines and froze the tab. Both runners kill the process after 20 000 characters of output (`OUTPUT_LIMIT_NOTICE`; the one-shot runner reports it as timed out so verification leaves an intentional infinite loop alone). `POST /api/py-session/stop` and a "■ Stop" button stop a running program; for a program without `input()` the button appears only after 1.5 s of running, and the input line appears only for programs that can read input, so quick runs don't flash UI.

### A window program ends when its window is closed or stopped

Pressing "Stop" on a program that waits in its event loop (the natural way to finish it) counted as a failed run: "Check" said the code had not run and no review followed. A stopped or timed-out window program without a traceback now counts as run, and the console says how to finish it (`components/InteractiveConsole.tsx`, `lib/utils/window-code.ts`). The model repeatedly placed Matplotlib's canvas with a method it does not have, so topics can carry facts the model must follow (`lib/langchain/prompts/topic-notes.ts`).

### Programs with windows are checked without running them

A background run cannot open a window, so model-written Tkinter or Qt examples were never verified, and one reached a lesson calling a method that does not exist. Such code now goes through mypy (`lib/python/static-check.ts`); a missing name, attribute or argument counts as a failed run, so the example is repaired, and a repaired program is accepted when the check is clean. No false alarms on ordinary Tkinter idioms in testing. A syntax error counts too: mypy then exits with 2, not 1, and that code was once treated as "could not check", so such a program was reported as not run instead of failed.

### Lessons about libraries inside the sandbox

Every library of the curriculum was run in the sandbox. What was needed: run folders directly under `/tmp` (local sockets in a long temporary path broke PyTorch's data loader even without a sandbox) with local sockets allowed inside them; the GPU compiler service; on macOS, services for sound, file dialogs and text input, and Tk as Matplotlib's backend; on Linux, the graphical session's sockets for runs the student starts. Code that needs the internet gets no verdict in background checks and an explanation in the console, and the model is told that its code has no network and no files (`lib/langchain/prompts/environment.ts`). An existing `.venv` receives libraries added to the list later.

### Resource limits for running Python

`lib/python/sandbox.ts` (`spawnSandboxed`): a bootstrap sets `RLIMIT_CPU` and a 50 MB `RLIMIT_FSIZE` and then execs the script; the script gets its own process group, and every stop or exit kills the whole group; a watchdog kills the group above 1536 MB RSS or 16 processes (`RLIMIT_AS`/`RLIMIT_NPROC` aren't usable on macOS). Memory and fork bombs stop in under half a second. Access to files and the network is a separate matter (next entry).

### Code runs in the system's own sandbox

The app runs code the model wrote, by itself, to check examples and quiz answers, and a web page the model reads in chat could steer that code. It ran with all the user's rights. `lib/python/isolation.ts` wraps every run in Seatbelt (`sandbox-exec`) on macOS or bubblewrap on Linux; Docker was declined as a heavy requirement for a local app. Inside, personal files are unreadable, only the run's temporary folder (and a library cache) is writable, the network is off (`PYTHON_ALLOW_NETWORK=true` turns it on), the app's and Ollama's ports are closed, and the environment is rebuilt so that the server's variables do not leak. On macOS the profile also denies launching and scripting other apps, signalling processes and system services (keychain, clipboard, launchd). Runs the student starts may open windows and get the services that needs (found by reading the sandbox's denials); background runs get no window services, and code that imports a window toolkit is not run in the background, because it would crash. Without a working sandbox, automatic runs are skipped (they count as "no verdict", like a time-out) and the server warns at startup. Checked on macOS with a script that tried to escape (home files, other writes, internet, app and Ollama ports, clipboard, keychain, AppleScript, launching apps, launchctl, crontab, signals) and with the lesson libraries. Pitfall: a `(deny network-outbound (remote ip "localhost:11434"))` rule did not override the broader localhost allow, `remote tcp` does. On Linux (Fedora) the same check found that a program appeared to write to the home folder: the empty tmpfs hiding it was writable (the real files were never touched). The hiding mounts are now remounted read-only. `sandbox-exec` is marked deprecated by Apple; if it disappears, the app falls back to the "no sandbox" behaviour.

### Server memory is shared through globalThis

`next dev` loads a module once per route bundle and again after changes, so module-level maps existed in several copies: the first run of a code example ended at once (the stream route did not know the run) and "Stop" answered that there was nothing to stop, while the program kept running. Running programs, lesson state, chat coverage, in-flight requests, the agent's memory, the priority counters and the activity log now live in one place (`lib/utils/shared-state.ts`).

### An unhandled stdin error must not take down the server

A child process's `stdin` is its own stream with its own `error` event. Writing to a Python process that had already exited raised `EPIPE` there, nothing listened, and the whole dev server crashed. Every place that writes to a child's stdin (`lib/python/syntax.ts`, `lib/python/runner.ts`, `lib/python/session.ts`) now listens for that event.

### The console scrolls itself, not the page

`scrollIntoView` scrolled every ancestor, so each output line (and the first Run click) moved the lesson page. `InteractiveConsole` scrolls its own container (max 320 px).

### "Check" types input() values itself

A program with `input()` made "Check" wait for typing, which looked like a hang. `handleCheck` gets typical values from `POST /api/sample-inputs` and `InteractiveConsole.run(code, { inputs })` types the next one whenever the program goes quiet for 250 ms (prompt, `> value`, result). The review is told the values were automatic. "Run" stays manual; anything beyond the prepared values can still be typed.

## Model and Ollama

Model choice, Ollama settings, hardware and measured speed.

### Model choice: tool calling and the default model

The model must return structured tool calls through Ollama: `qwen2.5-coder` writes them as plain JSON text, so none of them fire (checked via `curl /api/chat` with `tools`). The default is `gemma4:12b-it-qat` (since 16 December 2026, see the next entry); earlier defaults were `gemma4:e4b`, `qwen3.5:9b`, `qwen3:8b` and `qwen3:14b`. Override with `OLLAMA_MODEL`. Why Gemma E4B replaced Qwen: on an 8 GB GPU a whole lesson on decorators ran in 163 s against 366 s with Qwen, Qwen alone broke the format of the fallback quiz (invalid JSON, twice in one lesson), and Gemma wrote far fewer broken quiz questions (17% against 59%); the judging of solutions was equal (27 of 30 both). Not compared: Russian and Spanish lessons, the Mac, and the quality of the lesson texts.

### Gemma 12B is the default, also for 8 GB of video memory

With the current prompts Gemma 12B judged 74 of 74 labelled solutions correctly (E4B 68) and answered 41 of 42 quiz questions (E4B 36), but writes a
lesson step in 31 s instead of 10 s (`docs/MODELS.md`). Quality was chosen over speed: a wrong verdict teaches something false. Ollama leaves 5 of its
49 layers on the CPU of an 8 GB card although all fit at a context of 8192, so `scripts/setup-gemma-12b.sh` creates a variant with `num_gpu 49`, tries it
and only then writes `.env.local`. It does not download the model or unload others: the user does that. The code default is the plain model, because
the variant exists only where the script ran. About 190 MiB stay free, so a larger context does not fit.

### Thinking mode is off

With `think: true` a reply with several tool calls took 3-5 minutes on an M1 Pro, and later it caused replies cut off mid-sentence (the answer drafted inside the reasoning stream). `OLLAMA_THINK` defaults to `false` (`lib/langchain/agent.ts`).

### Real chat turns preempt background generation

Prefetch competed with the student's own requests for the single Ollama slot and made the waits longer. `lib/ollama/priority.ts`: `/api/chat` (and the verification routes) call `beginChatTurn()`/`endChatTurn()`; a running prefetch is aborted through its registered `AbortController`, and no new prefetch starts while a chat turn is active. An aborted prefetch is simply not cached.

### Ollama settings

`lib/ollama/config.ts` is the single source of connection settings: `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_KEEP_ALIVE` (default `10m`, a sliding window resent with every request, so the model unloads 10 minutes after the last one; Ollama refuses a numeric string like "-1", so a number without a unit is sent as a number), `OLLAMA_NUM_CTX` (default 12288; too small a context silently truncates long prompts), thinking off. Unloading on server stop via signal handlers was tried and dropped as unreliable — the keep-alive window covers it.

### Slow hardware: an 8 GB GPU can't hold the model

On a Linux laptop with an 8 GB RTX 3070 Ti, `qwen3.5:9b` with a 12k context spills ~28% of layers to the CPU, making replies many times slower than on the M1 Pro it was tuned on (laptop thermal limits add to it). Check `ollama ps` (`size_vram` vs `size`) first. Cheapest lever if needed: a smaller model, after its own A/B test; `OLLAMA_NUM_CTX=8192` is used on that machine.

### Context window is set explicitly

Without `numCtx`, Ollama sized the context from VRAM (4096 on the 8 GB card) and silently cut ~3000 tokens out of the middle of the prompt — the rules and tool history — so the model looped on invented "Rule 103, Rule 104…". `OLLAMA_NUM_CTX` (default 12288) is set on every model instance; overflowing it costs speed (layers move to the CPU), not silent prompt damage.

### Model loading is visible and starts early

After the keep-alive window Ollama unloads the model and the next request spends tens of seconds reloading it. `app/api/model-status/route.ts`: GET reports `{loaded, ollamaDown}` from Ollama's `/api/ps`; POST preloads the model in the background with the same `num_ctx` as the agent (a different context size forces a reload). The home and lesson pages POST on mount; while the spinner is shown, the lesson page polls and switches the label to "loading the model" or "Ollama is not reachable".

### One Ollama configuration for every call

Helper calls without `num_ctx` (Ollama's default 32768) between agent calls (12288) forced a model reload each time (3.5-4 s on the M1 Pro, far more on the Linux laptop), and their default `keep_alive` pinned the model forever. All helper calls go through `createHelperModel()` with the shared settings; nothing calls Ollama from the browser.

### Linux laptop: GPU detection and attention settings

`ollama ps` showing 100% CPU was not the context size: `ollama.service` had kept running since a boot where GPU detection failed; a real `systemctl restart ollama` brought 32/33 layers back to the GPU. The service also runs with `OLLAMA_FLASH_ATTENTION=1` and `OLLAMA_KV_CACHE_TYPE=q8_0` (faster attention, smaller KV cache, no loss of GPU split).

### Measured speed (qwen3.5:9b, M1 Pro)

Decode ~22 tok/s, prompt read ~221 tok/s; flash attention is already on under Metal. Facet explanations run with no tools (tool calls cost ~7 s each: 74 s with 6 calls → 42 s with none) and are limited to ~250-400 words; a facet reply takes ~35-45 s, background verification a few seconds.

## Interface

Lesson page, chat, terminal panel and code blocks.

### Terminal panel: one activity feed for server and client

`/api/chat` logs request, tool calls, timing and a reply preview, plus an explicit error for an empty reply; the lesson page sends its own events via `lib/logging/client-log.ts` → `POST /api/logs/client`. Everything lands in `lib/logging/activity-log.ts` and is shown in the "Terminal" panel — the first place to look when debugging.

### "Suggest a solution" button

`ExerciseBlock` asks the server for one complete solution and puts it into the editor (see "A suggested solution is checked against the task before it is shown"). Asking for it changes nothing in the progress and is not penalised.

### Runnable, editable code examples

In `LessonContent.tsx`, a `` ```python `` fence renders as `RunnableCodeBlock`: a Monaco editor with the example, "▶ Run" (runs the edited code) and "↺ Reset". Code text is rebuilt from highlighted spans with `extractText()`. Which blocks get the button is decided per block (see "Run button chosen per code block").

### No editors inside streaming text

`LessonContent` has a `streaming` prop: while a reply is still arriving, code and quiz blocks render statically, otherwise Monaco was recreated on every chunk.

### Cards never grow wider than the page

Flex children default to `min-width: auto`, so an unbreakable fragment in feedback widened the whole exercise card. `minWidth: 0` on the card roots plus `overflow-wrap: anywhere` on `.lesson-markdown` (code blocks excepted).

### Mouse wheel goes to the page over a code editor

Monaco captured the wheel even with nothing to scroll; `scrollbar: { alwaysConsumeMouseWheel: false }`.

### The code editor is served by the app

`@monaco-editor/react` loads Monaco from a CDN by default, so the editor needed internet access in an app that is otherwise local. `scripts/copy-editor.mjs` copies `monaco-editor` from `node_modules` to `public/monaco` (git-ignored; after install and before dev and build) and `components/CodeEditor.tsx` points the loader there.

### A new computer says what is missing

Without Ollama or the model, the first lesson only failed. The server now warns at startup and the home page shows what to do (`lib/ollama/status.ts`).

### Interface language

Buttons, labels and statuses come from `lib/i18n.ts` (`t(key, language)`), passed down as props. The current topic's header is translated on demand by the helper model (`lib/lesson/topic-i18n.ts`, `GET /api/topic-header`, cached per topic and language); the "All topics" list stays English to avoid ~150 extra model calls. The floating "terminal" and "Chat" buttons stay English on purpose; `clientLog` messages and rare error strings are not translated.

### Chat panel: no flicker while typing, free scrolling while streaming

Each message bubble is a memoised `ChatBubble`, so typing doesn't re-create the Monaco editors of earlier messages. The list follows new chunks only while it is scrolled near the bottom (`stickToBottomRef`), so the student can scroll up during a reply.

Every chunk re-rendered the whole message (markdown, highlighting) and started
a new smooth scroll to the bottom, which pulled the list back against the reader's hand. Now the redraw happens at most once per
frame (`requestAnimationFrame` in `ChatPanel`), the follow-the-text scroll is a direct jump, and a wheel-up or a touch-move stops following
at once instead of waiting for the position to be measured.

### Quiz and exercise components remount per block

Without a `key`, two consecutive quiz (or exercise) blocks reused one component instance and the second quiz arrived already "checked". The key is `${blockBatchId}:${blockIndex}`; `blockBatchId` changes on every new batch. Multiple-answer grading sorts indexes numerically.

### Terminal: live model output, readable layout

Every reasoning delta (`🧠`) and reply delta (`✍`) of the main agent is logged as it streams, and every helper-model call is logged with its prompt and reply under a `🤖 [label]` tag (`createHelperModel(label)` in `lib/ollama/config.ts`). `TerminalPanel` joins consecutive deltas of the same stream into one row, follows new lines only while scrolled to the bottom (only the student's own wheel/touch/drag turns following off, so the burst of history on opening doesn't), scrolls its own container, keeps up to 10 000 entries, and is black in both themes.

### The activity log is also written to a file

The log lived only in memory: lost on restart and unreadable from outside the process, so a crash or a bad reply could not be inspected afterwards. `logEvent` now also appends every entry to `logs/app.log` (`lib/logging/activity-log.ts`, git-ignored), and `instrumentation.ts` empties the file at each server start, so it never grows across runs. The in-memory history shrank from 10000 to 3000 entries: it only feeds the terminal panel, the file keeps everything.

### Exercise buttons

"▶ Run" only runs the code (no review, no progress, doesn't unlock "Next"); "💡 Suggest a solution"; "Check" runs the code and, only if it ran cleanly, asks for the review, records the facet task and unlocks "Next". In the chat panel the buttons are smaller so they fit.

### Automatic checks are visible and readable

Every server-side check run is logged as one line: `🔎 auto-check · theory example 3: does it run? — ✗ NameError: … (46 chars, 33ms)` — labelled by purpose, informational rather than an error, so the Terminal tells the story (broken → rewritten → re-check ✓).

### Run button chosen per code block

The model picks the fence: `` ```python `` is an example worth running (complete, shows a result that can't simply be read off the code, gets Run and an editor, is verified after the reply); `` ```py `` is a short illustration shown without a button (a signature, a one-liner, a "bad" example, a snippet whose only output is a fixed message). The renderer has no content heuristic. Code in exercise instructions is always shown as an illustration (it calls the student's not-yet-written function); code reviews use `` ```py `` for small lines and `` ```python `` only for a complete improved solution.

### A quiz that changes kind under the student does not break the page

The background check can turn a radio question into a checkbox one (several correct options)
while the student is already answering; the stored answer was then a number and `[...(answer ?? [])]` threw "is not iterable". `QuizBlock` reads a
selection through `asList`, so a single number becomes a one-item list. More basically, a question no longer changes under the student at all: until the first selection the quiz shows the improved questions, from
the first selection on it keeps the ones being answered (`frozen` in `QuizBlock`; the improved ones are saved for the next visit).

### A quiz or exercise is shown only after the batch is validated

Theory still appears at once, and the checks run in the background.
The "Next" click that would open a quiz or exercise waits for them (`verifyingRef` in the lesson page, a spinner meanwhile), so the
replaced or converted question is the one the student first sees. The wait is usually hidden by the time spent reading the theory.
`frozen` stays as a safety net.

### Experiments: a small editor, not an IDE

Students want to try an idea without leaving the lesson. An experiment is an ordinary folder, `data/users/<user>/experiments/<name>/` (`lib/experiments/store.ts`), so the name of the folder is its identity: names are restricted to what works on every system and compared without case. The program runs in that folder and can leave anything in it, so symbolic links are never followed, neither when listing nor when reading or writing. Temporary files and `HOME` of a run go to a separate folder (`tempDir` in `lib/python/isolation.ts`). Find, replace, multiple cursors and the command list come with Monaco; the app adds only what is cheap and reliable: the syntax check it already had and the failing line of the last traceback. The browser's own search would not do: Monaco renders only the visible lines. A minimized window and hidden panes stay mounted, so a running program and the chat survive. Next remounts the lesson page for every topic, so the window belongs to the layout above it (`ExperimentsProvider` in `app/lesson/layout.tsx`).

### The experiment chat changes files without asking

Prompts such as "fix the error" must simply change the code. The model returns the complete new text of a file in a fence named after it (```` ```file:main.py ````): a small model breaks patches, and whole files need no tool calls, which would cost a second round. The browser saves them when the reply is finished (`lib/experiments/apply-changes.ts`) and shows the difference with "Undo". Not applied: a file cut off in the middle, and a file the student edited while the model was writing (offered with "Apply" instead), because the model did not see that text. Old versions are removed from the conversation the model gets; it receives the current files with every message. Closing the window cancels the reply.

## Offline docs and web tools

Search, page reading and the committed Python docs archive.

### Web search and page reading without API keys

`web_search` parses `html.duckduckgo.com` with `cheerio`; `fetch_url` extracts a page's readable text. Both are used sparingly (prompt rule 2) and trimmed (3 results, 2500 characters) so they don't bloat the context.

### The model's page loading stays on the public web

`fetch_url` runs on the server with an address the model chose, possibly under the influence of a page it had read. Loopback, private and link-local addresses are refused, on every redirect hop (`lib/langchain/tools/web-tools.ts`). The profile name is likewise validated where it becomes a file path (`userProgressPath`).

### Offline copy of the Python docs

For `docs.python.org` links, `fetch_url` reads the page from the extracted docs folder (`tryReadLocalPythonDocs` in `lib/langchain/tools/local-docs.ts`): ~20 ms instead of 1-2 s, works offline, falls back to the network if the folder is missing. Third-party libraries always use the network. The archive is committed and extracted automatically (see "Offline docs archive").

### The model doesn't consult the docs by itself

Even when a topic's `docsUrl` was in hand, the model never called `fetch_url`/`web_search`, explaining from memory. So the app injects a short local-docs excerpt into the request for a topic's first facet (`buildUserContent`, `lib/chat/user-content.ts`), framed as background only.

### Offline docs archive

Only the zipped docs are committed (`python-<version>-docs-html.zip`, ~17 MB; the ~80 MB folder is in `.gitignore` as `/python-*-docs-html/`). `ensurePythonDocsExtracted()` (`lib/langchain/tools/local-docs.ts`, called from `instrumentation.ts`) uses the newest archive in the project root (numeric version comparison; `PYTHON_DOCS_ZIP`/`PYTHON_DOCS_DIR` override), extracts it only when its folder is missing (detecting a wrapper folder inside the zip), and removes folders of other versions once the current one exists.

### Offline docs reader: redirects and anchors

Some pages in the docs copy are redirect stubs; the reader follows their refresh target locally (matched in raw HTML, since the meta tag sits inside `<noscript>`). A URL anchor returns that `<section id=…>` instead of the page top, so the 2500-character limit doesn't cut off the relevant section. The first-facet excerpt injected into requests is 500 characters, framed as "background only — don't summarise or paste it, keep explaining in small steps"; a 1200-character unframed excerpt made the model dump later topics' material.

## Server robustness and code structure

### The app updates itself from git, when the student asks

Students do not follow the repository. Once per server start the app runs `git fetch`; when the copy can be fast-forwarded, a button at the top right
(`components/UpdateButton.tsx`, `/api/update`, `lib/update/git-update.ts`) merges the new version, runs `npm install` if the lock file changed, and asks for a restart.
Only a fast-forward is done: a copy with its own commits is not offered the update, and git refuses when files changed by hand would be overwritten
(the reason is shown). The server does not restart itself: it is the student's process in their terminal. `npm run start` then builds the new
version. npm runs with `--include=dev`, because under `NODE_ENV=production` it would remove the packages that build the app.

### `npm run start` to study, `npm run dev` to change the app

Students were told to run the development server. `npm run start` is now the documented way to use the app and builds it by itself
(`scripts/build-if-needed.ts`, run by npm as `prestart`). It builds only when a source, the lock file or `.env.local` is newer than the last build:
`NEXT_PUBLIC_` values are written into the build, and an unchanged app starts at once.

On Ctrl+C `next start` waits for open connections, and the log stream of an open lesson page (`/api/logs/stream`) never ends, so the server did not
stop. `lib/utils/shutdown.ts` ends the process one second after the signal; the second lets a running save finish.

Streaming, salvage of broken replies, concurrency and module layout.

### /api/chat survives a client that disconnects

Writing to a closed stream controller threw "Controller is already closed". A `closed` flag, `safeEnqueue()` and a `cancel()` handler make it a quiet "client disconnected" log; the generation is allowed to finish (see "Reconnecting to a running generation").

### React state reset patterns and lint

Resetting state when `topicId` changes uses React's "adjust state during render" pattern; ref resets stay in an effect (refs must not be mutated during render). Reading `localStorage` stays in an effect (not available during server rendering). The unpacked docs folder is excluded from linting.

### Streaming reads time out only on silence

`lib/chat/stream-chat.ts` (`streamChatRequest`) is shared by the lesson page, chat and exercise review. Its abort timer resets on every chunk, so a slow but progressing reply is never killed; only 5 minutes of silence aborts it.

### Never probe the app with a real profile

A test request sent while a lesson was generating doubled the wait: Ollama runs a single slot (`-np 1`), so requests queue. Always use a disposable profile for live tests and delete it afterwards.

### Errors mid-generation keep what was already generated

An exception mid-reply (e.g. LangChain choking on a malformed tool call) used to append the raw error to good content and save nothing. The catch path now saves and tracks the partial lesson like a normal completion (`saveReplyToLessonState()`), and shows the raw error only when nothing was generated.

### Identical concurrent chat requests share one generation

Several reloads while a slow reply was generating sent the same message into the same thread again and again. `lib/chat/inflight.ts` keys running requests by thread + full prompt; a duplicate waits for the running one and gets the same text instead of queueing another generation.

### Repetition loops are cut off

A model stuck repeating a sentence never stops on its own (the recursion limit only bounds tool steps). `findRepetitionCutoff()` (`lib/chat/repetition.ts`) checks the reasoning and the reply for a trailing window repeated verbatim (150 chars ×3, or 40 chars ×5), never inside code fences (code legitimately repeats lines). On a hit the generation is aborted and only the text before the loop is kept.

### A reply left in the reasoning channel is salvaged

Sometimes the whole answer (theory with headings, quiz and exercise blocks) streams as reasoning and `content` stays empty. If the reasoning is long and has lesson structure (a quiz/exercise fence or 2+ headings outside code), it is used as the reply (`lib/chat/reasoning-salvage.ts`). A reply that looks cut off mid-structure (dangling heading, unclosed fence) is discarded instead of shown broken, and the lesson page says the reply was incomplete (not "check Ollama").

### Salvaged reasoning keeps only the final draft

Using the whole reasoning stream as a reply showed the model's planning ("The student wants me to…") and several drafts. `extractDraftFromReasoning()` keeps the last draft (from the last occurrence of the first heading, or the first quiz/exercise fence) and drops trailing planning paragraphs. Headings and fences inside code are ignored when looking for structure.

### Heuristics written for prose must skip code

Several checks misfired on code: the repetition detector cut a reply inside a code block, the salvage took a "# Output" comment for a heading, output capture stopped at a program's own Russian output. `outsideCodeLines()` (`lib/utils/markdown.ts`) blanks fenced lines for all structural checks; Cyrillic counts as prose only in a long line or one ending a sentence.

### Code is split into cohesive modules, checked with Biome

Large files were split by responsibility (the lesson page had 919 lines, the `/api/chat` handler was one 530-line function). Folders re-export
their public API from `index.ts`, so imports didn't change: `lib/lesson-blocks/` (parsing), `lib/excel/progress/` (read, update,
completion-gate, aspects, coverage, topics, session-log) and `lib/excel/migration/` (types, validations, layout, renumber, migrate),
`lib/lesson/` (start-message, restore, requests), `lib/chat/` (request, user-content, reply-stream, finish-reply, persist,
shared-response, repetition). The lesson page is orchestration only: `hooks/useLessonSession` (profile, topic, language),
`hooks/useLessonPrefetch` (the three background prefetches), `components/lesson/LessonStep` (screen) and `LessonChrome` (drawers). The
chat handler is the lifecycle (sharing a run with an identical request, yielding to chat turns, keeping going after a disconnect);
`collectReply` fills an accumulator created by the handler so the `catch` still sees partial text when the stream throws midway, and
`checkCompletionGate` is the pure completion rule. Verified by running the real flows against the model after each split (free chat,
facet reply with quiz and exercise, duplicate-request waiting, startup migration idempotent on a copy of a real profile, production build).

ESLint was replaced by Biome (`biome.jsonc`; `npm run check` / `npm run fix`): formatting at 140 columns (checked against 100/120/140
— the code was already formatted that way), React/Next domains, import sorting, `useImportType`, unused imports as errors, and
`noExcessiveCognitiveComplexity` at 30 as a warning (the branchy functions it flags are a refactor backlog). Rules switched
off with reasons: `useTemplate` (prompts are built as one-sentence-per-line concatenations) and `noArrayIndexKey` (append-only lists).
Intentional exceptions carry a `biome-ignore` with the reason. Not covered by Biome: the React Compiler rules ESLint had
(`set-state-in-effect`, `refs`) — they were the reason for the render-time state-reset pattern in the lesson hooks; keep to it by hand.

### Dependencies are kept audit-clean

`npm audit` must report 0 vulnerabilities, production dependencies included (it found 2 critical — Next.js before 16.4.1 and DOMPurify — and 4 high: `sharp`, `undici`, `zod`, `source-map-js`). Every dependency is declared as `^<the exact installed version>` (e.g. `^20.19.43`, not `^20`): the lower bound is the version that was audited, so a clean install can never resolve to anything older (possibly vulnerable); the lockfile pins what is actually installed. `overrides` do the same for what a dependency would otherwise pull in: `dompurify`, `css-what`, `glob`, and for exceljs (not updated since 2023) `unzipper` and `uuid ^11` (it needs the old major). The new `unzipper` names an optional AWS package the bundler cannot find, so exceljs is listed in `serverExternalPackages`; that is why `npm run build` is part of the check. Direct dependencies cannot replace these overrides: the latest cheerio, exceljs and monaco-editor still ask for the vulnerable ranges themselves, so npm would keep the old copies next to ours. Try removing an entry when its parent has a new release. Left on purpose: TypeScript 7 and `@types/node` 26 are majors with no security reason (types stay on the Node 20 line the app supports). After an update: `npm audit`, `npx tsc --noEmit`, `npm run check`, `npm run build`, then a real facet request against the model (LangChain/LangGraph minors changed the agent stack underneath).

### Works offline, without telemetry

The README promises both. `next/font/google` downloaded the fonts during a build, so a start after a change of settings failed without
internet; the same fonts now come from the `geist` package (`app/layout.tsx`). `next dev` and `next build` send anonymous telemetry:
the npm scripts set `NEXT_TELEMETRY_DISABLED=1`. Setting it in `next.config.ts` is not enough, because the parent process of `next dev`
sends an event and never loads the config. `scripts/offline.test.ts` guards both. Checked by building and taking a lesson in a network
namespace with nothing but Ollama: an update check stays silent and the chat says that it has no connection.

### One README, pictures first, details folded

The README had grown to 560 lines and opened with text. It now opens with pictures, the quick start and the choice of a model. The user guide and the detailed installation stay in the same file, folded in `<details>`, so a user needs one page; measurements and security details are in `docs/MODELS.md` and `SECURITY.md`. Links lead to headings, never into a folded block. Screenshots are taken from real lessons of the default model with a temporary profile, in a small window (about 1280x800) at double density, so the text stays readable when GitHub scales them down.

### A promised output is compared with the real one

A task said "Expected Output: 6" where a right solution prints 12: the app ran a solution of every exercise but did not look at what it printed. Now a promise the solution does not confirm is removed (`lib/lesson-blocks/expected-output.ts`), not corrected: the solution comes from the same model, and no hint is better than a wrong one. A promise is a label with a colon, or a sentence with the value in backticks ("The expected output is `6`."). Programs with `input()` are skipped.

### Automated tests

Tests are written with Vitest (`npm test`; `npm run test:coverage` shows what is covered) and sit next to the code they check, as `*.test.ts`. They run without Ollama and without the network: the parsing and cleaning of the model's replies, the scoring rules, the completion gate and the progress files are deterministic and are what a change most often breaks. A test that touches the Excel files or the logs works in a temporary directory with a copy of the master template (`test-support/temp-data.ts`: the app fixes its data folder from the working directory when a module is first loaded, so the folder is changed before the modules are imported). What the model writes is judged by hand against the real model, not by tests. A fix comes with a test that fails without it.

### The API accepts requests only from the app itself

The server runs code it receives, so a web page open in another tab must not be able to call it: a cross-origin `POST` with a plain-text body needs no permission from the browser and was enough to run code on the machine. `proxy.ts` rejects API requests whose `Origin` differs from the address the app was opened at, requests marked cross-site by the browser, and requests under a host name that is not local (DNS rebinding). It does not authenticate anyone, so the app listens on `127.0.0.1` by default; `npm run dev:lan` / `start:lan` open it to the network on purpose (and only then relax Next's dev origin check). Both print a red warning right before the start (`scripts/warn-lan.mjs`). They pass no `-H`: with `-H 0.0.0.0` Next prints that as the network address instead of the real one.
