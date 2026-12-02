import { useGatewayStatus } from "../lib/useGatewayStatus";

export function GatewayBanner(): React.ReactNode {
  const status = useGatewayStatus();
  if (status === "ok" || status === "unknown") return null;

  const unreachable = status === "unreachable";
  return (
    <div
      role="alert"
      className={`mb-4 rounded border px-4 py-2 text-sm ${
        unreachable
          ? "border-red-800 bg-red-950 text-red-200"
          : "border-amber-800 bg-amber-950 text-amber-200"
      }`}
    >
      {unreachable
        ? "Gateway unreachable. Check that the gateway is running."
        : "Gateway is running but reports a problem (for example, the database is down)."}
    </div>
  );
}
