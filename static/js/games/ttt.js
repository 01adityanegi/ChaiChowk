/**
 * ChaiChowk – Tic-Tac-Toe (Solo vs Smart Cafe Bot)
 * Zero emojis, 100% SVG, roasted copper aesthetic.
 */

export class TicTacToeGame {
  constructor(container, options = {}) {
    this.container = container;
    this.onExit = options.onExit || (() => {});
    this.onWin = options.onWin || (() => {});
    this.onChallenge = options.onChallenge || null;

    this.board = Array(9).fill(null);
    this.turn = 'player'; // 'player' (X) | 'bot' (O)
    this.statusMessage = 'Your turn (X) – tap any square';
    this.gameOver = false;
    this.winner = null;

    this.render();
  }

  render() {
    this.container.innerHTML = `
      <div class="ttt-wrapper">
        <div class="ttt-header-bar mb-3 text-center">
          <span class="game-turn-indicator">${this.statusMessage}</span>
        </div>

        <div class="ttt-board">
          ${this.board.map((cell, idx) => {
            const cellClass = cell === 'X' ? 'x-mark' : cell === 'O' ? 'o-mark' : '';
            return `
              <button class="ttt-cell ${cellClass}" data-cell="${idx}" ${cell || this.turn !== 'player' || this.gameOver ? 'disabled' : ''}>
                ${cell || ''}
              </button>
            `;
          }).join('')}
        </div>

        <div class="flex gap-2 justify-center mt-4">
          <button class="btn btn-primary btn-sm" id="ttt-challenge-btn">
            <svg width="14" height="14"><use href="#icon-zap"/></svg>
            <span>Challenge Player</span>
          </button>
          <button class="btn btn-secondary btn-sm" id="ttt-restart-btn">
            <svg width="14" height="14"><use href="#icon-rotate-ccw"/></svg>
            <span>Restart</span>
          </button>
          <button class="btn btn-ghost btn-sm" id="ttt-exit-btn">Exit</button>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  bindEvents() {
    this.container.querySelector('#ttt-challenge-btn')?.addEventListener('click', () => {
      if (this.onChallenge) this.onChallenge('ttt');
    });

    this.container.querySelectorAll('.ttt-cell').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.turn !== 'player' || this.gameOver) return;
        const cell = parseInt(btn.getAttribute('data-cell'), 10);
        this.makeMove(cell, 'X');
      });
    });

    this.container.querySelector('#ttt-restart-btn')?.addEventListener('click', () => {
      this.board = Array(9).fill(null);
      this.turn = 'player';
      this.gameOver = false;
      this.winner = null;
      this.statusMessage = 'Your turn (X) – tap any square';
      this.render();
    });

    this.container.querySelector('#ttt-exit-btn')?.addEventListener('click', () => {
      this.onExit();
    });
  }

  makeMove(index, symbol) {
    if (this.board[index] || this.gameOver) return;
    this.board[index] = symbol;

    const win = this.checkWin();
    if (win) {
      this.gameOver = true;
      this.winner = win;
      if (win === 'X') {
        this.statusMessage = 'Victory! You defeated the Cafe Bot!';
        this.onWin('Tic-Tac-Toe Champion Reward!');
      } else if (win === 'O') {
        this.statusMessage = 'Cafe Bot won this round!';
      } else {
        this.statusMessage = "It's a draw!";
      }
      this.render();
      return;
    }

    if (symbol === 'X') {
      this.turn = 'bot';
      this.statusMessage = 'Cafe Bot is thinking...';
      this.render();
      setTimeout(() => this.runBotMove(), 400);
    } else {
      this.turn = 'player';
      this.statusMessage = 'Your turn (X)';
      this.render();
    }
  }

  checkWin() {
    const lines = [
      [0,1,2],[3,4,5],[6,7,8],
      [0,3,6],[1,4,7],[2,5,8],
      [0,4,8],[2,4,6],
    ];
    for (const [a, b, c] of lines) {
      if (this.board[a] && this.board[a] === this.board[b] && this.board[a] === this.board[c]) {
        return this.board[a];
      }
    }
    if (this.board.every((c) => c !== null)) return 'draw';
    return null;
  }

  runBotMove() {
    if (this.gameOver) return;

    // 1. Check if bot can win
    for (let i = 0; i < 9; i++) {
      if (!this.board[i]) {
        this.board[i] = 'O';
        if (this.checkWin() === 'O') {
          this.board[i] = null;
          this.makeMove(i, 'O');
          return;
        }
        this.board[i] = null;
      }
    }

    // 2. Block player win
    for (let i = 0; i < 9; i++) {
      if (!this.board[i]) {
        this.board[i] = 'X';
        if (this.checkWin() === 'X') {
          this.board[i] = null;
          this.makeMove(i, 'O');
          return;
        }
        this.board[i] = null;
      }
    }

    // 3. Take center if available
    if (!this.board[4]) {
      this.makeMove(4, 'O');
      return;
    }

    // 4. Take random available
    const empties = this.board.map((c, i) => (c === null ? i : null)).filter((i) => i !== null);
    if (empties.length > 0) {
      const choice = empties[Math.floor(Math.random() * empties.length)];
      this.makeMove(choice, 'O');
    }
  }
}

