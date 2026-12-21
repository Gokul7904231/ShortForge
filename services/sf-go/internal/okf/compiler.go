package okf

import (
	"errors"
	"strings"
)

type ContextTier string

const (
	TierReflex     ContextTier = "REFLEX"
	TierDeliberate ContextTier = "DELIBERATE"
	TierDeep       ContextTier = "DEEP"
)

var tierBudgets = map[ContextTier]int{
	TierReflex:     500,
	TierDeliberate: 4000,
	TierDeep:       15000,
}

type ParsedDoc struct {
	Frontmatter map[string]string
	Confidence  string // Never coerced to EXTRACTED or 1.0; defaults to UNKNOWN.
	Body        string
}

// ParseFrontmatter strictly parses YAML frontmatter (failing loudly on unclosed or malformed syntax).
func ParseFrontmatter(raw string) (ParsedDoc, error) {
	trimmed := strings.TrimPrefix(raw, "\ufeff")
	if !strings.HasPrefix(trimmed, "---\n") && !strings.HasPrefix(trimmed, "---\r\n") {
		return ParsedDoc{}, errors.New("OKF_MISSING_FRONTMATTER")
	}
	rest := strings.TrimPrefix(trimmed, "---\r\n")
	if rest == trimmed {
		rest = strings.TrimPrefix(trimmed, "---\n")
	}
	idx := strings.Index(rest, "\n---")
	if idx < 0 {
		return ParsedDoc{}, errors.New("OKF_UNCLOSED_FRONTMATTER")
	}
	header := rest[:idx]
	body := strings.TrimLeft(rest[idx+4:], "\r\n")

	fm := make(map[string]string)
	for _, line := range strings.Split(header, "\n") {
		l := strings.TrimSpace(line)
		if l == "" || strings.HasPrefix(l, "#") || strings.HasPrefix(l, "-") {
			continue
		}
		parts := strings.SplitN(l, ":", 2)
		if len(parts) != 2 || strings.TrimSpace(parts[0]) == "" {
			return ParsedDoc{}, errors.New("OKF_MALFORMED_YAML_LINE: " + l)
		}
		fm[strings.TrimSpace(parts[0])] = strings.TrimSpace(parts[1])
	}

	conf := fm["confidence"]
	if conf == "" {
		conf = "UNKNOWN"
	}

	return ParsedDoc{
		Frontmatter: fm,
		Confidence:  conf,
		Body:        RedactSecrets(body),
	}, nil
}

// CompileContext enforces deterministic token budgets (REFLEX: 500, DELIBERATE: 4000, DEEP: 15000)
// and redacts secrets before returning output (zero CoT persistence).
func CompileContext(tier ContextTier, raw string) (string, int) {
	budget, ok := tierBudgets[tier]
	if !ok {
		budget = tierBudgets[TierReflex]
	}
	safe := RedactSecrets(raw)
	words := strings.Fields(safe)
	if len(words) <= budget {
		return strings.Join(words, " "), len(words)
	}
	return strings.Join(words[:budget], " "), budget
}
