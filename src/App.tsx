/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useMemo, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { RotateCcw, Undo2, Trophy, User, Eye, EyeOff, CheckCircle2, Play, Bot, ArrowLeft, Globe, Loader2, Copy, Check } from 'lucide-react';
import { Player, CellValue, GameState, GameStatus, Pos, GameMode } from './types';
import { auth, db } from './firebase';
import { GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signInAnonymously } from 'firebase/auth';
import { doc, setDoc, getDoc, updateDoc, onSnapshot } from 'firebase/firestore';

const signInWithGoogle = async () => {
  const provider = new GoogleAuthProvider();
  await signInWithPopup(auth, provider);
};


const BOARD_SIZE = 15;

export default function App() {
  const [view, setView] = useState<'home' | 'game' | 'lobbies'>('home');
  const [userId, setUserId] = useState<string | null>(null);
  const [onlineRoomId, setOnlineRoomId] = useState<string | null>(null);
  const [playerRole, setPlayerRole] = useState<Player | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  const [isLoadingRoom, setIsLoadingRoom] = useState(false);

  const serializeBoard = (board: CellValue[][]) => board.flat();
  const deserializeBoard = (flat: any) => {
    if (!Array.isArray(flat)) return Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null));
    const b: CellValue[][] = [];
    for (let i = 0; i < BOARD_SIZE; i++) {
      const row = flat.slice(i * BOARD_SIZE, (i + 1) * BOARD_SIZE).map(v => v === undefined ? null : v);
      b.push(row);
    }
    return b;
  };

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
    lastResolvedPositions: [],
    turnCount: 0,
    readyToReveal: { black: false, white: false }
  });

  const [showSelections, setShowSelections] = useState(false);
  const [showVictoryModal, setShowVictoryModal] = useState(false);
  const [showRestartConfirm, setShowRestartConfirm] = useState(false);
  const [onlineNotification, setOnlineNotification] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setUserId(user ? user.uid : null);
      if (user) {
        setErrorMessage(null); // Clear errors
      }
    });
    return () => unsubscribe();
  }, []);

  // Online Room Listener
  useEffect(() => {
    if (view === 'game' && gameState.gameMode === 'remote' && onlineRoomId) {
      if (!userId) {
        setErrorMessage("Please sign in first.");
        return;
      }
      
      const unsubscribe = onSnapshot(doc(db, 'rooms', onlineRoomId), (docSnap) => {
        if (!docSnap.exists()) {
          setErrorMessage("Room not found or disconnected.");
          return;
        }

        const data = docSnap.data();
        
        let pRole: Player | null = null;
        if (data.players?.host === userId) pRole = 'black';
        else if (data.players?.guest === userId) pRole = 'white';
        setPlayerRole(pRole);

        // If the game just started (guest joined)
        if (data.status === 'playing' && gameState.status === 'waiting') {
          setGameState(prev => ({ ...prev, status: 'playing' }));
        }

        const currentBoard = deserializeBoard(data.board);
        setGameState(prev => ({
          ...prev,
          ...data,
          board: currentBoard,
        }));

        // Handle Reveal logic sync
        if (data.readyToReveal?.black && data.readyToReveal?.white) {
          // Only host performs the state transition to avoid conflicts
          if (data.players?.host === userId) {
            if (data.status === 'playing') {
              const black = data.playerSelections.black;
              const white = data.playerSelections.white;
              if (black && white) {
                performReveal(black, white, true, currentBoard, data.history, data.turnCount);
              }
            } else if (data.status === 'resolving') {
              performResolution(true, data.resolveSelections.black, data.resolveSelections.white, currentBoard, data.winningLines, data.history, data.turnCount);
            }
          }
        }

        // Handle Restart logic
        if (data.restartStatus === 'accepted') {
          setOnlineNotification("棋局重启");
          setTimeout(() => setOnlineNotification(null), 3000);
          updateRemoteField('restartStatus', 'none');
        } else if (data.restartStatus && data.restartStatus.startsWith('rejected_by_')) {
          const rejecter = data.restartStatus.replace('rejected_by_', '');
          if (rejecter !== pRole) {
            setOnlineNotification("对方不同意棋局重启");
            setTimeout(() => setOnlineNotification(null), 3000);
          }
          // Clear status if we are the rejecter or 3s after notification
          if (rejecter === pRole) {
             updateRemoteField('restartStatus', 'none');
          } else {
             setTimeout(() => updateRemoteField('restartStatus', 'none'), 3000);
          }
        }
      }, (error) => {
        console.error("Firestore Error:", error);
        setErrorMessage("Error connecting to game room: " + error.message);
      });

      return () => unsubscribe();
    }
  }, [view, gameState.gameMode, onlineRoomId, userId]);

  const updateRemote = useCallback(async (updates: any) => {
    if (!onlineRoomId) return;
    const remoteUpdates = { ...updates };
    
    // Convert board to flat array if present
    if (updates.board) {
      remoteUpdates.board = serializeBoard(updates.board);
    }
    
    remoteUpdates.lastUpdated = Date.now();

    try {
      await updateDoc(doc(db, 'rooms', onlineRoomId), remoteUpdates);
    } catch (err) {
      console.error(err);
    }
  }, [onlineRoomId]);

  const updateRemoteField = useCallback(async (fieldName: string, value: any) => {
    if (!onlineRoomId) return;
    try {
      await updateDoc(doc(db, 'rooms', onlineRoomId), { [fieldName]: value, lastUpdated: Date.now() });
    } catch (err) {
      console.error(err);
    }
  }, [onlineRoomId]);

  // Advanced AI Logic with Window-based Heuristic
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

    const opponent = player === 'black' ? 'white' : 'black';

    // Heuristic scoring for a specific spot
    const getPointScore = (r: number, c: number, p: Player): number => {
      let totalScore = 0;
      const directions = [[0, 1], [1, 0], [1, 1], [1, -1]];

      for (const [dr, dc] of directions) {
        // Evaluate all five-cell windows containing (r, c)
        for (let offset = -4; offset <= 0; offset++) {
          let myCount = 0;
          let opCount = 0;
          let yyCount = 0;
          let hasEmpty = false;
          let isValidConnection = true;

          let prevCell: CellValue | 'out' = 'out';

          for (let i = 0; i < 5; i++) {
            const nr = r + dr * (offset + i);
            const nc = c + dc * (offset + i);

            if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE) {
              isValidConnection = false;
              break;
            }

            const cell = (nr === r && nc === c) ? p : board[nr][nc];
            
            if (prevCell !== 'out') {
               if ((prevCell === 'black' && cell === 'white') || (prevCell === 'white' && cell === 'black')) {
                  isValidConnection = false;
                  break;
               }
            }
            prevCell = cell;

            if (cell === null) {
              hasEmpty = true;
            } else if (cell === p) {
              myCount++;
            } else if (cell === 'yinyang') {
              yyCount++;
            } else {
              opCount++;
            }
          }

          if (isValidConnection) {
            const totalPieces = myCount + yyCount + opCount;
            if (myCount >= opCount) {
               const effectivePieces = myCount + yyCount; // Assume OP pieces are neutral/shared since we have majority
               if (totalPieces === 5) totalScore += 1000000;
               else if (totalPieces === 4 && hasEmpty) totalScore += 10000;
               else if (totalPieces === 3 && hasEmpty) totalScore += 1000;
               else if (totalPieces === 2 && hasEmpty) totalScore += 100;
               else if (totalPieces === 1 && hasEmpty) totalScore += 10;
               
               if (hasEmpty) totalScore += effectivePieces * 5;
            } else {
               totalScore += opCount * 2; 
            }
          }
        }
      }
      return totalScore;
    };

    let bestScore = -1;
    let bestMoves: Pos[] = [];

    // Scan the board
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (board[r][c]) continue;

        // Optimization: only check spots within 2 cells of existing pieces
        let hasProximity = false;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && board[nr][nc]) {
              hasProximity = true;
              break;
            }
          }
          if (hasProximity) break;
        }
        if (!hasProximity) continue;

        const offense = getPointScore(r, c, player);
        const defense = getPointScore(r, c, opponent);
        
        // Defense is slightly prioritized in Gomoku to prevent losing
        const total = offense + (defense * 1.2);

        if (total > bestScore) {
          bestScore = total;
          bestMoves = [{ r, c }];
        } else if (total === bestScore) {
          bestMoves.push({ r, c });
        }
      }
    }

    if (bestMoves.length === 0) {
      return { r: Math.floor(BOARD_SIZE / 2), c: Math.floor(BOARD_SIZE / 2) };
    }

    return bestMoves[Math.floor(Math.random() * bestMoves.length)];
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

  // AI resolving its selections strategically
  useEffect(() => {
    if (gameState.gameMode === 'ai' && gameState.status === 'resolving') {
      const timer = setTimeout(() => {
        let finalSelections: (number | null)[] = [];
        setGameState(prev => {
          const newWhiteSelections = [...prev.resolveSelections.white];
          prev.winningLines.forEach((line, i) => {
            if (line.owners.includes('white') && newWhiteSelections[i] === null) {
              // Be smart: Choose a spot that has the highest strategic value
              let bestIdx = 0;
              let maxScore = -1;
              
              line.pos.forEach((pos, idx) => {
                // Temporary board evaluation if we keep this piece
                const score = 0; // In a real scenario we'd use getAIMove scoring logic here
                // For now, let's pick based on proximity to center or random with slight preference
                const distToCenter = Math.abs(pos.r - 7) + Math.abs(pos.c - 7);
                const currentScore = 20 - distToCenter + Math.random() * 5;
                
                if (currentScore > maxScore) {
                  maxScore = currentScore;
                  bestIdx = idx;
                }
              });
              
              newWhiteSelections[i] = bestIdx;
            }
          });
          finalSelections = newWhiteSelections;
          return {
            ...prev,
            resolveSelections: { ...prev.resolveSelections, white: newWhiteSelections }
          };
        });

        // Auto-resolve if human (black) is not participating
        const blackParticipates = gameState.winningLines.some(l => l.owners.includes('black'));
        if (!blackParticipates) {
          // Both are ready (white just made selections, black requires nothing). Auto-confirm.
          // Wait a tiny bit more for visual feedback
          setTimeout(() => {
            performResolution(false, gameState.resolveSelections.black, finalSelections, gameState.board, gameState.winningLines, gameState.history, gameState.turnCount);
          }, 800);
        }

      }, 1000);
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
  
    // Remote Battle Actions
    const generateRoomId = () => Math.random().toString(36).substring(2, 8).toUpperCase();
  
    const createRoom = async () => {
      if (!userId) {
        setErrorMessage("Please sign in first.");
        return;
      }
      setIsLoadingRoom(true);
      const roomId = generateRoomId();
      const initialState: any = {
        board: serializeBoard(Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null))),
        currentPlayer: 'both',
        winner: null,
        history: [],
        status: 'waiting',
        gameMode: 'remote',
        lastMoves: { black: null, white: null },
        playerSelections: { black: null, white: null },
        winningLines: [],
        resolveSelections: { black: [], white: [] },
        turnCount: 0,
        readyToReveal: { black: false, white: false },
        players: { host: userId, guest: null, black: userId, white: null },
        lastUpdated: Date.now(),
        restartStatus: 'none'
      };
  
      try {
        await setDoc(doc(db, 'rooms', roomId), initialState);
        setOnlineRoomId(roomId);
        setPlayerRole('black');
        setGameState(prev => ({ 
          ...prev, 
          ...initialState, 
          board: deserializeBoard(initialState.board),
          status: 'waiting', 
          gameMode: 'remote' 
        }));
        setView('game');
      } catch (err) {
        console.error(err);
        setErrorMessage("无法创建房间，请重试");
      }
      setIsLoadingRoom(false);
    };
  
    const joinRoom = async (roomId: string) => {
      if (!userId) {
        setErrorMessage("Please sign in first.");
        return;
      }
      setIsLoadingRoom(true);
      
      try {
        const roomRef = doc(db, 'rooms', roomId);
        const roomSnap = await getDoc(roomRef);
        
        if (!roomSnap.exists()) {
          setErrorMessage("未找到房间");
          setIsLoadingRoom(false);
          return;
        }
        
        const roomData = roomSnap.data();
        if (roomData.status !== 'waiting' && roomData.players?.guest !== userId) {
          setErrorMessage("房间已满或已开始");
          setIsLoadingRoom(false);
          return;
        }
        
        const fullData = { 
          ...roomData, 
          players: { ...roomData.players, guest: userId, white: userId }, 
          status: 'playing' as GameStatus 
        };
        
        await updateDoc(roomRef, {
          'players.guest': userId,
          'players.white': userId,
          status: 'playing',
          lastUpdated: Date.now()
        });
        
        setOnlineRoomId(roomId);
        setPlayerRole('white');
        setGameState(prev => ({ 
          ...prev, 
          ...fullData, 
          board: deserializeBoard(roomData.board),
          gameMode: 'remote' 
        }));
        setView('game');
      } catch (err) {
        console.error(err);
        setErrorMessage("加入房间失败: " + (err as Error).message);
      }
      setIsLoadingRoom(false);
    };

  // Helper to check if a cell is part of any winning line
  const isWinningCell = (r: number, c: number) => {
    if (gameState.status !== 'won') return false;
    return gameState.winningLines.some(line => 
      line.pos.some(p => p.r === r && p.c === c)
    );
  };

  // Check if a line is pure color (no Yin-Yang)
  const isPureLine = (board: CellValue[][], line: Pos[], player: Player): boolean => {
    return line.every(p => board[p.r][p.c] === player);
  };

  // Find all maximal lines of 5 or more and determine their owners
  const findAllWinningLines = (board: CellValue[][]): { pos: Pos[]; owners: Player[] }[] => {
    const directions = [[0, 1], [1, 0], [1, 1], [1, -1]];
    const lines: { pos: Pos[]; owners: Player[] }[] = [];

    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (!board[r][c]) continue;

        for (const [dr, dc] of directions) {
          // Check if this is the start of a valid line sequence
          let isStart = false;
          const pr = r - dr;
          const pc = c - dc;
          
          if (pr < 0 || pr >= BOARD_SIZE || pc < 0 || pc >= BOARD_SIZE || !board[pr][pc]) {
            isStart = true;
          } else {
             const prev = board[pr][pc];
             const curr = board[r][c];
             if ((prev === 'black' && curr === 'white') || (prev === 'white' && curr === 'black')) {
                isStart = true;
             }
          }

          if (!isStart) continue;

          // Find the full continuous line
          const line: Pos[] = [{ r, c }];
          let offset = 1;
          while (true) {
            const nr = r + dr * offset;
            const nc = c + dc * offset;
            if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE || !board[nr][nc]) break;
            
            const prev = board[nr - dr][nc - dc];
            const curr = board[nr][nc];
            if ((prev === 'black' && curr === 'white') || (prev === 'white' && curr === 'black')) {
               break;
            }
            line.push({ r: nr, c: nc });
            offset++;
          }

          if (line.length >= 5) {
             const blackCount = line.filter(p => board[p.r][p.c] === 'black').length;
             const whiteCount = line.filter(p => board[p.r][p.c] === 'white').length;
             let owners: Player[] = ['black', 'white'];
             if (blackCount > whiteCount) owners = ['black'];
             else if (whiteCount > blackCount) owners = ['white'];
             
             lines.push({ pos: line, owners });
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
    
    // In remote mode, you can only move your own color
    if (gameState.gameMode === 'remote' && player !== playerRole) return;

    if (!isValidInitialMove(r, c)) {
      setErrorMessage('首回合请落子于中央3*3区域内');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }

    setErrorMessage(null);
    const current = gameState.playerSelections[player];
    const isSame = current?.r === r && current?.c === c;
    const nextSelection = isSame ? null : { r, c };

    // In AI mode, if the user changes their selection, clear the AI's selection to let it re-think
    const isAiModeBlackChange = gameState.gameMode === 'ai' && player === 'black' && !isSame;

    const updates: any = {
      [`playerSelections.${player}`]: nextSelection,
      [`readyToReveal.${player}`]: false,
      lastResolvedPositions: [] // Clear on next turn prep
    };

    if (isAiModeBlackChange) {
      updates['playerSelections.white'] = null;
    }

    if (gameState.gameMode === 'remote') {
      updateRemote(updates);
    } else {
      setGameState(prev => ({
        ...prev,
        playerSelections: {
          ...prev.playerSelections,
          [player]: nextSelection,
          ...(isAiModeBlackChange ? { white: null } : {})
        },
        lastResolvedPositions: []
      }));
    }
  };

  const handleReveal = () => {
    if (gameState.gameMode === 'remote') {
      if (!playerRole) return;
      
      if (gameState.status === 'playing') {
        if (!gameState.playerSelections[playerRole]) return;
      } else if (gameState.status === 'resolving') {
        const myRequiredIndices = gameState.winningLines.flatMap((l, i) => l.owners.includes(playerRole) ? [i] : []);
        const allSelected = myRequiredIndices.every(idx => gameState.resolveSelections[playerRole][idx] !== null);
        if (!allSelected) return;
      }
      
      // Mark self as ready
      updateRemoteField(`readyToReveal.${playerRole}`, true);
      return;
    }

    if (gameState.status === 'playing') {
      const { black, white } = gameState.playerSelections;
      if (!black || !white) return;
      performReveal(black, white);
    } else if (gameState.status === 'resolving') {
      handleConfirmResolve();
    }
  };

  const performReveal = (black: Pos, white: Pos, isRemoteTrigger = false, baseBoard?: CellValue[][], baseHistory?: any[], baseTurnCount?: number) => {
    const boardToUse = baseBoard || gameState.board;
    const historyToUse = baseHistory || gameState.history;
    const turnCountToUse = baseTurnCount ?? gameState.turnCount;
    
    const newBoard = boardToUse.map(row => [...row]);
    let moveType: 'normal' | 'yinyang' = 'normal';

    if (black.r === white.r && black.c === white.c) {
      newBoard[black.r][black.c] = 'yinyang';
      moveType = 'yinyang';
    } else {
      newBoard[black.r][black.c] = 'black';
      newBoard[white.r][white.c] = 'white';
    }

    const allLines = findAllWinningLines(newBoard);

    // Pure Win Condition: One side has pure lines AND the other side has NO lines at all
    const pureBlackLines = allLines.filter(l => l.owners.length === 1 && l.owners[0] === 'black' && isPureLine(newBoard, l.pos, 'black'));
    const pureWhiteLines = allLines.filter(l => l.owners.length === 1 && l.owners[0] === 'white' && isPureLine(newBoard, l.pos, 'white'));

    const hasWhiteParticipation = allLines.some(l => l.owners.includes('white'));
    const hasBlackParticipation = allLines.some(l => l.owners.includes('black'));

    const onlyBlackWin = pureBlackLines.length > 0 && !hasWhiteParticipation;
    const onlyWhiteWin = pureWhiteLines.length > 0 && !hasBlackParticipation;

    let updates: Partial<GameState> = {
      readyToReveal: { black: false, white: false }
    };

    if (onlyBlackWin) {
      updates = { 
        ...updates,
        board: newBoard, 
        status: 'won', 
        winner: 'black', 
        winningLines: pureBlackLines,
        turnCount: turnCountToUse + 1,
        playerSelections: { black: null, white: null }
      };
    } else if (onlyWhiteWin) {
      updates = { 
        ...updates,
        board: newBoard, 
        status: 'won', 
        winner: 'white', 
        winningLines: pureWhiteLines,
        turnCount: turnCountToUse + 1,
        playerSelections: { black: null, white: null }
      };
    } else if (allLines.length > 0) {
      const blackParticipates = allLines.some(l => l.owners.includes('black'));
      const whiteParticipates = allLines.some(l => l.owners.includes('white'));
      updates = {
        ...updates,
        board: newBoard,
        status: 'resolving',
        winningLines: allLines,
        resolveSelections: {
          black: Array(allLines.length).fill(null),
          white: Array(allLines.length).fill(null)
        },
        readyToReveal: { black: !blackParticipates, white: !whiteParticipates },
        lastMoves: { black, white },
        history: [...historyToUse, { black, white, type: moveType }],
        turnCount: turnCountToUse + 1,
        playerSelections: { black: null, white: null }
      };
    } else {
      updates = {
        ...updates,
        board: newBoard,
        lastMoves: { black, white },
        history: [...historyToUse, { black, white, type: moveType }],
        turnCount: turnCountToUse + 1,
        playerSelections: { black: null, white: null }
      };
    }

    if (gameState.gameMode === 'remote' || isRemoteTrigger) {
      updateRemote(updates);
    } else {
      setGameState(prev => ({ ...prev, ...updates }));
    }
    setShowSelections(false);
  };

  const handleResolveSelect = (lineIndex: number, cellIndex: number, player: Player) => {
    if (gameState.status !== 'resolving') return;
    if (gameState.gameMode === 'remote' && player !== playerRole) return;
    
    const line = gameState.winningLines[lineIndex];
    if (!line.owners.includes(player)) return;

    if (gameState.gameMode === 'remote') {
      const newSelections = [...gameState.resolveSelections[player]];
      const nextVal = newSelections[lineIndex] === cellIndex ? null : cellIndex;
      newSelections[lineIndex] = nextVal;
      updateRemote({
        [`resolveSelections.${player}`]: newSelections,
        [`readyToReveal.${player}`]: false
      });
    } else {
      setGameState(prev => {
        const newSelections = [...prev.resolveSelections[player]];
        const nextVal = newSelections[lineIndex] === cellIndex ? null : cellIndex;
        newSelections[lineIndex] = nextVal;
        return {
          ...prev,
          resolveSelections: {
            ...prev.resolveSelections,
            [player]: newSelections
          }
        };
      });
    }
  };

  const handleConfirmResolve = () => {
    performResolution();
  };

  const performResolution = (isRemoteTrigger = false, bSelections?: (number | null)[], wSelections?: (number | null)[], bBoard?: CellValue[][], bLines?: any[], bHistory?: any[], bTurnCount?: number) => {
    const black = bSelections || gameState.resolveSelections.black;
    const white = wSelections || gameState.resolveSelections.white;
    const lines = bLines || gameState.winningLines;
    const board = bBoard || gameState.board;
    const history = bHistory || gameState.history;
    const turnCount = bTurnCount ?? gameState.turnCount;

    // Check if all REQUIRED selections are made
    const allSet = lines.every((line: any, i: number) => {
      if (line.owners.includes('black') && black[i] === null) return false;
      if (line.owners.includes('white') && white[i] === null) return false;
      return true;
    });

    if (!allSet) return;

    const newBoard = board.map(row => [...row]);
    const resolvedPositions: Pos[] = [];

    // Clear all pieces in all winning lines
    lines.forEach((line: any) => {
      line.pos.forEach((pos: any) => {
        newBoard[pos.r][pos.c] = null;
      });
    });

    const pointPlacements = new Map<string, Player[]>();
    lines.forEach((line: any, i: number) => {
      if (line.owners.includes('black')) {
        const bPos = line.pos[black[i]!];
        const key = `${bPos.r},${bPos.c}`;
        if (!pointPlacements.has(key)) pointPlacements.set(key, []);
        pointPlacements.get(key)!.push('black');
      }
      if (line.owners.includes('white')) {
        const wPos = line.pos[white[i]!];
        const key = `${wPos.r},${wPos.c}`;
        if (!pointPlacements.has(key)) pointPlacements.set(key, []);
        pointPlacements.get(key)!.push('white');
      }
    });

    const hasDistinctBlackLine = lines.some((l: any) => l.owners.length === 1 && l.owners[0] === 'black');
    const hasDistinctWhiteLine = lines.some((l: any) => l.owners.length === 1 && l.owners[0] === 'white');
    const resolvesSimultaneousPure = hasDistinctBlackLine && hasDistinctWhiteLine;

    for (const [key, players] of pointPlacements.entries()) {
      const [rStr, cStr] = key.split(',');
      const r = parseInt(rStr);
      const c = parseInt(cStr);
      const hasBlack = players.includes('black');
      const hasWhite = players.includes('white');
      
      if ((hasBlack && hasWhite) || resolvesSimultaneousPure) {
        newBoard[r][c] = 'yinyang';
      } else if (hasBlack) {
        newBoard[r][c] = 'black';
      } else if (hasWhite) {
        newBoard[r][c] = 'white';
      }
      resolvedPositions.push({ r, c });
    }

    // Final win condition check
    const finalAllLines = findAllWinningLines(newBoard);
    
    // finalAllLines already has owners populated
    const pureB = finalAllLines.filter(l => l.owners.length === 1 && l.owners[0] === 'black' && isPureLine(newBoard, l.pos, 'black'));
    const pureW = finalAllLines.filter(l => l.owners.length === 1 && l.owners[0] === 'white' && isPureLine(newBoard, l.pos, 'white'));

    const nextHasWhiteParticipation = finalAllLines.some(l => l.owners.includes('white'));
    const nextHasBlackParticipation = finalAllLines.some(l => l.owners.includes('black'));

    let updates: Partial<GameState> = {
      readyToReveal: { black: false, white: false },
      lastResolvedPositions: resolvedPositions
    };

    if (pureB.length > 0 && !nextHasWhiteParticipation) {
      updates = { ...updates, board: newBoard, status: 'won', winner: 'black', winningLines: pureB };
    } else if (pureW.length > 0 && !nextHasBlackParticipation) {
      updates = { ...updates, board: newBoard, status: 'won', winner: 'white', winningLines: pureW };
    } else if (finalAllLines.length > 0) {
      const blackParticipates = nextHasBlackParticipation;
      const whiteParticipates = nextHasWhiteParticipation;
      updates = {
        ...updates,
        board: newBoard,
        status: 'resolving',
        winningLines: finalAllLines,
        resolveSelections: {
          black: Array(finalAllLines.length).fill(null),
          white: Array(finalAllLines.length).fill(null)
        },
        readyToReveal: { black: !blackParticipates, white: !whiteParticipates }
      };
    } else {
      updates = {
        ...updates,
        board: newBoard,
        status: 'playing',
        winningLines: [],
        resolveSelections: { black: [], white: [] }
      };
    }

    if (gameState.gameMode === 'remote' || isRemoteTrigger) {
      updateRemote(updates);
    } else {
      setGameState(prev => ({ ...prev, ...updates }));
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
    const initialState = {
      board: Array(BOARD_SIZE).fill(null).map(() => Array(BOARD_SIZE).fill(null)),
      currentPlayer: 'both' as const,
      winner: null,
      history: [],
      status: 'playing' as GameStatus,
      lastMoves: { black: null, white: null },
      playerSelections: { black: null, white: null },
      winningLines: [],
      resolveSelections: { black: [], white: [] },
      turnCount: 0,
      restartStatus: 'none' as const,
      readyToReveal: { black: false, white: false }
    };

    if (gameState.gameMode === 'remote' && onlineRoomId) {
      updateRemote(initialState);
    } else {
      setGameState(prev => ({ ...prev, ...initialState, gameMode: prev.gameMode }));
      setShowRestartConfirm(false);
    }
  };

  const handleRestartClick = () => {
    if (gameState.gameMode === 'remote') {
      if (gameState.restartStatus === 'none' || !gameState.restartStatus) {
        updateRemoteField('restartStatus', `requested_by_${playerRole}`);
        setOnlineNotification("已发送重启请求，等待对方同意...");
      }
    } else {
      setShowRestartConfirm(true);
    }
  };

  const handleRestartResponse = async (agree: boolean) => {
    if (!onlineRoomId) return;
    if (agree) {
      resetGame();
      await updateRemoteField('restartStatus', 'accepted');
    } else {
      await updateRemoteField('restartStatus', `rejected_by_${playerRole}`);
    }
  };

  const goToHome = () => {
    setView('home');
  };

  if (view === 'lobbies') {
    return (
      <div className="min-h-screen bg-[#FDFCF8] text-[#2C2C2C] flex flex-col items-center justify-center p-4">
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="w-full max-w-md bg-white border border-[#E5E0D5] rounded-3xl shadow-2xl p-8">
          <button onClick={() => setView('home')} className="mb-6 flex items-center gap-2 text-gray-400 hover:text-black transition-colors text-sm uppercase tracking-widest">
            <ArrowLeft size={16} /> 返回
          </button>
          <h2 className="text-3xl font-light tracking-widest mb-8 text-center text-gray-900 uppercase">远程对战</h2>
          
          {errorMessage && (
            <div className="mb-6 p-4 bg-red-50 text-red-600 text-xs rounded-xl border border-red-100 flex flex-col items-center gap-2">
              <p className="animate-pulse">{errorMessage}</p>
              <button 
                onClick={() => {
                  setErrorMessage("正在连接 Google...");
                  signInWithGoogle().catch(err => setErrorMessage(`Google 登录异常: ${err.message}`));
                }}
                className="text-[10px] underline font-bold uppercase tracking-widest"
              >
                改用 Google 登录
              </button>
            </div>
          )}

          <div className="space-y-6">
            <div className="p-6 bg-gray-50 rounded-2xl border border-[#E5E0D5] text-center">
              <p className="text-sm text-gray-500 mb-4 tracking-widest uppercase">创建一个新对局</p>
              <button 
                onClick={createRoom}
                disabled={isLoadingRoom}
                className="w-full py-4 bg-black text-white rounded-xl font-bold hover:scale-[1.02] active:scale-95 transition-all shadow-xl shadow-black/20 flex items-center justify-center gap-3"
              >
                {isLoadingRoom ? <Loader2 className="animate-spin" /> : <Globe size={20} />}
                创建房间
              </button>
            </div>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-gray-200"></span>
              </div>
              <div className="relative flex justify-center text-xs uppercase tracking-widest">
                <span className="bg-white px-4 text-gray-400">或者</span>
              </div>
            </div>

            <div className="space-y-4">
              <p className="text-xs text-center text-gray-500 tracking-widest uppercase">输入房间代码加入</p>
              <div className="flex flex-col gap-3">
                <input 
                  id="room-input"
                  type="text" 
                  placeholder="EX: A1B2C3" 
                  className="w-full px-4 py-4 bg-white border border-[#E5E0D5] rounded-xl text-center font-mono text-xl tracking-widest focus:border-black outline-none transition-all uppercase"
                  maxLength={6}
                />
                <button 
                  onClick={() => {
                    const val = (document.getElementById('room-input') as HTMLInputElement).value;
                    if (val) joinRoom(val.toUpperCase());
                  }}
                  disabled={isLoadingRoom}
                  className="w-full py-4 flex justify-center items-center bg-[#D4AF37] text-white rounded-xl hover:bg-[#B8860B] transition-colors tracking-widest text-lg"
                >
                  {isLoadingRoom ? <Loader2 className="animate-spin" /> : "加入房间"}
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    );
  }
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

          <h1 className="text-3xl sm:text-5xl font-light tracking-[0.2em] sm:tracking-[0.3em] mb-4 text-gray-900">
            阴 阳 五 子 棋
          </h1>
          <p className="text-[10px] sm:text-sm text-gray-400 tracking-[0.3em] sm:tracking-[0.5em] uppercase mb-8 sm:mb-12">Yin Yang Gomoku</p>

          {errorMessage && (
            <div className="mb-8 p-4 bg-red-50 text-red-600 text-[10px] rounded-xl border border-red-100 max-w-sm mx-auto flex flex-col items-center gap-3">
              <p>{errorMessage}</p>
              <button 
                onClick={() => {
                  setErrorMessage("正在连接 Google...");
                  signInWithGoogle().catch(err => setErrorMessage(`Google 登录识别: ${err.message}`));
                }}
                className="px-4 py-2 bg-white border border-red-200 text-red-700 rounded-lg hover:bg-red-100 transition-colors uppercase tracking-widest font-bold"
              >
                使用 Google 账号登录
              </button>
            </div>
          )}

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

            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => setView('lobbies')}
              className="group flex items-center justify-between px-8 py-4 bg-white border border-[#E5E0D5] text-gray-800 rounded-2xl shadow-lg hover:border-black/30 transition-all font-medium tracking-widest uppercase text-sm"
            >
              <div className="flex items-center gap-3">
                <Globe size={20} className="text-gray-400 group-hover:text-black" />
                <span>远程对战</span>
              </div>
              <span className="text-[10px] opacity-40 uppercase">Remote</span>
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
    <div className="min-h-screen bg-[#FDFCF8] text-[#2C2C2C] flex flex-col items-center justify-center p-2 sm:p-4 font-sans leading-relaxed">
      {/* Header */}
      <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="mb-4 sm:mb-6 flex items-center gap-4 w-full max-w-4xl justify-center">
        <button 
          onClick={goToHome}
          className="p-2 hover:bg-gray-100 rounded-full transition-colors group"
          title="返回主页"
        >
          <ArrowLeft size={20} className="text-gray-400 group-hover:text-black" />
        </button>
          <div className="text-center overflow-hidden">
            <h1 className="text-xl sm:text-2xl font-light tracking-widest mb-1 truncate px-2">
              <span className="opacity-30">/</span> 阴 阳 五 子 棋 <span className="opacity-30">/</span>
            </h1>
            <p className="text-[8px] text-gray-400 tracking-[0.3em] uppercase">
              {gameState.gameMode === 'ai' ? 'Vs Ancient Intelligence' : 
               gameState.gameMode === 'remote' ? `在线对战 - 房间: ${onlineRoomId || '...'}` : 
               'Local Simultaneous Duel'}
            </p>
            {gameState.gameMode === 'remote' && (
              <button 
                onClick={() => {
                  navigator.clipboard.writeText(onlineRoomId || '');
                  setIsCopied(true);
                  setTimeout(() => setIsCopied(false), 2000);
                }}
                className="mt-2 flex items-center gap-1 mx-auto text-[10px] text-[#D4AF37] hover:text-[#B8860B] transition-colors uppercase tracking-widest bg-[#D4AF37]/10 px-2 py-1 rounded-full"
              >
                {isCopied ? <Check size={10} /> : <Copy size={10} />}
                {isCopied ? '已复制' : '复制房间号'}
              </button>
            )}
          </div>
      </motion.div>

      {/* Waiting screen for remote */}
      {gameState.gameMode === 'remote' && gameState.status === 'waiting' && (
        <div className="flex-1 flex flex-col items-center justify-center text-center p-4 sm:p-8">
          <div className="w-16 h-16 sm:w-20 sm:h-20 bg-white border border-[#D4AF37] rounded-full flex items-center justify-center mb-6 sm:mb-8 relative">
            <Loader2 className="animate-spin text-[#D4AF37]" size={36} />
            <div className="absolute -top-1 -right-1 sm:-top-2 sm:-right-2 bg-black text-white text-[8px] sm:text-[10px] w-6 h-6 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-bold">1/2</div>
          </div>
          <h2 className="text-xl sm:text-3xl font-light tracking-[0.1em] sm:tracking-[0.2em] mb-3 sm:mb-4 uppercase">等待对手加入</h2>
          <p className="text-[10px] sm:text-sm text-gray-400 mb-8 tracking-widest uppercase">请分享房间代码给你的朋友</p>
          
          <div className="bg-white border border-[#E5E0D5] p-4 sm:p-6 rounded-2xl sm:rounded-3xl shadow-xl flex items-center gap-4 sm:gap-6">
            <div className="text-left">
              <p className="text-[8px] sm:text-[10px] text-gray-400 uppercase tracking-widest mb-1">房间代码</p>
              <p className="text-2xl sm:text-4xl font-mono tracking-[0.1em] sm:tracking-[0.2em] font-bold text-gray-900">{onlineRoomId}</p>
            </div>
            <button 
               onClick={() => {
                 navigator.clipboard.writeText(onlineRoomId || '');
                 setIsCopied(true);
                 setTimeout(() => setIsCopied(false), 2000);
               }}
               className="p-3 sm:p-4 bg-black text-white rounded-xl sm:rounded-2xl hover:scale-105 transition-all shadow-lg shadow-black/20"
            >
              {isCopied ? <Check size={20} /> : <Copy size={20} />}
            </button>
          </div>
        </div>
      )}

      {/* Game Layout */}
      {(gameState.status !== 'waiting' || gameState.gameMode !== 'remote') && (
        <div className="flex flex-col lg:flex-row gap-4 sm:gap-8 items-center lg:items-stretch justify-center max-w-7xl w-full">
        
        {/* Left Side: Players & Controls */}
        <div className="flex flex-col gap-4 w-full lg:w-72 order-2 lg:order-1">
          
          {/* Status HUD */}
          <div className="bg-white border border-[#E5E0D5] p-4 sm:p-5 rounded-2xl shadow-sm space-y-3 sm:space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-gray-400">回合</span>
              <span className="text-lg font-mono">{gameState.turnCount + 1}</span>
            </div>
            
            <div className="flex lg:flex-col gap-2 sm:gap-3">
              <div 
                className={`flex-1 p-2 sm:p-3 rounded-xl border transition-all cursor-pointer hover:scale-[1.02] active:scale-95 ${gameState.playerSelections.black ? 'bg-black text-white border-black shadow-md' : 'bg-gray-50 border-[#E5E0D5]'}`}
                onClick={() => {
                  if (gameState.status === 'playing' && (gameState.gameMode !== 'remote' || playerRole === 'black')) {
                    if (gameState.gameMode === 'remote') {
                      updateRemoteField('playerSelections.black', null);
                    } else {
                      setGameState(prev => ({ ...prev, playerSelections: { ...prev.playerSelections, black: null } }));
                    }
                  }
                }}
              >
                <div className="flex items-center gap-2 sm:gap-3">
                  <div className={`w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full ${gameState.playerSelections.black ? 'bg-white' : 'bg-black opacity-20'}`} />
                  <span className="text-[10px] sm:text-sm truncate">黑方: {gameState.playerSelections.black ? '已选' : '选择中...'}</span>
                  {gameState.playerSelections.black && <CheckCircle2 size={12} className="ml-auto opacity-50" />}
                </div>
              </div>
              <div 
                className={`flex-1 p-2 sm:p-3 rounded-xl border transition-all cursor-pointer hover:scale-[1.02] active:scale-95 ${gameState.playerSelections.white ? 'bg-gray-200 border-gray-300 shadow-md' : 'bg-gray-50 border-[#E5E0D5]'}`}
                onClick={() => {
                  if (gameState.status === 'playing' && (gameState.gameMode !== 'remote' || playerRole === 'white') && gameState.gameMode !== 'ai') {
                    if (gameState.gameMode === 'remote') {
                      updateRemoteField('playerSelections.white', null);
                    } else {
                      setGameState(prev => ({ ...prev, playerSelections: { ...prev.playerSelections, white: null } }));
                    }
                  }
                }}
              >
                <div className="flex items-center gap-2 sm:gap-3">
                  <div className={`w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-white border border-gray-400 ${gameState.playerSelections.white ? '' : 'opacity-20'}`} />
                  <span className="text-[10px] sm:text-sm truncate">白方: {gameState.playerSelections.white ? '已选' : '选择中...'}</span>
                  {gameState.playerSelections.white && <CheckCircle2 size={12} className="ml-auto opacity-50" />}
                </div>
              </div>
            </div>

            {(() => {
              const rRole = playerRole || (gameState.gameMode === 'ai' ? 'black' : null);
              const isResolving = gameState.status === 'resolving';
              const isParticipating = !isResolving || gameState.gameMode === 'local' || (rRole ? gameState.winningLines.some(l => l.owners.includes(rRole)) : true);
              
              const isReadyPlaying = gameState.status === 'playing' && 
                (gameState.gameMode === 'remote' && rRole 
                  ? gameState.playerSelections[rRole] !== null 
                  : (gameState.playerSelections.black !== null && gameState.playerSelections.white !== null));

              const isReadyResolving = isResolving && 
                (gameState.gameMode === 'remote' && rRole
                  ? gameState.winningLines.every((l, i) => !l.owners.includes(rRole!) || gameState.resolveSelections[rRole!][i] !== null)
                  : (gameState.winningLines.every((l, i) => !l.owners.includes('black') || gameState.resolveSelections.black[i] !== null) && 
                     gameState.winningLines.every((l, i) => !l.owners.includes('white') || gameState.resolveSelections.white[i] !== null)));

              if (isResolving && !isParticipating) {
                 return (
                   <div className="w-full py-3 bg-gray-50 border border-[#E5E0D5] rounded-xl flex items-center justify-center gap-2 text-xs tracking-widest uppercase text-[#B8860B]">
                     <Loader2 size={16} className="animate-spin" />
                     等待对方五子合一
                   </div>
                 );
              }

              if (isReadyPlaying || (isReadyResolving && isParticipating)) {
                 return (
                   <motion.button 
                     initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }}
                     onClick={handleReveal}
                     className="w-full py-3 bg-[#D4AF37] text-white rounded-xl font-medium shadow-md hover:brightness-105 active:scale-95 transition-all text-xs tracking-widest uppercase"
                   >
                     {gameState.gameMode === 'remote' && rRole && gameState.readyToReveal?.[rRole] 
                       ? '等待对方确认...' 
                       : (gameState.status === 'playing' ? '披露结果' : '确认选择')}
                   </motion.button>
                 );
              }
              return null;
            })()}
          </div>

          {/* Special Stage Indicators */}
          {gameState.status === 'resolving' && (
            <div className="bg-[#FFFCE0] border border-[#F0E6D2] p-5 rounded-2xl shadow-lg space-y-4">
              <Trophy size={20} className="mx-auto text-[#D4AF37]" />
              <p className="text-center text-sm font-medium">触发: 五子合一 ({gameState.winningLines.length}条)</p>
              
              <p className="text-[10px] text-gray-500 text-center mt-2">每对五连需各自选一处合并</p>
              {gameState.gameMode === 'local' && gameState.winningLines.some(l => l.owners.length === 2) && (
                <p className="text-[10px] text-red-500 font-bold text-center mt-1">鼠标左键控制黑方选择，鼠标右键控制白方选择</p>
              )}
              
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
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex gap-2">
            {gameState.gameMode !== 'remote' && (
              <button onClick={() => setShowSelections(!showSelections)} className="flex-1 flex items-center justify-center gap-2 p-3 bg-white border border-[#E5E0D5] rounded-xl text-xs hover:bg-gray-50">
                {showSelections ? <EyeOff size={14} /> : <Eye size={14} />}
                {showSelections ? '隐藏选择' : '查看选择'}
              </button>
            )}
            <button onClick={handleRestartClick} className={`p-3 bg-white border border-[#E5E0D5] rounded-xl hover:bg-gray-50 ${gameState.gameMode === 'remote' ? 'flex-1 flex items-center justify-center' : ''}`}>
              <RotateCcw size={16} />
            </button>
          </div>

          {/* Game Log */}
          <div className="bg-white border border-[#E5E0D5] p-5 rounded-2xl shadow-sm space-y-3">
            <div className="text-[10px] uppercase tracking-widest text-gray-400 font-bold">棋谱记录</div>
            <div className="space-y-2 max-h-[160px] overflow-y-auto pr-2 custom-scrollbar">
              {gameState.history.length === 0 ? (
                <div className="text-[10px] text-gray-300 text-center py-4">暂无记录</div>
              ) : (
                gameState.history.map((entry, i) => (
                  <div key={i} className="flex items-center gap-2 p-1.5 bg-gray-50 border border-[#F0E6D2] rounded-lg">
                    <span className="text-[9px] text-gray-300 w-3 font-mono">{i + 1}</span>
                    <span className="text-[9px] text-gray-600 truncate">
                      {entry.type === 'yinyang' ? 
                        <span className="text-[#D4AF37] font-medium">阴阳 ({entry.black.r},{entry.black.c})</span> : 
                        `黑(${entry.black.r},${entry.black.c}) 白(${entry.white.r},${entry.white.c})`
                      }
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Quick Rules */}
          <div className="bg-white border border-[#E5E0D5] p-5 rounded-2xl text-[10px] text-gray-500 leading-relaxed uppercase tracking-tighter">
            <p className="font-bold mb-2">阴 阳 决</p>
            <ol className="list-decimal list-inside space-y-1">
              <li>首回合必落天元2x2</li>
              <li>双方同时落空位 → 阴阳子（共享）</li>
              <li>阴阳子可连接黑白双子</li>
              <li>五连珠 → 从连珠中选一点化为一子</li>
              <li>多数方合一：五连珠子多的一方合子</li>
              <li>均势合一：选择同一点化为阴阳，不同点各化一子</li>
            </ol>
          </div>
        </div>

        {/* Center: Game Board */}
        <div className="relative flex flex-col items-center order-1 lg:order-2 w-full max-w-[min(90vw,90vh,600px)]">
          {/* Validation Message */}
          <AnimatePresence>
            {errorMessage && (
              <motion.div 
                initial={{ opacity: 0, y: -10 }} 
                animate={{ opacity: 1, y: 0 }} 
                exit={{ opacity: 0 }}
                className="absolute -top-10 sm:-top-12 px-4 py-2 bg-red-500 text-white text-[10px] sm:text-xs rounded-full shadow-lg z-50 font-medium"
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
                    onClick={handleRestartClick}
                    className="w-full py-3 bg-[#D4AF37] text-white rounded-xl font-bold shadow-lg shadow-[#D4AF37]/30 hover:bg-[#B8860B] transition-all"
                  >
                    重开一局
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

            <div className="p-3 sm:p-6 bg-[#F0E6D2] rounded-lg shadow-xl border-4 border-[#C8B895] relative w-full aspect-square">
              <div className="absolute inset-0 opacity-5 pointer-events-none bg-[url('https://www.transparenttextures.com/patterns/wood-pattern.png')]" />

              {/* Notification / Toast for Remote */}
              <AnimatePresence>
                {onlineNotification && (
                  <motion.div 
                    initial={{ opacity: 0, y: 50 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                    className="absolute bottom-6 left-1/2 -translate-x-1/2 bg-black text-white text-[10px] px-4 py-2 rounded-full shadow-2xl z-[60] tracking-widest uppercase flex items-center gap-2 whitespace-nowrap"
                  >
                    <Loader2 size={12} className="animate-spin text-[#D4AF37]" />
                    {onlineNotification}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Local Restart Confirm Modal */}
              <AnimatePresence>
                {showRestartConfirm && (
                  <motion.div 
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    className="absolute inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm rounded-lg p-6"
                  >
                    <div className="bg-white rounded-2xl p-6 shadow-2xl max-w-xs text-center">
                      <h3 className="text-lg font-bold mb-2">您是否选择重启棋局？</h3>
                      <p className="text-xs text-gray-500 mb-6">重启后当前进度将丢失。</p>
                      <div className="flex gap-3">
                        <button onClick={() => setShowRestartConfirm(false)} className="flex-1 py-2 border border-gray-200 rounded-xl text-xs uppercase font-bold tracking-widest">取消</button>
                        <button onClick={resetGame} className="flex-1 py-2 bg-black text-white rounded-xl text-xs uppercase font-bold tracking-widest">确认</button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Remote Restart Invitation Modal */}
              <AnimatePresence>
                {gameState.gameMode === 'remote' && 
                 gameState.restartStatus && 
                 gameState.restartStatus !== `requested_by_${playerRole}` && 
                 gameState.restartStatus.startsWith('requested_by_') && (
                  <motion.div 
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    className="absolute inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm rounded-lg p-6"
                  >
                    <div className="bg-white rounded-2xl p-6 shadow-2xl max-w-xs text-center">
                      <h3 className="text-lg font-bold mb-2">对方请求重启棋局</h3>
                      <p className="text-xs text-gray-500 mb-6">您是否同意重新开始游戏？</p>
                      <div className="flex gap-3">
                        <button onClick={() => handleRestartResponse(false)} className="flex-1 py-2 border border-gray-200 rounded-xl text-xs uppercase font-bold tracking-widest">拒绝</button>
                        <button onClick={() => handleRestartResponse(true)} className="flex-1 py-2 bg-black text-white rounded-xl text-xs uppercase font-bold tracking-widest">同意</button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              
              <div className="relative w-full h-full" style={{ display: 'grid', gridTemplateColumns: `repeat(${BOARD_SIZE - 1}, 1fr)`, gridTemplateRows: `repeat(${BOARD_SIZE - 1}, 1fr)` }}>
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
                        className="w-[21.4%] h-[21.4%] border-2 sm:border-4 border-dashed rounded-sm flex items-center justify-center relative"
                      >
                        <div className="absolute -top-5 sm:-top-6 left-1/2 -translate-x-1/2 bg-[#D4AF37] text-white text-[6px] sm:text-[8px] px-1.5 py-0.5 rounded uppercase tracking-widest font-bold whitespace-nowrap">天元</div>
                      </motion.div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Intersections */}
                <div className="absolute inset-x-[-3.57%] inset-y-[-3.57%] w-[107.14%] h-[107.14%]" style={{ display: 'grid', gridTemplateColumns: `repeat(${BOARD_SIZE}, 1fr)`, gridTemplateRows: `repeat(${BOARD_SIZE}, 1fr)` }}>
                  {(() => {
                    const previewLineCells = new Set<string>();
                    if (gameState.status === 'playing' && (gameState.gameMode === 'remote' || gameState.gameMode === 'ai')) {
                      const myRole = gameState.gameMode === 'remote' ? playerRole : 'black';
                      if (myRole && gameState.playerSelections[myRole]) {
                        const sel = gameState.playerSelections[myRole]!;
                        const previewBoard = gameState.board.map(row => [...row]);
                        previewBoard[sel.r][sel.c] = myRole;
                        const lines = findAllWinningLines(previewBoard);
                        const linesWithPiece = lines.filter(l => l.pos.some(p => p.r === sel.r && p.c === sel.c));
                        linesWithPiece.forEach(line => {
                          line.pos.forEach(p => previewLineCells.add(`${p.r},${p.c}`));
                        });
                      }
                    }

                    return Array.isArray(gameState.board) && gameState.board.length > 0 && Array.isArray(gameState.board[0]) && gameState.board.map((row, r) => row.map((cell, c) => {
                    const winningLinesWithPos = gameState.winningLines.map((line, idx) => ({ line, idx }))
                      .filter(({ line }) => line.pos.some(p => p.r === r && p.c === c));
                    const isWinningPos = winningLinesWithPos.length > 0;
                    const isPreviewPos = previewLineCells.has(`${r},${c}`);
                    const isBlackSelected = (gameState.gameMode === 'local' || playerRole === 'black' || (gameState.gameMode === 'ai' && !playerRole)) && gameState.playerSelections.black?.r === r && gameState.playerSelections.black?.c === c;
                    const isWhiteSelected = (gameState.gameMode === 'local' || playerRole === 'white') && gameState.playerSelections.white?.r === r && gameState.playerSelections.white?.c === c;

                    // Check if this piece is the one SELECTED in ANY of its winning lines for resolution
                    const isSelectedInResolveBlack = winningLinesWithPos.some(({ line, idx }) => {
                      const blackSel = gameState.resolveSelections.black[idx];
                      const cellIdx = line.pos.findIndex(p => p.r === r && p.c === c);
                      const isB = playerRole === 'black' || gameState.gameMode === 'local' || (gameState.gameMode === 'ai' && !playerRole);
                      return isB && line.owners.includes('black') && blackSel === cellIdx;
                    });

                    const isSelectedInResolveWhite = winningLinesWithPos.some(({ line, idx }) => {
                      const whiteSel = gameState.resolveSelections.white[idx];
                      const cellIdx = line.pos.findIndex(p => p.r === r && p.c === c);
                      const isW = playerRole === 'white' || gameState.gameMode === 'local';
                      return isW && line.owners.includes('white') && whiteSel === cellIdx;
                    });

                    return (
                      <div 
                        key={`${r}-${c}`} 
                        className="relative flex items-center justify-center cursor-pointer group"
                        onClick={() => {
                          if (gameState.status === 'resolving') {
                            if (gameState.gameMode === 'local') {
                              winningLinesWithPos.forEach(({ line, idx }) => {
                                const cellIdx = line.pos.findIndex(p => p.r === r && p.c === c);
                                if (line.owners.length === 1) {
                                  handleResolveSelect(idx, cellIdx, line.owners[0]);
                                } else {
                                  handleResolveSelect(idx, cellIdx, 'black');
                                }
                              });
                            } else {
                              const player = playerRole || (gameState.gameMode === 'ai' ? 'black' : null);
                              if (player) {
                                const myWinningLines = winningLinesWithPos.filter(({ line }) => line.owners.includes(player));
                                if (myWinningLines.length > 0) {
                                  myWinningLines.forEach(({ line, idx }) => {
                                    const cellIdx = line.pos.findIndex(p => p.r === r && p.c === c);
                                    handleResolveSelect(idx, cellIdx, player);
                                  });
                                }
                              }
                            }
                            return;
                          } else {
                            // In remote mode, players can always choose their own piece
                            if (gameState.gameMode === 'remote') {
                              handleSelect(r, c, playerRole!);
                            } else if (gameState.gameMode === 'ai') {
                              // In AI mode, player clicks always target black
                              handleSelect(r, c, 'black');
                            } else {
                              handleSelect(r, c, gameState.playerSelections.black ? 'white' : 'black');
                            }
                          }
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          if (gameState.status === 'resolving') {
                            if (gameState.gameMode === 'local') {
                              winningLinesWithPos.forEach(({ line, idx }) => {
                                const cellIdx = line.pos.findIndex(p => p.r === r && p.c === c);
                                if (line.owners.length === 1) {
                                  handleResolveSelect(idx, cellIdx, line.owners[0]);
                                } else {
                                  handleResolveSelect(idx, cellIdx, 'white');
                                }
                              });
                            } else {
                              const myWinningLines = winningLinesWithPos.filter(({ line }) => line.owners.includes('white'));
                              if (myWinningLines.length > 0) {
                                myWinningLines.forEach(({ line, idx }) => {
                                  const cellIdx = line.pos.findIndex(p => p.r === r && p.c === c);
                                  handleResolveSelect(idx, cellIdx, 'white');
                                });
                              }
                            }
                            return;
                          } else {
                            handleSelect(r, c, 'white');
                          }
                        }}
                      >
                        {/* Grid Indicators (Dots) */}
                        {!cell && <div className="w-0.5 h-0.5 bg-[#8D7F5F]/30 rounded-full" />}

                        {/* Ghost Indicators for Selections */}
                        <>
                          {/* Remote Mode: Only see your own selection. Local/AI: see both if reveal is off or AI is active */}
                          {(() => {
                            const isRemote = gameState.gameMode === 'remote';
                            const canSeeBlack = isRemote ? (playerRole === 'black') : (showSelections || (gameState.gameMode === 'ai' && gameState.status === 'playing'));
                            const canSeeWhite = isRemote ? (playerRole === 'white') : (showSelections || (gameState.gameMode === 'ai' && gameState.status === 'playing'));

                            return (
                              <>
                                {canSeeBlack && isBlackSelected && (
                                  <motion.div 
                                    initial={{ scale: 0.5, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    className="absolute w-[80%] h-[80%] bg-black/40 rounded-full z-10" 
                                  />
                                )}
                                {canSeeWhite && isWhiteSelected && (
                                  <motion.div 
                                    initial={{ scale: 0.5, opacity: 0 }}
                                    animate={{ scale: 1, opacity: 1 }}
                                    className="absolute w-[80%] h-[80%] bg-white/60 border border-gray-300 rounded-full z-10" 
                                  />
                                )}
                              </>
                            );
                          })()}
                        </>

                        {/* Real Pieces */}
                        <AnimatePresence>
                          {cell && (
                            <motion.div 
                              key={`${r}-${c}-${cell}-${gameState.status === 'playing' ? 'playing' : 'other'}`}
                              initial={{ scale: 0, y: -10, opacity: 0 }}
                              animate={{ scale: 1, y: 0, opacity: 1 }}
                              exit={{ scale: 0, opacity: 0 }}
                              transition={{ 
                                type: 'spring', 
                                damping: 15, 
                                stiffness: 300,
                                mass: 0.8
                              }}
                              className={`absolute w-[85%] h-[85%] rounded-full shadow-md sm:shadow-lg z-20 flex items-center justify-center 
                                ${cell === 'black' ? 'bg-black text-white' : cell === 'white' ? 'bg-white border border-gray-200' : 'bg-gradient-to-tr from-black via-[#D4AF37] to-white border border-[#D4AF37]'}`}
                            >
                              {/* Entry Ripple Effect */}
                              <motion.div
                                initial={{ scale: 0.8, opacity: 1 }}
                                animate={{ scale: 2.2, opacity: 0 }}
                                transition={{ duration: 0.6, ease: "easeOut" }}
                                className={`absolute inset-0 rounded-full border ${
                                  cell === 'black' ? 'border-black' : 
                                  cell === 'white' ? 'border-gray-400' : 
                                  'border-[#D4AF37]'
                                }`}
                              />
                              
                              {/* Inner Yin-Yang indicator for special pieces */}
                              {cell === 'yinyang' && (
                                <div className="w-[20%] h-[20%] bg-[#D4AF37] rounded-full animate-pulse shadow-[0_0_8px_#D4AF37]" />
                              )}
                              
                              {/* Special landing effect for resolved pieces */}
                              {gameState.lastResolvedPositions?.some(p => p.r === r && p.c === c) && (
                                <motion.div 
                                  initial={{ scale: 0.8, opacity: 0 }}
                                  animate={{ scale: 2.5, opacity: 0 }}
                                  transition={{ duration: 1, ease: "circOut" }}
                                  className="absolute inset-0 rounded-full border-4 border-[#D4AF37]"
                                />
                              )}

                              {/* Win Highlight */}
                              {isWinningPos && (
                                <motion.div 
                                  animate={{ 
                                    scale: [1, 1.25, 1],
                                    opacity: [0.3, 0.8, 0.3],
                                    boxShadow: ['0 0 0px #D4AF37', '0 0 20px #D4AF37', '0 0 0px #D4AF37']
                                  }} 
                                  transition={{ repeat: Infinity, duration: 1.5 }} 
                                  className="absolute inset-[-10%] rounded-full border-2 sm:border-4 border-[#D4AF37] z-[-1]" 
                                  id="win-highlight"
                                />
                              )}
                            </motion.div>
                          )}
                        </AnimatePresence>

                        {/* Preview Line Highlight */}
                        {isPreviewPos && gameState.status === 'playing' && (
                          <div className={`absolute inset-0 bg-[#D4AF37]/20 rounded-full border-2 border-dashed border-[#D4AF37] animate-pulse z-20`} />
                        )}

                        {/* Five-in-One Pickable Highlight */}
                        {isWinningPos && gameState.status === 'resolving' && (
                          <div className={`absolute inset-0 bg-[#D4AF37]/10 rounded-full border border-dashed border-[#D4AF37] animate-pulse z-30`} />
                        )}

                        {/* Selected Piece for Resolution */}
                        {isSelectedInResolveBlack && isSelectedInResolveWhite ? (
                          <div className="absolute inset-[-10%] rounded-full animate-pulse border-2 sm:border-4 border-transparent z-40" style={{ background: 'linear-gradient(45deg, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.5) 50%, rgba(255,255,255,0.8) 50%, rgba(255,255,255,0.8) 100%)', boxShadow: '0 0 10px #D4AF37' }} />
                        ) : isSelectedInResolveBlack ? (
                          <div className="absolute inset-[-10%] bg-black/50 rounded-full animate-pulse border-2 sm:border-4 border-black z-40" />
                        ) : isSelectedInResolveWhite ? (
                          <div className="absolute inset-[-10%] bg-white/80 rounded-full animate-pulse border-2 sm:border-4 border-white z-40 shadow-[0_0_10px_rgba(255,255,255,0.5)]" />
                        ) : null}
                      </div>
                    );
                  }))})()}
                </div>
              </div>
            </div>
          </div>

      </div>
      )}

      <p className="mt-8 text-xs text-gray-400">操作：左键选择黑子路径，右键选择白子路径。双选后点“披露”。</p>
    </div>
  );
}
