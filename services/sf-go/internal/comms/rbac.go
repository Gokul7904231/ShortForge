package comms

import (
	"errors"
	"strings"
)

// Role mirrors proto shortforge.v1.Role.
type Role string

const (
	RoleOverseer  Role = "OVERSEER"
	RoleGuardian  Role = "GUARDIAN"
	RoleAuditor   Role = "AUDITOR"
	RoleSlayer    Role = "SLAYER"
	RoleHealer    Role = "HEALER"
	RoleReMaker   Role = "REMAKER"
	RoleTreasurer Role = "TREASURER"
	RoleWorker    Role = "WORKER"
)

// Action represents a guarded control-plane operation.
type Action string

const (
	ActionApproveWork Action = "ApproveWork"
	ActionCloseAudit  Action = "CloseAudit"
	ActionCommitXP    Action = "CommitXP"
	ActionHeartbeat   Action = "ReportHeartbeat"
	ActionSubmitWork  Action = "SubmitWorkResult"
)

// Envelope carries COMMS != AUTHORITY metadata validated before business logic runs.
type Envelope struct {
	CallerID      string
	Role          Role
	FloorScope    string
	CorrelationID string
	CausationID   string
	FencingEpoch  uint64
	OverseerAuth  bool
}

var ErrPermissionDenied = errors.New("RBAC_PERMISSION_DENIED")
var ErrInvalidEnvelope = errors.New("RBAC_INVALID_ENVELOPE")

// Authorize enforces the fail-closed role matrix before any control-plane handler runs.
func Authorize(env Envelope, action Action) error {
	if strings.TrimSpace(env.CallerID) == "" || strings.TrimSpace(env.CorrelationID) == "" {
		return ErrInvalidEnvelope
	}
	switch action {
	case ActionApproveWork:
		if env.Role != RoleOverseer && env.Role != RoleGuardian {
			return ErrPermissionDenied
		}
	case ActionCloseAudit:
		if env.Role != RoleAuditor && env.Role != RoleOverseer {
			return ErrPermissionDenied
		}
	case ActionCommitXP:
		if env.Role == RoleTreasurer {
			return nil
		}
		if env.Role == RoleOverseer && env.OverseerAuth {
			return nil
		}
		return ErrPermissionDenied
	case ActionHeartbeat, ActionSubmitWork:
		if env.Role != RoleWorker && env.Role != RoleOverseer {
			return ErrPermissionDenied
		}
	default:
		return ErrPermissionDenied
	}
	return nil
}
