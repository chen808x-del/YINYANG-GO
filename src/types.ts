export type Player = 'black' | 'white';
export type CellValue = Player | 'yinyang' | null;
export type GameStatus = 'playing' | 'choosing' | 'revealing' | 'resolving' | 'won' | 'draw';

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
}
