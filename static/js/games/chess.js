/**
 * ChaiChowk – Royal Chess (Interactive Solo vs Cafe Grandmaster Bot)
 * Zero emojis, 100% SVG piece rendering, roasted copper aesthetic.
 */

export class ChessGame {
  constructor(container, options = {}) {
    this.container = container;
    this.onExit = options.onExit || (() => {});
    this.onWin = options.onWin || (() => {});
    this.onChallenge = options.onChallenge || null;
    this.multiplayer = options.multiplayer || false;
    this.playerRole = options.playerRole || 'challenger'; // 'challenger' (White) | 'opponent' (Black)
    this.challengerName = options.challengerName || 'You (White)';
    this.opponentName = options.opponentName || 'Barista Grandmaster Bot';
    this.onMove = options.onMove || (() => {});

    this.turn = 'white'; // white | black
    this.selectedSquare = null;
    this.validMoves = [];
    this.capturedByWhite = [];
    this.capturedByBlack = [];
    this.gameOver = false;
    this.winner = null;
    this.statusMessage = this.isMyTurn()
      ? `Your turn (${this.getMyColorName()}) – select a piece to move`
      : `Waiting for ${this.getOpponentDisplayName()}...`;
    this.botThinking = false;

    // 8x8 Board: row 0 = rank 8 (Black), row 7 = rank 1 (White)
    this.board = this.getInitialBoard();
    this.render();
  }

  getMyColor() {
    if (!this.multiplayer) return 'white';
    return this.playerRole === 'challenger' ? 'white' : 'black';
  }

  getMyColorName() {
    return this.getMyColor() === 'white' ? 'White' : 'Black';
  }

  getOpponentDisplayName() {
    if (!this.multiplayer) return 'Barista Grandmaster Bot';
    return this.playerRole === 'challenger' ? this.opponentName : this.challengerName;
  }

  getPlayerDisplayName() {
    if (!this.multiplayer) return 'Table Guest (You)';
    return this.playerRole === 'challenger' ? this.challengerName : this.opponentName;
  }

  isMyTurn() {
    if (!this.multiplayer) {
      return this.turn === 'white';
    }
    return this.turn === this.getMyColor();
  }

  syncRemoteState(state, currentTurnRole) {
    if (!state) return;
    if (state.board) this.board = state.board;
    if (state.turn) this.turn = state.turn;
    else if (currentTurnRole) {
      this.turn = currentTurnRole === 'challenger' ? 'white' : 'black';
    }
    if (state.capturedByWhite) this.capturedByWhite = state.capturedByWhite;
    if (state.capturedByBlack) this.capturedByBlack = state.capturedByBlack;
    if (state.statusMessage) this.statusMessage = state.statusMessage;
    if (state.gameOver !== undefined) this.gameOver = state.gameOver;
    if (state.winner) this.winner = state.winner;
    this.render();
  }

  getInitialBoard() {
    return [
      ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
      ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
      [null, null, null, null, null, null, null, null],
      [null, null, null, null, null, null, null, null],
      [null, null, null, null, null, null, null, null],
      [null, null, null, null, null, null, null, null],
      ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
      ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'],
    ];
  }

