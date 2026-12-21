package remaker

import (
	"errors"
	"testing"
)

func TestRepairCapBoundedToTwo(t *testing.T) {
	if err := AllowRepair(1); err != nil {
		t.Fatalf("attempt 1 should be allowed: %v", err)
	}
	if err := AllowRepair(2); err != nil {
		t.Fatalf("attempt 2 should be allowed: %v", err)
	}
	if err := AllowRepair(3); !errors.Is(err, ErrRepairCapExceeded) {
		t.Fatalf("attempt 3 should fail closed with ErrRepairCapExceeded, got: %v", err)
	}
}
