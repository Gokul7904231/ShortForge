//go:build ladybug

package graph

import "errors"

// NewLadybugStore is reserved for Linux/Docker Control Plane images compiled with -tags ladybug.
func NewLadybugStore(dbPath string) (GraphStore, error) {
	return nil, errors.New("LADYBUG_ADAPTER_PENDING_CGO_IMAGE: link github.com/LadybugDB/go-ladybug in Linux build")
}
