#!/bin/bash
# Restarts staging's next (3001) and ws (4001) and waits until they answer.
exec /usr/local/lib/xmobile/staging/services.sh staging restart
