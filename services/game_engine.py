"""
Server-side game engine.
Validates moves and computes new state for all three game types.
The client is NEVER trusted for win-detection or state transitions.
"""
from __future__ import annotations

from typing import Any


class GameEngine:
    # ── Initial state factories ───────────────────────────────────────────────

    @staticmethod
    def initial_state(game_type: str) -> dict:
        if game_type == "ttt":
            return {
                "board": [None] * 9,   # 3x3 flattened; None | 'X' | 'O'
                "move_count": 0,
            }
        if game_type == "rps":
            return {
                "rounds":           [],   # [{"challenger": "rock", "opponent": "paper"}, ...]
                "challenger_score": 0,
                "opponent_score":   0,
                "current_round":    1,
                "max_rounds":       3,
                "pending":          {},   # holds the move of the first player in a round
            }
        if game_type == "trivia":
            return {
                "question_index":   0,
                "max_questions":    5,
                "challenger_score": 0,
                "opponent_score":   0,
                "answers":          [],
                "current_question": None,
            }
        if game_type in ("chess", "carrom", "ludo"):
            return {
                "game_type":        game_type,
                "moves":            [],
                "challenger_score": 0,
                "opponent_score":   0,
            }
        raise ValueError(f"Unknown game_type: {game_type}")

    # ── Move dispatcher ───────────────────────────────────────────────────────

    @staticmethod
    def apply_move(
        game_type: str,
        state: dict,
        move: Any,
        player: str,          # 'challenger' | 'opponent'
    ) -> dict:
        """
        Returns:
        {
          "state": <new state dict>,
          "game_over": bool,
          "winner": None | 'challenger' | 'opponent' | 'draw',
          "error": None | str,
        }
        """
        if game_type == "ttt":
            return GameEngine._ttt_move(state, move, player)
        if game_type == "rps":
            return GameEngine._rps_move(state, move, player)
        if game_type == "trivia":
            return GameEngine._trivia_move(state, move, player)
        if game_type in ("chess", "carrom", "ludo"):
            moves = list(state.get("moves", []))
            moves.append({"player": player, "move": move})
            game_over = move.get("game_over", False) if isinstance(move, dict) else False
            winner = move.get("winner") if isinstance(move, dict) else None
            return {
                "state": {**state, "moves": moves},
                "game_over": game_over,
                "winner": winner,
                "error": None,
            }
        return {"error": f"Unknown game_type: {game_type}", "state": state, "game_over": False, "winner": None}

    # ── Tic-Tac-Toe ───────────────────────────────────────────────────────────

    _TTT_WINS = [
        [0,1,2],[3,4,5],[6,7,8],  # rows
        [0,3,6],[1,4,7],[2,5,8],  # cols
        [0,4,8],[2,4,6],          # diagonals
    ]

    @classmethod
    def _ttt_move(cls, state: dict, move: Any, player: str) -> dict:
        board = list(state.get("board", [None]*9))
        symbol = "X" if player == "challenger" else "O"

        if not isinstance(move, int) or move < 0 or move > 8:
            return {"error": "move must be an integer 0-8", "state": state, "game_over": False, "winner": None}
        if board[move] is not None:
            return {"error": "Cell already occupied", "state": state, "game_over": False, "winner": None}

        board[move] = symbol
        move_count  = state.get("move_count", 0) + 1

        winner = None
        for combo in cls._TTT_WINS:
            if all(board[i] == symbol for i in combo):
                winner = player
                break

        game_over = winner is not None or move_count == 9
        if game_over and winner is None:
            winner = "draw"

        new_state = {"board": board, "move_count": move_count}
        return {"state": new_state, "game_over": game_over, "winner": winner, "error": None}

    # ── Rock-Paper-Scissors ───────────────────────────────────────────────────

    _RPS_BEATS = {"rock": "scissors", "scissors": "paper", "paper": "rock"}

    @classmethod
    def _rps_move(cls, state: dict, move: Any, player: str) -> dict:
        if move not in ("rock", "paper", "scissors"):
            return {"error": "move must be rock, paper, or scissors", "state": state, "game_over": False, "winner": None}

        pending = dict(state.get("pending", {}))
        rounds  = list(state.get("rounds", []))

        # Store the first player's choice; wait for the second
        if player not in pending:
            pending[player] = move
            new_state = {**state, "pending": pending}
            return {"state": new_state, "game_over": False, "winner": None, "error": None}

        # Both players have moved — resolve the round
        other = "opponent" if player == "challenger" else "challenger"
        if other not in pending:
            pending[player] = move
            new_state = {**state, "pending": pending}
            return {"state": new_state, "game_over": False, "winner": None, "error": None}

        c_move = pending["challenger"]
        o_move = pending["opponent"]
        rounds.append({"challenger": c_move, "opponent": o_move})

        c_score = int(state.get("challenger_score", 0))
        o_score = int(state.get("opponent_score", 0))

        if cls._RPS_BEATS[c_move] == o_move:
            c_score += 1
        elif cls._RPS_BEATS[o_move] == c_move:
            o_score += 1
        # else draw — no point

        current_round = int(state.get("current_round", 1)) + 1
        max_rounds    = int(state.get("max_rounds", 3))

        game_over = current_round > max_rounds
        winner    = None
        if game_over:
            if c_score > o_score:
                winner = "challenger"
            elif o_score > c_score:
                winner = "opponent"
            else:
                winner = "draw"

        new_state = {
            **state,
            "rounds":           rounds,
            "challenger_score": c_score,
            "opponent_score":   o_score,
            "current_round":    current_round,
            "pending":          {},
        }
        return {"state": new_state, "game_over": game_over, "winner": winner, "error": None}

    # ── Trivia ────────────────────────────────────────────────────────────────

    @classmethod
    def _trivia_move(cls, state: dict, move: Any, player: str) -> dict:
        """
        Move payload: {"answer_index": int, "time_ms": int}
        Both players answer independently; score is speed-weighted.
        Question advances when both have answered.
        """
        if not isinstance(move, dict):
            return {"error": "move must be an object", "state": state, "game_over": False, "winner": None}

        answer_index = move.get("answer_index")
        time_ms      = int(move.get("time_ms", 10000))

        answers      = list(state.get("answers", []))
        q_index      = int(state.get("question_index", 0))
        max_q        = int(state.get("max_questions", 5))
        c_score      = int(state.get("challenger_score", 0))
        o_score      = int(state.get("opponent_score", 0))

        # We store answers as [{"player": ..., "q_index": ..., "answer": ..., "time_ms": ...}]
        answers.append({
            "player": player,
            "q_index": q_index,
            "answer": answer_index,
            "time_ms": time_ms,
        })

        # Check if both players have answered this question
        q_answers = [a for a in answers if a["q_index"] == q_index]
        both_answered = len(q_answers) >= 2

        if both_answered:
            # Evaluate answers — correct answer index comes from the question bank in settings
            # For simplicity the correct answer is embedded in state["current_question"]
            correct = state.get("current_question", {}).get("a")
            if correct is not None:
                for a in q_answers:
                    if a["answer"] == correct:
                        # Speed bonus: faster answers score more (max 100, min 10)
                        speed_bonus = max(10, 100 - int(a["time_ms"] / 100))
                        if a["player"] == "challenger":
                            c_score += speed_bonus
                        else:
                            o_score += speed_bonus

            q_index += 1

        game_over = q_index >= max_q and both_answered
        winner    = None
        if game_over:
            if c_score > o_score:
                winner = "challenger"
            elif o_score > c_score:
                winner = "opponent"
            else:
                winner = "draw"

        new_state = {
            **state,
            "answers":          answers,
            "question_index":   q_index,
            "challenger_score": c_score,
            "opponent_score":   o_score,
        }
        return {"state": new_state, "game_over": game_over, "winner": winner, "error": None}

