# How Python Teacher works

For people who want to read or change the code. Why things are built this way: [DECISIONS.md](DECISIONS.md).

## How the tutor works

**The agent** is a LangChain agent on a local Ollama model: [lib/langchain/agent.ts](../lib/langchain/agent.ts) (the model
and the choice of tools; the teaching rules are in [prompts/system.ts](../lib/langchain/prompts/system.ts)). Its tools are in
[lib/langchain/tools/](../lib/langchain/tools/):

| Tool | File | What it does |
|---|---|---|
| `run_python` | `run-python-tool.ts` | run code locally |
| `web_search`, `fetch_url` | `web-tools.ts` | search and read docs (docs.python.org comes from the offline copy, `local-docs.ts`) |
| `quiz`, `exercise` | `lesson-block-tools.ts` | a quiz or exercise written as a tool call is inserted into the reply as a block |

**The model changes nothing.** It has no tool that writes progress, the session log or the curriculum: the application does
that itself, by fixed rules ([lib/lesson/mastery.ts](../lib/lesson/mastery.ts)):

- Parts of a topic are marked as explained when a step is shown.
- A quiz is scored 1-10 by the share of right answers and confirms its part when more than half are right.
- An exercise is scored 1-10 by the share of the task's requirements that are met (a separate structured model call
  checks each one, and an accepted solution is also run against small tests; the app computes the score) and confirms its part only when every requirement is met. A program that does
  not run scores 1.
- The topic's score is the mean score of its parts.
- A topic can close when you reach its end ("Next" after the last step), every part is explained and **at least 80% of
  the parts are confirmed**. Before closing, the tutor looks at what went wrong and may send you back to a weak part.
- After extra practice half of the parts are enough, so nobody is stuck on one stubborn part for ever.

Because of this, a lesson step, a review and a "continue" step are written with no tools at all
([lib/chat/request.ts](../lib/chat/request.ts)); only the free chat can run code and search the docs.

```
 Browser (lesson page, chat)            Server (Next.js)                          On your machine
 ───────────────────────────            ────────────────                          ───────────────
  asks for a step / review / chat  ──►  /api/chat ──► the agent  ◄──► tools  ──►  Excel (progress)
                                                         │                         Python (run code)
  ◄── streams the reply ◄────────────────────────────────┤                         offline docs / web
  shows it as screens                                    └──►  Ollama (the model)
  then asks /api/verify-blocks  ──►  background checks (run examples, check quizzes)
```

**The steps of one request** (a lesson step, a review or a chat message), in order:

1. **The page asks.** The lesson page or a component sends a short description of what is needed
   ([lib/lesson/requests.ts](../lib/lesson/requests.ts)); the server turns it into the real request text with
   [lib/langchain/prompts/](../lib/langchain/prompts/).
2. **Classify** ([lib/chat/request.ts](../lib/chat/request.ts)): step, review, chat or background; this decides the tools
   and which conversation thread is used.
3. **Build the message** the model sees ([lib/chat/user-content.ts](../lib/chat/user-content.ts)): the screen, the student's code, the
   last run result, a docs excerpt.
4. **Run the agent** ([app/api/chat/route.ts](../app/api/chat/route.ts)): the model may call tools and loops until it writes the
   answer. Identical requests share one run; a chat turn takes priority over background work
   ([lib/ollama/priority.ts](../lib/ollama/priority.ts)).
5. **Read the stream** ([lib/chat/reply-stream.ts](../lib/chat/reply-stream.ts)): tokens go to the page as they arrive and into the
   log; a model that starts repeating itself is stopped.
6. **Repair the reply** ([lib/chat/finish-reply.ts](../lib/chat/finish-reply.ts)): a cut-off reply is discarded, a missing quiz
   or exercise is generated ([exercise-guard.ts](../lib/langchain/exercise-guard.ts)).
7. **Save and count** ([lib/chat/persist.ts](../lib/chat/persist.ts), [lib/chat/review-outcome.ts](../lib/chat/review-outcome.ts)): covered parts of the topic, the session log and the lesson state; after an exercise review the app decides whether the exercise counts. The topic itself closes when you reach its end.
8. **The page shows it:** the reply is split into screens ([lib/lesson-blocks/](../lib/lesson-blocks/)); the first screen appears
   while the rest is still being written.
9. **Background checks** ([lib/lesson/verify.ts](../lib/lesson/verify.ts), `/api/verify-blocks`): examples are run and repaired,
   quiz answers are checked ([quiz-check.ts](../lib/langchain/quiz-check.ts)), exercises must be solvable
   ([exercise-solvability.ts](../lib/langchain/exercise-solvability.ts)). Theory is updated quietly if something was fixed; a quiz or
   exercise is shown only after these checks finish.

## Project structure

