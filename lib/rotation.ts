/** Keep valid assignments in join order, filling each group before repeating. */
export function rotateCases(ids: string[], assigned: string[], swap?: { index: number; caseId: string }) {
  if (!ids.length) return [];
  const result: string[] = [];
  for (let start = 0; start < assigned.length; start += ids.length) {
    const group = assigned.slice(start, start + ids.length);
    const remaining = new Set(ids);
    const fill: number[] = [];
    group.forEach((id, index) => {
      if (!remaining.delete(id)) fill.push(index);
    });
    const unused = Array.from(remaining);
    fill.forEach((index, i) => { group[index] = unused[i]; });

    if (swap && swap.index >= start && swap.index < start + group.length && ids.includes(swap.caseId)) {
      const current = swap.index - start;
      const other = group.indexOf(swap.caseId);
      if (other !== -1) group[other] = group[current];
      group[current] = swap.caseId;
    }
    result.push(...group);
  }
  return result;
}

/**
 * Assign each team a mystery for the next round, avoiding repetition until
 * all available cases have been played and balancing cases across teams.
 */
export function assignNextRoundCases(
  ids: string[],
  teams: Array<{ playedCaseIds?: string[]; lastCaseId?: string }>,
  roundNumber: number
): string[] {
  if (!ids.length || !teams.length) return [];
  const roundCounts = new Map<string, number>(ids.map(id => [id, 0]));
  const result: string[] = [];

  for (let teamIndex = 0; teamIndex < teams.length; teamIndex++) {
    const team = teams[teamIndex];
    const playedCounts = new Map<string, number>(ids.map(id => [id, 0]));
    for (const played of team.playedCaseIds || []) {
      if (playedCounts.has(played)) playedCounts.set(played, playedCounts.get(played)! + 1);
    }

    const minPlayed = Math.min(...ids.map(id => playedCounts.get(id)!));
    let candidates = ids.filter(id => playedCounts.get(id) === minPlayed);
    if (ids.length > 1 && team.lastCaseId) {
      const nonRepeat = candidates.filter(id => id !== team.lastCaseId);
      if (nonRepeat.length) candidates = nonRepeat;
    }

    const minRoundCount = Math.min(...candidates.map(id => roundCounts.get(id)!));
    const balanced = candidates.filter(id => roundCounts.get(id) === minRoundCount);

    // Deterministic rotation offset keeps teams cycling cleanly through cases.
    const offset = (teamIndex + Math.max(0, roundNumber - 1)) % ids.length;
    const preferredOrder = ids.slice(offset).concat(ids.slice(0, offset));
    const chosen = preferredOrder.find(id => balanced.includes(id)) || balanced[0];

    roundCounts.set(chosen, (roundCounts.get(chosen) || 0) + 1);
    result.push(chosen);
  }
  return result;
}
