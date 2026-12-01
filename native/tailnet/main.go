package main

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	tailscaleroot "tailscale.com"
	"tailscale.com/envknob"
	"tailscale.com/logtail"
	"tailscale.com/types/logger"
)

const (
	maxCommandBytes = 64 << 10
	commandQueue    = 16
	shutdownTimeout = 2 * time.Second
)

func main() {
	stdout := os.Stdout
	if devnull, err := os.OpenFile(os.DevNull, os.O_WRONLY, 0); err == nil {
		os.Stdout = devnull
	}
	log.SetOutput(io.Discard)
	os.Exit(run(os.Args[1:], os.Stdin, stdout, os.Stderr))
}

func tailscaleVersion() string {
	return strings.TrimSpace(tailscaleroot.VersionDotTxt)
}

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	switch {
	case len(args) == 1 && args[0] == "--version":
		fmt.Fprintf(stdout, "supaterm-tailnet %s\n", tailscaleVersion())
		return 0
	case len(args) > 0:
		fmt.Fprintln(stderr, "usage: supaterm-tailnet [--version]")
		return 2
	}

	signal.Ignore(syscall.SIGPIPE)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()

	emit := newEmitter(stdout)
	defer emit.finish()
	emit.hello(tailscaleVersion())

	starts := make(chan startConfig, 1)
	cmds := make(chan command, commandQueue)
	rejected := make(chan struct{})
	go func() {
		if readCommands(stdin, emit, starts, cmds) {
			cancel()
		} else {
			close(rejected)
		}
	}()

	select {
	case <-ctx.Done():
		return 0
	case <-rejected:
		return 1
	case cfg := <-starts:
		return serve(ctx, cfg, emit, cmds, stderr)
	}
}

func serve(ctx context.Context, cfg startConfig, emit *emitter, cmds <-chan command, stderr io.Writer) int {
	red := newRedactor(cfg)
	var logf logger.Logf
	if cfg.Verbose {
		logf = filteredLogf(stderr, red)
		log.SetOutput(logfWriter(logf))
	}
	envknob.SetNoLogsNoSupport()
	logtail.Disable()
	srv := newServer(cfg, logf)

	started := make(chan error, 1)
	go func() { started <- srv.Start() }()
	select {
	case <-ctx.Done():
		return 0
	case err := <-started:
		if err != nil {
			emit.error(errStartFailed, red.err(err))
			return 1
		}
	}
	lc, err := srv.LocalClient()
	if err != nil {
		emit.error(errStartFailed, red.err(err))
		return 1
	}

	n := newNode(cfg, srv, lc, emit, red)
	var wg sync.WaitGroup
	wg.Go(func() { n.watchBus(ctx) })
	wg.Go(func() { n.monitor(ctx) })
	wg.Go(func() { n.runCommands(ctx, cmds) })
	<-ctx.Done()

	closed := make(chan struct{})
	go func() {
		wg.Wait()
		srv.Close()
		close(closed)
	}()
	select {
	case <-closed:
	case <-time.After(shutdownTimeout):
	}
	return 0
}

// readCommands reports false when the first command is not a start the helper accepts, so the
// supervisor sees an exit instead of a helper that never starts.
func readCommands(r io.Reader, emit *emitter, starts chan<- startConfig, cmds chan<- command) bool {
	started := false
	reject := func(message string) bool {
		emit.error(errBadCommand, message)
		return started
	}
	return scanLines(r, func(line []byte, tooLong bool) bool {
		if tooLong {
			return reject("command line too long")
		}
		cmd, err := decodeCommand(line)
		if err != nil {
			return reject(err.Error())
		}
		switch cmd := cmd.(type) {
		case startConfig:
			if started {
				return reject("node already started")
			}
			started = true
			starts <- cmd
		default:
			if !started {
				return reject("the first command must be start")
			}
			select {
			case cmds <- cmd:
			default:
				emit.error(errBadCommand, "too many pending commands")
			}
		}
		return true
	})
}

func scanLines(r io.Reader, each func(line []byte, tooLong bool) bool) bool {
	br := bufio.NewReaderSize(r, maxCommandBytes)
	for {
		line, err := br.ReadSlice('\n')
		keepGoing := true
		if errors.Is(err, bufio.ErrBufferFull) {
			for errors.Is(err, bufio.ErrBufferFull) {
				_, err = br.ReadSlice('\n')
			}
			keepGoing = each(nil, true)
		} else if line = bytes.TrimSpace(line); len(line) > 0 {
			keepGoing = each(line, false)
		}
		if !keepGoing {
			return false
		}
		if err != nil {
			return true
		}
	}
}
