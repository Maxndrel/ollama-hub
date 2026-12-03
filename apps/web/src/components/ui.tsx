import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "approve";

const BUTTON_BASE =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-ember text-ink shadow-[0_0_28px_-8px_var(--color-ember)] hover:bg-gold",
  secondary: "border border-rule bg-raised text-paper hover:border-ember/70",
  ghost: "text-slate-300 hover:bg-raised",
  approve: "bg-leaf text-ink hover:brightness-110",
};

export function buttonClass(variant: ButtonVariant): string {
  return `${BUTTON_BASE} ${BUTTON_VARIANTS[variant]}`;
}

export const FIELD =
  "w-full rounded-xl border border-rule bg-ink/70 px-3.5 py-2.5 text-base text-paper placeholder:text-slate-500 focus:border-ember focus:outline-none";

export const PRE =
  "mt-1.5 max-h-60 overflow-auto rounded-lg border border-rule bg-ink/80 p-3 font-mono text-xs break-words whitespace-pre-wrap text-slate-200";

export function PageHeader({
  title,
  subtitle,
  icon,
  actions,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly icon: IconName;
  readonly actions?: React.ReactNode;
}): React.ReactNode {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-ember/15 text-ember ring-1 ring-ember/30">
          <Icon name={icon} className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          {subtitle === undefined ? null : (
            <p className="mt-0.5 font-serif text-slate-300">{subtitle}</p>
          )}
        </div>
      </div>
      {actions === undefined ? null : <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({
  title,
  icon,
  action,
  className = "",
  children,
}: {
  readonly title?: string;
  readonly icon?: IconName;
  readonly action?: React.ReactNode;
  readonly className?: string;
  readonly children: React.ReactNode;
}): React.ReactNode {
  return (
    <section className={`rounded-2xl border border-rule bg-panel/70 backdrop-blur-sm ${className}`}>
      {title === undefined ? null : (
        <div className="flex items-center gap-2 border-b border-rule/70 px-5 py-3">
          {icon === undefined ? null : <Icon name={icon} className="h-4 w-4 text-ember" />}
          <h2 className="flex-1 text-sm font-semibold text-slate-200">{title}</h2>
          {action}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export type Tone = "ember" | "leaf" | "gold" | "flare" | "muted";

const TONE_MARKER: Record<Tone, string> = {
  ember: "text-ember ring-ember/40",
  leaf: "text-leaf ring-leaf/40",
  gold: "text-gold ring-gold/40",
  flare: "text-flare ring-flare/40",
  muted: "text-slate-400 ring-rule",
};

export function Timeline({ children }: { readonly children: React.ReactNode }): React.ReactNode {
  return <ol className="relative space-y-5 border-l border-rule pl-7">{children}</ol>;
}

export function TimelineItem({
  icon,
  tone = "muted",
  children,
}: {
  readonly icon: IconName;
  readonly tone?: Tone;
  readonly children: React.ReactNode;
}): React.ReactNode {
  return (
    <li className="relative min-w-0">
      <span
        className={`absolute -left-[2.55rem] grid h-7 w-7 place-items-center rounded-full bg-ink ring-1 ${TONE_MARKER[tone]}`}
      >
        <Icon name={icon} className="h-3.5 w-3.5" />
      </span>
      {children}
    </li>
  );
}
