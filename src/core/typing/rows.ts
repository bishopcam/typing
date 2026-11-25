/**
 * Monkeytype-style row layout: words wrap into rows of ~N words, 3 rows visible.
 * You type rows 1 and 2 without anything moving; stepping onto row 3 shifts everything up one row
 * and a new row pops in at the bottom.
 */

export interface RowLayout {
  /** Row index of each word. */
  wordRow: number[];
  /** Starting column of each word within its row. */
  wordCol: number[];
  /** First word index of each row. */
  rowStart: number[];
}

/** Columns per row so that ~wordsPerRow average words fit. */
export function charsPerRow(wordsPerRow: number, avgWordLen: number): number {
  return Math.max(10, Math.round(wordsPerRow * (avgWordLen + 1)) - 1);
}

/** Lay out words (by display length) into rows of at most `cols` columns, one space between words. */
export function layoutRows(displayLens: readonly number[], cols: number): RowLayout {
  const wordRow: number[] = [];
  const wordCol: number[] = [];
  const rowStart: number[] = [0];
  let row = 0;
  let col = 0;
  for (let i = 0; i < displayLens.length; i++) {
    const len = displayLens[i];
    if (col > 0 && col + len > cols) {
      row++;
      col = 0;
      rowStart.push(i);
    }
    wordRow.push(row);
    wordCol.push(col);
    col += len + 1;
  }
  return { wordRow, wordCol, rowStart };
}

/**
 * Which row should be at the top of the 3-row window.
 * Only ever scrolls forward: once the player reaches the last visible row, shift so they sit on the second-to-last.
 */
export function nextTopRow(playerRow: number, top: number, visibleRows = 3): number {
  const lastBeforeScroll = top + visibleRows - 2;
  if (playerRow > lastBeforeScroll) return playerRow - (visibleRows - 2);
  return top;
}
