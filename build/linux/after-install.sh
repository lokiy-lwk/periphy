#!/bin/sh
# .deb post-install: install the udev rules so Periphy can open HID devices without root.
set -e
RULES="/opt/Periphy/resources/resources/linux/70-periphy.rules"
if [ -f "$RULES" ]; then
  install -m 0644 "$RULES" /etc/udev/rules.d/70-periphy.rules
  udevadm control --reload-rules 2>/dev/null || true
  udevadm trigger --subsystem-match=hidraw 2>/dev/null || true
fi
