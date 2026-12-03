/** The hub's mark: one lane with one thing running in it. */
export function LaneMark({ className }: { readonly className?: string }): React.ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 28 12" fill="none" className={className ?? "h-3 w-7"}>
      <rect x="1" y="1" width="26" height="10" rx="5" stroke="currentColor" strokeWidth="2" />
      <circle className="mark-dot" cx="7" cy="6" r="2.5" fill="currentColor" />
    </svg>
  );
}
