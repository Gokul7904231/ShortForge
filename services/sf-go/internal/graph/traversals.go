package graph

// bfsHops returns unique reachable node IDs up to maxDepth following out-edges.
func bfsHops(g GraphStore, startID string, maxDepth int) []string {
	visited := map[string]bool{startID: true}
	queue := []struct {
		id    string
		depth int
	}{{startID, 0}}
	var out []string
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		out = append(out, cur.id)
		if cur.depth >= maxDepth {
			continue
		}
		for _, e := range g.OutEdges(cur.id) {
			if !visited[e.To] {
				visited[e.To] = true
				queue = append(queue, struct {
					id    string
					depth int
				}{e.To, cur.depth + 1})
			}
		}
	}
	return out
}

// 1. SlayerBlastRadius: Worker -> GpuPool -> Provider -> Floor -> Active Jobs.
func SlayerBlastRadius(g GraphStore, workerID string) []string {
	return bfsHops(g, workerID, 4)
}

// 2. ReMakerSurgicalRepair: FailedRender -> TimelineIR -> AudioSpec -> VoiceConfig -> ScriptBeat.
func ReMakerSurgicalRepair(g GraphStore, failedRenderID string) []string {
	return bfsHops(g, failedRenderID, 4)
}

// 3. HealerSystemicPattern: Incident -> RootCause -> InstructorRuleset -> Floor (>=3 recurring failures).
func HealerSystemicPattern(g GraphStore, rootCauseID string) (recurringCount int, alert bool) {
	for _, e := range g.InEdges(rootCauseID) {
		if e.Type == EdgeCausedBy {
			recurringCount++
		}
	}
	return recurringCount, recurringCount >= 3
}

// 4. AdvisorOptimizationRank: Floor -> Workers -> Providers -> WorkOrders.
func AdvisorOptimizationRank(g GraphStore, floorID string) []string {
	return bfsHops(g, floorID, 3)
}

// 5. AuditorImmutableLineage: 8-hop lineage traversal from Job.
func AuditorImmutableLineage(g GraphStore, jobID string) []string {
	return bfsHops(g, jobID, 8)
}
