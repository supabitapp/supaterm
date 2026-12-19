import type { GhosttyRuntime } from "./runtime.ts";

const GHOSTTY_SUCCESS = 0;
const GHOSTTY_OUT_OF_SPACE = -3;
const USIZE_BYTES = 4;
const TERMINAL_OPT_SCROLLBACK_MAX_BYTES = 28;
const TERMINAL_DATA_ACTIVE_SCREEN = 6;
const TERMINAL_DATA_MODE = 37;
const FORMATTER_OPT_UNWRAP = 2;
const MODE_APPLICATION_CURSOR_KEYS = 1;
const MODE_BRACKETED_PASTE = 2004;
// The cell size only matters for pixel reports, which a headless terminal answers rarely.
const CELL_PIXELS = 10;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const clampGrid = (value: number) => Math.max(1, Math.min(65_535, Math.trunc(value)));

/** A libghostty-vt terminal with no renderer, for reading what a PTY's screen shows. */
export class HeadlessTerminal {
  private terminal = 0;
  private scratch: number;
  private replyWriterId = 0;

  private readonly runtime: GhosttyRuntime;

  private constructor(runtime: GhosttyRuntime) {
    this.runtime = runtime;
    this.scratch = runtime.alloc(16);
  }

  static create(
    runtime: GhosttyRuntime,
    options: { readonly cols: number; readonly rows: number; readonly scrollbackBytes: number },
  ): HeadlessTerminal {
    const headless = new HeadlessTerminal(runtime);
    const slot = runtime.allocOpaque();
    try {
      const result = runtime.call(
        "ghostty_terminal_new",
        0,
        slot,
        clampGrid(options.cols),
        clampGrid(options.rows),
      );
      if (result !== GHOSTTY_SUCCESS) throw new Error(`ghostty_terminal_new failed (${result})`);
      headless.terminal = runtime.readPointer(slot);
    } catch (error) {
      headless.dispose();
      throw error;
    } finally {
      runtime.freeOpaque(slot);
    }
    const scrollback = runtime.alloc(USIZE_BYTES);
    runtime.view(scrollback, USIZE_BYTES).setUint32(0, options.scrollbackBytes, true);
    runtime.call(
      "ghostty_terminal_set",
      headless.terminal,
      TERMINAL_OPT_SCROLLBACK_MAX_BYTES,
      scrollback,
    );
    runtime.free(scrollback, USIZE_BYTES);
    return headless;
  }

  write(data: string): void {
    const bytes = encoder.encode(data);
    if (bytes.length === 0 || this.terminal === 0) return;
    const pointer = this.runtime.alloc(bytes.length);
    try {
      this.runtime.bytes(pointer, bytes.length).set(bytes);
      this.runtime.call("ghostty_terminal_vt_write", this.terminal, pointer, bytes.length);
    } finally {
      this.runtime.free(pointer, bytes.length);
    }
  }

  resize(cols: number, rows: number): void {
    if (this.terminal === 0) return;
    this.runtime.call(
      "ghostty_terminal_resize",
      this.terminal,
      clampGrid(cols),
      clampGrid(rows),
      CELL_PIXELS,
      CELL_PIXELS,
    );
  }

  /** Answers to terminal queries go to `writer`; `null` drops them. */
  setReplyWriter(writer: ((data: string) => void) | null): void {
    if (this.terminal === 0) return;
    if (this.replyWriterId !== 0) {
      this.runtime.detachPtyWriter(this.terminal, this.replyWriterId);
      this.replyWriterId = 0;
    }
    if (writer) this.replyWriterId = this.runtime.attachPtyWriter(this.terminal, writer);
  }

  /** Scrollback and the active screen as plain text, with soft-wrapped rows joined. */
  text(): string {
    if (this.terminal === 0) return "";
    const slot = this.runtime.allocOpaque();
    const written = this.runtime.alloc(USIZE_BYTES);
    let formatter = 0;
    try {
      if (this.runtime.call("ghostty_formatter_terminal_new", 0, slot, this.terminal) !== 0) {
        return "";
      }
      formatter = this.runtime.readPointer(slot);
      this.runtime.bytes(this.scratch, 1)[0] = 1;
      this.runtime.call("ghostty_formatter_set", formatter, FORMATTER_OPT_UNWRAP, this.scratch);
      const sizeResult = this.runtime.call(
        "ghostty_formatter_format_buf",
        formatter,
        0,
        0,
        written,
      );
      const size = this.runtime.view(written, USIZE_BYTES).getUint32(0, true);
      if (sizeResult !== GHOSTTY_OUT_OF_SPACE || size === 0) return "";
      const output = this.runtime.alloc(size);
      try {
        const result = this.runtime.call(
          "ghostty_formatter_format_buf",
          formatter,
          output,
          size,
          written,
        );
        const length = this.runtime.view(written, USIZE_BYTES).getUint32(0, true);
        return result === GHOSTTY_SUCCESS ? decoder.decode(this.runtime.bytes(output, length)) : "";
      } finally {
        this.runtime.free(output, size);
      }
    } finally {
      if (formatter !== 0) this.runtime.call("ghostty_formatter_free", formatter);
      this.runtime.free(written, USIZE_BYTES);
      this.runtime.freeOpaque(slot);
    }
  }

  isAlternateScreen(): boolean {
    if (this.terminal === 0) return false;
    this.runtime.bytes(this.scratch, 4).fill(0);
    return (
      this.runtime.call(
        "ghostty_terminal_get",
        this.terminal,
        TERMINAL_DATA_ACTIVE_SCREEN,
        this.scratch,
      ) === GHOSTTY_SUCCESS && this.runtime.view(this.scratch, 4).getUint32(0, true) === 1
    );
  }

  isBracketedPaste(): boolean {
    return this.modeEnabled(MODE_BRACKETED_PASTE);
  }

  isApplicationCursorKeys(): boolean {
    return this.modeEnabled(MODE_APPLICATION_CURSOR_KEYS);
  }

  dispose(): void {
    if (this.terminal !== 0) {
      if (this.replyWriterId !== 0) {
        this.runtime.detachPtyWriter(this.terminal, this.replyWriterId);
        this.replyWriterId = 0;
      }
      this.runtime.call("ghostty_terminal_free", this.terminal);
      this.terminal = 0;
    }
    this.runtime.free(this.scratch, 16);
    this.scratch = 0;
  }

  private modeEnabled(mode: number): boolean {
    if (this.terminal === 0) return false;
    const fields = this.runtime.layout("GhosttyTerminalModeConfig").fields;
    const view = this.runtime.memoryDataView();
    view.setUint16(this.scratch + fields.mode!.offset, mode, true);
    view.setUint8(this.scratch + fields.value!.offset, 0);
    return (
      this.runtime.call("ghostty_terminal_get", this.terminal, TERMINAL_DATA_MODE, this.scratch) ===
        GHOSTTY_SUCCESS && this.runtime.memoryBytes()[this.scratch + fields.value!.offset] !== 0
    );
  }
}
