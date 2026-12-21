package graph

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"sync"
)

// MemoryStore is the pure-Go CGO_ENABLED=0 indexed adjacency GraphStore.
type MemoryStore struct {
	mu    sync.RWMutex
	nodes map[string]Node
	out   map[string][]Edge
	in    map[string][]Edge
	edges []Edge
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		nodes: make(map[string]Node),
		out:   make(map[string][]Edge),
		in:    make(map[string][]Edge),
	}
}

func (s *MemoryStore) UpsertNode(n Node) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if n.Confidence == "" {
		n.Confidence = "UNKNOWN"
	}
	s.nodes[n.ID] = n
}

func (s *MemoryStore) AddEdge(e Edge) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.edges = append(s.edges, e)
	s.out[e.From] = append(s.out[e.From], e)
	s.in[e.To] = append(s.in[e.To], e)
}

func (s *MemoryStore) GetNode(id string) (Node, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	n, ok := s.nodes[id]
	return n, ok
}

func (s *MemoryStore) OutEdges(id string) []Edge {
	s.mu.RLock()
	defer s.mu.RUnlock()
	res := make([]Edge, len(s.out[id]))
	copy(res, s.out[id])
	return res
}

func (s *MemoryStore) InEdges(id string) []Edge {
	s.mu.RLock()
	defer s.mu.RUnlock()
	res := make([]Edge, len(s.in[id]))
	copy(res, s.in[id])
	return res
}

// Digest computes a deterministic canonical SHA-256 over sorted node IDs and sorted edge tuples.
func (s *MemoryStore) Digest() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	nodeIDs := make([]string, 0, len(s.nodes))
	for id := range s.nodes {
		nodeIDs = append(nodeIDs, id)
	}
	sort.Strings(nodeIDs)

	edgeKeys := make([]string, len(s.edges))
	for i, e := range s.edges {
		edgeKeys[i] = e.From + "|" + string(e.Type) + "|" + e.To
	}
	sort.Strings(edgeKeys)

	h := sha256.New()
	for _, id := range nodeIDs {
		n := s.nodes[id]
		h.Write([]byte("N:" + id + ":" + string(n.Type) + ":" + n.Confidence + "\n"))
	}
	for _, ek := range edgeKeys {
		h.Write([]byte("E:" + ek + "\n"))
	}
	return hex.EncodeToString(h.Sum(nil))
}

type snapshotPayload struct {
	Nodes []Node `json:"nodes"`
	Edges []Edge `json:"edges"`
}

func (s *MemoryStore) SaveSnapshot(path string) error {
	s.mu.RLock()
	p := snapshotPayload{
		Nodes: make([]Node, 0, len(s.nodes)),
		Edges: make([]Edge, len(s.edges)),
	}
	for _, n := range s.nodes {
		p.Nodes = append(p.Nodes, n)
	}
	copy(p.Edges, s.edges)
	s.mu.RUnlock()

	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (s *MemoryStore) LoadSnapshot(path string) error {
	raw, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	var p snapshotPayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.nodes = make(map[string]Node, len(p.Nodes))
	s.out = make(map[string][]Edge)
	s.in = make(map[string][]Edge)
	s.edges = make([]Edge, 0, len(p.Edges))
	for _, n := range p.Nodes {
		s.nodes[n.ID] = n
	}
	for _, e := range p.Edges {
		s.edges = append(s.edges, e)
		s.out[e.From] = append(s.out[e.From], e)
		s.in[e.To] = append(s.in[e.To], e)
	}
	return nil
}
