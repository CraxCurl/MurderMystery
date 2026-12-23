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
