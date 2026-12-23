// Use only the selected pair. A configured TURN service does not show whether
// this connection uses it. Never retain addresses or the underlying report.
export async function selectedRoute(pc: RTCPeerConnection) {
  try {
    const stats = await pc.getStats();
    let pairId: string | undefined;
    stats.forEach(report => {
      if (report.type === 'transport' && report.selectedCandidatePairId) pairId = report.selectedCandidatePairId;
    });
    const pair = pairId && stats.get(pairId);
    if (!pair) return null;
    const types = [stats.get(pair.localCandidateId)?.candidateType, stats.get(pair.remoteCandidateId)?.candidateType];
    if (types.includes('relay')) return 'Relayed';
    if (types.every(type => ['host', 'srflx', 'prflx'].includes(type))) return 'Direct';
  } catch { /* Some browsers do not expose the selected pair. */ }
  return null;
}
