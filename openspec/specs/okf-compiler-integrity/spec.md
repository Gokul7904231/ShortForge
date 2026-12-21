## Requirements

### Requirement: Strict `.okf/` Compiler and 11-Class Secret Redaction
`internal/okf/` MUST parse YAML frontmatter strictly (failing loudly on malformed YAML), preserve unknown confidence as `UNKNOWN` (never coercing to `EXTRACTED` / `1.0`), and redact all 11 secret classes before any graph write or context output.

#### Scenario: Malformed YAML fails loudly
- **GIVEN** an `.okf/` markdown file with invalid YAML frontmatter
- **WHEN** compiled by `internal/okf`
- **THEN** the compiler returns a non-nil error instead of silently ignoring the document

#### Scenario: All 11 secret classes are redacted before write
- **GIVEN** text containing GitHub PAT, JWT, AWS key, PEM block, DB URI, Bearer token, or API key
- **WHEN** passed through the redactor
- **THEN** every secret is replaced with `[REDACTED:<CLASS>]` before entering the graph or context output
