// oxlint-disable effecttsgo/global-timers -- callback-based sockets own and cancel these timers.
export function after(milliseconds: number, callback: () => void) {
  const timer = setTimeout(callback, milliseconds);
  return () => clearTimeout(timer);
}
