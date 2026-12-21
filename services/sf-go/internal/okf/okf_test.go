package okf

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseFrontmatterStrictAndUnknownConfidence(t *testing.T) {
	if _, err := ParseFrontmatter("no frontmatter"); err == nil {
		t.Fatal("expected missing frontmatter error")
	}
	if _, err := ParseFrontmatter("---\nid: ok\nmalformedline\n---\nbody"); err == nil {
		t.Fatal("expected malformed YAML error")
	}
	doc, err := ParseFrontmatter("---\nid: test\ntitle: Hello\n---\nBody text")
	if err != nil {
		t.Fatalf("unexpected parse error: %v", err)
	}
	if doc.Confidence != "UNKNOWN" {
		t.Fatalf("expected UNKNOWN confidence preserved, got %q", doc.Confidence)
	}
}

func TestRedactAll11SecretClasses(t *testing.T) {
	samples := []struct {
		class string
		raw   string
	}{
		{"PEM_PRIVATE_KEY", "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----"},
		{"GITHUB_PAT", "ghp_1234567890abcdefghij123456"},
		{"JWT", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghij123456"},
		{"AWS_ACCESS_KEY", "AKIAIOSFODNN7EXAMPLE"},
		{"AWS_SECRET_KEY", "aws_secret_access_key=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"},
		{"DB_URI", "postgres://admin:secretpass@db.example.com:5432/sf"},
		{"BEARER_TOKEN", "Bearer abcdefghijklmnopqrstuvwxyz1234"},
		{"OPENAI_KEY", "sk-proj1234567890abcdefghijklmnop"},
		{"GOOGLE_API_KEY", "AIzaSyD1234567890abcdefghijklmno"},
		{"SLACK_TOKEN", "xoxb-1234567890-abcdefghij"},
		{"GENERIC_API_KEY", "api_key=supersecretvalue12345"},
	}
	for _, s := range samples {
		got := RedactSecrets(s.raw)
		want := "[REDACTED:" + s.class + "]"
		if !strings.Contains(got, want) {
			t.Errorf("class %s not redacted: got %q", s.class, got)
		}
	}
}

func TestContextCompilerTokenBudgets(t *testing.T) {
	big := strings.Repeat("word ", 20000)
	for tier, limit := range map[ContextTier]int{
		TierReflex:     500,
		TierDeliberate: 4000,
		TierDeep:       15000,
	} {
		_, used := CompileContext(tier, big)
		if used != limit {
			t.Fatalf("tier %s expected %d tokens, got %d", tier, limit, used)
		}
	}
}

func TestRealOKFDirectorySmoke(t *testing.T) {
	okfDir := filepath.Join("..", "..", "..", "..", ".okf")
	entries, err := os.ReadDir(okfDir)
	if err != nil {
		t.Fatalf("failed to read .okf dir: %v", err)
	}
	parsed := 0
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(okfDir, e.Name()))
		if err != nil {
			t.Fatal(err)
		}
		if strings.HasPrefix(strings.TrimPrefix(string(raw), "\ufeff"), "---") {
			if _, err := ParseFrontmatter(string(raw)); err == nil {
				parsed++
			}
		}
	}
	t.Logf("real .okf/ markdown files with valid frontmatter parsed=%d", parsed)
}
