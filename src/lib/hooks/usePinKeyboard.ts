import { useEffect } from "react";

/**
 * Lets the on-screen PIN pad be driven from the physical keyboard while it is
 * enabled: digits 0-9 append, Backspace deletes, Enter submits. Ignores keys
 * while a modifier is held so browser/OS shortcuts still work.
 */
export function usePinKeyboard(options: {
  enabled: boolean;
  onDigit: (digit: string) => void;
  onBackspace: () => void;
  onSubmit: () => void;
}): void {
  const { enabled, onDigit, onBackspace, onSubmit } = options;

  useEffect(() => {
    if (!enabled) return;
    function handler(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key >= "0" && event.key <= "9") {
        event.preventDefault();
        onDigit(event.key);
      } else if (event.key === "Backspace") {
        event.preventDefault();
        onBackspace();
      } else if (event.key === "Enter") {
        event.preventDefault();
        onSubmit();
      }
    }
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [enabled, onDigit, onBackspace, onSubmit]);
}
