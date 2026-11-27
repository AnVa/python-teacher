# Python Teacher

> A personal AI tutor for Python and its ecosystem (NumPy, Pandas, Django, FastAPI, PyTorch and more).
> It runs on your computer with a local [Ollama](https://ollama.com) model: no accounts, no API keys, and your code and
> progress stay on your machine (see [Privacy](#privacy) for what uses the internet).

**Before you start**
- **The tutor can be wrong.** It is a small model running on your computer: explanations, quiz questions, tasks and
  reviews sometimes contain mistakes. Code is run and checked automatically, the text around it is not guaranteed. Check
  what matters in the official docs, and ask in the chat when something looks off.
- **Hardware:** a GPU with about 8 GB of memory, or an Apple Silicon Mac with 16 GB (see [Requirements](#requirements)).
- **Systems:** macOS and Linux. Windows has not been tested (WSL is the suggested way).

**Contents:** [Features](#features) · [Screenshots](#screenshots) · [Quick start](#quick-start) · [Requirements](#requirements) · [Setup](#setup) ·
[Using the app](#using-the-app) · [Students and progress](#students-and-progress) · [Tablet or phone](#study-from-a-tablet-or-phone) · [Configuration](#configuration) · [Skipping topics](#skipping-topics-you-already-know) ·
[Privacy](#privacy) · [How it works](#how-the-tutor-works) · [Project structure](#project-structure) · [Security](#security)

## Features

- **A curriculum of 155 topics in 30 categories**, from Python basics to NumPy, Pandas, Django, FastAPI and PyTorch.
- **Lessons in small steps:** short theory with runnable examples, then a quiz, then a coding exercise.
- **Your code runs locally**, including programs that ask for input.
- **Study from the sofa:** run it on a powerful computer and open it from a tablet on your home network.
- **Code review** of your solutions: scored against the requirements of the task, not just "it runs".
- **A chat** that sees what is on your screen and in your editor.
- **Excel is the progress database:** one file per student that you can open and edit, for example to skip topics you
  already know. See [Students and progress](#students-and-progress).
- **Three lesson languages:** English, Spanish or Russian, chosen when you create a profile.

## Screenshots

| | |
|---|---|
| **Create a student** and pick the lesson language<br>![Creating a profile: name and lesson language](docs/screenshots/create-profile.png) | **Theory** with examples you can run and edit<br>![A lesson step with a code example and its output](docs/screenshots/theory.png) |
| **Write code** in the editor; it runs, then the tutor reviews it<br>![An exercise with a correct solution, its output and the tutor's feedback](docs/screenshots/exercise.png) | **Mistakes are explained**, with a fix<br>![The tutor finds that a loop misses a requirement and shows the corrected code](docs/screenshots/review.png) |
| **Quizzes**, also about code, with instant explanations (dark theme)<br>![A checked quiz about a code snippet in the dark theme](docs/screenshots/quiz.png) | **Chat** with the tutor about what is on screen<br>![The chat answering a question, with a runnable example and a quiz](docs/screenshots/chat.png) |
| **All topics** with your progress<br>![The topic list with statuses and progress](docs/screenshots/topics.png) | |

## Quick start

If you already have Node.js 20.9+, Python 3, git and the latest [Ollama](https://ollama.com) (on Linux also
[bubblewrap](#security), the sandbox):

```bash
git clone https://github.com/AnVa/python-teacher.git && cd python-teacher
ollama pull qwen3.5:9b       # the model, about 6.6 GB
npm install
npm run dev                  # then open http://localhost:3000
```

The first start takes a few extra minutes (it prepares a Python environment). Otherwise, follow [Setup](#setup).

## Stack

- Next.js (App Router) + TypeScript
- LangChain.js with a local Ollama model
- Excel (`exceljs`) is the database, there is no other one (see [Students and progress](#students-and-progress))
- Python code is run locally with `python3`, in a [sandbox](#security)
- Official Python docs are read from an offline copy; web search (DuckDuckGo) needs no API keys

## Requirements

- **Node.js 20.9+**, **Python 3**, **git**, **Ollama**
- **A GPU is strongly recommended.** The default model (`qwen3.5:9b`, about 6.6 GB) needs roughly 8 GB of VRAM
  on Windows/Linux (NVIDIA works best), or 16 GB of unified memory on an Apple Silicon Mac. Without a GPU it
  still works, but replies take minutes instead of seconds.
- The main testing was done with the Qwen model (`qwen3.5:9b`); Gemma (`gemma4:e4b`) is supported and answers much faster, but was tested much less.
- Tested on macOS (M1 Pro, 32 GB) and Fedora Linux (RTX 3070 Ti, 8 GB VRAM). **Windows is not tested**; use WSL
  (see below).

## Setup

### 1. Clone and install Node.js

```bash
git clone https://github.com/AnVa/python-teacher.git
cd python-teacher
```

Install `git` and `curl` if they are missing:

```bash
sudo apt install git curl      # Debian/Ubuntu
sudo dnf install git curl      # Fedora
brew install git               # macOS
```

Check `node --version` (20.9 or newer). If it is missing or too old:

- **macOS:** `brew install node`
- **Fedora:** `sudo dnf install nodejs`
- **Debian/Ubuntu:** the `apt` version is usually too old. Use NodeSource:
  ```bash
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt install -y nodejs
  ```
- **Any Linux without `sudo`, or to keep several versions:** [nvm](https://github.com/nvm-sh/nvm), then
  `nvm install 22`
- **Windows:** [nodejs.org](https://nodejs.org/)

### 2. Install Ollama and the model

- **macOS / Windows:** download from [ollama.com/download](https://ollama.com/download) and run it
- **macOS with [Homebrew](https://brew.sh):**
  ```bash
  brew install --cask ollama-app   # the app, with its menu bar icon
  open -a Ollama                   # start it
  ```
  Only the command-line version: `brew install ollama && brew services start ollama`.
- **Linux:** `curl -fsSL https://ollama.com/install.sh | sh`

If Ollama is already installed, **update it to the latest version first**: an outdated Ollama is the cause of many
problems (models that fail to load, broken tool calling, slow or cut-off replies). Check with `ollama --version`.
To update, run the same install command again on Linux, install the new version over the old one on Windows, or
use Homebrew on macOS if you installed it that way (`brew upgrade --cask --greedy ollama-app` for the app,
`brew upgrade ollama` for the command-line formula). The macOS app also updates itself.

#### Step 2b. Choose a model

Install **one** model; you do not need the others.

| | Model | Size | Notes |
|---|---|---|---|
| **A** | `qwen3.5:9b` | ~6.6 GB | **Default and recommended.** The main testing was done on it. |
| **B** | `gemma4:e4b` | ~9.5 GB | Alternative from Google. Answers much faster than Qwen (see below), but was tested much less. |
| **C** | your choice | varies | A larger model, if your hardware allows (see below). |

**Qwen or Gemma?** In a small comparison on the development Mac (the same 12 code reviews on each model), Gemma needed
about 4-11 s per review and Qwen about 24-38 s, so Gemma is roughly three to four times faster. Both passed the automatic
checks (right verdict, right language, no leftovers) in 12 of 12 and 11 of 12 cases, and both sometimes give weak or wrong
advice, so neither is clearly better in quality; Qwen is simply the one the app was developed and tested on. Choose
Gemma if speed matters more, Qwen if you want the better-tested option.

**Option A (default).** Just pull it; nothing else to do:

```bash
ollama pull qwen3.5:9b
```

**Options B and C.** Pull the model, then tell the app to use it (this is the same for any model other than A):

```bash
ollama pull gemma4:e4b
```

1. Create your settings file if you do not have one yet: `cp .env.example .env.local` (Windows: `copy`).
2. In `.env.local` set the model name, for example `OLLAMA_MODEL=gemma4:e4b` (the template already has this line, set to Qwen).
3. Restart `npm run dev` (the file is read only at startup).

Gemma comes in several builds (sizes as listed on [ollama.com/library/gemma4/tags](https://ollama.com/library/gemma4/tags)). For an
8 GB GPU choose a file of about 6-6.6 GB: `gemma4:e4b-it-q4_K_M` (6.6 GB) or `gemma4:e4b-it-qat` (6.1 GB); the smaller
`gemma4:e2b-it-q4_K_M` (4.6 GB) leaves more room but is a weaker model. The plain `gemma4:e4b` tag may pull a bigger build
(9.5 GB on the Mac this was tried on), and `gemma4:12b` (7.2-8.0 GB) is too tight for 8 GB once the context is added.

To go back to Qwen, comment out or delete the `OLLAMA_MODEL` line (or set it to `qwen3.5:9b`) and restart. On an 8 GB GPU check with `ollama ps`
during a request that the model runs fully on the GPU; Gemma is larger than Qwen.

**More powerful models (option C).** If your hardware allows, a larger model usually follows the lesson format
better and makes fewer mistakes. It must support **tool calling** (the chat uses tools to run code and search the docs). The full list of such models is on [ollama.com/search?c=tools](https://ollama.com/search?c=tools) (the
"tools" tag). Popular examples that have it:

| Model | Command | Download size |
|---|---|---|
| Qwen3 14B | `ollama pull qwen3:14b` | 9.3 GB |
| Gemma 4 12B | `ollama pull gemma4:12b` | ~8 GB |
| gpt-oss 20B | `ollama pull gpt-oss:20b` | 14 GB |
| Gemma 4 26B | `ollama pull gemma4:26b` | 16-19 GB |
| Qwen3.5 27B | `ollama pull qwen3.5:27b` | 17-20 GB |
| Qwen3.8 27B | `ollama pull qwen3.8:27b` | 18 GB |
| Qwen3 32B | `ollama pull qwen3:32b` | 20 GB |

Sizes and the "tools" tag are as shown on each model's page at ollama.com/library in November 2026. As a rule of
thumb the GPU needs the download size plus a few GB for the context. A model that does not fit in VRAM still runs,
but part of it goes to the CPU and replies become many times slower. If `ollama ps` shows that, lower
`OLLAMA_NUM_CTX`. None of these have been tested with this app.

Finally, check that Ollama is running and sees your model: `ollama list` should show it without a connection error.
See also [Configuration](#configuration).

### 3. Install Python 3

```bash
sudo apt install python3 python3-venv python3-pip   # Debian/Ubuntu (python3-venv is a separate package)
sudo dnf install python3 python3-pip                # Fedora
brew install python3                                # macOS
```

On Windows the official installer provides `python`, not `python3`, which the app calls. The easiest fix is to run
the whole app inside [WSL](https://learn.microsoft.com/windows/wsl/install) and follow the Linux steps there.

### 4. Install dependencies

```bash
npm install
```

### 5. Sandbox (Linux)

Install bubblewrap so that code runs in a [sandbox](#security) (macOS needs nothing):

```bash
sudo apt install bubblewrap     # Debian/Ubuntu
sudo dnf install bubblewrap     # Fedora
```

### 6. Optional system packages

Only needed for the Tkinter and Pygame topics (Qt and Kivy are installed when a program first imports them):

```bash
sudo apt install python3-tk libsdl2-dev        # Debian/Ubuntu
sudo dnf install python3-tkinter SDL2-devel    # Fedora
brew install python-tk sdl2                    # macOS
```

If `python3 -c "import tkinter"` already works, you do not need the Tk package.

### 7. Run

```bash
npm run dev
```

Open http://localhost:3000.

The first start takes a few extra minutes. It creates a `.venv` with NumPy, Pandas, Django, PyTorch and the
other libraries used in the lessons, and unpacks the offline Python docs. Later starts are fast. If the
Python interpreter is upgraded later, the `.venv` is detected as broken and recreated automatically.

The app is reachable from this computer only. To use it from another device, see
[Study from a tablet or phone](#study-from-a-tablet-or-phone).

## Using the app

1. On the home page, create a student (pick a name and a lesson language) or choose an existing one. Opening a
   profile continues from where you stopped.
2. A lesson is a sequence of screens with a "Next" button: **theory** with examples you can run, **quizzes**
   and **coding exercises**. "Next" on a quiz or exercise unlocks after "Check". Exercises are run and then
   reviewed by the tutor.
3. A topic is split into several parts, and each part ends with a quiz and an exercise. A topic is marked
   completed when you reach the end of it ("Next" after the last step) and most of its parts are confirmed; it never
   closes while a step is still on your screen.
4. The first screen of a lesson appears as soon as it is ready, while the tutor keeps writing the rest.

### Buttons on the lesson page

| Button | Where | What it does |
|---|---|---|
| **💬 Chat** | bottom right | Ask the tutor anything about what is on screen. It sees the current step, your code and the last run, can run code and search the docs, and may offer a quiz. It starts fresh on each screen and never changes your progress. |
| **📋 All topics** | bottom left | The whole curriculum by category, with a progress bar per category and a percentage and status per topic. Click a topic to open it; a completed one opens as a revision. |
| **🌙 / ☀️ Theme** | bottom left corner, on every page | Switches between light and dark. The app follows your system setting until you choose; the choice is remembered in the browser. |
| **🖥 terminal** | top left, faint | A live log for the curious and for finding problems: requests to the model, its replies as they are written, code checks and errors. It has "Clear log", stays open after a reload, and the same log is written to `logs/app.log`. |

## Students and progress

**The progress database is an Excel file.** There is no database server: each student is one folder with one workbook,
`data/users/<name>/progress.xlsx`. The app reads it and writes to it while you study.

| Sheet | What it holds |
|---|---|
| `Topics`, `Libraries` | one row per topic: the curriculum (ID, category, title, prerequisites, docs link, priority) and your progress (status, score, attempts, scores per part, difficulties, the lesson plan) |
| `SessionLog` | a history of explained parts and checked exercises |
| `Meta` | the profile: lesson language, current topic and similar settings |

- **A new student** starts with a copy of the template `data/templates/master_topics.xlsx`.
- **Your files stay yours:** `data/users/` is ignored by git, so progress is never committed or published.
- **Backup or another computer:** copy the student's folder to the same place there. The browser only remembers which
  profile was chosen on this device.
- **Editing by hand** is supported: see [Skipping topics you already know](#skipping-topics-you-already-know).
- **Updates** of the curriculum are added to existing files at the next start; your progress is not overwritten.

## Study from a tablet or phone

Run the app on your most powerful computer (it does the model's work) and study from a tablet on the sofa. Both
devices must be on the same home network.

> Read [Security](#security) first: there is no login, so do this only on a network you trust.

1. On the computer start the app for the network:
   ```bash
   npm run dev:lan
   ```
2. Find the computer's address. The `Network:` line printed at startup usually shows it. Otherwise:

   | System | Command | What to take |
   |---|---|---|
   | macOS | `ipconfig getifaddr en0` (try `en1` if empty) | the address, e.g. `192.168.1.20`; also in System Settings → Wi-Fi → Details |
   | Linux | `hostname -I` | the first address |
   | Windows | `ipconfig` | "IPv4 Address" of the Wi-Fi or Ethernet adapter |

3. In the tablet's browser open `http://<address>:3000`, for example `http://192.168.1.20:3000`. Choose your profile:
   the progress is the same as on the computer, because it is stored there.

If the page does not load:

- **Firewall.** macOS: allow incoming connections for `node` when asked (or in System Settings → Network → Firewall).
  Fedora: `sudo firewall-cmd --add-port=3000/tcp --permanent && sudo firewall-cmd --reload`. Ubuntu:
  `sudo ufw allow 3000/tcp`.
- **Network.** Guest Wi-Fi often isolates devices from each other, and a VPN or corporate security software on either
  device can block local connections (the server runs and works on the computer itself, but the network address does
  not answer). A work computer may forbid this by policy.
- **WSL** is not reachable from the network by default: see Microsoft's guide to
  [WSL networking](https://learn.microsoft.com/windows/wsl/networking) (mirrored mode or port forwarding).

Good to know:

- Keep the computer awake while you study (on macOS: `caffeinate -i npm run dev:lan`).
- The address can change after the router restarts; reserve it in the router settings to keep a bookmark working.
- The code editor is made for a keyboard: typing code by touch is awkward, so a keyboard for the tablet helps.
- Code you run executes on the computer, so windows (Tkinter, Pygame) open there, not on the tablet.

## Configuration

Optional: without any configuration the app uses the defaults. To change something, create your own settings file:

1. In the project root, copy the template to a new file named `.env.local`:
   ```bash
   cp .env.example .env.local        # macOS / Linux
   copy .env.example .env.local      # Windows (cmd)
   ```
2. Open `.env.local` in any editor and change the values you need. `.env.example` explains the common settings: its
   active lines are good starting values, and the commented ones at the end are optional. The table below lists all.
3. Restart `npm run dev` — the file is read only at startup.

`.env.local` is your own file and is git-ignored, so it is never committed. `.env.example` is the committed template.

Example of an override in `.env.local`:

```
OLLAMA_MODEL=gemma4:e4b
```

| Variable | Default | Meaning |
|---|---|---|
| `OLLAMA_MODEL` | `qwen3.5:9b` | Model to use: `qwen3.5:9b` (default, main testing) or `gemma4:e4b`. Pull it first; it must support tool calling. |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Ollama server address. |
| `OLLAMA_THINK` | `false` | The model's reasoning mode. Slower and can cut replies off, so keep it off. |
| `OLLAMA_NUM_CTX` | `12288` | Context size in tokens. Lower it if you have little VRAM. |
| `OLLAMA_KEEP_ALIVE` | `10m` | How long the model stays in memory after the last request (`-1` = never unload). |
| `PYTHON_DOCS_DIR` / `PYTHON_DOCS_ZIP` | auto | Where the offline docs folder and archive are. |
| `PYTHON_ALLOW_NETWORK` | `false` | Lets Python code (yours and the model's) use the network. See [Security](#security). |
| `PYTHON_VENV_BASE` | `python3` | Interpreter used to create `.venv`. |
| `NEXT_PUBLIC_PREFETCH_ENABLED` | `false` | Generate upcoming lesson steps in the background. Helps on fast hardware, but competes with chat for the single Ollama slot. Restart after changing. |

### Performance tips

- Check that the model runs on the GPU: `ollama ps` should show most of the model in VRAM. A model that spills
  onto the CPU is the usual reason for slow replies.
- The first request after a pause also loads the model, which takes longer.

## Skipping topics you already know

Progress is stored in Excel, and that file is also where you can tell the tutor which topics to skip. Open
`data/users/<name>/progress.xlsx` (the topics are on the **Topics** and **Libraries** sheets) and set the **Status**
cell of a topic you know well to `completed`:

1. Stop the lesson you have open, or at least do not click anything in the app while you edit. Close the file in
   Excel before going back to the app, because the app writes to the same file.
2. Open `data/users/<name>/progress.xlsx` in Excel, LibreOffice or any spreadsheet program.
3. Find the topic by its **Category**, **Topic** and **Subtopic** columns. Use the filter on the header row if you
   like.
4. In the **Status** column pick `completed` from the drop-down list. The other values are `not_started`,
   `in_progress` and `needs_review`.
5. Optionally put a number from 0 to 100 into **Score** if you want it to show as a result.
6. Save the file (keep the `.xlsx` format) and close it.
7. Reload the app. The tutor now skips completed topics when it picks the next one, and topics that required them
   become available.

What you may type and do in the file (the app reads it forgivingly):
- **Status** can be written in any case and with spaces around it (`Completed`, ` done `); `done`, `known` and `skip` also
  mean "completed" (and `пройдено`, `завершено`, `знаю` in Russian). Written like that, the cell is rewritten as the
  standard `completed` the next time the app touches the topic. An unrecognised word is read as `not_started` and a
  note about it appears in the log (`logs/app.log`).
- **Score** and **Attempts** may be typed as plain numbers, as text (`80%`) or as formulas; an unreadable value counts as 0.
- You can sort and filter the sheets, add colours, change column widths and freeze the header: the app finds a topic by its
  ID wherever the row is, and keeps that formatting when it saves. A blank row is ignored.

A completed topic can be opened again from the "All topics" list at any time. This is a revision: it is taught from its
first part, nothing is written to your progress file, and after the last part you move on to the next unfinished topic.
To study a finished topic
again from nothing, set its status back to `not_started`: when you open it, its old confirmed parts and attempts are
cleared and it starts afresh (set `needs_review` instead if you only want it recommended for a repeat). You can mark many
topics in one go: select the cells and fill them down. The tutor itself marks a topic `completed` only when most of its
parts are confirmed, so a manual change never conflicts with it.

Do not change the **ID** column or the sheet names, and do not delete rows: the app finds topics by ID. Do not edit the file
while a lesson step is being written (the app saves progress when you answer): if both change the file at the same moment,
one of the two changes is lost.

### Your file and the master file

You can freely edit **your own** file, `data/users/<name>/progress.xlsx`: statuses, scores, notes and the like.

The master file, `data/templates/master_topics.xlsx`, is different: it is the curriculum shared by **all** students,
and every new profile is a copy of it. Change it only to fix errors or inaccuracies in the curriculum, or to add
topics that are missing — not to mark what you personally know. Personal choices belong in your own file. Edit the
curriculum through `scripts/curriculum-data.ts` and rebuild the master with `npm run generate:workbook`, so the change
is not lost the next time it is regenerated. Existing profiles receive new and changed topics automatically on the
next start.

## Offline Python docs

The repo contains `python-3.15-docs-html.zip`, which is unpacked on first start. To update the docs, put a
newer archive (for example `python-3.16-docs-html.zip` from python.org, "Download zipped HTML") in the project
root. The newest archive is used and old folders are removed on the next start. Without the docs the app reads
docs.python.org online.

## Curriculum

The topic list is in `scripts/curriculum-data.ts`. The Excel template is committed, and new profiles are copies
of it, so you do not need to generate anything. After editing the curriculum, rebuild the template with
`npm run generate:workbook`. Existing profiles are updated automatically at the next start.

## Security

The app runs Python code, including code the model wrote (it checks examples and answers in the background). It is
meant for one person on their own computer. **Do not expose it publicly.**

**Sandbox.** Code runs without access to your files or the network:

| System | Sandbox | Needed |
|---|---|---|
| macOS | Seatbelt (`sandbox-exec`) | built in |
| Linux, WSL | [bubblewrap](https://github.com/containers/bubblewrap) | the `bwrap` command: `sudo apt install bubblewrap` or `sudo dnf install bubblewrap` |

A program can read the Python installation, write to its own temporary folder and use localhost, but not the app's or
Ollama's ports. The server prints at startup whether the sandbox works. **Without it** the app does not run the model's
code (its examples and answers go unchecked), and code you run yourself has all your rights. The sandbox limits
damage; it is not a virtual machine, and on macOS the system's own files stay readable.

**Graphical programs and sound.** Code you start yourself may open windows (Matplotlib, Tkinter, Pygame, Qt, Kivy) on
the computer that runs the app; it still cannot use the clipboard or read your files. On macOS such a program talks to a
number of system services. On Linux it gets your graphical and sound session, which is weaker: through them a program
could watch other windows or record sound. The model's code that the app runs by itself never gets either: programs that
open a window are only checked for mistakes, not run.

To see what a program can and cannot do on your computer, run `npm run check:sandbox`.

**Network access for code** is off. Lessons about HTTP requests or scraping need it: set `PYTHON_ALLOW_NETWORK=true` in
`.env.local`. The code the model wrote then gets network access too.

**Packages.** Missing libraries of the lessons are installed automatically; any other package you install yourself.
Installing a package runs its author's code outside the sandbox.

**The model's web access** is limited to public web addresses: it cannot load pages from your computer or your network.

To report a vulnerability see [SECURITY.md](SECURITY.md).

**Your network.** The app listens on this computer only. To open it from a phone or another computer use
`npm run dev:lan` (see [Study from a tablet or phone](#study-from-a-tablet-or-phone)). There is no login: **everyone on that network can then use the app
and run code in the sandbox**, so do it only on a network you trust. Web sites open in your browser cannot call the app
([proxy.ts](proxy.ts)).

## Privacy

The model, your code, your progress and the chat stay on your computer. The app has no telemetry of its own. The
internet is used for:

- installing: npm and Python packages, the Ollama model, and the fonts fetched from Google Fonts by the server;
- the chat, when the model searches the web or reads a page: the search query goes to DuckDuckGo;
- documentation pages of third-party libraries (the Python docs are read from the local copy);
- code you run with `PYTHON_ALLOW_NETWORK=true`;
- Next.js's own anonymous telemetry. To switch it off: `npx next telemetry disable`.

## How the tutor works

**The agent** is a LangChain agent on a local Ollama model: [lib/langchain/agent.ts](lib/langchain/agent.ts) (the model
and the choice of tools; the teaching rules are in [prompts/system.ts](lib/langchain/prompts/system.ts)). Its tools are in
[lib/langchain/tools/](lib/langchain/tools/):

| Tool | File | What it does |
|---|---|---|
| `run_python` | `run-python-tool.ts` | run code locally |
| `web_search`, `fetch_url` | `web-tools.ts` | search and read docs (docs.python.org comes from the offline copy, `local-docs.ts`) |
| `quiz`, `exercise` | `lesson-block-tools.ts` | a quiz or exercise written as a tool call is inserted into the reply as a block |

**The model changes nothing.** It has no tool that writes progress, the session log or the curriculum: the application does
that itself, by fixed rules ([lib/mastery.ts](lib/mastery.ts)):

- Parts of a topic are marked as explained when a step is shown.
- A quiz is scored 1-10 by the share of right answers and confirms its part when more than half are right.
- An exercise is scored 1-10 by the share of the task's requirements that are met (a separate structured model call
  checks each one; the app computes the score) and confirms its part from 8. A program that does not run scores 1.
- The topic's score is the mean score of its parts.
- A topic can close when you reach its end ("Next" after the last step), every part is explained and **at least 80% of
  the parts are confirmed**. Before closing, the tutor looks at what went wrong and may send you back to a weak part.
- After extra practice half of the parts are enough, so nobody is stuck on one stubborn part for ever.

Because of this, a lesson step, a review and a "continue" step are written with no tools at all
([lib/chat/request.ts](lib/chat/request.ts)); only the free chat can run code and search the docs.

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
   ([lib/lesson/requests.ts](lib/lesson/requests.ts)); the server turns it into the real request text with
   [lib/langchain/prompts/](lib/langchain/prompts/).
2. **Classify** ([lib/chat/request.ts](lib/chat/request.ts)): step, review, chat or background; this decides the tools
   and which conversation thread is used.
3. **Build the message** the model sees ([lib/chat/user-content.ts](lib/chat/user-content.ts)): the screen, the student's code, the
   last run result, a docs excerpt.
4. **Run the agent** ([app/api/chat/route.ts](app/api/chat/route.ts)): the model may call tools and loops until it writes the
   answer. Identical requests share one run; a chat turn takes priority over background work
   ([lib/ollama-priority.ts](lib/ollama-priority.ts)).
5. **Read the stream** ([lib/chat/reply-stream.ts](lib/chat/reply-stream.ts)): tokens go to the page as they arrive and into the
   log; a model that starts repeating itself is stopped.
6. **Repair the reply** ([lib/chat/finish-reply.ts](lib/chat/finish-reply.ts)): a cut-off reply is discarded, a missing quiz
   or exercise is generated ([exercise-guard.ts](lib/langchain/exercise-guard.ts)).
7. **Save and count** ([lib/chat/persist.ts](lib/chat/persist.ts), [lib/chat/review-outcome.ts](lib/chat/review-outcome.ts)): covered parts of the topic, the session log and the lesson state; after an exercise review the app decides whether the exercise counts. The topic itself closes when you reach its end.
8. **The page shows it:** the reply is split into screens ([lib/lesson-blocks/](lib/lesson-blocks/)); the first screen appears
   while the rest is still being written.
9. **Background checks** ([lib/verify-lesson.ts](lib/verify-lesson.ts), `/api/verify-blocks`): examples are run and repaired,
   quiz answers are checked ([quiz-check.ts](lib/langchain/quiz-check.ts)), exercises must be solvable
   ([exercise-solvability.ts](lib/langchain/exercise-solvability.ts)). Theory is updated quietly if something was fixed; a quiz or
   exercise is shown only after these checks finish.

## Project structure

| I want to change or understand... | Look in |
|---|---|
| what the screens look like | [components/](components/) and [app/](app/) (the lesson page is [app/lesson/[topicId]/page.tsx](app/lesson/[topicId]/page.tsx)) |
| how the tutor teaches (rules, tone, format) | [lib/langchain/prompts/system.ts](lib/langchain/prompts/system.ts) |
| what the tutor can do (its tools) | [lib/langchain/tools/](lib/langchain/tools/) |
| the exact wording of everything sent to the model (system rules, review, next step, checks) | [lib/langchain/prompts/](lib/langchain/prompts/) |
| how one request to the model is processed | [lib/chat/](lib/chat/) and [app/api/chat/route.ts](app/api/chat/route.ts) |
| how a reply becomes lesson screens | [lib/lesson-blocks/](lib/lesson-blocks/) |
| quiz and example safety checks | [lib/verify-lesson.ts](lib/verify-lesson.ts), [lib/langchain/quiz-check.ts](lib/langchain/quiz-check.ts) |
| progress, topics, the Excel files | [lib/excel/](lib/excel/) and [scripts/curriculum-data.ts](scripts/curriculum-data.ts) |
| running your Python code | `lib/python-*.ts` |
| the model settings | [lib/ollama-config.ts](lib/ollama-config.ts) and `.env.local` |
| why something is built this way | [docs/DECISIONS.md](docs/DECISIONS.md) |

<details>
<summary><b>Show the full file tree</b></summary>

```
app/                              Next.js: pages and the server API
  page.tsx                          home page: choose or create a student
  lesson/[topicId]/page.tsx         the lesson page: shows steps one at a time, asks the tutor for the next one
  layout.tsx, globals.css           page shell, theme colours and shared styles
  api/                              server endpoints (each folder has a route.ts)
    chat/                             THE tutor endpoint: lesson steps, reviews, chat (streams the reply)
    verify-blocks/, verify-markdown/  background checks and repairs of a reply (examples run, quiz answers)
    run-python/, py-session/*         running student code: one-shot, and interactive (for input())
    check-code/, check-syntax/        "does this code run / compile" for the checks
    progress/, users/                 student profiles and progress (read/write the Excel files)
    topic-plan/, topic-header/        a topic's step plan; its translated title
    lesson-state/, prefetch-next/     saved lesson steps (survive F5); optional background generation
    sample-inputs/                    typical input() values for an exercise
    model-status/                     is the model loaded in Ollama
    logs/{stream,client,clear}/       the live activity log shown in the "terminal" panel

components/                       the UI (React)
  lesson/LessonStep.tsx             one lesson screen: theory, quiz or exercise, and the "Next" button
  lesson/LessonChrome.tsx           floating buttons and the side panels (terminal, all topics, chat)
  LessonContent.tsx                 renders the tutor's markdown, with run buttons on code
  QuizBlock.tsx, Quiz.tsx           quiz cards and their checking
  InlineCode.tsx                    `code` fragments inside quiz sentences
  ExerciseBlock.tsx                 an exercise: editor, run, check, review, "suggest a solution"
  CodeEditor.tsx                    the code editor (Monaco)
  Console.tsx, InteractiveConsole.tsx   program output; the interactive console for input()
  RunnableCodeBlock.tsx             a runnable code example inside a lesson
  ChatPanel.tsx                     the free chat with the tutor
  TerminalPanel.tsx                 the live log of model and tool activity
  TopicTree.tsx                     the "all topics" list with statuses
  Drawer.tsx, Spinner.tsx, ThemeToggle.tsx   small shared pieces
hooks/                            lesson-page logic: useLessonSession (profile, topic, language),
                                  useLessonPrefetch (background generation), useModelStatus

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
  review-stream.ts                  the structured code review, shown while it is being written
  exercise-facts.ts                 facts about a solution that code establishes better than the model
  topic-assessment.ts               at the end of a topic: which weak parts to go back to
  quiz-check.ts, quiz-recovery.ts   quiz safety nets: wrong answers, missing code, quizzes written as plain text
  quiz-leak.ts                      finds questions that give away the answer or call an undefined function
  exercise-guard.ts                 writes a missing exercise or quiz; prepares data an exercise relies on
  exercise-solvability.ts           checks that an exercise can really be solved as written
  example-consistency.ts            checks that a code example shows what the text next to it explains
  code-repair.ts, output-sync.ts    fixes examples that do not run; makes output comments match the real output
  sample-inputs.ts                  typical input() values for running exercises
lib/chat/                         how one /api/chat request is processed
  request.ts                        what kind of request it is (step, review, chat) and which tools it gets
  user-content.ts                   the full message the model sees (screen, code, docs excerpt)
  reply-stream.ts, finish-reply.ts  reading the model's stream; repairing the reply (missing quiz/exercise, cut off)
  persist.ts, repetition.ts         saving a reply; stopping a model that loops
  review-outcome.ts                 records the result of an exercise review
  shared-response.ts, types.ts      sharing one run between identical requests; request types
lib/lesson-blocks/                turns the tutor's reply into screens (theory / quiz / exercise)
  parse.ts and the files beside it   splitting, JSON repair, cleaning, ordering; preview.ts shows the first step early
lib/lesson/                       lesson-page helpers: requests.ts (calls to the server), restore.ts, start-message.ts
lib/verify-lesson.ts              the checks run on a reply after it is shown (examples, quizzes, exercises)

lib/excel/                        the database
  schema.ts                         columns and sheets of a student's file
  cells.ts                          forgiving readers for hand-edited cells
  progress/                         reading and updating progress, the completion gate, coverage, session log
  migration/                        brings existing files up to date at startup (new topics, columns, renumbering)
  topic-selection.ts, users.ts, io.ts   choosing the next topic; profiles; safe file writing
lib/python-runner.ts, python-session.ts   running student code (one-shot / interactive)
lib/python-isolation.ts           the sandbox: no personal files, no network
lib/python-static-check.ts        finds mistakes in programs that cannot be run in the background (windows)
lib/python-sandbox.ts             resource limits for running code
lib/python-env.ts, python-venv-setup.ts, python-packages.ts   the .venv, its setup, auto-installing imports
lib/python-syntax.ts, check-code.ts   syntax and run checks
lib/ollama-status.ts              is Ollama running and the model installed
lib/ollama-config.ts, ollama-priority.ts   model settings; chat turns take priority over background work
lib/mastery.ts                    the numbers: scores and when a topic is learned
lib/shared-state.ts               the server's in-memory state, one copy for all routes
lib/lesson-state.ts, topic-coverage.ts     saved lesson steps; which parts of a topic were covered
lib/stream-chat.ts, chat-markers.ts, chat-inflight.ts, reasoning-salvage.ts   streaming helpers and reply recovery
lib/activity-log.ts, client-log.ts   the activity log (memory + logs/app.log) and sending browser events to it
lib/i18n.ts, topic-i18n.ts        interface texts in three languages; translated topic titles
lib/utils/                        small shared helpers (markdown cleanup, text, storage, progress API, Python output,
                                  recognising programs that open a window)

scripts/                          curriculum-data.ts (the topic list), generate-workbook.ts (builds the template),
                                  check-sandbox.ts, copy-editor.mjs (serves the code editor from the app)
data/                             templates/master_topics.xlsx and users/<name>/progress.xlsx
docs/DECISIONS.md                 why things are built the way they are
proxy.ts                          lets only the app's own pages call the API
instrumentation.ts                startup: creates .venv, unpacks the docs, migrates profiles
```

</details>

## Development

```bash
npm run check           # lint + formatting + import order (Biome)
npm run fix             # apply safe fixes
npx tsc --noEmit        # type check
npm run check:sandbox   # what code run by the app can and cannot do here
```

## Author

Andrei Valuyev

## License

The code is licensed under the [Apache License 2.0](LICENSE).

The repository also includes the official Python documentation (`python-3.15-docs-html.zip`), unmodified.
It is not covered by the license above: Copyright © 2001 Python Software Foundation, distributed under the
[PSF License Version 2](https://docs.python.org/3/license.html) (code examples in it are also available under
the Zero-Clause BSD license). See [NOTICE](NOTICE).
