export type Player = 'black' | 'white';
export type CellValue = Player | 'yinyang' | null;
export type GameStatus = 'playing' | 'choosing' | 'revealing' | 'resolving' | 'won' | 'draw' | 'waiting';
export type GameMode = 'local' | 'ai' | 'remote';

export interface Pos {
  r: number;
  c: number;
}

export interface GameState {
  board: CellValue[][];
  currentPlayer: Player | 'both';
  winner: Player | 'both' | null;
  history: { black: Pos; white: Pos; type: 'normal' | 'yinyang' }[];
  status: GameStatus;
  gameMode: GameMode;
  lastMoves: { black: Pos | null; white: Pos | null };
  playerSelections: {
    black: Pos | null;
    white: Pos | null;
  };
  winningLines: { pos: Pos[]; owners: Player[] }[];
  resolveSelections: {
    black: (number | null)[]; 
    white: (number | null)[];
  };
  turnCount: number;
  readyToReveal?: {
    black: boolean;
    white: boolean;
  };
  lastResolvedPositions?: Pos[];
  restartStatus?: 'none' | 'requested_by_black' | 'requested_by_white' | 'rejected_by_black' | 'rejected_by_white' | 'accepted';
}