| I want to change or understand... | Look in |
|---|---|
| what the screens look like | [components/](../components/) and [app/](../app/) (the lesson page is [app/lesson/[topicId]/page.tsx](../app/lesson/[topicId]/page.tsx)) |
| how the tutor teaches (rules, tone, format) | [lib/langchain/prompts/system.ts](../lib/langchain/prompts/system.ts) |
| what the tutor can do (its tools) | [lib/langchain/tools/](../lib/langchain/tools/) |
| the exact wording of everything sent to the model (system rules, review, next step, checks) | [lib/langchain/prompts/](../lib/langchain/prompts/) |
| how one request to the model is processed | [lib/chat/](../lib/chat/) and [app/api/chat/route.ts](../app/api/chat/route.ts) |
| how a reply becomes lesson screens | [lib/lesson-blocks/](../lib/lesson-blocks/) |
| quiz and example safety checks | [lib/lesson/verify.ts](../lib/lesson/verify.ts), [lib/langchain/quiz-check.ts](../lib/langchain/quiz-check.ts) |
| progress, topics, the Excel files | [lib/excel/](../lib/excel/) and [scripts/curriculum-data.ts](../scripts/curriculum-data.ts) |
| running your Python code | [lib/python/](../lib/python/) |
| the model settings | [lib/ollama/config.ts](../lib/ollama/config.ts) and `.env.local` |
| why something is built this way | [DECISIONS.md](DECISIONS.md) |

<details>
<summary><b>Show the full file tree</b></summary>

