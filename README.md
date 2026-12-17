# Python Teacher

**An offline Python tutor that runs on your own computer.** After the setup it needs no internet, no account, no API key and no
subscription, and it has no telemetry: your code and your progress stay with you.

It explains a topic in small steps, lets you run every example, asks questions, gives you tasks and reviews your code. The teacher is a
local model in [Ollama](https://ollama.com).

![A lesson on decorators, a quiz, a task with a mistake, the tutor's review, the chat and an experiment](docs/screenshots/demo.gif)

*Real lessons written by Gemma 12B on a laptop with an 8 GB graphics card. Only the waiting is cut.*

**[What it can do](#what-it-can-do)** · **[Quick start](#quick-start)** · **[Which model](#which-model-for-which-computer)** ·
**[Good to know](#good-to-know)** · **[User guide](#user-guide)** · **[Installation](#installation-step-by-step)**

## What it can do

### Teach Python, from the basics to PyTorch

155 topics in 30 categories: the language itself, then NumPy, Pandas, Matplotlib, Django, FastAPI, PyTorch and more. You can run and
change every example.

| A step of theory | A quiz (in the dark theme) |
|---|---|
| ![A lesson on selecting data in Pandas](docs/screenshots/theory.png) | ![A checked question about a decorator with an argument](docs/screenshots/quiz.png) |

### Review your code

This program runs without an error and still does the wrong thing. The tutor sees why and shows how to fix it.

<p align="center"><img src="docs/screenshots/review.png" width="720" alt="The tutor explains that two calls create two separate generators, and shows the fix"></p>

### Answer your questions

The chat sees the lesson and the code in your editor, so you can simply ask "why is it 27, 54, 81?" It explains your own
program step by step and shows the fix, which you can run right there.

![The chat explains why the gradient grows in the student's PyTorch loop, and shows the corrected code](docs/screenshots/chat.png)

### Give you a place to experiment

Got an idea in the middle of a lesson? Open an experiment: a small editor with files, a console and a chat that writes and fixes code
for you. It shows what it changed, and one click undoes it.

![An experiment: two files, the running program, and the chat with the change it made](docs/screenshots/experiments.png)

### Keep up with you

| Your progress | Any device, three languages | What the model is doing |
|---|---|---|
| ![The list of topics with their statuses](docs/screenshots/topics.png) | ![A lesson about PyTorch tensors on a tablet](docs/screenshots/tablet.png) | ![The live log of the model's work](docs/screenshots/terminal.png) |
| Every topic with its status. Go back to any of them. | Lessons in English, Spanish or Russian, also [on a tablet](#study-from-a-tablet-or-phone) in your home network. | A live log, for the curious. |

Progress is an ordinary Excel file, one per student. Open it, see what was difficult, mark the topics you already know.

![The progress file: topics, statuses, scores and notes about mistakes](docs/screenshots/excel.png)

## Quick start

You need macOS or Linux, [Node.js](https://nodejs.org) 20.19+,
Python 3, git and a recent [Ollama](https://ollama.com/download). On Linux also install `bubblewrap`, the [sandbox](SECURITY.md) for the code.

```bash
git clone https://github.com/AnVa/python-teacher.git
cd python-teacher
npm install
ollama pull gemma4:12b-it-qat    # the model, 7.2 GB
npm run start
```

**Tested only on macOS and Fedora Linux.** Other Linux distributions should work, but nobody has checked them yet. Windows is **not tested**: the
app does not support it directly, and the way to try is [WSL](https://learn.microsoft.com/windows/wsl/install). If you run it on another system,
please [tell us](https://github.com/AnVa/python-teacher/issues) how it went.

Open http://localhost:3000, type a name, choose a language and start. The first start takes a few extra minutes: the app prepares
Python with the libraries for the lessons.

**A graphics card with 8 GB?** Run one more command, see [below](#8-gb-graphics-card). Something is missing or does not work? The
[step by step guide](#installation-step-by-step) has the commands for every system.

## Which model for which computer

| Your computer | Model |
|---|---|
| Graphics card with 6 GB, or no graphics card (slow: minutes per reply) | `gemma4:e4b` |
| **Graphics card with 8 GB** | `gemma4:12b-it-qat` and [the script](#8-gb-graphics-card) |
| Graphics card with 12 GB, or a Mac (Apple Silicon) with 16 GB | `gemma4:12b-it-qat`, nothing to set up |
| 16 GB of video memory and more, or a Mac with 32 GB and more | see [powerful computers](#powerful-computers) |

### 8 GB graphics card

Gemma 12B fits, but only just, and Ollama does not believe it: it leaves a part of the model on the processor, which is slow. This script
puts all of it on the graphics card, checks that it works and sets up the app:

```bash
ollama pull gemma4:12b-it-qat
./scripts/setup-gemma-12b.sh
npm run start
```

Close games and other programs that use the graphics card first. If the model does not start, [these two Ollama
settings](docs/MODELS.md#gemma-12b-on-an-8-gb-gpu) free some memory.

A lesson step takes about 30 seconds and appears as it is written, so you can read along. **Want it three times faster?** Take the smaller model. It
makes more mistakes: in our test it judged 68 of 74 solutions correctly, Gemma 12B all 74.

```bash
ollama pull gemma4:e4b
cp .env.example .env.local       # then set OLLAMA_MODEL=gemma4:e4b in it
```

### Powerful computers

With memory to spare, copy `.env.example` to `.env.local` and try:

```bash
NEXT_PUBLIC_PREFETCH_ENABLED=true   # prepares the next steps while you read
OLLAMA_KEEP_ALIVE=-1                # keeps the model loaded
OLLAMA_NUM_CTX=32768                # longer memory; lower it if the model no longer fits
OLLAMA_MODEL=gemma4:26b             # a larger model, see the table
```

| Memory | Worth trying | Download |
|---|---|---|
| 16 GB | `gemma4:12b-it-q8_0`, the same model with less compression | 13 GB |
| 24 GB | `gemma4:26b` or `qwen3.8:27b` | 16-19 GB |
| 48 GB | `qwen4:35b-a3b-q4_K_M` | 37 GB |
| 96 GB and more | `gpt-oss:120b` | 65 GB |

We have not tested these larger models with the app. If you do, tell us how it went. More options and all our measurements are in
[docs/MODELS.md](docs/MODELS.md).

## User guide

Click a line to open it.

<details>
<summary><b>How a lesson works</b></summary>

1. On the home page, create a student (pick a name and a lesson language) or choose an existing one. Opening a
   profile continues from where you stopped.

   <img src="docs/screenshots/create-profile.png" width="420" alt="Creating a student: a name and the language of the lessons">

2. A lesson is a sequence of screens with a "Next" button: **theory** with examples you can run, **quizzes**
   and **coding exercises**. "Next" on a quiz or exercise unlocks after "Check". Exercises are run and then
   reviewed by the tutor.
3. A topic is split into several parts, and each part ends with a quiz and an exercise. A topic is marked
   completed when you reach the end of it ("Next" after the last step) and most of its parts are confirmed; it never
   closes while a step is still on your screen.
4. A lesson appears paragraph by paragraph while the tutor writes it, so you can start reading at once.

</details>

<details>
<summary><b>Buttons on the lesson page</b></summary>

| Button | Where | What it does |
|---|---|---|
| **💬 Chat** | bottom right | Ask the tutor anything about what is on screen. It sees the current step, your code and the last run, can run code and search the docs, and may offer a quiz. It starts fresh on each screen and never changes your progress. |
| **📋 All topics** | bottom left | The whole curriculum by category, with a progress bar per category and a percentage and status per topic. Click a topic to open it; a completed one opens as a revision. |
| **🧪 Experiments** | bottom left | A sandbox for your own ideas: see [Experiments](#user-guide). |
| **🌙 / ☀️ Theme** | bottom left corner, on every page | Switches between light and dark. The app follows your system setting until you choose; the choice is remembered in the browser. |
| **🖥 terminal** | top left, faint | A live log for the curious and for finding problems: requests to the model, its replies as they are written, code checks and errors. It has "Clear log", stays open after a reload, and the same log is written to `logs/app.log`. |

The chat and the terminal can be resized: drag the edge of the panel next to the lesson (or focus it and press the left and right arrow keys). The width is remembered in the browser; until you change it, the default widths are used.

</details>

<details>
<summary><b>Experiments: files, console and chat</b></summary>

Got an idea during a lesson? **🧪 Experiments** asks for the name of a new experiment, or lets you open or delete a past one. It opens a small code
editor over the lesson:

- **Left:** the files. Create, rename and delete files and folders; scripts can import each other.
- **Middle:** the code (saved automatically) and the program's output, where you also type what `input()` asks for. **▶ Run** (`Ctrl+Enter`) starts the open script, or
  `main.py` while another kind of file is open. Syntax errors, and the line where the last run failed, are underlined.
  After a failed run, **Explain the error** and **Fix the error** ask the chat with one click.
- **Right:** a chat that sees your files and the last run. Ask for advice, or tell it what to do: "there is an error in the code, fix it", "write a
  function that...". **It changes the files at once**, shows what it changed and has an **Undo** button. A file you edited while it was answering is
  not overwritten: you decide with **Apply**.

Drag the borders to resize the panels, and hide the files or the chat with the buttons at the top. The editor has the usual shortcuts: `Ctrl+F` find, `Ctrl+H` replace,
`Ctrl+/` comment, `F1` all commands. **—** minimizes the window (a running program and the chat go on), **✕** closes it.

Experiments are ordinary folders, `data/users/<name>/experiments/<experiment>/`. They run in the same [sandbox](SECURITY.md) as the lessons and do not
count towards your progress.

</details>

### The progress file

Each student is one folder with an Excel workbook. You can open it and edit it.

<details>
<summary><b>What is in the file</b></summary>

**The progress database is an Excel file.** There is no database server: each student is one folder with a workbook (and their [experiments](#user-guide)),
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
- **Editing by hand** is supported: see [Skipping topics you already know](#the-progress-file).
- **Updates** of the curriculum are added to existing files at the next start; your progress is not overwritten.

</details>

<details>
<summary><b>Skip topics you already know, or study one again</b></summary>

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

</details>

<details>
<summary><b>Change the curriculum for all students</b></summary>

You can freely edit **your own** file, `data/users/<name>/progress.xlsx`: statuses, scores, notes and the like.

The master file, `data/templates/master_topics.xlsx`, is different: it is the curriculum shared by **all** students,
and every new profile is a copy of it. Change it only to fix errors or inaccuracies in the curriculum, or to add
topics that are missing — not to mark what you personally know. Personal choices belong in your own file. Edit the
curriculum through `scripts/curriculum-data.ts` and rebuild the master with `npm run generate:workbook`, so the change
is not lost the next time it is regenerated. Existing profiles receive new and changed topics automatically on the
next start.

The topic list is in `scripts/curriculum-data.ts`. The Excel template is committed, and new profiles are copies
of it, so you do not need to generate anything. After editing the curriculum, rebuild the template with
`npm run generate:workbook`. Existing profiles are updated automatically at the next start.

</details>

<details>
<summary><b>Update the offline Python docs</b></summary>

The repo contains `python-3.15-docs-html.zip`, which is unpacked on first start. To update the docs, put a
newer archive (for example `python-3.16-docs-html.zip` from python.org, "Download zipped HTML") in the project
root. The newest archive is used and old folders are removed on the next start. Without the docs the app reads
docs.python.org online.

</details>

### Study from a tablet or phone

The app runs on your computer, and any device in your home network can open it with `npm run start:lan`.

<details>
<summary><b>How to connect, and what to do when the page does not load</b></summary>

Run the app on your most powerful computer (it does the model's work) and study from a tablet on the sofa. Both
devices must be on the same home network.

> Read [Security](SECURITY.md) first: there is no login, so do this only on a network you trust.

1. On the computer start the app for the network:
   ```bash
   npm run start:lan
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

- Keep the computer awake while you study (on macOS: `caffeinate -i npm run start:lan`).
- The address can change after the router restarts; reserve it in the router settings to keep a bookmark working.
- The code editor is made for a keyboard: typing code by touch is awkward, so a keyboard for the tablet helps.
- Code you run executes on the computer, so windows (Tkinter, Pygame) open there, not on the tablet.

</details>

## Installation step by step

For when the [quick start](#quick-start) is too quick.

<details>
<summary><b>1. git and Node.js</b></summary>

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

Check `node --version` (20.19 or newer). If it is missing or too old:

- **macOS:** `brew install node`
- **Fedora:** `sudo dnf install nodejs`
- **Debian/Ubuntu:** the `apt` version is usually too old. Use NodeSource:
  ```bash
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt install -y nodejs
  ```
- **Any Linux without `sudo`, or to keep several versions:** [nvm](https://github.com/nvm-sh/nvm), then
  `nvm install 22`
- **Windows (not tested):** install it inside [WSL](https://learn.microsoft.com/windows/wsl/install), as on Debian/Ubuntu

</details>

<details>
<summary><b>2. Ollama and the model</b></summary>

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

Then download **one** model. `ollama pull gemma4:12b-it-qat` suits most computers; the table in the
[README](#which-model-for-which-computer) says what to take for yours. With a graphics card of 8 GB also run
[the setup script](docs/MODELS.md#gemma-12b-on-an-8-gb-gpu).

**To use another model:**

1. Download it, for example `ollama pull gemma4:e4b`. It must support tool calling.
2. Create your settings file if you do not have one yet: `cp .env.example .env.local`.
3. Set the name in `.env.local`, for example `OLLAMA_MODEL=gemma4:e4b`, and restart the app.

Finally, check that Ollama is running and sees your model: `ollama list` should show it without a connection error.
See also [Configuration](#settings).

</details>

<details>
<summary><b>3. Python 3</b></summary>

```bash
sudo apt install python3 python3-venv python3-pip   # Debian/Ubuntu (python3-venv is a separate package)
sudo dnf install python3 python3-pip                # Fedora
brew install python3                                # macOS
```

On Windows (not tested) run the whole app inside [WSL](https://learn.microsoft.com/windows/wsl/install) and follow the Linux steps there.

</details>

<details>
<summary><b>4. The sandbox (Linux only)</b></summary>

Install bubblewrap so that code runs in a [sandbox](SECURITY.md) (macOS needs nothing):

```bash
sudo apt install bubblewrap     # Debian/Ubuntu
sudo dnf install bubblewrap     # Fedora
```

</details>

<details>
<summary><b>5. Optional: packages for the Tkinter and Pygame topics</b></summary>

Only needed for the Tkinter and Pygame topics (Qt and Kivy are installed when a program first imports them):

```bash
sudo apt install python3-tk libsdl2-dev        # Debian/Ubuntu
sudo dnf install python3-tkinter SDL2-devel    # Fedora
brew install python-tk sdl2                    # macOS
```

If `python3 -c "import tkinter"` already works, you do not need the Tk package.

</details>

<details>
<summary><b>6. Start, stop and update the app</b></summary>

First install the dependencies with `npm install`.

```bash
npm run start
```

Open http://localhost:3000.

| Command | For whom |
|---|---|
| `npm run start` | **To study:** the app as it is. It builds itself when needed (the first time, after an update or a change in `.env.local`; about 10 seconds), so pages open fast. |
| `npm run dev` | **To change the app:** every edit of the code shows up in the browser at once, but pages open slower the first time. See [Development](#development). |

Run one of them at a time: both use port 3000 and the same progress files.

**To stop the app,** press `Ctrl+C` in the terminal where it runs (on a Mac too: `Ctrl`, not `Cmd`). It ends within a second or two.
Closing the browser tab does not stop it. Your progress is saved as you study, and the same command starts the app again.

If that terminal is closed and the app still runs (the next start says that port 3000 is in use), stop it with `kill $(lsof -ti tcp:3000 -sTCP:LISTEN)`
on macOS and Linux. The model leaves the memory by itself 10 minutes after the last request; to free it at once, use `ollama stop <name>` with
the name from `ollama ps`.

**Updates.** When it starts, the app asks its git repository on GitHub for a newer version. If there is one, an **Update** button appears at the top
right: it downloads the new version, installs its packages if they changed and asks you to restart the app. Your progress and settings are not touched.
The button is for a copy made with `git clone` and without commits of its own; by hand the same is `git pull && npm install`.

The first start takes a few extra minutes. It creates a `.venv` with NumPy, Pandas, Django, PyTorch and the
other libraries used in the lessons, and unpacks the offline Python docs. Later starts are fast. If the
Python interpreter is upgraded later, the `.venv` is detected as broken and recreated automatically.

The app is reachable from this computer only. To use it from another device, see
[Study from a tablet or phone](#study-from-a-tablet-or-phone).

</details>

### Settings

Without any settings the app uses good defaults.

<details>
<summary><b>All settings (<code>.env.local</code>)</b></summary>

Optional: without any configuration the app uses the defaults. To change something, create your own settings file:

1. In the project root, copy the template to a new file named `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Open `.env.local` in any editor and change the values you need. `.env.example` explains the common settings: its
   active lines are good starting values, and the commented ones at the end are optional. The table below lists all.
3. Restart the app: the file is read only at startup.

`.env.local` is your own file and is git-ignored, so it is never committed. `.env.example` is the committed template.

Example of an override in `.env.local`:

```
OLLAMA_MODEL=gemma4:e4b
```

| Variable | Default | Meaning |
|---|---|---|
| `OLLAMA_MODEL` | `gemma4:12b-it-qat` | Model to use, see [Choose a model](#which-model-for-which-computer). Pull it first; it must support tool calling. |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Ollama server address. |
| `OLLAMA_THINK` | `false` | The model's reasoning ("thinking") mode for lesson steps and the chat. Much slower and without a gain in our tests, so keep it off; see [Thinking mode](docs/MODELS.md#thinking-reasoning-mode). |
| `OLLAMA_NUM_CTX` | `12288` | Context size in tokens. Lower it if you have little VRAM. |
| `OLLAMA_KEEP_ALIVE` | `10m` | How long the model stays in memory after the last request (`-1` = never unload). |
| `PYTHON_DOCS_DIR` / `PYTHON_DOCS_ZIP` | auto | Where the offline docs folder and archive are. |
| `PYTHON_ALLOW_NETWORK` | `false` | Lets Python code (yours and the model's) use the network. See [Security](SECURITY.md). |
| `PYTHON_VENV_BASE` | `python3` | Interpreter used to create `.venv`. |
| `NEXT_PUBLIC_PREFETCH_ENABLED` | `false` | Generate upcoming lesson steps in the background. Helps on fast hardware, but competes with chat for the single Ollama slot. Restart after changing. |

</details>

<details>
<summary><b>The replies are slow</b></summary>

- Check that the model runs on the GPU: `ollama ps` should show most of the model in VRAM. A model that spills
  onto the CPU is the usual reason for slow replies. A few layers on the CPU may not show there (see
  [Gemma 12B on an 8 GB GPU](docs/MODELS.md#gemma-12b-on-an-8-gb-gpu)): look for `offloaded N/N layers` in Ollama's log.
- The first request after a pause also loads the model, which takes longer.

</details>

## Good to know

- **The tutor makes mistakes.** It is a small model. The app runs its examples and checks its questions, but the text can still be
  wrong. When in doubt, look in the official docs. Children should study with an adult nearby.
- **Code runs in a sandbox** without access to your files and the internet. The app is for you and the people you trust at home: it
  has no login, so never open it to the internet. More in [SECURITY.md](SECURITY.md).
- **Works offline.** The internet is needed for the setup and updates. When there is a connection, the app also checks GitHub for a new
  version, and the chat can search the web through DuckDuckGo. Without one, lessons, code, reviews and the chat work as usual.
- **No telemetry.** The app collects nothing, and the anonymous telemetry of Next.js, which it is built with, is switched off.
- **Updates:** when there is a new version, an Update button appears at the top right. Your progress is kept.

## More to read

- [Models](docs/MODELS.md): what we measured and what else you can try
- [Architecture](docs/ARCHITECTURE.md) and [decisions](docs/DECISIONS.md): how it works and why

## Development

Built with Next.js, TypeScript and LangChain.js. Bug reports, ideas and pull requests are welcome.

```bash
npm run dev             # reloads the page when you change the code
npm test                # no Ollama or network needed
npm run check           # lint and formatting
npx tsc --noEmit        # types
npm run check:sandbox   # what a program can and cannot do on your computer
```

## License

[Apache License 2.0](LICENSE) © Andrei Valuyev. The repository includes the official Python documentation, which has its own
license, see [NOTICE](NOTICE).
