#!/bin/sh
rm -f /etc/udev/rules.d/70-periphy.rules
udevadm control --reload-rules 2>/dev/null || true
