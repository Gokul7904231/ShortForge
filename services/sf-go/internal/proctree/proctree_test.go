package proctree

import (
	"context"
	"os/exec"
	"runtime"
	"testing"
	"time"
)

func TestKillTreeNoOrphans(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var cmd *exec.Cmd
	if runtime.GOOS == "windows" {
		// Spawn child cmd -> grandchild timeout process.
		cmd = exec.CommandContext(ctx, "cmd", "/c", "cmd /c ping -n 30 127.0.0.1 >nul")
	} else {
		cmd = exec.CommandContext(ctx, "sh", "-c", "sh -c 'sleep 30' & wait")
	}
	Prepare(cmd)
	if err := cmd.Start(); err != nil {
		t.Fatalf("failed to start process tree: %v", err)
	}
	time.Sleep(150 * time.Millisecond)

	if err := KillTree(cmd); err != nil {
		t.Fatalf("KillTree failed: %v", err)
	}
	cancel()

	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("process tree did not terminate within 3s")
	}
}
