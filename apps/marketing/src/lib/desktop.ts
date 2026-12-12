const windows = [...document.querySelectorAll<HTMLElement>(".window")];
const tasks = document.querySelectorAll<HTMLButtonElement>("[data-task]");
const compact = matchMedia("(max-width: 860px)");

function activate(active?: HTMLElement) {
  for (const panel of windows) {
    panel.classList.toggle("front", panel === active);
  }
  for (const task of tasks) {
    task.setAttribute("aria-pressed", String(task.dataset.task === active?.id));
  }
}

function expand(panel: HTMLElement, expanded: boolean) {
  panel.classList.toggle("expanded", expanded);
  const preview = panel.querySelector("img");
  if (expanded && preview) preview.sizes = "max(1100px, 92vw)";
  const button = panel.querySelector<HTMLButtonElement>("[data-expand]")!;
  button.setAttribute("aria-pressed", String(expanded));
  button.setAttribute(
    "aria-label",
    `${expanded ? "Restore" : "Maximize"} ${panel.getAttribute("aria-label")}`,
  );
}

function minimize(panel: HTMLElement) {
  panel.hidden = true;
  expand(panel, false);
  activate(windows.find((other) => !other.hidden));
  document
    .querySelector<HTMLButtonElement>(`[data-task="${panel.id}"]`)
    ?.focus({ preventScroll: true });
}

for (const panel of windows) {
  const bar = panel.querySelector<HTMLElement>(".title-bar")!;
  panel.addEventListener("pointerdown", () => activate(panel));
  panel.addEventListener("focusin", () => activate(panel));
  bar.querySelector("[data-minimize]")!.addEventListener("click", () => minimize(panel));
  const toggle = () => expand(panel, !panel.classList.contains("expanded"));
  bar.querySelector("[data-expand]")!.addEventListener("click", toggle);
  bar.addEventListener("dblclick", (event) => {
    if (!(event.target as Element).closest("button")) toggle();
  });

  bar.addEventListener("pointerdown", (event) => {
    if (
      compact.matches ||
      panel.classList.contains("expanded") ||
      event.button !== 0 ||
      (event.target as Element).closest("button")
    )
      return;
    const rect = panel.getBoundingClientRect();
    const offsetX = panel.offsetLeft;
    const offsetY = panel.offsetTop;
    const desk = document.querySelector(".desk")!.getBoundingClientRect();
    bar.setPointerCapture(event.pointerId);
    bar.onpointermove = (move) => {
      const dx = Math.max(
        8 - rect.left,
        Math.min(innerWidth - rect.right - 8, move.clientX - event.clientX),
      );
      const dy = Math.max(
        desk.top + 8 - rect.top,
        Math.min(desk.bottom - rect.bottom - 8, move.clientY - event.clientY),
      );
      panel.style.left = `${offsetX + dx}px`;
      panel.style.top = `${offsetY + dy}px`;
    };
    bar.onlostpointercapture = () => {
      bar.onpointermove = null;
    };
  });
}

for (const task of tasks) {
  const panel = document.getElementById(task.dataset.task!)!;
  task.addEventListener("click", () => {
    if (panel.classList.contains("front") && !compact.matches) {
      minimize(panel);
      return;
    }
    panel.hidden = false;
    activate(panel);
    panel.focus({ preventScroll: true });
    if (compact.matches) panel.scrollIntoView({ block: "center" });
  });
}

function arrange() {
  for (const panel of windows) {
    panel.style.removeProperty("top");
    panel.style.removeProperty("left");
  }
}

window.addEventListener("resize", arrange);
document.querySelector(".reset")!.addEventListener("click", () => {
  arrange();
  for (const panel of windows) {
    panel.hidden = false;
    expand(panel, false);
  }
  activate(windows[0]);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.querySelector("dialog[open]")) {
    for (const panel of windows) expand(panel, false);
  }
});

for (const button of document.querySelectorAll<HTMLButtonElement>("[data-open]")) {
  const dialog = document.getElementById(button.dataset.open!) as HTMLDialogElement;
  button.addEventListener("click", () => dialog.showModal());
  dialog.querySelector("[data-close]")!.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}
