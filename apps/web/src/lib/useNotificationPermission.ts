import { useState } from "react";

export type NotifyPermission = NotificationPermission | "unsupported";

export function currentPermission(): NotifyPermission {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

export function useNotificationPermission(): {
  readonly permission: NotifyPermission;
  readonly request: () => Promise<void>;
} {
  const [permission, setPermission] = useState<NotifyPermission>(currentPermission);

  const request = async (): Promise<void> => {
    if (typeof Notification === "undefined") {
      return;
    }
    try {
      await Notification.requestPermission();
    } catch {
      // The browser refused to ask. The state below shows what it ended up as.
    }
    setPermission(currentPermission());
  };

  return { permission, request };
}
