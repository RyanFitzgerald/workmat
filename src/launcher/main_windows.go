// The executable lives outside the installation. The desktop app refreshes the
// target after a move or upgrade. No shell interprets the client's arguments.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

type launch struct {
	Command string
	Args    []string
	Profile string
	Adapter []string
}

func main() {
	here, err := os.Executable()
	if err != nil {
		fail()
	}
	data, err := os.ReadFile(filepath.Join(filepath.Dir(here), "workmat-target.json"))
	var cfg launch
	if err != nil || json.Unmarshal(data, &cfg) != nil || !filepath.IsAbs(cfg.Command) {
		fail()
	}
	if cfg.Profile != "" {
		os.Setenv("WORKMAT_PROFILE", cfg.Profile)
	}
	os.Unsetenv("ELECTRON_RUN_AS_NODE")
	args := append(cfg.Args, os.Args[1:]...)
	// Electron cannot read stdin on Windows, so the MCP relay runs as Node.
	if len(os.Args) == 3 && os.Args[1] == "mcp" && os.Args[2] == "--stdio" && len(cfg.Adapter) > 0 {
		os.Setenv("ELECTRON_RUN_AS_NODE", "1")
		args = append(cfg.Adapter, cfg.Args...)
	}
	cmd := exec.Command(cfg.Command, args...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
	if err = cmd.Run(); err != nil {
		if exit, ok := err.(*exec.ExitError); ok {
			os.Exit(exit.ExitCode())
		}
		fail()
	}
}
func fail() {
	fmt.Fprintln(os.Stderr, "Open the installed Workmat app to repair the command.")
	os.Exit(1)
}
