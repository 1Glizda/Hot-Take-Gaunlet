/**
 * Crisp High-Contrast Neon Blue SVG + DOM Bracket Tree Renderer + Camera Focus
 * Styled with original Bracketeering glowing #0099FF connectors & luminous joint nodes
 */

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderBracketTree(stageEl, tree, { hideAnswers = false } = {}) {
  if (!tree) return;
  const W = 1208;
  const H = 522;
  const padX = 20;
  const padY = 14;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;
  const rounds = tree.rounds || [];
  const R = rounds.length;
  const entries = tree.entries || {};
  const activeRound = tree.currentRoundIndex || 0;
  const activeMatch = tree.currentMatchupIndex || 0;

  let svgLines = '';
  let svgDots = '';
  let nodesHtml = '';

  const colWidth = innerW / Math.max(1, R);

  for (let r = 0; r < R; r++) {
    const ms = rounds[r];
    const rowStep = innerH / Math.max(1, ms.length);
    for (let m = 0; m < ms.length; m++) {
      const match = ms[m];
      const cx = padX + colWidth * (r + 0.5);
      const cy = padY + rowStep * (m + 0.5);

      const le = entries[match.leftEntryId];
      const re = entries[match.rightEntryId];
      const isCur = r === activeRound && m === activeMatch;
      const boxH = Math.min(58, Math.max(22, rowStep - 6));
      const boxW = Math.min(246, colWidth - 28);

      const leftWon = match.winnerEntryId && match.winnerEntryId === match.leftEntryId;
      const rightWon = match.winnerEntryId && match.winnerEntryId === match.rightEntryId;

      const fontSize = boxH < 28 ? 10 : boxH < 40 ? 12 : 14;
      const lineH = boxH < 30 ? '1.04' : '1.18';
      const padBox = boxH < 30 ? '1px 8px' : '3px 10px';
      const leftLabel = hideAnswers ? (le?.text ? '✓ ÎNSCRIS' : 'SCRIE…') : (le ? le.text : 'TBD');
      const rightLabel = hideAnswers ? (re?.text ? '✓ ÎNSCRIS' : 'SCRIE…') : (re ? re.text : 'TBD');
      const leftCol = hideAnswers ? (le?.text ? '#3CFFA0' : 'rgba(255,255,255,0.42)') : (leftWon ? '#FFEB00' : '#FF9FD6');
      const rightCol = hideAnswers ? (re?.text ? '#3CFFA0' : 'rgba(255,255,255,0.42)') : (rightWon ? '#FFEB00' : '#8EE5FF');
      nodesHtml += `
        <div class="b-node ${isCur ? 'active' : ''}" style="position:absolute;left:${cx - boxW / 2}px;top:${cy - boxH / 2}px;width:${boxW}px;height:${boxH}px;background:${isCur ? 'linear-gradient(135deg, rgba(223,79,167,0.42), rgba(14,6,44,0.96))' : 'rgba(13,6,42,0.95)'};border:${isCur ? '2.5px solid #FFEB00' : '2px solid rgba(0,153,255,0.62)'};border-radius:10px;padding:${padBox};display:flex;flex-direction:column;justify-content:center;font-family:var(--font-body);font-size:${fontSize}px;line-height:${lineH};overflow:hidden;box-shadow:${isCur ? '0 0 22px rgba(255,235,0,0.55)' : '0 4px 14px rgba(0,0,0,0.55)'};">
          <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${leftCol};">${esc(leftLabel)}</div>
          <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${rightCol};">${esc(rightLabel)}</div>
        </div>
      `;

      if (r + 1 < R) {
        const nextIdx = Math.floor(m / 2);
        const nextCy = padY + (innerH / rounds[r + 1].length) * (nextIdx + 0.5);
        const nextCx = padX + colWidth * (r + 1.5);
        const x1 = cx + boxW / 2;
        const x2 = nextCx - Math.min(246, colWidth - 28) / 2;
        const midX = (x1 + x2) / 2;
        const lit = Boolean(match.winnerEntryId);
        const col = lit ? '#FFEB00' : '#0099FF';
        svgLines += `<path d="M${x1},${cy} H${midX} V${nextCy} H${x2}" fill="none" stroke="${col}" stroke-opacity="${lit ? 0.95 : 0.62}" stroke-width="${lit ? 3.2 : 2.2}" />`;
        svgDots += `<circle cx="${midX}" cy="${cy}" r="${lit ? 3.5 : 2.6}" fill="${lit ? '#FFFFFF' : '#5DBDE3'}" />`;
      }
    }
  }

  stageEl.innerHTML = `
    <svg width="${W}" height="${H}" style="position:absolute;inset:0;pointer-events:none;">${svgLines}${svgDots}</svg>
    ${nodesHtml}
  `;
  stageEl.style.transform = 'translate(0px, 0px) scale(1)';
}
