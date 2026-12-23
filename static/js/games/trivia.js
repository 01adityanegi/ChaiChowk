/**
 * ChaiChowk – Rapid Chai & Food Trivia (Solo vs Cafe Quiz Bot)
 * Zero emojis, 100% SVG, roasted copper aesthetic.
 */

export class TriviaGame {
  constructor(container, options = {}) {
    this.container = container;
    this.onExit = options.onExit || (() => {});
    this.onWin = options.onWin || (() => {});
    this.onChallenge = options.onChallenge || null;

    this.questions = [
      {
        q: 'Which spice gives traditional Masala Chai its signature warming aroma?',
        options: ['Cardamom & Ginger', 'Mustard seeds', 'Coriander leaves', 'Fenugreek'],
        correct: 0,
        explanation: 'Green cardamom and fresh ginger create the classic signature aroma of Indian masala chai.',
      },
      {
        q: 'What is the ideal extraction ratio for a double shot of cafe espresso?',
        options: ['1:10 over 1 minute', '1:2 in 25-30 seconds', '1:5 in 10 seconds', '1:1 in 50 seconds'],
        correct: 1,
        explanation: 'A classic double espresso uses ~18g ground coffee yielding ~36g liquid in 25-30 seconds.',
      },
      {
        q: 'Which Indian region is world-famous for its brisk, malty breakfast black teas?',
        options: ['Assam', 'Goa', 'Punjab', 'Rajasthan'],
        correct: 0,
        explanation: 'Assam valley produces the rich, robust black tea leaves used for kadak tapri chai.',
      },
      {
        q: 'What is Bun Maska traditionally paired with in Irani cafes?',
        options: ['Cold soda', 'Hot Irani Chai', 'Fruit smoothie', 'Tomato soup'],
        correct: 1,
        explanation: 'Warm crusty bun slathered with salted butter dipped into sweet, creamy hot Irani Chai.',
      },
      {
        q: 'Which cold brewing technique takes 12 to 24 hours of slow cold water extraction?',
        options: ['Cold Drip / Toddy Brew', 'Instant Whisk', 'Steam Pressure', 'French Press Microwave'],
        correct: 0,
        explanation: 'Cold brew steep extracts deep chocolate and caramel notes without bitter acidity.',
      },
    ];

    this.currentIndex = 0;
    this.score = 0;
    this.botScore = 0;
    this.answered = false;
    this.selectedOption = null;
    this.gameOver = false;

    this.render();
  }

  render() {
    if (this.gameOver) {
      this.renderGameOver();
      return;
    }

    const q = this.questions[this.currentIndex];

    this.container.innerHTML = `
      <div class="trivia-wrapper">
        <div class="trivia-header-bar">
          <div class="trivia-progress-pill">
            Question ${this.currentIndex + 1} of ${this.questions.length}
          </div>
          <div class="flex gap-4">
            <span class="text-xs text-muted">Your Score: <strong class="text-copper">${this.score}</strong></span>
            <span class="text-xs text-muted">Bot Score: <strong class="text-sage">${this.botScore}</strong></span>
          </div>
        </div>

        <div class="trivia-question-card">
          <h3 class="trivia-question-title font-display">${q.q}</h3>
        </div>

        <div class="trivia-options-grid">
          ${q.options.map((opt, idx) => {
            let stateClass = '';
            if (this.answered) {
              if (idx === q.correct) stateClass = 'correct';
              else if (idx === this.selectedOption) stateClass = 'wrong';
            }
            return `
              <button class="trivia-opt-btn ${stateClass}" data-idx="${idx}" ${this.answered ? 'disabled' : ''}>
                <span class="opt-letter">${['A', 'B', 'C', 'D'][idx]}</span>
                <span class="opt-text">${opt}</span>
              </button>
            `;
          }).join('')}
        </div>

        ${this.answered ? `
          <div class="trivia-feedback-box">
            <p class="text-xs text-muted">${q.explanation}</p>
            <button class="btn btn-primary btn-sm mt-3" id="trivia-next-btn">
              <span>${this.currentIndex + 1 >= this.questions.length ? 'View Final Results' : 'Next Question'}</span>
              <svg width="14" height="14"><use href="#icon-chevron-right"/></svg>
            </button>
          </div>
        ` : ''}

        <div class="mt-4 pt-3 flex gap-2 justify-center">
          <button class="btn btn-primary btn-sm" id="trivia-challenge-btn">
            <svg width="14" height="14"><use href="#icon-zap"/></svg>
            <span>Challenge Player</span>
          </button>
          <button class="btn btn-ghost btn-sm" id="trivia-exit-btn">Exit Trivia</button>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  bindEvents() {
    this.container.querySelector('#trivia-challenge-btn')?.addEventListener('click', () => {
      if (this.onChallenge) this.onChallenge('trivia');
    });

    this.container.querySelectorAll('.trivia-opt-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.answered) return;
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        this.handleAnswer(idx);
      });
    });

    this.container.querySelector('#trivia-next-btn')?.addEventListener('click', () => {
      this.currentIndex++;
      if (this.currentIndex >= this.questions.length) {
        this.gameOver = true;
      }
      this.answered = false;
      this.selectedOption = null;
      this.render();
    });

    this.container.querySelector('#trivia-exit-btn')?.addEventListener('click', () => {
      this.onExit();
    });
  }

  handleAnswer(idx) {
    this.answered = true;
    this.selectedOption = idx;
    const q = this.questions[this.currentIndex];

    if (idx === q.correct) {
      this.score += 20;
    }

    // Bot has 75% accuracy
    if (Math.random() < 0.75) {
      this.botScore += 20;
    }

    this.render();
  }

  renderGameOver() {
    const won = this.score >= this.botScore;

    this.container.innerHTML = `
      <div class="trivia-results-card text-center py-6">
        <svg width="48" height="48" class="text-copper mb-2 m-auto"><use href="#icon-trophy"/></svg>
        <h2 class="font-display text-2xl text-cream">${won ? 'Culinary Master!' : 'Great Effort!'}</h2>
        <p class="text-sm text-muted mt-1">
          You scored <strong>${this.score} pts</strong> vs Bot's <strong>${this.botScore} pts</strong>
        </p>

        <div class="card p-3 my-4 inline-block text-left" style="border:1px solid var(--copper);">
          <span class="text-xs text-copper font-semibold block">REWARD UNLOCKED:</span>
          <span class="text-sm text-cream font-medium">Coupon CHAIQUIZ15 (15% Off Your Table Bill)</span>
        </div>

        <div class="flex gap-2 justify-center mt-4">
          <button class="btn btn-secondary btn-sm" id="trivia-restart-btn">Play Again</button>
          <button class="btn btn-primary btn-sm" id="trivia-finish-btn">Back to Menu</button>
        </div>
      </div>
    `;

    if (won) {
      this.onWin('ChaiQuiz15 Coupon!');
    }

    this.container.querySelector('#trivia-restart-btn')?.addEventListener('click', () => {
      this.currentIndex = 0;
      this.score = 0;
      this.botScore = 0;
      this.answered = false;
      this.selectedOption = null;
      this.gameOver = false;
      this.render();
    });

    this.container.querySelector('#trivia-finish-btn')?.addEventListener('click', () => {
      this.onExit();
    });
  }
}

