#!/bin/bash
# Start MySQL / MariaDB daemon for ChaiChowk
DIR="$(cd "$(dirname "$0")" && pwd)"

if lsof -i :3306 >/dev/null 2>&1; then
    echo "MySQL / MariaDB is already running on port 3306."
    exit 0
fi

MYSQL_BIN="/Applications/XAMPP/xamppfiles/sbin/mysqld"

if [ -f "$MYSQL_BIN" ]; then
    echo "Starting MariaDB with datadir: $DIR/mysql_data..."
    "$MYSQL_BIN" --no-defaults --datadir="$DIR/mysql_data" --port=3306 --socket=/tmp/mysql.sock --pid-file=/tmp/mysql.pid > /dev/null 2>&1 &
    sleep 2
    if lsof -i :3306 >/dev/null 2>&1; then
        echo "Database started successfully on port 3306."
    else
        echo "Failed to start database. Check if another process is holding port 3306."
        exit 1
    fi
else
    echo "MySQL binary not found at $MYSQL_BIN. Please start MySQL / XAMPP manually."
    exit 1
fi
