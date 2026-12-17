# Models: measurements and alternatives

How the default model was chosen, what else can be used, and what was measured. To just install a model, see
[the README](../README.md#which-model-for-which-computer).

## Gemma 12B or Gemma E4B

Measured on 16 December 2026 with the app's current prompts, on an RTX 3070 Ti laptop with 8 GB, one run per model:

| | Gemma 12B `gemma4:12b-it-qat` (default) | Gemma E4B `gemma4:e4b` |
|---|---|---|
| Solutions judged correctly (of 74) | **74** | 68 |
| Quiz questions answered correctly (of 42) | **41** | 36 |
| Lesson steps without a defect in the raw reply (of 24) | 16 | 18 |
| ... broken quizzes, wrong marked answers, examples that do not run | **1** | 5 |
| ... solution left in the exercise's starter code (the app removes it) | 6 | 0 |
| Time to write a lesson step | 31 s | **10 s** |
| Time to judge a solution | 10 s | **1-4 s** |
| Time to check one quiz question (in the background) | 7.7 s | **about 3 s** |

Gemma 12B is the default because a wrong verdict or a wrong quiz answer teaches the student something false, while a longer wait
does not. Choose Gemma E4B if speed matters more or memory is short.

- **The times of Gemma 12B are for a hot laptop:** during the long run the graphics card reached 88 °C and slowed itself down to about 510 MHz. After it
  had cooled down, the same model wrote 41 tokens per second.
- **Limits of the test:** small sets, one run, prompts tuned on Gemma E4B. Lesson steps were checked in Russian and English only, and whether the
  explanations are good was not graded.

## Gemma 12B on an 8 GB GPU

**The problem:** on a card with 8 GB, Ollama decides by itself that the model does not fit and leaves 5 of its 49 layers to the processor (CPU),
which slows down every reply. In fact all 49 layers fit if the context is limited to 8192 tokens.

**What the script does:** `scripts/setup-gemma-12b.sh` makes a variant of the model, `gemma4-12b-fullgpu`, with the instruction to put all layers on the GPU,
checks that it starts, and selects it for the app. In our test this gave 25-28 tokens per second instead of 22. It does not change the model's
answers or download anything.

**Who needs it:** only owners of a graphics card with 8 GB. With more video memory, or on an Apple Silicon Mac, use `gemma4:12b-it-qat` as it is.

1. Download the model: `ollama pull gemma4:12b-it-qat`
2. Let the Ollama server use less memory for the context (it was measured with these settings). On Linux run `sudo systemctl edit ollama`, add
   the lines below, save, and run `sudo systemctl restart ollama`. On Windows set the same two names as environment variables and restart Ollama.
   ```ini
   [Service]
   Environment="OLLAMA_FLASH_ATTENTION=1"
   Environment="OLLAMA_KV_CACHE_TYPE=q8_0"
   ```
3. Free the video memory: stop other loaded models (`ollama ps`, then `ollama stop <name>`) and close programs that use the GPU.
4. Run the script from the project folder, then restart the app:
   ```bash
   ./scripts/setup-gemma-12b.sh
   ```

If the variant starts, the script writes `OLLAMA_MODEL=gemma4-12b-fullgpu` and `OLLAMA_NUM_CTX=8192` into `.env.local` (your previous
file is kept as `.env.local.backup`); if it does not, your settings stay as they were. To do the same by hand:

```bash
printf 'FROM gemma4:12b-it-qat\nPARAMETER num_gpu 49\n' > Modelfile
ollama create gemma4-12b-fullgpu -f Modelfile
```

and put the two lines into `.env.local` yourself.

- **Little memory is left:** about 190 MiB. If the model fails to load, close other programs that use the GPU and check the Ollama
  settings from step 2.
- **How to see where the layers are:** `ollama ps` shows "1%/99% CPU/GPU" even when 5 layers are on the CPU. Look in Ollama's log
  for `offloaded 49/49 layers` (on Linux: `journalctl -u ollama`).

## Gemma E4B, Qwen and MiMo

Measured in early December 2026, with the prompts of that time (RTX 3070 Ti laptop, context 8192, temperature 0, one run per model). The
models got the app's own prompts for its helper calls, on two sets of topics: basic ones and advanced ones (descriptors,
metaclasses, MRO, asyncio, closures, generators). `mimo-v2.6:9b-q4_K_M` (6.6 GB, Xiaomi's model built on Qwen3.5-9B)
was included too. All three fit entirely on the GPU.

| | Qwen `qwen3.5:9b` | Gemma `gemma4:e4b` | MiMo `mimo-v2.6` |
|---|---|---|---|
| Judging solutions of tasks (right of 30) | 27 | 27 | 26 |
| Finding the right quiz options (right of 28) | 17 | 19 | **21** |
| Broken or ambiguous questions in quizzes it wrote | 10 of 17 (59%) | **5 of 30 (17%)** | 14 of 31 (45%) |
| Time to judge a solution, median (basic / advanced) | 5.9 / 9.0 s | **1.2 / 2.1 s** | 5.5 / 7.8 s |
| Time to write a quiz, median (basic / advanced) | 8.4 / 8.8 s | **3.9 / 4.7 s** | 13.6 / 15.1 s |

- **No model is reliable.** All of them accepted some wrong solutions, mostly ones whose output looked right, and all
  failed on quiz questions that have no correct option.
- **Gemma E4B did best of the three** in this test: as good at judging tasks, much faster and with far fewer broken quizzes,
  partly because its questions were simpler and more theoretical.
- **Limits of the test:** small sets, graded by one reviewer (blind to the model only for the advanced set). The quizzes
  are the raw replies to the app's fallback quiz prompt, before the app's own checks. Whole lessons, the chat with its
  tools and the Spanish and Russian languages were not compared, so this comparison says little about them.

## Video memory

Read with `nvidia-smi` while the model worked, with a context of 8192, on the card with 8 GB (8192 MiB):

| Model | Video memory in use | On an 8 GB GPU |
|---|---|---|
| `gemma4:e4b` | about 4.7 GiB | fits entirely, with room to spare |
| `qwen3.5:9b` | about 6.3 GiB | fits entirely |
| `mimo-v2.6:9b-q4_K_M` | about 6.3 GiB | fits entirely |
| `gemma4:12b-it-qat` | about 6.9 GiB | 5 of its 49 layers go to the CPU, unless you [force all of them onto the GPU](#gemma-12b-on-an-8-gb-gpu) (then 7.5 GiB) |

## More powerful models

A larger model may make fewer mistakes. It must support **tool calling** (the chat uses tools to run code and search the docs); the full list is
on [ollama.com/search?c=tools](https://ollama.com/search?c=tools). Examples by the memory they need (video memory of a GPU, or the unified memory of a Mac), grouped from the smallest. A
model needs about its download size plus a few GB for the context. Sizes are those of the default build of each model, as
listed on ollama.com in December 2026:

**About 16 GB**

| Model | Command | Download size | Notes |
|---|---|---|---|
| Gemma 4 12B | `ollama pull gemma4:12b-it-qat` | 7.2 GB | The default. Also fits 8 GB with the [setup script](#gemma-12b-on-an-8-gb-gpu) |
| Qwen3 14B | `ollama pull qwen3:14b` | 9.3 GB | Older generation, short context (40K) |
| gpt-oss 20B | `ollama pull gpt-oss:latest` | 14 GB | OpenAI's open model for reasoning and agents |
| Magistral 24B | `ollama pull magistral` | 14 GB | A reasoning model from Mistral, short context (39K) |
| Devstral 24B | `ollama pull devstral` | 14 GB | Built for coding agents |
| Gemma 4 12B, 8-bit | `ollama pull gemma4:12b-it-q8_0` | 13 GB | The same model with less compression |

**About 24 GB**

| Model | Command | Download size | Notes |
|---|---|---|---|
| Gemma 4 26B | `ollama pull gemma4:26b` | 16-19 GB | The larger Gemma 4 |
| Qwen3.5 27B | `ollama pull qwen3.5:27b` | 17-20 GB | The family of the earlier default |
| Qwen3.8 27B | `ollama pull qwen3.8:27b` | 18 GB | Newer Qwen, 256K context |
| Muse Glimmer 30B | `ollama pull muse-glimmer` | 18 GB | Meta's model for always-on local agents |
| Qwen3 Coder 30B | `ollama pull qwen3-coder` | 19 GB | Mixture of experts (3B active), for coding agents |
| Granite 4 Small | `ollama pull granite4:small-h` | 19 GB | IBM, mixture of experts (9B active) |
| Inkling 2 Mini | `ollama pull inkling-2-mini` | 19 GB | 26B parameters, 5.4B active, with images |
| Ornith 35B | `ollama pull ornith:35b` | 21 GB | Open family for agentic coding |
| Qwen3 32B | `ollama pull qwen3:32b` | 20 GB | Older generation |

**32-48 GB**

| Model | Command | Download size | Notes |
|---|---|---|---|
| Flint 40B | `ollama pull flint` | 23 GB | Mixture of experts (2.5B active), for coding agents |
| Nemotron 3.5 Lightning | `ollama pull nemotron-3.5-lightning` | 25 GB | NVIDIA, 30B mixture of experts (3B active) |
| Qwen 4 35B | `ollama pull qwen4:35b-a3b-q4_K_M` | 37 GB | The newest Qwen, mixture of experts (3B active) |
| Ripple (preview) 65B | `ollama pull ripple-preview` | 39 GB | A dense 65B model for agentic coding |

**64 GB and more**

| Model | Command | Download size | Notes |
|---|---|---|---|
| gpt-oss 120B | `ollama pull gpt-oss:120b` | 65 GB | The large OpenAI open model |
| Llama 4 Scout | `ollama pull llama4:scout` | 67 GB | Meta, mixture of experts, with images |
| Ornith 1.5 122B | `ollama pull ornith-1.5:122b-q4_K_M` | 77 GB | The largest Ornith |

A mixture-of-experts model has to fit in memory as a whole, but computes only its "active" part for every word, so it can be
fast. A model that does not fit in video memory still runs, but part of it goes to the CPU and replies become many times
slower. If `ollama ps` shows that, lower `OLLAMA_NUM_CTX`. All of these have the "tools" capability the app needs, but
apart from Gemma 4 12B (see [above](#gemma-12b-or-gemma-e4b)) none of them has been tested with this app: the models built for coding agents may
write good code and still explain badly, and the app's prompts were tuned on Qwen and Gemma.

## Thinking (reasoning) mode

Some models can think before they answer; `ollama show <model>` lists it as `thinking` (Gemma 4 and Qwen 3.5 have it).
Ollama itself switches it on by default for them, but the app always sends an explicit setting and keeps it **off**
(`OLLAMA_THINK=false`). It stays off in any case for the helper calls (judging a solution, checking quiz questions) and
for the review of a solution and "suggest a solution", even if you turn the setting on.

It is off because it costs a lot of time and gave no gain we could measure:

- Qwen 3.5, checking a solution: 109 s, 155 s and one that did not finish within 180 s, against 6-9 s without thinking.
- Gemma 12B, the same check: 130 s and one over 180 s, against 5-12 s.
- Gemma E4B, 40 solution checks: 37 right with thinking and 37 without, but 10 s on average against 1.8 s.
- An earlier test on a Mac: replies of several minutes and replies cut off in mid-sentence.

If you want to try it on a powerful GPU, put `OLLAMA_THINK=true` into `.env.local` and restart the app.
