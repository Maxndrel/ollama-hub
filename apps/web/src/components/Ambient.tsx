import { useAmbient } from "../lib/preferences";

const EMBERS = Array.from({ length: 16 }, (_, index) => ({
  left: (index * 53) % 100,
  size: 2 + (index % 4),
  delay: (index * 1.7) % 12,
  duration: 10 + ((index * 7) % 9),
  drift: ((index % 5) - 2) * 18,
}));

/** Slow drifting glows and rising embers behind the whole app. Transforms only. */
export function Ambient(): React.ReactNode {
  const [on] = useAmbient();
  if (!on) {
    return null;
  }
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div className="glow glow-a" />
      <div className="glow glow-b" />
      <div className="glow glow-c" />
      {EMBERS.map((ember) => (
        <span
          key={ember.left}
          className="ember"
          style={
            {
              left: `${String(ember.left)}%`,
              width: `${String(ember.size)}px`,
              height: `${String(ember.size)}px`,
              animationDelay: `${String(ember.delay)}s`,
              animationDuration: `${String(ember.duration)}s`,
              "--drift": `${String(ember.drift)}px`,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}
