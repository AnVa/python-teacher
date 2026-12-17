// A sentence the model wrote, with its `backticked` fragments shown as code (quiz questions and explanations).
export default function InlineCode({ text }: { text: string }) {
  return text.split(/`([^`\n]+)`/g).map((part, i) => (i % 2 === 1 ? <code key={i}>{part}</code> : part));
}