  render() {
    const oppName = this.getOpponentDisplayName();
    const playerName = this.getPlayerDisplayName();
    const isPlayerWhite = this.getMyColor() === 'white';

    this.container.innerHTML = `
      <div class="chess-wrapper">
        <div class="chess-header-bar">
          <div class="chess-player-info bot-info">
            <div class="player-avatar">
              <svg width="20" height="20" class="text-copper"><use href="#icon-chef-hat"/></svg>
            </div>
            <div>
              <span class="player-name">${oppName}</span>
              <div class="captured-tray" id="bot-captured">
                ${this.renderCaptured(isPlayerWhite ? this.capturedByBlack : this.capturedByWhite)}
              </div>
            </div>
            ${this.botThinking ? '<span class="bot-badge thinking">Thinking...</span>' : `<span class="bot-badge">${isPlayerWhite ? 'Black' : 'White'}</span>`}
          </div>

          <div class="chess-status-banner">
            <span id="chess-status-text">${this.statusMessage}</span>
          </div>

          <div class="chess-player-info player-info">
            <div class="player-avatar active">
              <svg width="20" height="20" class="text-cream"><use href="#icon-coffee"/></svg>
            </div>
            <div>
              <span class="player-name">${playerName}</span>
              <div class="captured-tray" id="player-captured">
                ${this.renderCaptured(isPlayerWhite ? this.capturedByWhite : this.capturedByBlack)}
              </div>
            </div>
            <span class="player-badge">${isPlayerWhite ? 'White' : 'Black'}</span>
          </div>
        </div>

        <div class="chess-board-outer">
          <div class="chess-board" id="chess-board-grid">
            ${this.renderSquares()}
          </div>
        </div>

        <div class="chess-action-bar">
          ${!this.multiplayer ? `
            <button class="btn btn-primary btn-sm" id="chess-challenge-btn">
              <svg width="14" height="14"><use href="#icon-zap"/></svg>
              <span>Challenge Player</span>
            </button>
          ` : ''}
          <button class="btn btn-secondary btn-sm" id="chess-restart-btn">
            <svg width="14" height="14"><use href="#icon-rotate-ccw"/></svg>
            <span>Restart Match</span>
          </button>
          <button class="btn btn-ghost btn-sm" id="chess-exit-btn">
            <span>Exit Game</span>
          </button>
        </div>
      </div>
    `;

    this.attachEvents();
  }

