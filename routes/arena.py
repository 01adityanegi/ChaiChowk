"""
Arena (social games) routes
GET  /api/arena/lobby               – active tables (excluding own)
POST /api/arena/invite              – send game invite
POST /api/arena/respond             – accept / decline invite
GET  /api/games/<id>                – poll game state (1.5s interval)
POST /api/games/<id>/move           – submit a move
GET  /api/arena/leaderboard         – daily leaderboard
"""
from flask import Blueprint, jsonify, request, current_app
from db.connection import execute, execute_one, execute_insert
from services.game_engine import GameEngine

bp = Blueprint("arena", __name__)


def _error(msg: str, code: str, status: int = 400):
    return jsonify(error=msg, code=code), status


@bp.route("/arena/lobby")
def lobby():
    """Return only genuinely active cafe dining tables for multiplayer challenges."""
    table_num = request.args.get("table", type=int) or 0
    from services.session_service import sweep_idle_sessions
    sweep_idle_sessions(90)

    rows = execute(
        """
        SELECT ct.table_number, ct.label, ts.id AS session_id,
               ts.session_token, TRUE AS is_active_session
        FROM cafe_tables ct
        JOIN table_sessions ts ON ts.id = (
            SELECT s.id FROM table_sessions s
            WHERE s.table_id = ct.id AND s.status = 'open'
            ORDER BY s.started_at DESC, s.id DESC LIMIT 1
        )
        WHERE ct.is_active = TRUE
          AND ct.table_number > 0
          AND ct.table_number != %s
        ORDER BY ct.table_number ASC
        """,
        (table_num,),
    )

    return jsonify(tables=rows)


@bp.route("/arena/invites")
def get_invites():
    """Check for incoming game challenges for this table."""
    table_num = request.args.get("table", type=int)
    if not table_num:
        return _error("table required", "MISSING_PARAM")

    invites = execute(
        """SELECT gs.id, gs.game_type, gs.challenger_nickname, gs.invite_expires_at,
                  ct.table_number AS from_table,
                  TIMESTAMPDIFF(SECOND, NOW(), gs.invite_expires_at) AS seconds_left
           FROM game_sessions gs
           JOIN table_sessions ts ON ts.id = gs.challenger_session_id
           JOIN cafe_tables ct ON ct.id = ts.table_id
           WHERE gs.target_table_number = %s
             AND gs.status = 'inviting'
             AND gs.invite_expires_at > NOW()
           ORDER BY gs.created_at DESC LIMIT 5""",
        (table_num,),
    )
    return jsonify(invites=invites)


@bp.route("/arena/invite", methods=["POST"])
def send_invite():
    data            = request.get_json(silent=True) or {}
    from_table      = data.get("from_table")
    to_table        = data.get("to_table")
    game_type       = data.get("game_type", "ttt")
    nickname        = (data.get("nickname") or "Player")[:40]
    device_uuid     = data.get("device_uuid", "")

    if not all([from_table, to_table, device_uuid]):
        return _error("from_table, to_table, device_uuid required", "MISSING_PARAM")
    if game_type not in ("ttt", "rps", "trivia", "chess", "carrom", "ludo"):
        return _error("Invalid game_type", "INVALID_GAME")

    challenger_session = execute_one(
        "SELECT ts.id FROM table_sessions ts JOIN cafe_tables ct ON ct.id = ts.table_id "
        "WHERE ct.table_number = %s AND ts.status = 'open' ORDER BY ts.opened_at DESC LIMIT 1",
        (from_table,),
    )
    if not challenger_session:
        # Create session if needed
        table_row = execute_one("SELECT id FROM cafe_tables WHERE table_number = %s", (from_table,))
        if table_row:
            sid = execute_insert(
                "INSERT INTO table_sessions (table_id, primary_device) VALUES (%s, %s)",
                (table_row["id"], device_uuid),
            )
            challenger_session = {"id": sid}
        else:
            return _error("No active session for your table", "NO_SESSION")

    import json
    ttl = current_app.config.get("GAME_INVITE_TTL", 90)

    gid = execute_insert(
        """INSERT INTO game_sessions
           (game_type, challenger_session_id, challenger_nickname, target_table_number,
            status, state, invite_expires_at)
           VALUES (%s, %s, %s, %s, 'inviting', %s, DATE_ADD(NOW(), INTERVAL %s SECOND))""",
        (game_type, challenger_session["id"], nickname, to_table, json.dumps({}), ttl),
    )

    return jsonify(game_id=gid, message=f"Invite sent to Table {to_table}"), 201


