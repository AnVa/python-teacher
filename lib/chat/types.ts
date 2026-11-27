import type { LessonRequest } from "@/lib/langchain/prompts/lesson";
export interface ChatRequestBody {
  user: string;
  message: string;
  context?: {
    topicId?: string;
    codeBuffer?: string;
    // An exercise-review request: the client sends only data and the server writes the prompt (see
    // lib/langchain/prompts/exercise.ts), replacing `message`.
    // A lesson-page request (continue / facet / fixed text): the server writes the prompt (prompts/lesson.ts).
    lessonRequest?: LessonRequest;
    exerciseSuggest?: { task: string; feedback: string };
    exerciseReview?: { task: string; inputs: string[]; language: string };
    lastRunResult?: { stdout: string; stderr: string; exitCode: number | null };
    // true — this is a lesson stepper step (see app/lesson/[topicId]/page.tsx), not free-form chat or a
    // code review. Only for such messages does it make sense to save the result to lesson-state if the
    // connection drops — free chat and code review have no notion of "lesson blocks".
    isLessonStep?: boolean;
    // true — a background prefetch (the lesson page's facet buffer / "continue" prefetch), generated AHEAD of
    // the student. Coverage must not be recorded for it here: the facet hasn't been shown to anyone yet (a
    // real case: "break" marked covered while the student was still on "while"). The lesson page marks the
    // facet covered itself, via PATCH coveredAspectsAdd, when it actually displays that batch.
    isPrefetch?: boolean;
    // true — this message was actually typed by the student into the free chat panel (see
    // ChatPanel.tsx's send(), the only call site that sets it). Threaded into buildSystemPrompt() so the
    // model can answer conversationally instead of defaulting to the stepper's full multi-section teaching
    // format for every reply — see the freeChatMode comment on buildSystemPrompt in lib/langchain/agent.ts.
    isFreeChat?: boolean;
    // A plain-text description of what the student currently sees on the lesson stepper screen (see
    // describeLessonBlock() in lib/lesson-blocks/) — gives free chat awareness of the actual on-screen
    // content instead of just a bare topicId, so the student can ask "what does this mean"/"check my
    // answer to this" without re-typing it themselves.
    screenContent?: string;
    // true — this is one of ExerciseBlock's own mechanical, non-teaching requests: the code-review request
    // (handleCheck()) or "suggest a ready solution" (handleSuggest()), see components/ExerciseBlock.tsx —
    // never a lesson-stepper continuation or a free-chat message. Forces `think: false` for this call
    // regardless of the global OLLAMA_THINK setting (see the option's comment in lib/langchain/agent.ts) —
    // reviewing already-executed code against fixed rules, or writing one known solution, doesn't benefit
    // from extended reasoning the way generating a full topic explanation might, and thinking mode has a
    // demonstrated real latency/reliability cost not worth paying for either of these narrower tasks.
    disableThinking?: boolean;
    // Set only for a facet-targeted request (see buildFacetMessage/the facet-by-facet flow in
    // app/lesson/[topicId]/page.tsx and lib/langchain/topic-plan.ts) — names EXACTLY which facet this reply
    // was asked to explain. When present, the server marks that facet covered directly (markFacetsCovered,
    // lib/excel/) instead of relying on checkTopicCoverage()'s text heuristic — see the real
    // data-corruption bug this fixes in the docs/DECISIONS.md entry on it.
    facet?: string;
    // Set only by the free-chat panel (see ChatPanel.tsx) — identifies the specific lesson screen the
    // student was on when they sent this message (the same `${blockBatchId}:${blockIndex}` value the
    // panel's own React `key` already resets on, see app/lesson/[topicId]/page.tsx). Used ONLY to pick a
    // thread (see threadId below) — deliberately NOT `facet`: free chat's own `isFreeChat` flag already
    // keeps it out of progress tracking (markFacetsCovered/syncCoverage key off `facet` alone, regardless
    // of `isFreeChat`), and reusing `facet` here would have silently marked a facet "covered" from a
    // student just asking the tutor a question. Without this, free chat's own LangGraph thread (otherwise
    // one plain `${user}:${topicId}` for the whole topic) kept accumulating across every facet the student
    // moved through via "Next" — the chat UI visibly cleared (see its own `key`), but the MODEL's memory of
    // older facets' chat history didn't, so a question on a new facet could still get answered as if it
    // referenced a previous one's conversation.
    chatScope?: string;
  };
}
