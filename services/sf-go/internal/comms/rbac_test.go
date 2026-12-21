package comms

import (
	"errors"
	"testing"
)

func TestRBACFailClosedMatrix(t *testing.T) {
	// WORKER cannot ApproveWork
	if err := Authorize(Envelope{CallerID: "w1", Role: RoleWorker, CorrelationID: "c1"}, ActionApproveWork); !errors.Is(err, ErrPermissionDenied) {
		t.Fatalf("expected WORKER ApproveWork denied, got: %v", err)
	}
	// REMAKER cannot CloseAudit
	if err := Authorize(Envelope{CallerID: "r1", Role: RoleReMaker, CorrelationID: "c2"}, ActionCloseAudit); !errors.Is(err, ErrPermissionDenied) {
		t.Fatalf("expected REMAKER CloseAudit denied, got: %v", err)
	}
	// SLAYER cannot CommitXP without OVERSEER authorization
	if err := Authorize(Envelope{CallerID: "s1", Role: RoleSlayer, CorrelationID: "c3"}, ActionCommitXP); !errors.Is(err, ErrPermissionDenied) {
		t.Fatalf("expected SLAYER CommitXP denied, got: %v", err)
	}
	// Authorized calls succeed
	if err := Authorize(Envelope{CallerID: "o1", Role: RoleOverseer, CorrelationID: "c4"}, ActionApproveWork); err != nil {
		t.Fatalf("expected OVERSEER ApproveWork allowed, got: %v", err)
	}
	if err := Authorize(Envelope{CallerID: "a1", Role: RoleAuditor, CorrelationID: "c5"}, ActionCloseAudit); err != nil {
		t.Fatalf("expected AUDITOR CloseAudit allowed, got: %v", err)
	}
	if err := Authorize(Envelope{CallerID: "t1", Role: RoleTreasurer, CorrelationID: "c6"}, ActionCommitXP); err != nil {
		t.Fatalf("expected TREASURER CommitXP allowed, got: %v", err)
	}
	// Missing correlation ID fails closed
	if err := Authorize(Envelope{CallerID: "w1", Role: RoleWorker}, ActionHeartbeat); !errors.Is(err, ErrInvalidEnvelope) {
		t.Fatalf("expected missing correlation_id denied, got: %v", err)
	}
}
