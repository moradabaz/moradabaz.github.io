export type CellInspection = {
  output: number; input: number; ids: number[]; members: number[]; peers: number[];
  fn: string; view: string; ordered: boolean; frameKind: string; frameClause: string;
  offset: number; countStar: boolean; inputValue: unknown; inputKey: string; outputKey: string;
};
export function explainCell(c: CellInspection): string {
  const included = c.members.includes(c.input);
  const out = c.ids.indexOf(c.output) + 1, input = c.ids.indexOf(c.input) + 1;
  const lead = `Input #${c.input} → output #${c.output}: ${included ? 'included' : 'excluded'}. Both rows belong to the same partition. `;
  let why: string;
  if (c.view === 'square' || (!c.ordered && (c.view === 'stair' || c.frameKind === 'partition'))) {
    why = 'The whole-partition frame includes every input row, regardless of its position.';
  } else if (c.view === 'actual' && ['LAG','LEAD'].includes(c.fn)) {
    const target = out + (c.fn === 'LAG' ? -c.offset : c.offset);
    why = `${c.fn} reads exactly ${c.offset} position(s) ${c.fn === 'LAG' ? 'before' : 'after'} output position ${out}. `
      + (target < 1 || target > c.ids.length ? 'That position does not exist, so no input row is read and the SQL default (or NULL) is returned.' : `It reads position ${target}; this input is at position ${input}.`);
  } else if (c.view === 'actual' && c.fn === 'ROW_NUMBER') {
    why = `ROW_NUMBER counts positions through the output row at position ${out}. Input position ${input} ${included ? 'is part of that prefix' : 'comes after the output row'}. This is ranking context, not an aggregate frame.`;
  } else if (c.view === 'actual' && c.fn === 'RANK') {
    why = c.peers.includes(c.input) ? 'This input shares the current ORDER BY key and belongs to the same peer group. Ties receive the same rank.' : included ? 'This input precedes the current peer group in window order and contributes to the rank position.' : 'This input follows the current peer group in window order and does not determine its rank.';
  } else if (c.view === 'stair' || c.frameKind === 'range' && c.frameClause.toUpperCase().includes('UNBOUNDED PRECEDING') && c.frameClause.toUpperCase().includes('CURRENT ROW')) {
    why = c.peers.includes(c.input) ? `The cumulative RANGE includes all peers with the current ORDER BY key (${c.outputKey}), even peers displayed later.` : included ? `Input key (${c.inputKey}) comes before output key (${c.outputKey}) in the selected window order, so it is included.` : `Input key (${c.inputKey}) comes after output key (${c.outputKey}) in the selected window order, so it is excluded.`;
  } else {
    const positions = c.members.map(id => c.ids.indexOf(id) + 1).filter(pos => pos > 0);
    why = `${c.frameClause}. Input position ${input}; output position ${out}. `;
    if (!positions.length) why += 'This output has an empty frame, so no input is included.';
    else {
      const first = Math.min(...positions), last = Math.max(...positions);
      why += `DuckDB resolves this frame to positions ${first}–${last}. ` + (included ? 'This input falls inside those bounds.' : input < first ? 'This input falls before the start of the frame.' : 'This input falls after the end of the frame.');
      if (c.frameKind === 'range') why += ` Bounds are determined by ORDER BY values, not row counts. Input key: (${c.inputKey}); output key: (${c.outputKey}).`;
    }
  }
  if (included && ['SUM','AVG','COUNT'].includes(c.fn) && !c.countStar && c.inputValue == null) why += ' Its value is NULL: it belongs to the frame but is ignored by this aggregate.';
  if (included && c.fn === 'COUNT' && c.countStar) why += ' COUNT(*) counts this row as 1, even when some columns are NULL.';
  if (c.view !== 'actual') why += ' This is a reference frame; the actual SQL result is unchanged.';
  return lead + why;
}
