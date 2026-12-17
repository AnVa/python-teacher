import { useState } from "react";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

interface Params {
  // Sends the text and returns the whole reply; `onChunk` gets the reply so far. `previous` is the conversation before this message.
  request: (text: string, onChunk: (accumulated: string) => void, previous: ChatMessage[]) => Promise<string>;
  // Cleans the text for showing.
  clean?: (reply: string) => string;
  // Called with the finished reply; what it returns is shown in its place.
  finish?: (reply: string, index: number) => Promise<string | undefined>;
}

// The messages of a chat whose replies appear while they are written.
export function useStreamedChat({ request, clean = (reply) => reply, finish }: Params) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);

  const showReply = (content: string) => setMessages((prev) => [...prev.slice(0, -1), { role: "assistant", content }]);

  async function send(text: string): Promise<void> {
    if (!text.trim() || sending) return;
    setMessages((prev) => [...prev, { role: "user", content: text }, { role: "assistant", content: "" }]);
    setSending(true);

    // At most one redraw per frame: every chunk re-rendered the whole message (markdown, code highlighting), which made the list stutter and
    // scrolling up hard while a reply streamed in.
    let pending: string | null = null;
    let frame: number | null = null;
    const flush = () => {
      frame = null;
      if (pending !== null) showReply(clean(pending));
      pending = null;
    };
    const stopFrames = () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
    const onChunk = (accumulated: string) => {
      pending = accumulated;
      if (frame === null) frame = requestAnimationFrame(flush);
    };
    try {
      const reply = await request(text, onChunk, messages);
      pending = reply;
      stopFrames();
      flush();
      const replacement = await finish?.(reply, messages.length + 1);
      if (replacement !== undefined) showReply(clean(replacement));
    } catch (err) {
      stopFrames();
      showReply(`Error: ${err instanceof Error ? err.message : "Network error"}`);
    } finally {
      setSending(false);
    }
  }

  return { messages, sending, send };
}
