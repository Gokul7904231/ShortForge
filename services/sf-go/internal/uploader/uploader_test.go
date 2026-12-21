package uploader

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestValidatePublicURLBlocksPrivate(t *testing.T) {
	blocked := []string{
		"http://127.0.0.1:8080/x",
		"http://localhost/x",
		"http://169.254.169.254/latest/meta-data/",
		"http://10.0.0.1/internal",
		"file:///etc/passwd",
	}
	for _, u := range blocked {
		if err := ValidatePublicURL(u); err == nil {
			t.Errorf("expected SSRF block for %s", u)
		}
	}
}

func TestSSRFClientBlocksRedirectToLoopback(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://127.0.0.1:9999/secret", http.StatusFound)
	}))
	defer ts.Close()
	client := NewSSRFProtectedClient()
	_, err := client.Get(ts.URL)
	if err == nil {
		t.Fatal("expected redirect to loopback to be blocked")
	}
}

func TestStreamPutComputesSHA256(t *testing.T) {
	var gotBytes int64
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		buf := make([]byte, 1024)
		for {
			n, err := r.Body.Read(buf)
			gotBytes += int64(n)
			if err != nil {
				break
			}
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer ts.Close()

	p := filepath.Join(t.TempDir(), "payload.bin")
	if err := os.WriteFile(p, []byte("shortforge-cas-test"), 0o644); err != nil {
		t.Fatal(err)
	}
	sum, size, err := StreamPut(t.Context(), ts.Client(), ts.URL, p)
	if err != nil {
		t.Fatalf("StreamPut failed: %v", err)
	}
	if size != int64(len("shortforge-cas-test")) || len(sum) != 64 || gotBytes != size {
		t.Fatalf("unexpected upload result: sum=%s size=%d gotBytes=%d", sum, size, gotBytes)
	}
}
