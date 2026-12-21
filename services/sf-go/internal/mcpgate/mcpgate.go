package mcpgate

import (
	"errors"
	"strings"

	"github.com/shortforge/sf-go/internal/edition"
)

var (
	ErrAGPLBlocked       = errors.New("MCP_AGPL_BLOCKED_IN_PRIVATE_HOSTED")
	ErrHostNotAllowlist  = errors.New("MCP_PLAYWRIGHT_HOST_NOT_ALLOWLISTED")
	ErrMissingGuardianCert = errors.New("MCP_MUTATION_REQUIRES_GUARDIAN_CERT")
	ErrF07AuthorityDenied = errors.New("MCP_CANNOT_ACT_AS_F07_AUTHORITY")
)

type Request struct {
	Tool         string
	TargetHost   string
	Mutating     bool
	GuardianCert string
	EditionCfg   edition.Config
	AllowedHosts map[string]bool
}

// Authorize enforces SelectedMcpGateway guardrails.
func Authorize(r Request) error {
	if strings.HasPrefix(r.Tool, "f07.release") {
		return ErrF07AuthorityDenied
	}
	if r.Tool == "mcp.comfyui.visual" {
		if r.EditionCfg.Edition == edition.PrivateHosted {
			return ErrAGPLBlocked
		}
		if r.EditionCfg.Edition == edition.OpenSourceLocal && !r.EditionCfg.AllowComfyAGPL {
			return ErrAGPLBlocked
		}
	}
	if r.Tool == "mcp.playwright" {
		if !r.AllowedHosts[strings.ToLower(r.TargetHost)] {
			return ErrHostNotAllowlist
		}
	}
	if r.Mutating && strings.TrimSpace(r.GuardianCert) == "" {
		return ErrMissingGuardianCert
	}
	return nil
}
