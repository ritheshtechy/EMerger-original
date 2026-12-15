#!/bin/bash
# 25-year lifetime simulation. Needs Postgres 16 and libfaketime (apt-get install -y faketime).
# Starts a separate Postgres whose clock is read from $FAKETIME_FILE, so the database really lives 2027-2051.
set -e; D=/var/tmp/pgft; B=/usr/lib/postgresql/16/bin; LIB=$(ls /usr/lib/*/faketime/libfaketimeMT.so.1 | head -1)
mkdir -p $D; chown postgres $D; echo "@2027-01-01 08:00:00" > $D/clock; chmod 666 $D/clock
[ -d $D/data ] || su postgres -c "$B/initdb -D $D/data -A trust >/dev/null"
su postgres -c "$B/pg_ctl -D $D/data status" >/dev/null 2>&1 || su postgres -c "LD_PRELOAD=$LIB FAKETIME_TIMESTAMP_FILE=$D/clock FAKETIME_NO_CACHE=1 DONT_FAKE_MONOTONIC=1 $B/pg_ctl -D $D/data -o '-p 5555 -k $D' -l $D/log start" >/dev/null
sleep 1; cd "$(dirname "$0")"; PGHOST=$D PGPORT=5555 FAKETIME_FILE=$D/clock python3 lifetime.py "$@"