@bp.route("/arena/respond", methods=["POST"])
def respond_invite():
    data        = request.get_json(silent=True) or {}
    game_id     = data.get("game_id")
    to_table    = data.get("to_table")
    accept      = data.get("accept", False)
    nickname    = (data.get("nickname") or "Challenger")[:40]
    device_uuid = data.get("device_uuid", "")

    if not all([game_id, to_table]):
        return _error("game_id and to_table required", "MISSING_PARAM")

    game = execute_one(
        "SELECT * FROM game_sessions WHERE id = %s AND status = 'inviting'",
        (game_id,),
    )
    if not game:
        return _error("Game invite not found or already responded", "NOT_FOUND", 404)

    is_expired = execute_one(
        "SELECT 1 FROM game_sessions WHERE id = %s AND invite_expires_at < NOW()",
        (game_id,),
    )
    if is_expired:
        execute("UPDATE game_sessions SET status = 'expired' WHERE id = %s", (game_id,), commit=True)
        return _error("Invite has expired", "EXPIRED")

    if not accept:
        execute("UPDATE game_sessions SET status = 'cancelled' WHERE id = %s", (game_id,), commit=True)
        return jsonify(message="Invite declined")

    opponent_session = execute_one(
        "SELECT ts.id FROM table_sessions ts JOIN cafe_tables ct ON ct.id = ts.table_id "
        "WHERE ct.table_number = %s AND ts.status = 'open' ORDER BY ts.opened_at DESC LIMIT 1",
        (to_table,),
    )
    if not opponent_session:
        table_row = execute_one("SELECT id FROM cafe_tables WHERE table_number = %s", (to_table,))
        if table_row:
            sid = execute_insert(
                "INSERT INTO table_sessions (table_id, primary_device) VALUES (%s, %s)",
                (table_row["id"], device_uuid or "guest"),
            )
            opponent_session = {"id": sid}
        else:
            return _error("No active session for your table", "NO_SESSION")

    import json
    initial_state = json.dumps(GameEngine.initial_state(game["game_type"]))
    execute(
        """UPDATE game_sessions
           SET status = 'active', opponent_session_id = %s,
               opponent_nickname = %s, state = %s,
               started_at = NOW(), current_turn = 'challenger'
           WHERE id = %s""",
        (opponent_session["id"], nickname, initial_state, game_id),
        commit=True,
    )
    return jsonify(game_id=game_id, message="Game started", game_type=game["game_type"])



@bp.route("/games/<int:game_id>")
def get_game(game_id: int):
    game = execute_one("""
        SELECT gs.*,
               ct1.table_number AS challenger_table,
               ct2.table_number AS opponent_table
        FROM game_sessions gs
        LEFT JOIN table_sessions ts1 ON ts1.id = gs.challenger_session_id
        LEFT JOIN cafe_tables ct1 ON ct1.id = ts1.table_id
        LEFT JOIN table_sessions ts2 ON ts2.id = gs.opponent_session_id
        LEFT JOIN cafe_tables ct2 ON ct2.id = ts2.table_id
        WHERE gs.id = %s
    """, (game_id,))
    if not game:
        return _error("Game not found", "NOT_FOUND", 404)

    moves = execute(
        "SELECT * FROM game_moves WHERE game_session_id = %s ORDER BY move_number",
        (game_id,),
    )

    reward_coupon = None
    if game["status"] == "completed" and game.get("winner") and game["winner"] != "draw":
        cp = execute_one("SELECT * FROM coupons WHERE source = 'game_reward' AND is_active = TRUE ORDER BY id DESC LIMIT 1")
        if not cp:
            cp = execute_one("SELECT * FROM coupons WHERE code = 'ARENA10'")
        if cp:
            reward_coupon = {
                "code": cp["code"],
                "description": cp["description"],
                "discount_type": cp["discount_type"],
                "discount_value": float(cp["discount_value"]),
                "min_order_amount": float(cp["min_order_amount"]),
            }

    return jsonify(game=game, moves=moves, reward_coupon=reward_coupon)


