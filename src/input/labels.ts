// Human-readable labels for physical key codes. Labels come from the code,
// not the typed character, so a Hebrew layout still shows "W" for KeyW.

const SPECIAL: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Escape: 'Esc',
  Backspace: 'Backspace',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  Tab: 'Tab',
};

export function keyLabel(code: string): string {
  const special = SPECIAL[code];
  if (special) return special;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return code;
}
