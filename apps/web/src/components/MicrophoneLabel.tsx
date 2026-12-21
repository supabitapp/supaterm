import { T } from "gt-react";

export function MicrophoneLabel({ name, bluetooth }: { name: string; bluetooth: boolean }) {
  if (!bluetooth || /bluetooth/i.test(name)) return name;
  return (
    <>
      {name}{" "}
      <span className="ms-1 text-xs text-muted-foreground">
        <T>Bluetooth</T>
      </span>
    </>
  );
}

export function MicrophoneTip() {
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      <T>Bluetooth microphones can miss your first words. Try a built-in or wired microphone.</T>
    </p>
  );
}
