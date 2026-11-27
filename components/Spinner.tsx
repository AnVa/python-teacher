export default function Spinner({ label }: { label?: string }) {
  return (
    <span className="pt-spinner-box" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <span className="pt-spinner" />
      {label && <span>{label}</span>}
    </span>
  );
}
