# Security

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

**Your network.** The app listens on this computer only. To open it from a phone or another computer use
`npm run start:lan` (see [Study from a tablet or phone](README.md#study-from-a-tablet-or-phone)). There is no login: **everyone on that network can then use the app
and run code in the sandbox, and read, change or delete the experiments of every student**, so do it only on a network you trust (the terminal reminds you in red). Web sites open in your browser cannot call the app
([proxy.ts](proxy.ts)).

## Privacy

The model, your code, your progress and the chat stay on your computer. The app has no telemetry, and
the anonymous telemetry of Next.js is switched off in the `npm run` scripts. Lessons work without internet. It is used for:

- the check for a new version of the app at startup: it contacts GitHub, as `git fetch` does, and sends nothing about you;
- installing: npm and Python packages and the Ollama model;
- the chat, when the model searches the web or reads a page: the search query goes to DuckDuckGo;
- documentation pages of third-party libraries (the Python docs are read from the local copy);
- code you run with `PYTHON_ALLOW_NETWORK=true`.

## Reporting a vulnerability

Please do not open a public issue. Use **Report a vulnerability** on the repository's **Security** tab (GitHub private
vulnerability reporting). Describe the steps to reproduce and your operating system.