```
app/                              Next.js: pages and the server API
  page.tsx                          home page: choose or create a student
  lesson/layout.tsx                 what outlives a change of topic: the window of an open experiment
  lesson/[topicId]/page.tsx         the lesson page: shows steps one at a time, asks the tutor for the next one
  layout.tsx, globals.css           page shell, theme colours and shared styles
  api/                              server endpoints (each folder has a route.ts)
    chat/                             THE tutor endpoint: lesson steps, reviews, chat (streams the reply)
    verify-blocks/, verify-markdown/  background checks and repairs of a reply (examples run, quiz answers)
    run-python/, py-session/*         running student code: one-shot, and interactive (for input())
    suggest-solution/                 "Suggest a solution": written, run and checked on the server
    check-syntax/                     "does this code compile" for the checks
    progress/, users/                 student profiles and progress (read/write the Excel files)
    topic-plan/, topic-header/        a topic's step plan; its translated title
    lesson-state/, prefetch-next/     saved lesson steps (survive F5); optional background generation
    sample-inputs/                    typical input() values for an exercise
    model-status/                     is the model loaded in Ollama
    update/                           is there a newer version of the app, and installing it
    experiments/, experiments/{files,chat}/   the student's experiments: list, files, chat that changes the code
    logs/{stream,client,clear}/       the live activity log shown in the "terminal" panel

components/                       the UI (React)
  lesson/LessonStep.tsx             one lesson screen: theory, quiz or exercise, and the "Next" button
  lesson/LessonChrome.tsx           floating buttons and the side panels (terminal, all topics, chat)
  Markdown.tsx                      renders markdown with run buttons on code (no quizzes or exercises)
  LessonContent.tsx                 Markdown plus quizzes and exercises written inside the tutor's text
  QuizBlock.tsx, Quiz.tsx           quiz cards and their checking
  InlineCode.tsx                    `code` fragments inside quiz sentences
  ExerciseBlock.tsx                 an exercise: editor, run, check, review, "suggest a solution"
  CodeEditor.tsx                    the code editor (Monaco)
  Console.tsx, InteractiveConsole.tsx   program output; the interactive console for input()
  RunnableCodeBlock.tsx             a runnable code example inside a lesson
  ChatPanel.tsx                     the free chat with the tutor
  ChatWindow.tsx                    messages and input line, shared by both chats
  experiments/                      the experiments: provider, button, dialog, window, file tree, chat with applied changes
  TerminalPanel.tsx                 the live log of model and tool activity
  TopicTree.tsx                     the "all topics" list with statuses
  Drawer.tsx, Spinner.tsx, ThemeToggle.tsx, UpdateButton.tsx   small shared pieces
hooks/                            lesson-page logic: useLessonSession (profile, topic, language),
                                  useLessonPrefetch (background generation), useModelStatus,
                                  useDrawerResize (drag/keyboard resizing of the side panels), useStreamedChat;
                                  for the experiments: useExperimentFiles, useExperimentChat, useCodeProblem, useResizablePane

lib/langchain/                    THE TUTOR (LangChain + Ollama)
  agent.ts                          the agent: the model and the tool list
  prompts/                          ALL the wording sent to the model, kept apart from the code that uses it:
    system.ts                         the system prompt: every teaching rule
    lesson.ts, exercise.ts            lesson step / continue / start; exercise review, suggestion, missing exercise
    context.ts                        how the screen, the student's code and run results are framed in a request
    quiz.ts, examples.ts, topic.ts    helper prompts: quiz checks and recovery, example repair, facet plan, translation
    environment.ts, topic-notes.ts    where the model's code will run; facts about a topic it tends to get wrong
  tools/                            what the agent can call:
    web-tools.ts                      web_search, fetch_url (docs.python.org is read from the offline copy)
    local-docs.ts                     the offline Python docs: find the archive, unpack it, read pages
    run-python-tool.ts                run_python
    lesson-block-tools.ts             quiz / exercise written as tool calls (turned into lesson blocks)
  topic-plan.ts                     splits a topic into the ordered steps taught one by one
  review-verdict.ts                 which requirements of the task a solution meets (gives the exercise score)
  solution-tests.ts                 tests of an accepted solution, written by the model and confirmed by a reference solution
  review-stream.ts                  the structured code review, shown while it is being written
  exercise-facts.ts                 facts about a solution that code establishes better than the model
  topic-assessment.ts               at the end of a topic: which weak parts to go back to
  quiz-check.ts, quiz-recovery.ts   quiz safety nets: wrong answers, missing code, quizzes written as plain text
  quiz-leak.ts                      finds questions that give away the answer or call an undefined function
  exercise-guard.ts                 writes a missing exercise or quiz; prepares data an exercise relies on
  exercise-solution.ts              writes a solution, runs it and checks it against the task ("Suggest a solution")
  exercise-solvability.ts           checks that an exercise can really be solved as written
  example-consistency.ts            checks that a code example shows what the text next to it explains
  code-repair.ts, output-sync.ts    fixes examples that do not run; makes output comments match the real output
  sample-inputs.ts                  typical input() values for running exercises
lib/chat/                         how one /api/chat request is processed
  request.ts                        what kind of request it is (step, review, chat) and which tools it gets
  prepare.ts, turn.ts               the prompts the server writes into a request; one generation with its lifecycle (priority, review, repair, saving)
  user-content.ts                   the full message the model sees (screen, code, docs excerpt)
  reply-stream.ts, finish-reply.ts  reading the model's stream; repairing the reply (missing quiz/exercise, cut off)
  persist.ts, repetition.ts         saving a reply; stopping a model that loops
  review-outcome.ts                 records the result of an exercise review
  shared-response.ts, types.ts      sharing one run between identical requests; request types
lib/lesson-blocks/                turns the tutor's reply into screens (theory / quiz / exercise)
  parse.ts and the files beside it   splitting, JSON repair, cleaning, ordering; preview.ts shows the first step while it is written
lib/lesson/                       lesson-page helpers: requests.ts (calls to the server), flow.ts (replies to steps, lesson endpoints), restore.ts, start-message.ts
  state.ts, topic-coverage.ts, topic-i18n.ts, mastery.ts   saved steps, what a topic covered, translated titles, the scores and when a topic is learned
  verify.ts                         the checks run on a reply after it is shown (examples, quizzes, exercises);
                                    verify-cache.ts: an unchanged step is checked once

lib/excel/                        the database
  schema.ts                         columns and sheets of a student's file
  cells.ts                          forgiving readers for hand-edited cells
  progress/                         reading and updating progress, the completion gate, coverage, session log
  migration/                        brings existing files up to date at startup (new topics, columns, renumbering)
  topic-selection.ts, users.ts, io.ts   choosing the next topic; profiles; safe file writing
lib/python/                        running student code
  runner.ts, session.ts             one-shot / interactive (input()) runs
  isolation.ts                      the sandbox: no personal files, no network
  static-check.ts                   finds mistakes in programs that cannot be run in the background (windows)
  sandbox.ts                        resource limits for running code
  env.ts, venv-setup.ts, packages.ts   the .venv, its setup, auto-installing imports
  syntax.ts, check-code.ts          syntax and run checks
  function-tests.ts                 runs small tests of a function or class against a program
lib/experiments/                   the student's own programs
  store.ts, names.ts, http.ts       the folders and files on disk, allowed names, error codes for the browser
  program.ts, chat.ts               what a run needs; what the model gets and its streamed reply
  file-changes.ts, apply-changes.ts   new versions of files in a reply; saving and undoing them
  client.ts, autosave.ts, paths.ts, problems.ts   the browser's side: requests, saving, the tree, lines to underline
lib/ollama/                        the model server
  status.ts                         is Ollama running and the model installed
  config.ts, priority.ts            model settings; chat turns take priority over background work
lib/chat/ (also)                  stream-chat.ts, markers.ts, inflight.ts, reasoning-salvage.ts: streaming helpers, reply recovery, identical-request sharing
lib/logging/activity-log.ts, client-log.ts   the activity log (memory + logs/app.log) and sending browser events to it
lib/update/git-update.ts          finds and installs a new version of the app from its git repository
lib/i18n.ts                       interface texts in three languages
lib/utils/                        small shared helpers (markdown cleanup, text, storage, progress API, Python output,
                                  recognising programs that open a window; shared-state.ts: the server's in-memory state;
                                  drawer-width.ts: limits and storage of the side panels' width)

scripts/                          curriculum-data.ts (the topic list), generate-workbook.ts (builds the template),
                                  check-sandbox.ts, copy-editor.mjs (serves the code editor from the app),
                                  build-if-needed.ts (runs before `npm run start`), warn-lan.mjs (the red warning of the LAN mode), setup-gemma-12b.sh (fits the default model into 8 GB of video memory)
data/                             templates/master_topics.xlsx and users/<name>/progress.xlsx
docs/                             DECISIONS.md (why things are built the way they are), MODELS.md, this file
proxy.ts                          lets only the app's own pages call the API
instrumentation.ts                startup: creates .venv, unpacks the docs, migrates profiles
```

</details>
