export function downloadPlatform(userAgent: string, maxTouchPoints: number) {
  if (/Android/i.test(userAgent)) return "android";
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Mac/i.test(userAgent) && maxTouchPoints > 1)) {
    return "ios";
  }
  if (/Win/i.test(userAgent)) return "win";
  if (/Mac/i.test(userAgent)) return "mac";
  if (/Linux/i.test(userAgent)) return /aarch64|arm64/i.test(userAgent) ? "linuxArm" : "linux";
  return null;
}
