export type DialogButton = {
  text: string;
  onPress?: () => void;
  style?: "default" | "cancel" | "destructive";
};
export type DialogRequest = {
  title: string;
  message: string;
  buttons: readonly DialogButton[];
  embedded: boolean;
  owner?: object;
};

// A confirmation belongs to the screen that opened it. Never defer a second
// prompt until after that screen or the affected recording has changed.
export function createDialogs() {
  let current: DialogRequest | null = null;
  const listeners = new Set<() => void>();
  const update = (next: DialogRequest | null) => {
    current = next;
    listeners.forEach((listener) => listener());
  };
  function show(
    title: string,
    message = "",
    buttons: readonly DialogButton[] = [],
    owner?: object,
    embedded = false,
  ) {
    if (current) return;
    update({
      title,
      message,
      buttons: buttons.length ? buttons : [{ text: "知道了" }],
      owner,
      embedded,
    });
  }
  function dismiss(target = current, action?: DialogButton) {
    if (!target || target !== current) return false;
    // Consume before calling user code so two taps cannot run the same action.
    update(null);
    action?.onPress?.();
    return true;
  }
  return {
    show,
    dismiss,
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    scope(embedded = false) {
      const owner = { mounted: false };
      return {
        mount() {
          owner.mounted = true;
          return () => {
            owner.mounted = false;
            if (current?.owner === owner) dismiss();
          };
        },
        show(title: string, message = "", buttons?: readonly DialogButton[]) {
          if (owner.mounted) show(title, message, buttons, owner, embedded);
        },
      };
    },
  };
}
