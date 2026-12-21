package graph

// NodeType enumerates the 23 canonical ShortForge knowledge graph node types.
type NodeType string

const (
	NodeFloor             NodeType = "Floor"
	NodeRole              NodeType = "Role"
	NodeWorker            NodeType = "Worker"
	NodeGpuPool           NodeType = "GpuPool"
	NodeProvider          NodeType = "Provider"
	NodeAccount           NodeType = "Account"
	NodeOffer             NodeType = "Offer"
	NodeJob               NodeType = "Job"
	NodeWorkOrder         NodeType = "WorkOrder"
	NodeAttempt           NodeType = "Attempt"
	NodeScriptBeat        NodeType = "ScriptBeat"
	NodeAudioSpec         NodeType = "AudioSpec"
	NodeVoiceConfig       NodeType = "VoiceConfig"
	NodeAsset             NodeType = "Asset"
	NodeSceneShard        NodeType = "SceneShard"
	NodeTimelineIR        NodeType = "TimelineIR"
	NodeArtifact          NodeType = "Artifact"
	NodeIncident          NodeType = "Incident"
	NodeRepairCase        NodeType = "RepairCase"
	NodeRootCause         NodeType = "RootCause"
	NodeInstructorRuleset NodeType = "InstructorRuleset"
	NodeDecision          NodeType = "Decision"
	NodeKnowledgeDoc      NodeType = "KnowledgeDoc"
)

// EdgeType enumerates the 12 canonical ShortForge knowledge graph edge types.
type EdgeType string

const (
	EdgeHostedOn    EdgeType = "HOSTED_ON"
	EdgeBelongsTo   EdgeType = "BELONGS_TO"
	EdgeAssignedTo  EdgeType = "ASSIGNED_TO"
	EdgeDependsOn   EdgeType = "DEPENDS_ON"
	EdgeDerivedFrom EdgeType = "DERIVED_FROM"
	EdgeProduced    EdgeType = "PRODUCED"
	EdgeVerifiedBy  EdgeType = "VERIFIED_BY"
	EdgeCausedBy    EdgeType = "CAUSED_BY"
	EdgeRepairedBy  EdgeType = "REPAIRED_BY"
	EdgeGovernedBy  EdgeType = "GOVERNED_BY"
	EdgeSupersedes  EdgeType = "SUPERSEDES"
	EdgeEvidencedBy EdgeType = "EVIDENCED_BY"
)

// Node holds separated metadata fields (never overloaded into one enum).
type Node struct {
	ID             string            `json:"id"`
	Type           NodeType          `json:"type"`
	ContentType    string            `json:"content_type,omitempty"`
	EpistemicState string            `json:"epistemic_state,omitempty"` // observed|sourced|inferred|hypothesized
	Lifecycle      string            `json:"lifecycle,omitempty"`       // candidate|active|superseded|archived
	Verification   string            `json:"verification,omitempty"`    // unverified|verified|disputed
	ValidFrom      string            `json:"valid_from,omitempty"`
	ValidUntil     string            `json:"valid_until,omitempty"`
	OccurredAt     string            `json:"occurred_at,omitempty"`
	Confidence     string            `json:"confidence,omitempty"` // UNKNOWN stays UNKNOWN
	Props          map[string]string `json:"props,omitempty"`
}

type Edge struct {
	From string   `json:"from"`
	To   string   `json:"to"`
	Type EdgeType `json:"type"`
}

// GraphStore is the derived, rebuildable causal/read projection interface.
// Leases, fencing_epoch, and Treasurer XP ledgers live strictly in SQL (internal/store/).
type GraphStore interface {
	UpsertNode(n Node)
	AddEdge(e Edge)
	GetNode(id string) (Node, bool)
	OutEdges(id string) []Edge
	InEdges(id string) []Edge
	Digest() string
	SaveSnapshot(path string) error
	LoadSnapshot(path string) error
}
