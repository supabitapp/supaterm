package main

import (
	"bytes"
	"io"
	"strings"
	"testing"
)

func TestRunExitsWhenTheFirstCommandIsRejected(t *testing.T) {
	tests := []struct {
		name      string
		stdin     string
		wantCode  int
		wantError string
	}{
		{name: "input closes before start", stdin: "", wantCode: 0},
		{
			name:      "login before start",
			stdin:     `{"version":1,"type":"login"}` + "\n",
			wantCode:  1,
			wantError: "the first command must be start",
		},
		{
			name:      "start the helper cannot accept",
			stdin:     `{"version":1,"type":"start","stateDir":"/tmp","hostname":"h","ingressAddress":"127.0.0.1:1","ingressSecret":"short"}` + "\n",
			wantCode:  1,
			wantError: "ingressSecret must be",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var out bytes.Buffer
			code := run(nil, strings.NewReader(tt.stdin), &out, io.Discard)
			if code != tt.wantCode {
				t.Fatalf("exit code = %d, want %d; output %s", code, tt.wantCode, out.String())
			}
			if tt.wantError != "" && !strings.Contains(out.String(), tt.wantError) {
				t.Fatalf("output %s does not report %q", out.String(), tt.wantError)
			}
		})
	}
}