  renderSquares() {
    let html = '';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const isLight = (r + c) % 2 === 0;
        const piece = this.board[r][c];
        const isSelected = this.selectedSquare && this.selectedSquare.r === r && this.selectedSquare.c === c;
        const isValidMove = this.validMoves.some((m) => m.r === r && m.c === c);

        html += `
          <div class="chess-square ${isLight ? 'light' : 'dark'} ${isSelected ? 'selected' : ''} ${isValidMove ? 'valid-target' : ''}"
               data-r="${r}" data-c="${c}">
            ${isValidMove ? '<span class="valid-dot"></span>' : ''}
            ${piece ? this.renderPieceSVG(piece) : ''}
          </div>
        `;
      }
    }
    return html;
  }

  renderPieceSVG(piece) {
    const isWhite = piece === piece.toUpperCase();
    const type = piece.toLowerCase();
    const colorClass = isWhite ? 'white-piece' : 'black-piece';

    // SVG shapes for chess pieces (clean silhouettes)
    const paths = {
      p: '<circle cx="12" cy="7" r="4"/><path d="M7 21h10v-3a4 4 0 0 0-3-3.87V11H10v3.13A4 4 0 0 0 7 18v3z"/>',
      r: '<path d="M5 21h14v-4H5v4zM6 17h12v-5l-2-2V7h1V4h-3v2h-2V4h-2v2H8V4H5v3h1v3l-2 2v5z"/>',
      n: '<path d="M19 21H5v-2l2-3.5V11l-2-2 1-3 5-3 4 2v3l3 2-1 4 2 2v5h-1z"/><circle cx="12" cy="7" r="1"/>',
      b: '<path d="M12 3a4 4 0 0 0-4 4c0 3 2 6 3 8v2H8v4h8v-4h-3v-2c1-2 3-5 3-8a4 4 0 0 0-4-4z"/><circle cx="12" cy="2" r="1"/><line x1="9" y1="7" x2="15" y2="7"/>',
      q: '<path d="M4 19h16v2H4zM6 17h12l-2-7 4-4-5 2-3-5-3 5-5-2 4 4-2 7z"/><circle cx="4" cy="6" r="1.5"/><circle cx="12" cy="3" r="1.5"/><circle cx="20" cy="6" r="1.5"/>',
      k: '<path d="M6 19h12v2H6zM7 17h10l-1-6 2-3h-4l-1-2h-2l-1 2H8l2 3-1 6z"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="10" y1="4" x2="14" y2="4"/>',
    };

    return `
      <svg viewBox="0 0 24 24" class="chess-piece-svg ${colorClass}" aria-label="${isWhite ? 'White' : 'Black'} ${type}">
        <g stroke="currentColor" stroke-width="1.6" fill="${isWhite ? 'var(--cream)' : 'var(--bg-deep)'}">
          ${paths[type] || ''}
        </g>
      </svg>
    `;
  }

  renderCaptured(list) {
    if (!list || list.length === 0) return '<span class="text-xs text-muted">None</span>';
    return list.map((p) => `<span class="captured-mini">${p.toUpperCase()}</span>`).join(' ');
  }

  attachEvents() {
    this.container.querySelectorAll('.chess-square').forEach((sq) => {
      sq.addEventListener('click', () => {
        if (this.gameOver || !this.isMyTurn()) return;
        const r = parseInt(sq.getAttribute('data-r'), 10);
        const c = parseInt(sq.getAttribute('data-c'), 10);
        this.handleSquareClick(r, c);
      });
    });

    this.container.querySelector('#chess-challenge-btn')?.addEventListener('click', () => {
      if (this.onChallenge) {
        this.onChallenge('chess');
      }
    });

    this.container.querySelector('#chess-restart-btn')?.addEventListener('click', () => {
      this.board = this.getInitialBoard();
      this.turn = 'white';
      this.selectedSquare = null;
      this.validMoves = [];
      this.capturedByWhite = [];
      this.capturedByBlack = [];
      this.gameOver = false;
      this.statusMessage = 'New match started! Your turn (White).';
      this.render();
    });

    this.container.querySelector('#chess-exit-btn')?.addEventListener('click', () => {
      this.onExit();
    });
  }

  handleSquareClick(r, c) {
    const piece = this.board[r][c];
    const myColor = this.getMyColor();
    const isMyPiece = piece && (myColor === 'white' ? piece === piece.toUpperCase() : piece === piece.toLowerCase());

    // 1. If clicking a valid move target
    if (this.selectedSquare && this.validMoves.some((m) => m.r === r && m.c === c)) {
      this.executeMove(this.selectedSquare, { r, c });
      return;
    }

    // 2. If clicking own piece, select it and compute valid moves
    if (isMyPiece) {
      this.selectedSquare = { r, c };
      this.validMoves = this.calculateValidMoves(r, c, piece);
      this.render();
      return;
    }

    // 3. Otherwise deselect
    this.selectedSquare = null;
    this.validMoves = [];
    this.render();
  }

  calculateValidMoves(r, c, piece) {
    const isWhite = piece === piece.toUpperCase();
    const type = piece.toLowerCase();
    const moves = [];

    const isInside = (nr, nc) => nr >= 0 && nr < 8 && nc >= 0 && nc < 8;
    const canCapture = (nr, nc) => {
      const target = this.board[nr][nc];
      if (!target) return false;
      return isWhite ? target === target.toLowerCase() : target === target.toUpperCase();
    };

    if (type === 'p') {
      const dir = isWhite ? -1 : 1;
      const startRow = isWhite ? 6 : 1;

      // 1 step forward
      if (isInside(r + dir, c) && !this.board[r + dir][c]) {
        moves.push({ r: r + dir, c });
        // 2 steps forward
        if (r === startRow && !this.board[r + 2 * dir][c]) {
          moves.push({ r: r + 2 * dir, c });
        }
      }
      // Diagonal captures
      [-1, 1].forEach((dc) => {
        if (isInside(r + dir, c + dc) && canCapture(r + dir, c + dc)) {
          moves.push({ r: r + dir, c: c + dc });
        }
      });
    } else if (type === 'n') {
      const knightOffsets = [
        [-2, -1], [-2, 1], [-1, -2], [-1, 2],
        [1, -2], [1, 2], [2, -1], [2, 1],
      ];
      knightOffsets.forEach(([dr, dc]) => {
        const nr = r + dr;
        const nc = c + dc;
        if (isInside(nr, nc)) {
          const target = this.board[nr][nc];
          if (!target || canCapture(nr, nc)) {
            moves.push({ r: nr, c: nc });
          }
        }
      });
    } else if (type === 'b' || type === 'r' || type === 'q') {
      const directions = [];
      if (type === 'b' || type === 'q') {
        directions.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
      }
      if (type === 'r' || type === 'q') {
        directions.push([-1, 0], [1, 0], [0, -1], [0, 1]);
      }

      directions.forEach(([dr, dc]) => {
        let step = 1;
        while (true) {
          const nr = r + dr * step;
          const nc = c + dc * step;
          if (!isInside(nr, nc)) break;
          const target = this.board[nr][nc];
          if (!target) {
            moves.push({ r: nr, c: nc });
          } else {
            if (canCapture(nr, nc)) moves.push({ r: nr, c: nc });
            break;
          }
          step++;
        }
      });
    } else if (type === 'k') {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (isInside(nr, nc)) {
            const target = this.board[nr][nc];
            if (!target || canCapture(nr, nc)) {
              moves.push({ r: nr, c: nc });
            }
          }
        }
      }
    }

    return moves;
  }

  executeMove(from, to) {
    const piece = this.board[from.r][from.c];
    const targetPiece = this.board[to.r][to.c];

    if (targetPiece) {
      if (this.turn === 'white') {
        this.capturedByWhite.push(targetPiece);
        if (targetPiece.toLowerCase() === 'k') {
          this.gameOver = true;
          this.statusMessage = 'Victory! You checkmated and captured the Barista Bot!';
          this.onWin('Chess Master Badge & Free Add-on Coupon!');
        }
      } else {
        this.capturedByBlack.push(targetPiece);
        if (targetPiece.toLowerCase() === 'k') {
          this.gameOver = true;
          this.statusMessage = 'Defeat! The Barista Bot captured your King.';
        }
      }
    }

    // Pawn promotion (auto Queen)
    if (piece === 'P' && to.r === 0) {
      this.board[to.r][to.c] = 'Q';
    } else if (piece === 'p' && to.r === 7) {
      this.board[to.r][to.c] = 'q';
    } else {
      this.board[to.r][to.c] = piece;
    }
    this.board[from.r][from.c] = null;

    this.selectedSquare = null;
    this.validMoves = [];

    if (this.gameOver) {
      if (this.multiplayer) {
        this.onMove({
          board: this.board,
          turn: this.turn,
          capturedByWhite: this.capturedByWhite,
          capturedByBlack: this.capturedByBlack,
          statusMessage: this.statusMessage,
          game_over: true,
          winner: this.playerRole,
        });
      }
      this.render();
      return;
    }

    if (this.multiplayer) {
      const nextTurn = this.turn === 'white' ? 'black' : 'white';
      this.turn = nextTurn;
      this.statusMessage = this.isMyTurn()
        ? `Your turn (${this.getMyColorName()}) – select a piece to move`
        : `Waiting for ${this.getOpponentDisplayName()}...`;
      this.render();
      this.onMove({
        board: this.board,
        turn: nextTurn,
        capturedByWhite: this.capturedByWhite,
        capturedByBlack: this.capturedByBlack,
        statusMessage: this.statusMessage,
        game_over: false,
        winner: null,
      });
      return;
    }

    if (this.turn === 'white') {
      this.turn = 'black';
      this.botThinking = true;
      this.statusMessage = 'Barista Bot is calculating move...';
      this.render();
      setTimeout(() => this.triggerBotMove(), 550);
    } else {
      this.turn = 'white';
      this.botThinking = false;
      this.statusMessage = 'Your turn (White)';
      this.render();
    }
  }

  triggerBotMove() {
    if (this.gameOver) return;

    // Collect all valid moves for black pieces
    const allMoves = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const piece = this.board[r][c];
        if (piece && piece === piece.toLowerCase()) {
          const moves = this.calculateValidMoves(r, c, piece);
          moves.forEach((m) => {
            const target = this.board[m.r][m.c];
            let priority = 0;
            if (target) {
              const val = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 }[target.toLowerCase()] || 1;
              priority = val * 10;
            }
            // slight incentive to advance towards center
            priority += (m.r - 2);
            allMoves.push({ from: { r, c }, to: m, priority });
          });
        }
      }
    }

    if (allMoves.length === 0) {
      this.gameOver = true;
      this.statusMessage = 'Stalemate / Checkmate! You win!';
      this.render();
      return;
    }

    // Sort by priority and pick best move with slight randomness
    allMoves.sort((a, b) => b.priority - a.priority);
    const chosen = allMoves[0].priority > 5 ? allMoves[0] : allMoves[Math.floor(Math.random() * Math.min(3, allMoves.length))];

    this.executeMove(chosen.from, chosen.to);
  }
}

