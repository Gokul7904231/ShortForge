## Requirements

### Requirement: MCP Allowlist, Guardian Cert, and AGPL License Gate
`internal/mcpgate/` MUST enforce Playwright hostname allowlists, Guardian certificates for mutating MCP calls, and an unconditional AGPL block on `mcp.comfyui.visual` in `PRIVATE_HOSTED` edition (opt-in only in `OPEN_SOURCE_LOCAL`).

#### Scenario: ComfyUI MCP blocked in Private Hosted edition
- **GIVEN** edition `PRIVATE_HOSTED`
- **WHEN** a caller invokes `mcp.comfyui.visual`
- **THEN** the gateway fails closed with an AGPL license error
