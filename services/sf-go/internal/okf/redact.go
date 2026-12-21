package okf

import "regexp"

type redactionRule struct {
	class string
	re    *regexp.Regexp
}

// 11-class deterministic secret redaction applied before ANY graph write or context output.
var secretRules = []redactionRule{
	{"PEM_PRIVATE_KEY", regexp.MustCompile(`(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----`)},
	{"GITHUB_PAT", regexp.MustCompile(`\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|github_pat_[A-Za-z0-9_]{20,}`)},
	{"JWT", regexp.MustCompile(`\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b`)},
	{"AWS_ACCESS_KEY", regexp.MustCompile(`\bAKIA[0-9A-Z]{16}\b`)},
	{"AWS_SECRET_KEY", regexp.MustCompile(`(?i)aws_secret_access_key\s*[:=]\s*['"]?[A-Za-z0-9/+=]{20,}['"]?`)},
	{"DB_URI", regexp.MustCompile(`\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis)://[^:\s]+:[^@\s]+@[^\s]+`)},
	{"BEARER_TOKEN", regexp.MustCompile(`(?i)Bearer\s+[A-Za-z0-9._\-]{16,}`)},
	{"OPENAI_KEY", regexp.MustCompile(`\bsk-[A-Za-z0-9_-]{20,}\b`)},
	{"GOOGLE_API_KEY", regexp.MustCompile(`\bAIza[0-9A-Za-z_\-]{20,}\b`)},
	{"SLACK_TOKEN", regexp.MustCompile(`\bxox[baprs]-[0-9A-Za-z\-]{10,}\b`)},
	{"GENERIC_API_KEY", regexp.MustCompile(`(?i)(?:api_key|apikey|secret_key)\s*[:=]\s*['"]?[A-Za-z0-9_\-]{12,}['"]?`)},
}

// RedactSecrets replaces all 11 secret classes with [REDACTED:<CLASS>].
func RedactSecrets(in string) string {
	out := in
	for _, r := range secretRules {
		out = r.re.ReplaceAllString(out, "[REDACTED:"+r.class+"]")
	}
	return out
}
