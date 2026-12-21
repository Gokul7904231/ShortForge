package edition

import "testing"

func TestEditionSplit(t *testing.T) {
	// OPEN_SOURCE_LOCAL boots cleanly with zero cloud creds.
	if err := Validate(Config{Edition: OpenSourceLocal}); err != nil {
		t.Fatalf("expected OPEN_SOURCE_LOCAL valid without cloud creds, got %v", err)
	}
	// PRIVATE_HOSTED requires cloud creds + multi-user RBAC.
	if err := Validate(Config{Edition: PrivateHosted}); err == nil {
		t.Fatal("expected PRIVATE_HOSTED without creds/RBAC to fail closed")
	}
	if err := Validate(Config{Edition: PrivateHosted, HasCloudCreds: true, MultiUserRBAC: true}); err != nil {
		t.Fatalf("expected configured PRIVATE_HOSTED valid, got %v", err)
	}
}
