package mcpgate

import (
	"errors"
	"testing"

	"github.com/shortforge/sf-go/internal/edition"
)

func TestMcpGatewayGuardrails(t *testing.T) {
	// AGPL unconditionally blocked in PRIVATE_HOSTED.
	if err := Authorize(Request{
		Tool:       "mcp.comfyui.visual",
		EditionCfg: edition.Config{Edition: edition.PrivateHosted, AllowComfyAGPL: true},
	}); !errors.Is(err, ErrAGPLBlocked) {
		t.Fatalf("expected AGPL blocked in PRIVATE_HOSTED, got %v", err)
	}
	// AGPL blocked in OPEN_SOURCE_LOCAL without opt-in, allowed with opt-in.
	if err := Authorize(Request{
		Tool:       "mcp.comfyui.visual",
		EditionCfg: edition.Config{Edition: edition.OpenSourceLocal, AllowComfyAGPL: false},
	}); !errors.Is(err, ErrAGPLBlocked) {
		t.Fatalf("expected AGPL blocked without opt-in, got %v", err)
	}
	if err := Authorize(Request{
		Tool:       "mcp.comfyui.visual",
		EditionCfg: edition.Config{Edition: edition.OpenSourceLocal, AllowComfyAGPL: true},
	}); err != nil {
		t.Fatalf("expected AGPL allowed in OSS local with opt-in, got %v", err)
	}
	// Playwright host allowlist.
	if err := Authorize(Request{
		Tool:         "mcp.playwright",
		TargetHost:   "127.0.0.1",
		AllowedHosts: map[string]bool{"docs.shortforge.dev": true},
	}); !errors.Is(err, ErrHostNotAllowlist) {
		t.Fatalf("expected loopback blocked, got %v", err)
	}
	// Mutating call requires Guardian cert.
	if err := Authorize(Request{Tool: "mcp.asset.write", Mutating: true}); !errors.Is(err, ErrMissingGuardianCert) {
		t.Fatalf("expected missing Guardian cert rejected, got %v", err)
	}
	// MCP cannot act as F07 release authority.
	if err := Authorize(Request{Tool: "f07.release.approve"}); !errors.Is(err, ErrF07AuthorityDenied) {
		t.Fatalf("expected F07 authority denied, got %v", err)
	}
}