@bp.route("/games/<int:game_id>/move", methods=["POST"])
def make_move(game_id: int):
    data        = request.get_json(silent=True) or {}
    player_role = data.get("player_role")          # 'challenger' | 'opponent'
    move_data   = data.get("move")                 # game-specific payload
    device_uuid = data.get("device_uuid", "")

    if not all([player_role, move_data is not None]):
        return _error("player_role and move required", "MISSING_PARAM")
    if player_role not in ("challenger", "opponent"):
        return _error("player_role must be 'challenger' or 'opponent'", "INVALID_ROLE")

    game = execute_one(
        "SELECT * FROM game_sessions WHERE id = %s AND status = 'active'",
        (game_id,),
    )
    if not game:
        return _error("Active game not found", "NOT_FOUND", 404)

    if game["current_turn"] != player_role:
        return _error("Not your turn", "WRONG_TURN")

    import json
    current_state = json.loads(game["state"]) if isinstance(game["state"], str) else game["state"]
    move_num = execute_one(
        "SELECT COUNT(*) AS cnt FROM game_moves WHERE game_session_id = %s", (game_id,)
    )["cnt"]

    result = GameEngine.apply_move(
        game_type=game["game_type"],
        state=current_state,
        move=move_data,
        player=player_role,
    )

    if result.get("error"):
        return _error(result["error"], "INVALID_MOVE")

    new_state  = result["state"]
    winner     = result.get("winner")
    game_over  = result.get("game_over", False)
    next_turn  = "opponent" if player_role == "challenger" else "challenger"

    # Persist move
    execute_insert(
        """INSERT INTO game_moves (game_session_id, player_role, move_data, move_number)
           VALUES (%s, %s, %s, %s)""",
        (game_id, player_role, json.dumps(move_data), move_num + 1),
    )

    reward_coupon = None
    if game_over:
        execute(
            """UPDATE game_sessions
               SET state = %s, status = 'completed', winner = %s, completed_at = NOW()
               WHERE id = %s""",
            (json.dumps(new_state), winner, game_id),
            commit=True,
        )
        # Grant coupon reward to winner session
        if winner and winner != "draw":
            winner_session_col = "challenger_session_id" if winner == "challenger" else "opponent_session_id"
            winner_session = execute_one(
                f"SELECT {winner_session_col} AS sid FROM game_sessions WHERE id = %s", (game_id,)
            )
            cp = execute_one(
                "SELECT * FROM coupons WHERE source = 'game_reward' AND is_active = TRUE ORDER BY id DESC LIMIT 1"
            )
            if not cp:
                cp = execute_one("SELECT * FROM coupons WHERE code = 'ARENA10'")
            if cp and winner_session:
                execute_insert(
                    """INSERT INTO rewards (session_id, table_id, reward_type, coupon_id, description)
                       SELECT %s, ts.table_id, 'coupon', %s, 'Arena winner reward'
                       FROM table_sessions ts WHERE ts.id = %s""",
                    (winner_session["sid"], cp["id"], winner_session["sid"]),
                )
                reward_coupon = {
                    "code": cp["code"],
                    "description": cp["description"],
                    "discount_type": cp["discount_type"],
                    "discount_value": float(cp["discount_value"]),
                    "min_order_amount": float(cp["min_order_amount"]),
                }
    else:
        execute(
            "UPDATE game_sessions SET state = %s, current_turn = %s WHERE id = %s",
            (json.dumps(new_state), next_turn, game_id),
            commit=True,
        )

    updated_game = execute_one("SELECT * FROM game_sessions WHERE id = %s", (game_id,))
    return jsonify(game=updated_game, game_over=game_over, winner=winner, reward_coupon=reward_coupon)


def _generate_winner_coupon(game_name: str = "Arena") -> dict:
    """Generate a unique randomized single-use champion coupon code for game winners."""
    import secrets
    chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    prefix = secrets.choice(["ARENA", "CHAMP", "WINNER", "LUCKY"])

    code = f"{prefix}-{''.join(secrets.choice(chars) for _ in range(4))}"
    while execute_one("SELECT id FROM coupons WHERE code = %s", (code,)):
        code = f"{prefix}-{''.join(secrets.choice(chars) for _ in range(4))}"

    desc = f"Game Champion Reward ({game_name}) – 10% OFF"
    cid = execute_insert(
        """INSERT INTO coupons
           (code, description, discount_type, discount_value, min_order_amount, max_uses, times_used, valid_until, is_active, source)
           VALUES (%s, %s, 'percent', 10.00, 50.00, 1, 0, DATE_ADD(NOW(), INTERVAL 24 HOUR), TRUE, 'game_reward')""",
        (code, desc),
    )
    return execute_one("SELECT * FROM coupons WHERE id = %s", (cid,))


@bp.route("/arena/claim-reward", methods=["POST"])
def claim_reward():
    """Claim a champion coupon reward after winning a solo or multiplayer match."""
    data = request.get_json(silent=True) or {}
    table_num = data.get("table_number")
    device_uuid = data.get("device_uuid", "")
    game_name = (data.get("game_type") or "Arena").capitalize()

    cp = _generate_winner_coupon(game_name)

    return jsonify(
        success=True,
        coupon={
            "code": cp["code"],
            "description": cp["description"],
            "discount_type": cp["discount_type"],
            "discount_value": float(cp["discount_value"]),
            "min_order_amount": float(cp["min_order_amount"]),
            "message": f"Congratulations! You won the {game_name} match! Exclusive single-use coupon {cp['code']} generated for 10% off your table order."
        }
    )



@bp.route("/arena/leaderboard")
def leaderboard():
    rows = execute(
        """
        SELECT
            CASE winner
                WHEN 'challenger' THEN gs.challenger_nickname
                WHEN 'opponent'   THEN gs.opponent_nickname
            END AS nickname,
            COUNT(*) AS wins
        FROM game_sessions gs
        WHERE gs.status = 'completed'
          AND gs.winner IN ('challenger','opponent')
          AND DATE(gs.completed_at) = CURDATE()
        GROUP BY nickname
        ORDER BY wins DESC
        LIMIT 20
        """
    )
    return jsonify(leaderboard=rows)

