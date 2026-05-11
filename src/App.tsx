/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useMemo, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { RotateCcw, Undo2, Trophy, User, Eye, EyeOff, CheckCircle2, Play, Bot, ArrowLeft } from 'lucide-react';
import { Player, CellValue, GameState, GameStatus, Pos, GameMode } from './types';

const BOARD_SIZE = 15;

export default function App() {
  const [view, setView] = useState<'home' | 'game'>('home');
  const [gameState, setGameState] = useState<GameState>({
    board: Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null)),
    currentPlayer: 'both',
    winner: null,
    history: [],
    status: 'playing',
    gameMode: 'local',
    lastMoves: { black: null, white: null },
    playerSelections: { black: null, white: null },
    winningLines: [],
    resolveSelections: { black: [], white: [] },
    turnCount: 0,
  });

  const [showSelections, setShowSelections] = useState(false);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Simple AI Logic
  const getAIMove = useCallback((board: CellValue[][], player: Player, turnCount: number): Pos => {
    // If it's first turn, AI must play in the central 3x3
    if (turnCount === 0) {
      const centralSpots = [];
      for (let r = 6; r <= 8; r++) {
        for (let c = 6; c <= 8; c++) {
          if (!board[r][c]) centralSpots.push({ r, c });
        }
      }
      return centralSpots[Math.floor(Math.random() * centralSpots.length)];
    }

    // scoring spots
    let bestScore = -1;
    let bestPos = { r: 7, c: 7 };

    const opponent = player === 'black' ? 'white' : 'black';

    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (board[r][c]) continue;

        let score = 0;
        const directions = [[0,1], [1,0], [1,1], [1,-1]];
        
        for (const [dr, dc] of directions) {
          // Check our potential lines
          let ourCount = 0;
          for (let i = -4; i <= 4; i++) {
            if (i === 0) continue;
            const nr = r + dr * i;
            const nc = c + dc * i;
            if (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE) {
              if (board[nr][nc] === player || board[nr][nc] === 'yinyang') ourCount++;
            }
          }
          // Check opponent's potential lines to block
          let oppCount = 0;
          for (let i = -4; i <= 4; i++) {
            if (i === 0) continue;
            const nr = r + dr * i;
            const nc = c + dc * i;
            if (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE) {
              if (board[nr][nc] === opponent || board[nr][nc] === 'yinyang') oppCount++;
            }
          }
          score += Math.pow(10, ourCount) + Math.pow(10, oppCount);
        }
        
        // Add random spice
        score += Math.random() * 5;

        if (score > bestScore) {
          bestScore = score;
          bestPos = { r, c };
        }
      }
    }
    return bestPos;
  }, []);

  // Trigger victory modal delay
  useEffect(() => {
    if (gameState.status === 'won') {
      const timer = setTimeout(() => setShowVictoryModal(true), 1500);
      return () => clearTimeout(timer);
    } else {
      setShowVictoryModal(false);
    }
  }, [gameState.status]);

  // AI resolving its selections
  useEffect(() => {
    if (gameState.gameMode === 'ai' && gameState.status === 'resolving') {
      const timer = setTimeout(() => {
        setGameState(prev => {
          const newWhiteSelections = [...prev.resolveSelections.white];
          prev.winningLines.forEach((line, i) => {
            if (line.owners.includes('white') && newWhiteSelections[i] === null) {
              // Just pick the first available spot for simplicity in resolution or random
              newWhiteSelections[i] = Math.floor(Math.random() * 5);
            }
          });
          return {
            ...prev,
            resolveSelections: { ...prev.resolveSelections, white: newWhiteSelections }
          };
        });
      }, 800);
      return () => clearTimeout(timer);
    }
  }, [gameState.status, gameState.gameMode, gameState.winningLines]);

  // AI Selection logic
  useEffect(() => {
    if (gameState.gameMode === 'ai' && gameState.status === 'playing' && gameState.playerSelections.black && !gameState.playerSelections.white) {
      const timer = setTimeout(() => {
        const move = getAIMove(gameState.board, 'white', gameState.turnCount);
        handleSelect(move.r, move.c, 'white');
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [gameState.playerSelections.black, gameState.playerSelections.white, gameState.gameMode, gameState.status, gameState.board, gameState.turnCount, getAIMove]);

  // Helper to check if a cell is part of any winning line
  const isWinningCell = (r: number, c: number) => {
    if (gameState.status !== 'won') return false;
    return gameState.winningLines.some(line => 
      line.pos.some(p => p.r === r && p.c === c)
    );
  };

  // Helper to check if a piece matches a player (including Yin-Yang)
  const matchesPlayer = (value: CellValue, player: Player): boolean => {
    if (value === 'yinyang') return true;
    return value === player;
  };

  // Check if a line is pure color (no Yin-Yang)
  const isPureLine = (board: CellValue[][], line: Pos[], player: Player): boolean => {
    return line.every(p => board[p.r][p.c] === player);
  };

  // Find all lines of 5 for a player
  const findAllWinningLines = (board: CellValue[][], player: Player): Pos[][] => {
    const directions = [[0, 1], [1, 0], [1, 1], [1, -1]];
    const lines: Pos[][] = [];
    const visited = new Set<string>();

    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (!matchesPlayer(board[r][c], player)) continue;

        for (const [dr, dc] of directions) {
          const line: Pos[] = [{ r, c }];
          for (let i = 1; i < 5; i++) {
            const nr = r + dr * i;
            const nc = c + dc * i;
            if (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && matchesPlayer(board[nr][nc], player)) {
              line.push({ r: nr, c: nc });
            } else break;
          }
          if (line.length >= 5) {
            const key = line.slice(0, 5).map(p => `${p.r},${p.c}`).sort().join('|');
            if (!visited.has(key)) {
              lines.push(line.slice(0, 5));
              visited.add(key);
            }
          }
        }
      }
    }
    return lines;
  };

  const isValidInitialMove = (r: number, c: number) => {
    if (gameState.turnCount > 0) return true;
    // For turn 1 on a 15x15 board, central 3x3 is around index 7 (6, 7, 8)
    return r >= 6 && r <= 8 && c >= 6 && c <= 8;
  };

  const handleSelect = (r: number, c: number, player: Player) => {
    if (gameState.status !== 'playing' || gameState.board[r][c]) return;
    
    if (!isValidInitialMove(r, c)) {
      setErrorMessage('首回合请落子于中央3*3区域内');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }

    setErrorMessage(null);
    setGameState(prev => ({
      ...prev,
      playerSelections: {
        ...prev.playerSelections,
        [player]: { r, c }
      }
    }));
  };

  const handleReveal = () => {
    const { black, white } = gameState.playerSelections;
    if (!black || !white) return;

    const newBoard = gameState.board.map(row => [...row]);
    let moveType: 'normal' | 'yinyang' = 'normal';

    if (black.r === white.r && black.c === white.c) {
      newBoard[black.r][black.c] = 'yinyang';
      moveType = 'yinyang';
    } else {
      newBoard[black.r][black.c] = 'black';
      newBoard[white.r][white.c] = 'white';
    }

    // Identify all winning lines for both
    const blackLines = findAllWinningLines(newBoard, 'black');
    const whiteLines = findAllWinningLines(newBoard, 'white');
    
    // Combine and deduplicate lines, tracking owners
    const lineMap = new Map<string, { pos: Pos[]; owners: Player[] }>();
    
    blackLines.forEach(line => {
      const key = line.map(p => `${p.r},${p.c}`).sort().join('|');
      const owners: Player[] = ['black'];
      if (line.some(p => newBoard[p.r][p.c] === 'yinyang')) {
        owners.push('white');
      }
      lineMap.set(key, { pos: line, owners });
    });

    whiteLines.forEach(line => {
      const key = line.map(p => `${p.r},${p.c}`).sort().join('|');
      const existing = lineMap.get(key);
      if (existing) {
        if (!existing.owners.includes('white')) existing.owners.push('white');
        if (line.some(p => newBoard[p.r][p.c] === 'yinyang') && !existing.owners.includes('black')) {
           existing.owners.push('black');
        }
      } else {
        const owners: Player[] = ['white'];
        if (line.some(p => newBoard[p.r][p.c] === 'yinyang')) {
            owners.push('black');
        }
        lineMap.set(key, { pos: line, owners });
      }
    });

    const allLines = Array.from(lineMap.values());

    // Pure Win Condition: One side has pure lines AND the other side has NO lines at all
    const pureBlackLines = allLines.filter(l => l.owners.length === 1 && l.owners[0] === 'black' && isPureLine(newBoard, l.pos, 'black'));
    const pureWhiteLines = allLines.filter(l => l.owners.length === 1 && l.owners[0] === 'white' && isPureLine(newBoard, l.pos, 'white'));

    const onlyBlackWin = pureBlackLines.length > 0 && whiteLines.length === 0;
    const onlyWhiteWin = pureWhiteLines.length > 0 && blackLines.length === 0;

    if (onlyBlackWin) {
      setGameState(prev => ({ 
        ...prev, 
        board: newBoard, 
        status: 'won', 
        winner: 'black', 
        winningLines: pureBlackLines,
        turnCount: prev.turnCount + 1 
      }));
    } else if (onlyWhiteWin) {
      setGameState(prev => ({ 
        ...prev, 
        board: newBoard, 
        status: 'won', 
        winner: 'white', 
        winningLines: pureWhiteLines,
        turnCount: prev.turnCount + 1 
      }));
    } else if (allLines.length > 0) {
      // Trigger Rule 4 & 5
      setGameState(prev => ({
        ...prev,
        board: newBoard,
        status: 'resolving',
        winningLines: allLines,
        resolveSelections: {
          black: Array(allLines.length).fill(null),
          white: Array(allLines.length).fill(null)
        },
        lastMoves: { black, white },
        history: [...prev.history, { black, white, type: moveType }],
        turnCount: prev.turnCount + 1,
        playerSelections: { black: null, white: null }
      }));
    } else {
      setGameState(prev => ({
        ...prev,
        board: newBoard,
        lastMoves: { black, white },
        history: [...prev.history, { black, white, type: moveType }],
        turnCount: prev.turnCount + 1,
        playerSelections: { black: null, white: null }
      }));
    }
    setShowSelections(false);
  };

  const handleResolveSelect = (lineIndex: number, cellIndex: number, player: Player) => {
    if (gameState.status !== 'resolving') return;
    const line = gameState.winningLines[lineIndex];
    if (!line.owners.includes(player)) return;

    setGameState(prev => {
      const newSelections = [...prev.resolveSelections[player]];
      newSelections[lineIndex] = cellIndex;
      return {
        ...prev,
        resolveSelections: {
          ...prev.resolveSelections,
          [player]: newSelections
        }
      };
    });
  };

  const handleConfirmResolve = () => {
    const { black, white } = gameState.resolveSelections;
    
    // Check if all REQUIRED selections are made
    const allSet = gameState.winningLines.every((line, i) => {
      if (line.owners.includes('black') && black[i] === null) return false;
      if (line.owners.includes('white') && white[i] === null) return false;
      return true;
    });

    if (!allSet) return;

    const newBoard = gameState.board.map(row => [...row]);

    // Clear all pieces in all winning lines
    gameState.winningLines.forEach(line => {
      line.pos.forEach(pos => {
        newBoard[pos.r][pos.c] = null;
      });
    });

    // Place new pieces based on selections and owners
    gameState.winningLines.forEach((line, i) => {
      const hasBlack = line.owners.includes('black');
      const hasWhite = line.owners.includes('white');

      if (hasBlack && hasWhite) {
        const bIdx = black[i]!;
        const wIdx = white[i]!;
        if (bIdx === wIdx) {
          const pos = line.pos[bIdx];
          newBoard[pos.r][pos.c] = 'yinyang';
        } else {
          const bPos = line.pos[bIdx];
          const wPos = line.pos[wIdx];
          newBoard[bPos.r][bPos.c] = 'black';
          newBoard[wPos.r][wPos.c] = 'white';
        }
      } else if (hasBlack) {
        const bIdx = black[i]!;
        const bPos = line.pos[bIdx];
        newBoard[bPos.r][bPos.c] = 'black';
      } else if (hasWhite) {
        const wIdx = white[i]!;
        const wPos = line.pos[wIdx];
        newBoard[wPos.r][wPos.c] = 'white';
      }
    });

    // Final win condition check
    const finalBlackLines = findAllWinningLines(newBoard, 'black');
    const finalWhiteLines = findAllWinningLines(newBoard, 'white');
    
    const combinedLines = new Map<string, { pos: Pos[]; owners: Player[] }>();
    finalBlackLines.forEach(l => {
        const key = l.map(p => `${p.r},${p.c}`).sort().join('|');
        const owners: Player[] = ['black'];
        if (l.some(p => newBoard[p.r][p.c] === 'yinyang')) owners.push('white');
        combinedLines.set(key, { pos: l, owners });
    });
    finalWhiteLines.forEach(l => {
        const key = l.map(p => `${p.r},${p.c}`).sort().join('|');
        const ex = combinedLines.get(key);
        if (ex) { 
            if (!ex.owners.includes('white')) ex.owners.push('white');
            if (l.some(p => newBoard[p.r][p.c] === 'yinyang') && !ex.owners.includes('black')) ex.owners.push('black');
        } else {
            const owners: Player[] = ['white'];
            if (l.some(p => newBoard[p.r][p.c] === 'yinyang')) owners.push('black');
            combinedLines.set(key, { pos: l, owners });
        }
    });
    
    const nextLines = Array.from(combinedLines.values());

    const pureB = nextLines.filter(l => l.owners.length === 1 && l.owners[0] === 'black' && isPureLine(newBoard, l.pos, 'black'));
    const pureW = nextLines.filter(l => l.owners.length === 1 && l.owners[0] === 'white' && isPureLine(newBoard, l.pos, 'white'));

    if (pureB.length > 0 && finalWhiteLines.length === 0) {
      setGameState(prev => ({ ...prev, board: newBoard, status: 'won', winner: 'black', winningLines: pureB }));
    } else if (pureW.length > 0 && finalBlackLines.length === 0) {
      setGameState(prev => ({ ...prev, board: newBoard, status: 'won', winner: 'white', winningLines: pureW }));
    } else if (nextLines.length > 0) {
      setGameState(prev => ({
        ...prev,
        board: newBoard,
        status: 'resolving',
        winningLines: nextLines,
        resolveSelections: {
          black: Array(nextLines.length).fill(null),
          white: Array(nextLines.length).fill(null)
        }
      }));
    } else {
      setGameState(prev => ({
        ...prev,
        board: newBoard,
        status: 'playing',
        winningLines: [],
        resolveSelections: { black: [], white: [] }
      }));
    }
  };

  const startGame = (mode: GameMode) => {
    setGameState({
      board: Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null)),
      currentPlayer: 'both',
      winner: null,
      history: [],
      status: 'playing',
      gameMode: mode,
      lastMoves: { black: null, white: null },
      playerSelections: { black: null, white: null },
      winningLines: [],
      resolveSelections: { black: [], white: [] },
      turnCount: 0,
    });
    setShowSelections(false);
    setView('game');
  };

  const resetGame = () => {
    startGame(gameState.gameMode);
  };

  const goToHome = () => {
    setView('home');
  };

  if (view === 'home') {
    return (
      <div className="min-h-screen bg-[#FDFCF8] text-[#2C2C2C] flex flex-col items-center justify-center p-4 font-sans leading-relaxed relative overflow-hidden">
        {/* Background Accents */}
        <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-[#D4AF37]/5 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-black/5 rounded-full blur-[100px] pointer-events-none" />

        <motion.div 
          initial={{ opacity: 0, y: 20 }} 
          animate={{ opacity: 1, y: 0 }} 
          className="text-center z-10"
        >
          <div className="mb-8 flex justify-center gap-4">
            <motion.div 
              animate={{ rotate: 360 }} 
              transition={{ repeat: Infinity, duration: 20, ease: "linear" }}
              className="w-16 h-16 rounded-full bg-gradient-to-tr from-black via-[#D4AF37] to-white border-2 border-[#D4AF37] flex items-center justify-center p-1"
            >
              <div className="w-full h-full rounded-full bg-white flex items-center justify-center">
                <div className="w-3 h-3 bg-black rounded-full" />
              </div>
            </motion.div>
          </div>

          <h1 className="text-5xl font-light tracking-[0.3em] mb-4 text-gray-900">
            阴 阳 五 子 棋
          </h1>
          <p className="text-sm text-gray-400 tracking-[0.5em] uppercase mb-12">Yin Yang Gomoku</p>

          <div className="flex flex-col gap-4 w-64 mx-auto">
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => startGame('local')}
              className="group flex items-center justify-between px-8 py-4 bg-black text-white rounded-2xl shadow-xl shadow-black/20 transition-all"
            >
              <div className="flex items-center gap-3">
                <Play size={20} className="group-hover:fill-current" />
                <span className="font-medium tracking-widest uppercase text-sm">开始游戏</span>
              </div>
              <span className="text-[10px] opacity-40 uppercase">Local</span>
            </motion.button>

            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => startGame('ai')}
              className="group flex items-center justify-between px-8 py-4 bg-white border border-[#E5E0D5] text-gray-800 rounded-2xl shadow-lg hover:border-[#D4AF37]/50 transition-all font-medium tracking-widest uppercase text-sm"
            >
              <div className="flex items-center gap-3">
                <Bot size={20} className="text-[#D4AF37]" />
                <span>人机模式</span>
              </div>
              <span className="text-[10px] opacity-40 uppercase">PVE</span>
            </motion.button>
          </div>

          <p className="mt-16 text-[10px] text-gray-400 tracking-widest uppercase max-w-sm mx-auto leading-relaxed opacity-60">
            Simultaneous move strategy game where black and white merge into the path of Zen.
          </p>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FDFCF8] text-[#2C2C2C] flex flex-col items-center justify-center p-4 font-sans leading-relaxed">
      {/* Header */}
      <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="mb-6 flex items-center gap-4">
        <button 
          onClick={goToHome}
          className="p-2 hover:bg-gray-100 rounded-full transition-colors group"
          title="返回主页"
        >
          <ArrowLeft size={20} className="text-gray-400 group-hover:text-black" />
        </button>
        <div className="text-center">
          <h1 className="text-2xl font-light tracking-widest mb-1">
            <span className="opacity-30">/</span> 阴 阳 五 子 棋 <span className="opacity-30">/</span>
          </h1>
          <p className="text-[8px] text-gray-400 tracking-[0.3em] uppercase">
            {gameState.gameMode === 'ai' ? 'Vs Ancient Intelligence' : 'Local Simultaneous Duel'}
          </p>
        </div>
      </motion.div>

      {/* Game Layout */}
      <div className="flex flex-col lg:flex-row gap-8 items-stretch justify-center max-w-7xl w-full">
        
        {/* Left Side: Players & Controls */}
        <div className="flex flex-col gap-4 w-full lg:w-72">
          
          {/* Status HUD */}
          <div className="bg-white border border-[#E5E0D5] p-5 rounded-2xl shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">回合</span>
              <span className="text-lg font-mono">{gameState.turnCount + 1}</span>
            </div>
            
            <div className="space-y-3">
              <div 
                className={`p-3 rounded-xl border transition-all cursor-pointer hover:scale-[1.02] active:scale-95 ${gameState.playerSelections.black ? 'bg-black text-white border-black shadow-md' : 'bg-gray-50 border-[#E5E0D5]'}`}
                onClick={() => {
                  if (gameState.status === 'playing') {
                    setGameState(prev => ({ ...prev, playerSelections: { ...prev.playerSelections, black: null } }));
                  }
                }}
              >
                <div className="flex items-center gap-3">
                  <div className={`w-3 h-3 rounded-full ${gameState.playerSelections.black ? 'bg-white' : 'bg-black opacity-20'}`} />
                  <span className="text-sm">黑方: {gameState.playerSelections.black ? '已选' : '选择中...'}</span>
                  {gameState.playerSelections.black && <CheckCircle2 size={14} className="ml-auto opacity-50" />}
                </div>
              </div>
              <div 
                className={`p-3 rounded-xl border transition-all cursor-pointer hover:scale-[1.02] active:scale-95 ${gameState.playerSelections.white ? 'bg-gray-200 border-gray-300 shadow-md' : 'bg-gray-50 border-[#E5E0D5]'}`}
                onClick={() => {
                  if (gameState.status === 'playing' && gameState.gameMode !== 'ai') {
                    setGameState(prev => ({ ...prev, playerSelections: { ...prev.playerSelections, white: null } }));
                  }
                }}
              >
                <div className="flex items-center gap-3">
                  <div className={`w-3 h-3 rounded-full bg-white border border-gray-400 ${gameState.playerSelections.white ? '' : 'opacity-20'}`} />
                  <span className="text-sm">白方: {gameState.playerSelections.white ? '已选' : '选择中...'}</span>
                  {gameState.playerSelections.white && <CheckCircle2 size={14} className="ml-auto opacity-50" />}
                </div>
              </div>
            </div>

            {gameState.playerSelections.black && gameState.playerSelections.white && gameState.status === 'playing' && (
              <motion.button 
                initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }}
                onClick={handleReveal}
                className="w-full py-3 bg-[#D4AF37] text-white rounded-xl font-medium shadow-md hover:brightness-105 active:scale-95 transition-all"
              >
                披露结果
              </motion.button>
            )}
          </div>

          {/* Special Stage Indicators */}
          {gameState.status === 'resolving' && (
            <div className="bg-[#FFFCE0] border border-[#F0E6D2] p-5 rounded-2xl shadow-lg space-y-4">
              <Trophy size={20} className="mx-auto text-[#D4AF37]" />
              <p className="text-center text-sm font-medium">触发: 五子合一 ({gameState.winningLines.length}条)</p>
              <p className="text-[10px] text-gray-500 text-center">每对五连需各自选一处合并</p>
              
              <div className="max-h-40 overflow-y-auto space-y-3 pr-1">
                {gameState.winningLines.map((line, lIdx) => (
                  <div key={lIdx} className="p-3 bg-white/50 rounded-xl border border-[#E5E0D5]">
                    <p className="text-[10px] font-bold mb-2">五连线 #{lIdx + 1} ({line.owners.length === 2 ? '阴阳合一' : (line.owners[0] === 'black' ? '黑方合一' : '白方合一')})</p>
                    <div className="grid grid-cols-2 gap-2 mb-2">
                       {line.owners.includes('black') ? (
                         <span className={`text-[9px] p-1 rounded ${gameState.resolveSelections.black[lIdx] !== null ? 'bg-black text-white' : 'bg-gray-100'}`}>黑已选</span>
                       ) : (
                         <span className="text-[9px] p-1 rounded bg-gray-200 opacity-30">无需黑方</span>
                       )}
                       {line.owners.includes('white') ? (
                         <span className={`text-[9px] p-1 rounded ${gameState.resolveSelections.white[lIdx] !== null ? 'bg-gray-500 text-white' : 'bg-gray-100'}`}>白已选</span>
                       ) : (
                         <span className="text-[9px] p-1 rounded bg-gray-200 opacity-30">无需白方</span>
                       )}
                    </div>
                  </div>
                ))}
              </div>

              {gameState.winningLines.every((line, i) => 
                (!line.owners.includes('black') || gameState.resolveSelections.black[i] !== null) &&
                (!line.owners.includes('white') || gameState.resolveSelections.white[i] !== null)
              ) && (
                <button onClick={handleConfirmResolve} className="w-full py-2 bg-black text-white rounded-lg text-sm shadow-md hover:bg-gray-800 transition-colors">
                  确认全部合并 (万物归一)
                </button>
              )}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex gap-2">
            <button onClick={() => setShowSelections(!showSelections)} className="flex-1 flex items-center justify-center gap-2 p-3 bg-white border border-[#E5E0D5] rounded-xl text-xs hover:bg-gray-50">
              {showSelections ? <EyeOff size={14} /> : <Eye size={14} />}
              {showSelections ? '隐藏选择' : '查看选择'}
            </button>
            <button onClick={resetGame} className="p-3 bg-white border border-[#E5E0D5] rounded-xl hover:bg-gray-50">
              <RotateCcw size={16} />
            </button>
          </div>

          {/* Quick Rules */}
          <div className="bg-white border border-[#E5E0D5] p-5 rounded-2xl text-[10px] text-gray-500 leading-relaxed uppercase tracking-tighter">
            <p className="font-bold mb-2">阴 阳 决</p>
            <ol className="list-decimal list-inside space-y-1">
              <li>首回合必落天元2x2</li>
              <li>双方同时落空位 → 阴阳子</li>
              <li>阴阳子属于双方共享</li>
              <li>五连胜 → 五子合一判定</li>
              <li>选位相同 → 阴阳聚元</li>
            </ol>
          </div>
        </div>

        {/* Center: Game Board */}
        <div className="relative flex flex-col items-center">
          {/* Validation Message */}
          <AnimatePresence>
            {errorMessage && (
              <motion.div 
                initial={{ opacity: 0, y: -10 }} 
                animate={{ opacity: 1, y: 0 }} 
                exit={{ opacity: 0 }}
                className="absolute -top-12 px-4 py-2 bg-red-500 text-white text-xs rounded-full shadow-lg z-50 font-medium"
              >
                {errorMessage}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Winner Overlay */}
          <AnimatePresence>
            {gameState.status === 'won' && showVictoryModal && (
              <motion.div 
                initial={{ opacity: 0, scale: 0.9, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.9, y: 20 }}
                className="absolute inset-0 z-50 flex items-center justify-center p-6 bg-black/20 backdrop-blur-[2px] rounded-lg"
              >
                <div className="bg-white rounded-3xl p-8 shadow-2xl border border-[#D4AF37]/30 flex flex-col items-center text-center max-w-xs relative overflow-hidden">
                  <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-[#D4AF37] to-transparent" />
                  <Trophy className="text-[#D4AF37] mb-4" size={48} />
                  <h2 className="text-2xl font-bold mb-2 text-gray-900">
                    {gameState.winner === 'both' ? '阴阳共生' : (gameState.winner === 'black' ? '黑方大胜' : '白方大胜')}
                  </h2>
                  <p className="text-gray-500 text-sm mb-6">万物归一，因果已定。</p>
                  <button 
                    onClick={resetGame}
                    className="w-full py-3 bg-[#D4AF37] text-white rounded-xl font-bold shadow-lg shadow-[#D4AF37]/30 hover:bg-[#B8860B] transition-all"
                  >
                    重开一局
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="p-6 bg-[#F0E6D2] rounded-lg shadow-xl border-4 border-[#C8B895] relative">
            <div className="absolute inset-0 opacity-5 pointer-events-none bg-[url('https://www.transparenttextures.com/patterns/wood-pattern.png')]" />
            
            <div className="relative" style={{ display: 'grid', gridTemplateColumns: `repeat(${BOARD_SIZE - 1}, 2.2rem)`, gridTemplateRows: `repeat(${BOARD_SIZE - 1}, 2.2rem)` }}>
              {/* Lines and Grid */}
              {Array(BOARD_SIZE - 1).fill(null).map((_, r) => (
                Array(BOARD_SIZE - 1).fill(null).map((_, c) => (
                  <div key={`${r}-${c}`} className="border-t border-l border-[#8D7F5F]" style={{ borderRight: c === BOARD_SIZE - 2 ? '1px solid #8D7F5F' : 'none', borderBottom: r === BOARD_SIZE - 2 ? '1px solid #8D7F5F' : 'none' }} />
                ))
              ))}

              {/* Central Constraint Area Highlight (Turn 1) */}
              <AnimatePresence>
                {gameState.turnCount === 0 && (
                  <motion.div 
                    initial={{ opacity: 0 }} 
                    animate={{ opacity: 1 }} 
                    exit={{ opacity: 0 }}
                    className="absolute inset-0 pointer-events-none flex items-center justify-center z-10"
                  >
                    <motion.div 
                      animate={{ 
                        boxShadow: ['0 0 0px #D4AF37', '0 0 20px #D4AF37', '0 0 0px #D4AF37'],
                        borderColor: ['#D4AF37', '#FFD700', '#D4AF37']
                      }}
                      transition={{ repeat: Infinity, duration: 2 }}
                      className="w-[6.6rem] h-[6.6rem] border-4 border-dashed rounded-sm flex items-center justify-center relative"
                    >
                      <div className="absolute -top-6 left-1/2 -translate-x-1/2 bg-[#D4AF37] text-white text-[8px] px-1.5 py-0.5 rounded uppercase tracking-widest font-bold">天元</div>
                    </motion.div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Intersections */}
              <div className="absolute inset-0" style={{ margin: '-1.1rem', display: 'grid', gridTemplateColumns: `repeat(${BOARD_SIZE}, 2.2rem)`, gridTemplateRows: `repeat(${BOARD_SIZE}, 2.2rem)` }}>
                {gameState.board.map((row, r) => row.map((cell, c) => {
                  const winningLinesWithPos = gameState.winningLines.map((line, idx) => ({ line, idx }))
                    .filter(({ line }) => line.pos.some(p => p.r === r && p.c === c));
                  const isWinningPos = winningLinesWithPos.length > 0;
                  const isBlackSelected = gameState.playerSelections.black?.r === r && gameState.playerSelections.black?.c === c;
                  const isWhiteSelected = gameState.playerSelections.white?.r === r && gameState.playerSelections.white?.c === c;

                  return (
                    <div 
                      key={`${r}-${c}`} 
                      className="relative flex items-center justify-center cursor-pointer group"
                      onClick={() => {
                        if (gameState.status === 'resolving') {
                          // Find any line at this position where the player still needs to make a choice
                          const blackLineToResolve = winningLinesWithPos.find(({ line, idx }) => 
                            line.owners.includes('black') && gameState.resolveSelections.black[idx] === null
                          );
                          if (blackLineToResolve) {
                            const cellIdx = blackLineToResolve.line.pos.findIndex(p => p.r === r && p.c === c);
                            handleResolveSelect(blackLineToResolve.idx, cellIdx, 'black');
                            return;
                          }

                          const whiteLineToResolve = winningLinesWithPos.find(({ line, idx }) => 
                            line.owners.includes('white') && gameState.resolveSelections.white[idx] === null
                          );
                          if (whiteLineToResolve) {
                            const cellIdx = whiteLineToResolve.line.pos.findIndex(p => p.r === r && p.c === c);
                            handleResolveSelect(whiteLineToResolve.idx, cellIdx, 'white');
                            return;
                          }
                        } else {
                          handleSelect(r, c, gameState.playerSelections.black ? 'white' : 'black');
                        }
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (gameState.status === 'resolving') {
                          const whiteLineToResolve = winningLinesWithPos.find(({ line, idx }) => 
                            line.owners.includes('white') && gameState.resolveSelections.white[idx] === null
                          );
                          if (whiteLineToResolve) {
                            const cellIdx = whiteLineToResolve.line.pos.findIndex(p => p.r === r && p.c === c);
                            handleResolveSelect(whiteLineToResolve.idx, cellIdx, 'white');
                            return;
                          }
                        } else {
                          handleSelect(r, c, 'white');
                        }
                      }}
                    >
                      {/* Grid Indicators (Dots) */}
                      {!cell && <div className="w-0.5 h-0.5 bg-[#8D7F5F]/30 rounded-full" />}

                      {/* Ghost Indicators for Selections */}
                      <>
                        {(showSelections || (gameState.gameMode === 'ai' && gameState.status === 'playing')) && isBlackSelected && (
                          <div className="absolute w-6 h-6 bg-black/40 rounded-full z-10" />
                        )}
                        {showSelections && isWhiteSelected && (
                          <div className="absolute w-6 h-6 bg-white/60 border border-gray-300 rounded-full z-10" />
                        )}
                      </>

                      {/* Real Pieces */}
                      <AnimatePresence>
                        {cell && (
                          <motion.div 
                            initial={{ scale: 0, rotate: -45 }} animate={{ scale: 1, rotate: 0 }}
                            className={`w-7 h-7 rounded-full shadow-lg z-20 flex items-center justify-center 
                              ${cell === 'black' ? 'bg-black text-white' : cell === 'white' ? 'bg-white border border-gray-200' : 'bg-gradient-to-tr from-black via-[#D4AF37] to-white border border-[#D4AF37]'}`}
                          >
                            {cell === 'yinyang' && <div className="w-1.5 h-1.5 bg-black rounded-full" />}
                            {/* Win Highlight */}
                            {isWinningPos && (
                              <motion.div 
                                animate={{ 
                                  scale: [1, 1.25, 1],
                                  opacity: [0.3, 0.8, 0.3],
                                  boxShadow: ['0 0 0px #D4AF37', '0 0 20px #D4AF37', '0 0 0px #D4AF37']
                                }} 
                                transition={{ repeat: Infinity, duration: 1.5 }} 
                                className="absolute inset-x-[-4px] inset-y-[-4px] rounded-full border-4 border-[#D4AF37] z-[-1]" 
                              />
                            )}
                          </motion.div>
                        )}
                      </AnimatePresence>

                      {/* Five-in-One Pickable Highlight */}
                      {isWinningPos && gameState.status === 'resolving' && (
                        <div className={`absolute inset-0 bg-[#D4AF37]/20 rounded-full border border-dashed border-[#D4AF37] animate-pulse z-30`} />
                      )}
                    </div>
                  );
                }))}
              </div>
            </div>
          </div>
        </div>

        {/* Right Side: Log & Instructions */}
        <div className="w-full lg:w-48 space-y-4 hidden xl:block">
          <div className="text-[10px] uppercase tracking-widest text-gray-400 font-bold mb-4">棋谱记录</div>
          <div className="space-y-2 max-h-[400px] overflow-y-auto pr-2 custom-scrollbar">
            {gameState.history.map((entry, i) => (
              <div key={i} className="flex items-center gap-2 p-2 bg-white border border-[#E5E0D5] rounded-lg">
                <span className="text-gray-300 w-4">{i + 1}</span>
                <span className="text-[9px]">
                  {entry.type === 'yinyang' ? 
                    <span className="text-[#D4AF37]">阴阳 ({entry.black.r},{entry.black.c})</span> : 
                    `黑(${entry.black.r},${entry.black.c}) 白(${entry.white.r},${entry.white.c})`
                  }
                </span>
              </div>
            ))}
          </div>
        </div>

      </div>

      <p className="mt-8 text-xs text-gray-400">操作：左键选择黑子路径，右键选择白子路径。双选后点“披露”。</p>
    </div>
  );
}
