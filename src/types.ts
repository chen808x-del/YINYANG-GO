export type Player = 'black' | 'white' | 'both';
export type CellValue = Player | 'yinyang' | null;
export type GameStatus = 'waiting' | 'playing' | 'resolving' | 'won';
export type GameMode = 'local' | 'ai' | 'remote';

export interface Pos {
  r: number;
  c: number;
}

export interface GameState {
  board: CellValue[][];
  currentPlayer: Player;
  winner: Player | null;
  history: { black: Pos; white: Pos; type: 'normal' | 'yinyang' }[];
  status: GameStatus;
  gameMode: GameMode;
  lastMoves: { black: Pos | null; white: Pos | null };
  playerSelections: { black: Pos | null; white: Pos | null };
  winningLines: { pos: Pos[]; owners: Player[] }[];
  resolveSelections: { black: (number | null)[]; white: (number | null)[] };
  lastResolvedPositions?: Pos[];
  turnCount: number;
  restartStatus?: 'none' | `requested_by_${Player}` | 'accepted' | `rejected_by_${Player}`;
  readyToReveal?: { black: boolean; white: boolean };
  players?: { host: string; black?: string | null; white?: string | null };
}
