// The label of a button in the bottom left corner ("📋 All topics"). Where the lesson leaves no room beside it only the icon is shown (see
// .pt-corner-label in globals.css); the text stays for screen readers and as the tooltip.
export default function CornerLabel({ text }: { text: string }) {
  const space = text.indexOf(" ");
  return (
    <span title={text}>
      {text.slice(0, space + 1)}
      <span className="pt-corner-label">{text.slice(space + 1)}</span>
    </span>
  );
}
