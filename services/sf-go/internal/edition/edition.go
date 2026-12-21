package edition

import "errors"

type Edition string

const (
	PrivateHosted   Edition = "PRIVATE_HOSTED"
	OpenSourceLocal Edition = "OPEN_SOURCE_LOCAL"
)

type Config struct {
	Edition        Edition
	HasCloudCreds  bool
	MultiUserRBAC  bool
	AllowComfyAGPL bool
}

var ErrMissingCloudCreds = errors.New("EDITION_PRIVATE_HOSTED_REQUIRES_CLOUD_CREDS_AND_RBAC")

// Validate enforces the explicit Private Hosted vs Single-User Local OSS split.
func Validate(c Config) error {
	switch c.Edition {
	case OpenSourceLocal:
		return nil
	case PrivateHosted:
		if !c.HasCloudCreds || !c.MultiUserRBAC {
			return ErrMissingCloudCreds
		}
		return nil
	default:
		return errors.New("EDITION_UNKNOWN")
	}
}
